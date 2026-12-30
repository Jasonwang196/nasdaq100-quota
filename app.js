/* =============================================================================
 * 纳斯达克100基金每日额度查询 - 主逻辑
 * 实时数据源：
 *   1) 天天基金/东方财富 Fund_JJJZ_Data.aspx?t=8 —— 申购状态 + 日累计限定金额
 *      （JSONP script 标签加载，跨域可用）
 *   2) fund123.cn（蚂蚁基金销售官网 = 支付宝基金频道销售主体）—— 支付宝渠道
 *      销售状态（经公共 CORS 代理尽力实时刷新，失败时使用内置快照）
 * 规则：
 *   - 额度 ≤ 1 元/日 → 红色显示，不建议申购（0 < 额度 ≤ 1 元）
 *   - 暂停销售 / 暂停申购 → 红色显示，额度按 0 计
 *   - 接口对部分份额返回限额字段为 0/缺失时，不当作"限购 0 元"，
 *     而是标为"待核实"，并以人工核对修正值（data.js 内置修正）为准
 * ============================================================================= */
(function () {
  'use strict';

  // ---------------- 常量 ----------------
  var T8_URL = 'https://fund.eastmoney.com/Data/Fund_JJJZ_Data.aspx';
  var F123_URL = 'https://www.fund123.cn/matiaria?fundCode=';
  var PROXIES = [
    'https://api.allorigins.win/raw?url=',
    'https://api.codetabs.com/v1/proxy?quest='
  ];
  var LS_OVERRIDES = 'nq_overrides_v1';
  var LS_ANT_CACHE = 'nq_ant_cache_v1';
  var LS_SETTINGS = 'nq_settings_v1';
  var ANT_CACHE_TTL = 2 * 60 * 60 * 1000; // 蚂蚁状态缓存 2 小时
  var NO_ADVICE_MAX = 1; // 0 < 额度 ≤ 1 元/日 → 不建议申购、不计入

  var FUNDS = (window.NQDATA && window.NQDATA.funds) || [];
  var EXCLUDED = (window.NQDATA && window.NQDATA.excluded) || [];
  var SNAPSHOT_DATE = (window.NQDATA && window.NQDATA.snapshotDate) || '';
  // 已排除清单中的基金代码（这些基金既不在支付宝表也不在直销表/其他份额中）
  var EXCLUDED_SET = {};
  EXCLUDED.forEach(function (g) { (g.items || []).forEach(function (it) { EXCLUDED_SET[it.code] = true; }); });
  // 共用额度组：同一只基金多个份额合并计算每日额度（如华泰柏瑞 A/C/I 共用 5 元/日）→ 汇总只计一次
  var SHARED_GROUPS = (window.NQDATA && window.NQDATA.sharedQuotaGroups) || [];
  var SHARED_BY_CODE = {};
  SHARED_GROUPS.forEach(function (g) { (g.codes || []).forEach(function (c) { SHARED_BY_CODE[c] = g; }); });

  // 份额排序：A、C、D、E、F、I、LOF、T
  var SHARE_RANK = { A: 0, C: 1, D: 2, E: 3, F: 4, I: 5, LOF: 6, T: 7 };

  // ---------------- 状态 ----------------
  var state = {
    t8byCode: null,
    t8fetchedAt: null,
    t8Error: null,
    ant: null,
    antFetchedAt: null,
    antError: null,
    antLoading: false,
    overrides: loadJSON(LS_OVERRIDES) || {},
    antCache: loadJSON(LS_ANT_CACHE) || {},
    onlyNormal: false,   // 右上角"正常申购"筛选开关
    hideZeroIncluded: false, // 直销页"隐藏不计入项目"开关（不持久化）
    hideLink: false,     // 支付宝页"隐藏ETF联接基金"开关（不持久化）
    autoTimer: null,
    loading: false,
    activeTab: 'alipay'
  };

  // ---------------- 工具 ----------------
  function $(id) { return document.getElementById(id); }
  function loadJSON(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }
  function saveJSON(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtYuan(v) {
    if (v == null) return '—';
    if (v === Infinity) return '不限';
    return '¥' + Number(v).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function isLowQuota(q) { return q != null && q !== Infinity && q <= NO_ADVICE_MAX; }

  // ---------------- 实时数据：天天基金申购状态/限额 ----------------
  function loadT8() {
    return new Promise(function (resolve, reject) {
      var varName = 'nqT8' + Date.now();
      var s = document.createElement('script');
      s.src = T8_URL + '?t=8&page=1,50000&js=' + varName + '&sort=fcode,asc&_=' + Date.now();
      s.onload = function () {
        var data = window[varName];
        try { delete window[varName]; } catch (e) { window[varName] = undefined; }
        s.remove();
        if (data && Array.isArray(data.datas) && data.datas.length) resolve(data.datas);
        else reject(new Error('申购状态接口返回数据为空'));
      };
      s.onerror = function () {
        s.remove();
        reject(new Error('申购状态接口加载失败（网络异常或被拦截）'));
      };
      document.head.appendChild(s);
    });
  }

  function indexDatas(datas) {
    var map = Object.create(null);
    for (var i = 0; i < datas.length; i++) {
      var r = datas[i];
      map[r[0]] = {
        code: r[0], name: r[1], type: r[2], nav: r[3], navDate: r[4],
        sgzt: r[5], shzt: r[6], nextOpen: r[7], minBuy: r[8], dayLimit: r[9], fee: r[12]
      };
    }
    return map;
  }

  /* 基金公司公告口径额度。
   * 重要修正：接口对部分份额（如天弘 D 类）在"限大额"状态下返回的限额字段为 0/缺失，
   * 这不代表"限购 0 元"，而是接口数据缺失 → 标为"待核实"，以人工核对修正值为准。 */
  function t8Quota(row) {
    if (!row) return { value: null, label: '无数据', kind: 'none' };
    var st = row.sgzt || '';
    if (st === '开放申购') return { value: Infinity, label: '开放申购', kind: 'open' };
    if (st === '限大额') {
      var v = parseFloat(row.dayLimit);
      if (!isFinite(v) || isNaN(v) || v <= 0) {
        return { value: null, label: '限额待核实', kind: 'none' };
      }
      return { value: v, label: '限大额', kind: 'limit' };
    }
    if (st === '暂停申购') return { value: 0, label: '暂停申购', kind: 'halt' };
    if (st === '封闭期') return { value: 0, label: '封闭期', kind: 'halt' };
    if (st === '场内交易') return { value: null, label: '场内交易', kind: 'none' };
    return { value: null, label: '状态未知', kind: 'none' };
  }

  // ---------------- 实时数据：蚂蚁（支付宝）销售状态 ----------------
  function antStatusFor(fund) {
    if (state.ant && state.ant[fund.code] && state.ant[fund.code].saleStatus) return state.ant[fund.code].saleStatus;
    if (state.antCache[fund.code] && state.antCache[fund.code].saleStatus) return state.antCache[fund.code].saleStatus;
    return null;
  }
  function antStatusFreshFor(fund) {
    return !!(state.ant && state.ant[fund.code] && state.ant[fund.code].saleStatus);
  }

  function fetchAntOne(code) {
    var url = F123_URL + code;
    var attempt = function (i) {
      if (i >= PROXIES.length) return Promise.resolve(null);
      var ctrl = ('AbortController' in window) ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
      return fetch(PROXIES[i] + encodeURIComponent(url), ctrl ? { signal: ctrl.signal } : {})
        .then(function (r) { if (timer) clearTimeout(timer); return r.ok ? r.text() : null; })
        .then(function (html) {
          if (!html || html.length < 300) return attempt(i + 1);
          var g = function (re) { var m = html.match(re); return m ? m[1] : null; };
          var st = g(/"saleStatus":"([^"]*)"/);
          if (html.indexOf('"success"') === -1 && !st) return attempt(i + 1);
          return { code: code, success: html.indexOf('"success":true') !== -1, saleStatus: st, fetchedAt: Date.now() };
        })
        .catch(function () { if (timer) clearTimeout(timer); return attempt(i + 1); });
    };
    return attempt(0);
  }

  function fetchAntStatus(codes, onProgress) {
    var results = {};
    var done = 0, total = codes.length;
    var queue = codes.slice();
    var workers = [];
    var worker = function () {
      while (queue.length) {
        var code = queue.shift();
        return fetchAntOne(code).then(function (r) {
          if (r) results[code] = r;
          done++;
          if (onProgress) onProgress(done, total);
          return sleep(250).then(worker);
        });
      }
      return Promise.resolve();
    };
    for (var i = 0; i < 3; i++) workers.push(worker());
    return Promise.all(workers).then(function () { return results; });
  }

  // ---------------- 额度解析 ----------------
  function getOverride(code) { return state.overrides[code] || null; }

  function parseQuotaInput(txt) {
    txt = String(txt == null ? '' : txt).trim();
    if (txt === '') return null;
    if (/^(不限|unlim|∞|inf|infinity)$/i.test(txt)) return Infinity;
    var v = parseFloat(txt.replace(/,/g, '').replace(/[¥元]/g, ''));
    if (isFinite(v) && !isNaN(v) && v >= 0) return v;
    return undefined;
  }

  function resolveAlipay(fund, row) {
    var ov = getOverride(fund.code) || {};
    var live = antStatusFor(fund);
    var st = (ov.alipayStatus != null) ? ov.alipayStatus : (live || fund.alipayStatus);
    var on = (ov.alipayOn != null) ? !!ov.alipayOn : !!fund.alipay;
    // 自动判断时：蚂蚁显示不可售 → 不在代销；但用户手动设为“是（代销）”则强制生效
    if (on && st === '不可售' && ov.alipayOn !== true) on = false;
    if (!on) return { on: false, status: st || null, quota: null, label: '无代销', manual: !!ov.alipayOn, corrected: false, fresh: antStatusFreshFor(fund) };

    // ① 用户手动设定优先
    if (ov.alipayQuota != null && ov.alipayQuota !== undefined) {
      return { on: true, status: st || null, quota: ov.alipayQuota, label: '手动设定', manual: true, corrected: false, fresh: antStatusFreshFor(fund) };
    }
    // ② 蚂蚁显示“暂停销售” → 代销额度 0（实时状态优先于内置修正）
    if (st === '暂停销售') return { on: true, status: st, quota: 0, label: '', manual: false, corrected: false, fresh: antStatusFreshFor(fund) };
    // ③ 实时公告口径：接口给出明确限额（限大额 > 0 或 开放申购）→ 优先采用最新值
    var q = t8Quota(row);
    if (q.kind === 'open') return { on: true, status: st || '正常申购', quota: Infinity, label: '', manual: false, corrected: false, fresh: antStatusFreshFor(fund) };
    if (q.kind === 'limit') return { on: true, status: st || '正常申购', quota: q.value, label: '', manual: false, corrected: false, fresh: antStatusFreshFor(fund) };
    // ④ 接口缺失/为 0/暂停时：以内置人工核对修正值兜底。
    //    alipayQuotaOnHalt=true（摩根A）：接口误报“暂停申购”时仍按公告修正；其余基金接口若明确暂停则按 0 计（可随数据更新同步）。
    if (fund.alipayQuota != null && fund.alipayQuota !== undefined && (q.kind !== 'halt' || fund.alipayQuotaOnHalt === true)) {
      var note = fund.quotaNote || ('限购 ' + fmtYuan(fund.alipayQuota) + '/日');
      return { on: true, status: st || null, quota: fund.alipayQuota, label: '修正：' + note, manual: false, corrected: true, fresh: antStatusFreshFor(fund) };
    }
    if (q.kind === 'halt') {
      var stNorm = (st === '正常申购' || !st);
      return {
        on: true, status: st || null, quota: 0,
        label: stNorm ? '公告暂停、蚂蚁可购，请核实' : '',
        warn: stNorm, manual: false, corrected: false, fresh: antStatusFreshFor(fund)
      };
    }
    return { on: true, status: st || null, quota: null, label: '限额待核实', manual: false, corrected: false, fresh: antStatusFreshFor(fund) };
  }

  function resolveDirect(fund, row) {
    var ov = getOverride(fund.code) || {};
    var on = (ov.directOn != null) ? !!ov.directOn : !!fund.direct;
    if (!on) return { on: false, quota: null, label: '未覆盖', manual: !!ov.directOn, corrected: false };
    // 用户手动设定 > 内置修正（直销渠道公告口径）> 天天基金接口（代销口径）
    if (ov.directQuota != null && ov.directQuota !== undefined) {
      return { on: true, quota: ov.directQuota, label: '手动设定', manual: true, corrected: false };
    }
    if (fund.directQuota != null && fund.directQuota !== undefined) {
      var note = fund.directQuotaNote || ('直销公告 ' + fmtYuan(fund.directQuota) + '/日');
      return { on: true, quota: fund.directQuota, label: '修正：' + note, manual: false, corrected: true };
    }
    var q = t8Quota(row);
    return { on: true, quota: q.value, label: q.label, manual: false, corrected: false };
  }

  // 直销计入额度：
  //  · 代直共存（fund.coexist，如建信A/C）：公告给直销渠道单列额度，与支付宝代销额度独立、可同时购买 → 计入全部直销额度；
  //  · 超代销：与支付宝共用同一限额（含支付宝暂停=0）→ 只计直销超出代销的部分；无支付宝代销的按全额计入。
  // 口径（2026-12-20 晚修订）：建信A/C 直销 50 元与支付宝代销 10 元可同时购买 → 计入 50 元/日，标「代直共存」；其它仍按「超代销」。
  function excessLabel(v) {
    return v === Infinity ? '超代销 不限' : '超代销 ' + fmtYuan(v) + '/日';
  }
  function coexistLabel(v) {
    return v === Infinity ? '代直共存 不限' : '代直共存 ' + fmtYuan(v) + '/日';
  }
  function included(a, d, fund) {
    if (!d.on) return { value: null, label: '—', cls: '' };
    if (d.quota == null) return { value: null, label: '待核实', cls: 'warn' };
    // 代直共存：代销与直销额度独立、可同时购买 → 计入全部直销额度（不能只算差额）
    if (fund && fund.coexist && a.on) {
      if (d.quota === Infinity) return { value: Infinity, label: coexistLabel(Infinity), cls: 'coexist' };
      if (d.quota > 0) return { value: d.quota, label: coexistLabel(d.quota), cls: 'coexist' };
      if (d.quota === 0) return { value: 0, label: '直销额度为 0 · 不计入', cls: 'muted' };
    }
    if (a.on && a.quota === Infinity) return { value: 0, label: '与支付宝重叠 · 不计入', cls: 'muted' };
    var diff;
    if (!a.on) diff = d.quota;                        // 无支付宝代销 → 全额计入（同样标「超代销」）
    else if (a.quota == null) diff = d.quota;         // 支付宝额度待核实 → 按全额计入
    else diff = (d.quota === Infinity ? Infinity : d.quota - a.quota);
    if (diff === Infinity) return { value: Infinity, label: excessLabel(Infinity), cls: 'excess' };
    if (diff <= 0) {
      return { value: 0, label: (a.on ? '与支付宝重叠 · 不计入' : '额度为 0 · 不计入'), cls: 'muted' };
    }
    return { value: diff, label: excessLabel(diff), cls: 'excess' };
  }

  function buildRows() {
    var list = [];
    for (var i = 0; i < FUNDS.length; i++) {
      var f = FUNDS[i];
      var row = state.t8byCode ? (state.t8byCode[f.code] || null) : null;
      var a = resolveAlipay(f, row);
      var d = resolveDirect(f, row);
      // 需求：基金公司直销仅保留指数基金，全部 ETF联接基金除外
      // T 类投顾份额：单列展示、不参与汇总（即使手动设为在售也不进入直销汇总）
      var directEligible = d.on && f.kind === 'index' && f.share !== 'T';
      var inc = directEligible ? included(a, d, f) : { value: null, label: '—', cls: '' };
      // 备注：手动编辑的备注优先，其次基金内置备注（用于渠道专属份额表备注列）
      var ov = state.overrides[f.code] || {};
      var note = (ov.note != null && ov.note !== '') ? ov.note : (f.note || '');
      list.push({ fund: f, t8: row, alipay: a, direct: d, directEligible: directEligible, inc: inc, note: note, shared: SHARED_BY_CODE[f.code] || null });
    }
    // 排序：基金公司（拼音序）→ 份额字母（A、C、D…）→ 代码
    list.sort(function (x, y) {
      if (x.fund.company !== y.fund.company) return x.fund.company.localeCompare(y.fund.company, 'zh');
      var sx = SHARE_RANK[x.fund.share] != null ? SHARE_RANK[x.fund.share] : 99;
      var sy = SHARE_RANK[y.fund.share] != null ? SHARE_RANK[y.fund.share] : 99;
      if (sx !== sy) return sx - sy;
      return x.fund.code < y.fund.code ? -1 : 1;
    });
    return list;
  }

  /* 汇总口径：0 < 额度 ≤ 1 元 → 不建议申购，不计入总额度 */
  function sumQuotas(items, pick) {
    var finite = 0, hasInf = false, unknown = 0, n = 0, lowExcluded = 0;
    for (var i = 0; i < items.length; i++) {
      var q = pick(items[i]);
      if (q == null) { unknown++; continue; }
      if (q !== Infinity && q > 0 && q <= NO_ADVICE_MAX) { lowExcluded++; continue; }
      n++;
      if (q === Infinity) hasInf = true; else finite += q;
    }
    return { finite: finite, hasInf: hasInf, unknown: unknown, n: n, lowExcluded: lowExcluded };
  }
  function fmtTotal(t) {
    var s = t.hasInf ? '∞（含不限购）' : fmtYuan(t.finite);
    var extra = [];
    if (t.n) extra.push('计 ' + t.n + ' 只');
    if (t.lowExcluded) extra.push('剔除 ' + t.lowExcluded + ' 只 ≤1元（不建议申购，不计入）');
    if (t.unknown) extra.push(t.unknown + ' 只状态未知');
    return s + (extra.length ? ' <span class="sub">(' + extra.join('，') + ')</span>' : '');
  }
  function fmtTabTotal(t) {
    if (!t.n && !t.hasInf && t.unknown) return '—';
    return (t.hasInf ? '∞' : fmtYuan(t.finite)) + '/日';
  }
  /* 汇总卡片金额：只显示数值（不含任何备注） */
  function fmtAmount(t) {
    return t.hasInf ? '∞' : fmtYuan(t.finite);
  }

  // ---------------- 单元格渲染辅助 ----------------
  function statusDot(status) {
    if (status === '正常申购' || status === '开放申购') return '<span class="dot dot-green"></span>';
    if (status === '暂停销售' || status === '暂停申购' || status === '封闭期') return '<span class="dot dot-red"></span>';
    return '<span class="dot dot-gray"></span>';
  }
  function statusCellHtml(status, withTag, fresh) {
    if (!status) return '<span class="muted">—</span>';
    var halt = (status === '暂停销售' || status === '暂停申购' || status === '封闭期');
    var cls = halt ? 'st-halt' : (status === '不可售' ? 'st-off' : 'st-ok');
    var tag = '';
    if (withTag) tag = fresh ? ' <span class="tag-live">实时</span>' : ' <span class="tag-snap">快照</span>';
    return statusDot(status) + '<span class="' + cls + '">' + esc(status) + '</span>' + tag;
  }
  /* 额度单元格：≤ 1 元 → 红色 + "不建议申购·不计入"；0 < 额度 ≤ 1 附提醒徽标 */
  function quotaCellHtml(q, tags) {
    var tagsHtml = (tags || []).map(function (t) {
      return ' <span class="' + t.cls + '">' + esc(t.text) + '</span>';
    }).join('');
    if (q == null) return '<span class="muted">—</span>';
    if (q === Infinity) return '<b class="quota">不限</b>' + tagsHtml;
    var low = isLowQuota(q);
    var cls = low ? 'quota quota-red' : 'quota';
    var html = '<b class="' + cls + '">' + fmtYuan(q) + '</b><span class="per">/日</span>';
    if (q !== Infinity && q > 0 && q <= NO_ADVICE_MAX) html += ' <span class="badge badge-warn-quota">不建议申购 · 不计入</span>';
    return html + tagsHtml;
  }
  function kindBadge(f) {
    var b = f.kind === 'link' ? '<span class="badge badge-link">ETF联接</span>' : '<span class="badge badge-index">指数</span>';
    return b + '<span class="badge badge-share">' + esc(f.share) + '类</span>';
  }
  /* 运作综合费率（年化）：取自各基金最新《基金产品资料概要》披露值，排在类别徽标之后、超代销之前 */
  function feeBadge(f) {
    if (f.fee != null && f.fee !== '') {
      return '<span class="badge badge-fee" title="基金运作综合费率（年化）· 来源：' + esc(f.feeDate || '') + ' 基金产品资料概要">综合费率 ' + esc(f.fee) + '</span>';
    }
    if (f.fee === null) {
      return '<span class="badge badge-fee badge-fee-na" title="最新《基金产品资料概要》未披露综合费率（仅披露管理费/托管费/销售服务费）">费率未披露</span>';
    }
    return '';
  }
  function nameCell(f, extraBadges) {
    return '<div class="cell-name">' +
      '<a class="fname" href="https://fund.eastmoney.com/' + esc(f.code) + '.html" target="_blank" rel="noopener">' + esc(f.name) + '</a>' +
      '<span class="badges">' + kindBadge(f) + feeBadge(f) + (extraBadges || '') + '</span></div>';
  }
  /* 同一家基金公司连续出现时，从第 2 行起不再重复显示公司名 */
  function companyCell(f, prevCompany) {
    if (prevCompany === f.company) return '<td class="co-name co-same"></td>';
    return '<td class="co-name">' + esc(f.company) + '</td>';
  }
  function editBtn(code) {
    return '<button class="btn btn-mini" data-edit="' + esc(code) + '">✎ 编辑</button>';
  }
  function aQuotaTags(a) {
    var tags = [];
    if (a.manual) tags.push({ text: '手动', cls: 'tag-manual' });
    if (a.corrected) tags.push({ text: '修正', cls: 'tag-corrected' });
    return tags;
  }

  /* 状态由额度推导：额度 > 0 → 正常申购；额度 = 0 → 暂停申购；额度未知 → 待核实 */
  function statusFromQuota(q) {
    if (q == null) return '待核实';
    if (q === 0) return '暂停申购';
    return '正常申购';
  }
  /* 支付宝渠道状态：未代销 → 未代销；否则按代销额度推导 */
  function alipayChannelStatus(r) {
    if (!r.alipay.on) return '无代销';
    return statusFromQuota(r.alipay.quota);
  }
  /* 直销渠道状态：按直销额度推导 */
  function directChannelStatus(r) {
    if (!r.directEligible) return '—';
    return statusFromQuota(r.direct.quota);
  }
  // 「正常申购」筛选判定：代销额度 > 0（支付宝页）；直销额度 > 0（直销页）
  function isNormalAlipay(r) { return r.alipay.on && r.alipay.quota != null && r.alipay.quota > 0; }
  function isNormalDirect(r) { return r.directEligible && r.direct.quota != null && r.direct.quota > 0; }
  function updateNormalBtn() {
    var b = $('btn-normal-only');
    if (!b) return;
    if (state.onlyNormal) b.classList.add('active'); else b.classList.remove('active');
    b.setAttribute('aria-pressed', state.onlyNormal ? 'true' : 'false');
    // 文案保持不变（仅切换底色），避免激活后按钮尺寸变化
  }

  // ---------------- 渲染 ----------------
  /* 支付宝代销汇总：共用额度组只计一次（组内各份额额度相同，取可用值；全为 0 → 0；全未知 → null） */
  function sumAlipayQuotas(rows) {
    var picked = [], done = {};
    rows.forEach(function (r) {
      var g = r.shared;
      if (!g) { picked.push(r.alipay.quota); return; }
      if (done[g.id]) return;
      done[g.id] = true;
      var qs = rows.filter(function (x) { return x.shared && x.shared.id === g.id; }).map(function (x) { return x.alipay.quota; });
      if (qs.indexOf(Infinity) >= 0) picked.push(Infinity);
      else {
        var nums = qs.filter(function (v) { return v != null; });
        picked.push(nums.length ? Math.max.apply(null, nums) : null);
      }
    });
    return sumQuotas(picked, function (q) { return q; });
  }
  function sharedNoteText(r) {
    var q = r.alipay ? r.alipay.quota : null;
    var qt = q === Infinity ? '不限' : (q != null ? fmtYuan(q) + '/日' : '待核实');
    return r.shared.label.replace('共用额度', '共用 ' + qt);
  }

  function renderSummary(rows) {
    // T 类投顾份额不计入任何汇总（无论是否被手动设为在售）
    var alipayRows = rows.filter(function (r) { return r.alipay.on && r.fund.share !== 'T'; });
    var directRows = rows.filter(function (r) { return r.directEligible && r.fund.share !== 'T'; });
    var at = sumAlipayQuotas(alipayRows);
    // 支付宝代销按钮：分别统计 指数 / ETF联接（共用额度组只计一次）
    var atIndex = sumAlipayQuotas(alipayRows.filter(function (r) { return r.fund.kind === 'index'; }));
    var atLink = sumAlipayQuotas(alipayRows.filter(function (r) { return r.fund.kind === 'link'; }));
    var dt = sumQuotas(directRows, function (r) { return r.inc.value; });
    var max = {
      finite: at.finite + dt.finite,
      hasInf: at.hasInf || dt.hasInf,
      unknown: at.unknown + dt.unknown,
      n: at.n + dt.n,
      lowExcluded: at.lowExcluded + dt.lowExcluded
    };
    var ready = !!state.t8byCode;
    // 三个汇总金额只显示数值本身，不附带备注文字
    $('sum-alipay').textContent = ready ? fmtAmount(at) : '—';
    $('sum-direct').textContent = ready ? fmtAmount(dt) : '—';
    $('sum-max').textContent = ready ? fmtAmount(max) : '—';
    // Tab 按钮上的汇总额度
    // 格式：X/日（指数）+X/日（ETF联接）=X/日
    $('tab-sum-alipay').textContent = ready
      ? fmtTabTotal(atIndex) + '（指数）+' + fmtTabTotal(atLink) + '（ETF联接）=' + fmtTabTotal(at)
      : '—';
    $('tab-sum-direct').textContent = ready ? fmtTabTotal(dt) : '—';
    $('tab-sum-total').textContent = ready ? fmtTabTotal(max) : '—';
    $('meta-snapshot').textContent = SNAPSHOT_DATE;
    // 供测试/调试：分项统计
    renderSummary.last = { atIndex: atIndex, atLink: atLink, at: at };
  }

  function renderAlipayTable(rows) {
    var all = rows.filter(function (r) { return r.alipay.on; });
    var normalItems = state.onlyNormal ? all.filter(isNormalAlipay) : all;
    // 「隐藏ETF联接基金」开关：仅显示指数基金
    var items = state.hideLink ? normalItems.filter(function (r) { return r.fund.kind === 'index'; }) : normalItems;
    // 列表上方统计：当前显示数目；若被筛选隐藏则提示隐藏数目
    var cb = $('count-bar-alipay');
    if (cb) {
      var hiddenN = all.length - items.length;
      var hiddenNormal = all.length - normalItems.length;
      var hiddenLink = normalItems.length - items.length;
      var txt = '共 ' + all.length + ' 只基金 · 当前显示 ' + items.length + ' 只';
      if (hiddenN > 0) {
        var fl = [];
        if (state.onlyNormal && hiddenNormal > 0) fl.push('正常申购筛选');
        if (state.hideLink && hiddenLink > 0) fl.push('隐藏ETF联接基金');
        txt += ' · 已隐藏 ' + hiddenN + ' 只（' + fl.join(' + ') + '）';
      }
      cb.textContent = txt;
      if (hiddenN > 0) cb.classList.add('filtered'); else cb.classList.remove('filtered');
    }
    var tbody = $('tbl-alipay-body');
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty">' + (state.onlyNormal ? '当前没有处于正常申购状态的支付宝代销基金' : '暂无支付宝代销的纳斯达克100基金（可点击"编辑"调整名单）') + '</td></tr>';
      return;
    }
    var html = '';
    var prevCo = null;
    items.forEach(function (r) {
      var f = r.fund, a = r.alipay, t = r.t8;
      var noteParts = [];
      if (a.label) noteParts.push((a.warn ? '<span class="warn">⚠ ' : '') + esc(a.label) + (a.warn ? '</span>' : ''));
      if (r.shared) noteParts.push('<span class="shared-note">' + esc(sharedNoteText(r)) + '</span>');
      var noteHtml = noteParts.length ? noteParts.join('<br>') : '<span class="muted">—</span>';
      var alipayBadge = r.shared
        ? '<span class="badge badge-shared" title="' + esc(r.shared.name + '：' + sharedNoteText(r) + '（依据：' + r.shared.source + '）') + '">共用额度</span>'
        : '';
      html += '<tr>' +
        companyCell(f, prevCo) +
        '<td class="mono">' + esc(f.code) + '</td>' +
        '<td>' + nameCell(f, alipayBadge) + '</td>' +
        '<td class="nowrap">' + statusCellHtml(alipayChannelStatus(r), false, false) + '</td>' +
        '<td class="nowrap">' + quotaCellHtml(a.quota, aQuotaTags(a)) + '</td>' +
        '<td class="note-cell">' + noteHtml + '</td>' +
        '<td class="nowrap">' + editBtn(f.code) + '</td>' +
        '</tr>';
      prevCo = f.company;
    });
    tbody.innerHTML = html;
  }

  function renderDirectTable(rows) {
    var all = rows.filter(function (r) { return r.directEligible; });
    var normalItems = state.onlyNormal ? all.filter(isNormalDirect) : all;
    // 「隐藏不计入项目」开关：仅显示计入直销额度 > 0 的项目
    var items = state.hideZeroIncluded ? normalItems.filter(function (r) { return r.inc.value != null && r.inc.value > 0; }) : normalItems;
    var filtering = state.onlyNormal || state.hideZeroIncluded;
    // 列表上方统计：当前显示数目；若被筛选隐藏则提示隐藏数目
    var cb = $('count-bar-direct');
    if (cb) {
      var hiddenN = all.length - items.length;
      var hiddenNormal = all.length - normalItems.length;
      var hiddenZero = normalItems.length - items.length;
      var txt = '共 ' + all.length + ' 只基金 · 当前显示 ' + items.length + ' 只';
      if (hiddenN > 0) {
        var fl = [];
        if (state.onlyNormal && hiddenNormal > 0) fl.push('正常申购筛选');
        if (state.hideZeroIncluded && hiddenZero > 0) fl.push('隐藏不计入项目');
        txt += ' · 已隐藏 ' + hiddenN + ' 只（' + fl.join(' + ') + '）';
      }
      cb.textContent = txt;
      if (hiddenN > 0) cb.classList.add('filtered'); else cb.classList.remove('filtered');
    }
    var tbody = $('tbl-direct-body');
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty">' +
        (filtering ? '当前筛选条件下没有可显示的直销基金' : '暂无直销覆盖的指数基金') + '</td></tr>';
      return;
    }
    var html = '';
    var prevCo = null;
    items.forEach(function (r) {
      var f = r.fund, d = r.direct;
      var incHtml;
      if (r.inc.value == null) incHtml = '<span class="muted">—</span>';
      else if (r.inc.value === 0) incHtml = '<span class="muted">0</span>';
      else if (r.inc.value === Infinity) {
        incHtml = '<b class="' + (r.inc.cls === 'excess' ? 'quota quota-excess' : (r.inc.cls === 'coexist' ? 'quota quota-coexist' : 'quota')) + '">不限</b>';
      }
      else {
        var cls = (r.inc.cls === 'excess') ? 'quota quota-excess' : (r.inc.cls === 'coexist' ? 'quota quota-coexist' : (isLowQuota(r.inc.value) ? 'quota quota-red' : 'quota'));
        incHtml = '<b class="' + cls + '">' + fmtYuan(r.inc.value) + '</b><span class="per">/日</span>' +
          (r.inc.value !== Infinity && r.inc.value > 0 && r.inc.value <= NO_ADVICE_MAX ? ' <span class="badge badge-warn-quota">不建议申购 · 不计入</span>' : '');
      }
      var dTags = [];
      if (d.manual) dTags.push({ text: '手动', cls: 'tag-manual' });
      if (d.corrected) dTags.push({ text: '修正', cls: 'tag-corrected' });
      // 计入额度 > 0 的行高亮（更鲜明）；不计入（=0 或待核实）的行更透明
      var rowCls = (r.inc.value != null && r.inc.value > 0) ? 'row-included' : 'row-zero';
      // 名称区徽标：计入额度 > 0 时标注类型——「代直共存」（代销/直销额度独立可同时用）或「超代销」（只计超出部分）
      var nameBadges = '';
      if (r.inc.value != null && r.inc.value > 0) {
        if (r.inc.cls === 'coexist') nameBadges += '<span class="badge badge-coexist" title="代销与直销额度独立、可同时购买：计入全部直销额度">代直共存</span>';
        else nameBadges += '<span class="badge badge-excess" title="与支付宝代销额度重叠（共用限额）：只计直销超出代销的部分">超代销</span>';
      }
      html += '<tr class="' + rowCls + '">' +
        companyCell(f, prevCo) +
        '<td class="mono">' + esc(f.code) + '</td>' +
        '<td>' + nameCell(f, nameBadges) + '</td>' +
        '<td class="nowrap">' + statusCellHtml(directChannelStatus(r), false, false) + '</td>' +
        '<td class="nowrap">' + quotaCellHtml(d.quota, dTags) + '</td>' +
        '<td class="nowrap">' + incHtml + '</td>' +
        '<td class="note-cell">' + (r.inc.cls === 'warn' ? '<span class="warn">⚠ ' : '') + esc(r.inc.label || '') + (r.inc.cls === 'warn' ? '</span>' : '') +
          (d.corrected ? '<br><span class="muted">' + esc(d.label || '') + '</span>' : '') + '</td>' +
        '<td class="nowrap">' + editBtn(f.code) + '</td>' +
        '</tr>';
      prevCo = f.company;
    });
    tbody.innerHTML = html;
  }

  function renderOtherTable(rows) {
    // 仅 T 类份额属于渠道专属份额（不在两渠道汇总范围内）；其他类型不属于渠道专属，属于排除清单的已归入已排除清单
    // 固定按份额类别判定为 T 类，避免蚂蚁状态变化/手动改覆盖时把非 T 类基金误归入本表
    var items = rows.filter(function (r) { return r.fund.share === 'T' && !r.alipay.on && !r.directEligible && !EXCLUDED_SET[r.fund.code]; });
    var containers = document.querySelectorAll('.js-other-body');
    if (!items.length) {
      Array.prototype.forEach.call(containers, function (tb) { tb.innerHTML = '<tr><td colspan="5" class="empty">无</td></tr>'; });
      return;
    }
    var html = '';
    var prevCo = null;
    items.forEach(function (r) {
      var f = r.fund;
      html += '<tr class="row-muted">' +
        companyCell(f, prevCo) +
        '<td class="mono">' + esc(f.code) + '</td>' +
        '<td>' + nameCell(f) + '</td>' +
        '<td class="note-cell">' + esc(r.note || '') + '</td>' +
        '<td class="nowrap">' + editBtn(f.code) + '</td>' +
        '</tr>';
      prevCo = f.company;
    });
    Array.prototype.forEach.call(containers, function (tb) { tb.innerHTML = html; });
  }

  function renderExcluded() {
    var containers = document.querySelectorAll('.js-excluded-wrap');
    var html = '';
    var titles = { usd: '美元现汇/现钞份额', etf: '场内ETF', other: '非纳斯达克100 / 主动基金', link: 'ETF联接基金（直销）' };
    EXCLUDED.forEach(function (g) {
      var itemsHtml = g.items.map(function (it) {
        return '<span class="excl-item mono"><a href="https://fund.eastmoney.com/' + esc(it.code) + '.html" target="_blank" rel="noopener">' + esc(it.code) + '</a> ' + esc(it.name) + '</span>';
      }).join('');
      html += '<div class="excl-group"><h4>' + esc(titles[g.group] || g.group) + ' <span class="muted">（' + esc(g.reason) + '）</span></h4><div class="excl-items">' + itemsHtml + '</div></div>';
    });
    Array.prototype.forEach.call(containers, function (el) { el.innerHTML = html; });
  }

  function renderMeta() {
    $('meta-t8-time').textContent = state.t8fetchedAt ? fmtTime(state.t8fetchedAt) : '—';
    $('meta-ant-time').textContent = state.antFetchedAt ? fmtTime(state.antFetchedAt) : '—';
    $('help-snap').textContent = SNAPSHOT_DATE;
    var errBox = $('err-box');
    var errs = [];
    if (state.t8Error) errs.push('限额/申购状态：' + state.t8Error);
    if (state.antError) errs.push('蚂蚁代销状态：' + state.antError + '（使用内置快照/上次缓存）');
    if (errs.length) {
      errBox.innerHTML = errs.map(function (e) { return '<div>' + esc(e) + '</div>'; }).join('');
      errBox.style.display = 'block';
    } else {
      errBox.style.display = 'none';
    }
    var b = $('btn-refresh');
    b.disabled = state.loading;
    b.textContent = state.loading ? '刷新中…' : '刷新数据';
    var p = $('ant-progress');
    p.style.display = state.antLoading ? 'block' : 'none';
    updateNormalBtn();
  }

  function renderAll() {
    var rows = buildRows();
    renderSummary(rows);
    renderAlipayTable(rows);
    renderDirectTable(rows);
    renderOtherTable(rows);
    renderExcluded();
    renderMeta();
    bindEditButtons();
  }

  // ---------------- Tab 切换 ----------------
  function activateTab(name) {
    state.activeTab = name;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.remove('active');
      if (b.getAttribute('data-tab') === name) b.classList.add('active');
    });
    Array.prototype.forEach.call(document.querySelectorAll('.tab-panel'), function (p) {
      p.classList.remove('active');
      if (p.id === 'tab-panel-' + name) p.classList.add('active');
    });
  }
  function bindTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { activateTab(b.getAttribute('data-tab')); });
    });
  }

  // ---------------- 编辑弹窗 ----------------
  function bindEditButtons() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-edit]'), function (btn) {
      btn.onclick = function () { openEditor(btn.getAttribute('data-edit')); };
    });
  }

  function openEditor(code) {
    var f = null;
    for (var i = 0; i < FUNDS.length; i++) if (FUNDS[i].code === code) { f = FUNDS[i]; break; }
    if (!f) return;
    var ov = state.overrides[code] || {};
    var qv = function (v) {
      if (v == null || v === undefined) return '';
      if (v === Infinity) return '不限';
      return String(v);
    };
    $('edit-title').textContent = f.name + '（' + code + '）';
    $('edit-alipay-on').value = ov.alipayOn == null ? 'auto' : (ov.alipayOn ? 'yes' : 'no');
    $('edit-alipay-quota').value = qv(ov.alipayQuota);
    $('edit-direct-on').value = ov.directOn == null ? 'auto' : (ov.directOn ? 'yes' : 'no');
    $('edit-direct-quota').value = qv(ov.directQuota);
    $('edit-note').value = ov.note || f.note || '';
    $('edit-current').innerHTML =
      '<div>支付宝代销（快照）：' + (f.alipay ? esc(f.alipayStatus || '是') : '否') + '</div>' +
      '<div>直销覆盖（默认）：' + (f.direct ? '是' : '否') + (f.kind === 'link' ? '（ETF联接，直销页已除外）' : '') +
      (f.directQuota != null ? ' · 修正额度 ' + fmtYuan(f.directQuota) + '/日' : '') + '</div>' +
      (f.alipayQuota != null ? '<div>支付宝修正额度：' + fmtYuan(f.alipayQuota) + '/日' + (f.quotaNote ? ' · ' + esc(f.quotaNote) : '') + '</div>' : '') +
      (f.fee != null ? '<div>运作综合费率（年化）：' + esc(f.fee) + '（' + esc(f.feeDate || '') + ' 产品资料概要）</div>' : (f.fee === null ? '<div>运作综合费率（年化）：最新概要未披露</div>' : '')) +
      '<div>说明：留空=按公告自动；0=0元；数字=元/日；"不限"=不限购。额度 0&lt;q≤1 元/日不建议申购且不计入总额。手动修正仅临时生效，点击"刷新数据"后恢复内置修正值。</div>';
    $('edit-modal').style.display = 'flex';
    state.editorCode = code;
  }

  function closeEditor() {
    $('edit-modal').style.display = 'none';
    state.editorCode = null;
  }

  function saveEditor() {
    var code = state.editorCode;
    if (!code) return;
    var ov = state.overrides[code] || {};
    var aOn = $('edit-alipay-on').value;
    var dOn = $('edit-direct-on').value;
    ov.alipayOn = aOn === 'auto' ? null : (aOn === 'yes');
    ov.directOn = dOn === 'auto' ? null : (dOn === 'yes');
    var aq = parseQuotaInput($('edit-alipay-quota').value);
    var dq = parseQuotaInput($('edit-direct-quota').value);
    if (aq !== undefined) ov.alipayQuota = aq;
    if (dq !== undefined) ov.directQuota = dq;
    var note = $('edit-note').value.trim();
    if (note) ov.note = note; else delete ov.note;
    if (Object.keys(ov).length) state.overrides[code] = ov; else delete state.overrides[code];
    saveJSON(LS_OVERRIDES, state.overrides);
    closeEditor();
    renderAll();
  }

  function clearEditor() {
    var code = state.editorCode;
    if (!code) return;
    delete state.overrides[code];
    saveJSON(LS_OVERRIDES, state.overrides);
    closeEditor();
    renderAll();
  }

  // ---------------- 刷新流程 ----------------
  function refreshT8Only() {
    state.loading = true;
    renderMeta();
    return loadT8()
      .then(function (datas) {
        state.t8byCode = indexDatas(datas);
        state.t8fetchedAt = Date.now();
        state.t8Error = null;
        state.loading = false;
        renderAll();
      })
      .catch(function (e) {
        state.t8Error = e.message || String(e);
        state.loading = false;
        renderAll();
      });
  }

  function refreshAnt(force) {
    var stale = !state.antFetchedAt || (Date.now() - state.antFetchedAt) > ANT_CACHE_TTL;
    if (!force && !stale) return Promise.resolve();
    state.antLoading = true;
    renderMeta();
    var codes = FUNDS.map(function (f) { return f.code; });
    return fetchAntStatus(codes, function (done, total) {
      $('ant-progress').textContent = '正在刷新蚂蚁(支付宝)销售状态… ' + done + '/' + total;
    }).then(function (results) {
      var got = 0;
      codes.forEach(function (c) {
        if (results[c]) {
          state.antCache[c] = { saleStatus: results[c].saleStatus, fetchedAt: results[c].fetchedAt };
          got++;
        }
      });
      saveJSON(LS_ANT_CACHE, state.antCache);
      if (got) {
        state.ant = results;
        state.antFetchedAt = Date.now();
        state.antError = null;
      } else {
        // 全部失败：不更新时间戳、不覆盖上次成功数据（否则会误显示“刚更新”）；沿用快照或上次缓存
        state.antError = '无法连接代理获取蚂蚁状态（fund123 仅限境内访问，公共代理常不可用）';
      }
      state.antLoading = false;
      renderAll();
    }).catch(function (e) {
      state.antError = '蚂蚁状态刷新失败：' + (e.message || e);
      state.antLoading = false;
      renderAll();
    });
  }

  function refreshAll(forceAnt) {
    // 点击刷新即恢复内置修正：清除手动修正（手动修正仅临时生效），强制重取最新数据
    state.overrides = {};
    try { localStorage.removeItem(LS_OVERRIDES); } catch (e) { }
    if (forceAnt) {
      // 手动刷新：同时清空蚂蚁状态旧缓存，确保显示最新状态（失败时回退内置快照）
      state.ant = null;
      state.antCache = {};
      state.antFetchedAt = null;
      try { localStorage.removeItem(LS_ANT_CACHE); } catch (e) { }
    }
    return refreshT8Only().then(function () { return refreshAnt(!!forceAnt); });
  }

  function setAuto(intervalMin) {
    if (state.autoTimer) { clearInterval(state.autoTimer); state.autoTimer = null; }
    if (intervalMin > 0) {
      state.autoTimer = setInterval(function () { refreshAll(false); }, intervalMin * 60 * 1000);
    }
    saveJSON(LS_SETTINGS, { autoMin: intervalMin, onlyNormal: state.onlyNormal });
  }

  // ---------------- CSV 导出 ----------------
  function exportCsv() {
    var rows = buildRows();
    var head = ['基金公司', '基金代码', '基金名称', '类型', '份额', '综合费率(年化)', '代销状态', '代销额度(元)', '直销状态', '直销额度(元)', '计入额度(元)', '说明'];
    var lines = [head.join(',')];
    function q(v) {
      var s = String(v == null ? '' : v);
      if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
      return s;
    }
    rows.forEach(function (r) {
      var f = r.fund;
      var qv = function (v) { return v == null ? '' : (v === Infinity ? '不限' : v); };
      var noteCsv = r.inc.label || '';
      if (r.shared) noteCsv = ((noteCsv && noteCsv !== '—') ? noteCsv + '；' : '') + sharedNoteText(r);
      lines.push([
        f.company, f.code, f.name,
        f.kind === 'link' ? 'ETF联接' : '指数', f.share,
        f.fee != null ? f.fee : '未披露',
        alipayChannelStatus(r),
        r.alipay.on ? qv(r.alipay.quota) : '',
        directChannelStatus(r),
        r.directEligible ? qv(r.direct.quota) : '',
        qv(r.inc.value),
        noteCsv
      ].map(q).join(','));
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    var d = new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    a.download = '纳斯达克100额度_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  // ---------------- 事件绑定与启动 ----------------
  function bindUI() {
    $('btn-refresh').addEventListener('click', function () { refreshAll(true); });
    $('btn-export').addEventListener('click', exportCsv);
    $('btn-normal-only').addEventListener('click', function () {
      state.onlyNormal = !state.onlyNormal;
      saveJSON(LS_SETTINGS, { autoMin: Number($('sel-auto').value), onlyNormal: state.onlyNormal });
      renderAll();
    });
    $('chk-hide-zero').addEventListener('change', function () {
      state.hideZeroIncluded = this.checked;
      renderAll();
    });
    $('chk-hide-link').addEventListener('change', function () {
      state.hideLink = this.checked;
      renderAll();
    });
    $('sel-auto').addEventListener('change', function () { setAuto(Number(this.value)); });
    $('btn-edit-close').addEventListener('click', closeEditor);
    $('btn-edit-save').addEventListener('click', saveEditor);
    $('btn-edit-clear').addEventListener('click', clearEditor);
    $('edit-modal').addEventListener('click', function (e) { if (e.target === this) closeEditor(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.editorCode) closeEditor();
    });
    bindTabs();
  }

  function boot() {
    bindUI();
    var settings = loadJSON(LS_SETTINGS) || {};
    if (settings.onlyNormal) state.onlyNormal = true;
    state.hideZeroIncluded = false;
    $('chk-hide-zero').checked = false;
    state.hideLink = false;
    $('chk-hide-link').checked = false;
    var autoMin = Number(settings.autoMin) || 0;
    $('sel-auto').value = String(autoMin);
    setAuto(autoMin);
    renderExcluded();
    renderMeta();
    activateTab(state.activeTab);
    refreshT8Only().then(function () { return refreshAnt(false); });
  }

  if (typeof window !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }

  // 暴露核心逻辑供测试
  window.NQ = {
    state: state, indexDatas: indexDatas, t8Quota: t8Quota,
    resolveAlipay: resolveAlipay, resolveDirect: resolveDirect, included: included,
    buildRows: buildRows, sumQuotas: sumQuotas, parseQuotaInput: parseQuotaInput,
    renderAll: renderAll, quotaCellHtml: quotaCellHtml, statusCellHtml: statusCellHtml,
    activateTab: activateTab, isLowQuota: isLowQuota, fmtTotal: fmtTotal, fmtTabTotal: fmtTabTotal,
    isNormalAlipay: isNormalAlipay, isNormalDirect: isNormalDirect, updateNormalBtn: updateNormalBtn,
    alipayChannelStatus: alipayChannelStatus, directChannelStatus: directChannelStatus, statusFromQuota: statusFromQuota,
    fmtAmount: fmtAmount, feeBadge: feeBadge, sumAlipayQuotas: sumAlipayQuotas, sharedNoteText: sharedNoteText,
    refreshAll: refreshAll
  };
})();
