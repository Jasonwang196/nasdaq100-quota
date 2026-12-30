#!/usr/bin/env node
/* =============================================================================
 * 纳斯达克100基金每日额度查询 —— 数据自动更新脚本
 *
 * 由 GitHub Actions 每天定时运行（也可本地手动运行 / 页面 Actions 里 Run workflow）：
 *   1) 综合费率：逐只读取最新《基金产品资料概要》，提取「基金运作综合费率（年化）」
 *      → 自动更新 data.js 的 fee / feeDate（含份额匹配，如万家 A/C/T 合并概要）。
 *   2) 蚂蚁代销状态快照：尝试 fund123.cn → 自动更新 alipay / alipayStatus / snapshotDate。
 *      （fund123 仅中国境内可访问；GitHub Actions 在海外，失败会自动跳过，不影响其它更新）
 *   3) 名单：从天天基金 t8 全量列表中发现新的「纳斯达克100」候选基金
 *      → 自动加入已排除清单的「待核实候选」组（不计入汇总），并开 issue 提醒人工确认。
 *   4) 修正值：自动清理已过时的代销修正（仅当 t8 已给出有效正限额；t8 暂停不自动清理，防节假日误删）；
 *      发现新公告（申购限额/暂停/恢复等）或 t8 数据相对内置修正发生变化 → 开 issue 提醒核对。
 *
 * 用法：
 *   node scripts/auto-update.mjs            # 正常：更新 data.js 与状态文件
 *   node scripts/auto-update.mjs --dry-run  # 只打印将发生的变化，不写文件
 *   node scripts/auto-update.mjs --fees-only
 * 需要环境变量（GitHub Actions 自带）：GITHUB_TOKEN、GITHUB_REPOSITORY（用于开 issue）
 * ============================================================================= */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'data.js');
const STATE_FILE = path.join(ROOT, 'scripts', 'auto-update-state.json');
const DRY = process.argv.includes('--dry-run');
const FEES_ONLY = process.argv.includes('--fees-only');
const TODAY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 北京时间日期

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Referer': 'https://fund.eastmoney.com/'
};
const F123 = 'https://www.fund123.cn/matiaria?fundCode=';
const PROXIES = ['https://api.allorigins.win/raw?url=', 'https://api.codetabs.com/v1/proxy?quest='];
const NOTICE_HOSTS = ['np-cnotice-stock.eastmoney.com', 'np-cnotice-fund.eastmoney.com'];

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- HTTP 工具 ---------------- */
async function getText(url, { tries = 3, timeout = 20000, headers = UA } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { lastErr = e; if (i < tries - 1) await sleep(700 + i * 500); }
  }
  throw lastErr;
}
async function getJson(url, opts) { return JSON.parse(await getText(url, opts)); }

/* ---------------- 读 data.js ---------------- */
const src0 = fs.readFileSync(DATA_FILE, 'utf8');
function loadData(src) {
  const sb = { window: {} };
  vm.createContext(sb);
  vm.runInContext(src, sb);
  return sb.window.NQDATA;
}
const data0 = loadData(src0);
const FUNDS = data0.funds;
const EXCLUDED = data0.excluded;

/* ---------------- 状态文件 ---------------- */
let state = {};
try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { }
state.limitAnn = state.limitAnn || {};   // code -> 已见过的“申购限额相关”最新公告 ID
state.t8 = state.t8 || {};               // code -> 上次的 t8 状态（仅修正值基金）
state.reported = state.reported || {};   // 已创建 issue 的指纹
state.candidates = state.candidates || {}; // 已发现的候选 code -> name（无论是否已处理）

/* ---------------- 数据修改（按行手术式改 data.js，保留注释格式） ---------------- */
const srcText = src0;
const lines = srcText.split(/\r?\n/);
function fundLineIndex(code) {
  const pat = "{ code: '" + code + "',";
  for (let i = 0; i < lines.length; i++) if (lines[i].includes(pat) && lines[i].trim().startsWith('{ code:')) return i;
  return -1;
}
function escStr(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }
function setProp(line, key, lit) {
  const re = new RegExp('(\\b' + key + ': )(\'[^\']*\'|[^,}]+)');
  if (re.test(line)) return line.replace(re, (m, p1) => p1 + lit);
  if (lit === null) return line;
  if (key === 'feeDate' && /\bfee: [^,]+,/.test(line)) return line.replace(/(\bfee: [^,]+,)/, '$1 feeDate: ' + lit + ',');
  return line.replace(/(\{ code: '[^']+',)/, '$1 ' + key + ': ' + lit + ',');
}
function removeProps(line, keys) {
  for (const key of keys) {
    const re = new RegExp('\\s*' + key + ': (?:\'[^\']*\'|[^,}]+?)(?:,|(?=\\s*}))');
    line = line.replace(re, '');
  }
  return line.replace(/,\s*,/g, ',').replace(/,\s*}/g, ' }').replace(/\s{2,}/g, ' ');
}
const changes = [];          // 所有数据改动描述
const autoApplied = [];      // 自动应用的改动（用于 issue 摘要）
const reportItems = [];      // 需要人工确认的报告项 { key, section, text }
const newLimitAnns = [];      // 4c 新发现的相关公告（供 4d 自动改数尝试）

/* =============================================================================
 * 1) 综合费率（最新产品资料概要 → 基金运作综合费率（年化））
 * ============================================================================= */
const cleanHtml = (s) => String(s || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function classScore(title, share) {
  const t = String(title || '').replace(/QDII/gi, '');
  if (share === 'LOF') return /LOF/i.test(t) ? 1 : 0;
  const x = share.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp('(?:^|[^A-Za-z])' + x + '(?:类|人民币|份额|[（(]|[)）]|\\s*$)').test(t)) return 1;
  if (new RegExp('人民币\\s*' + x).test(t)) return 1;
  if (new RegExp('LOF\\)\\s*' + x).test(t)) return 1;
  return 0;
}
function hasAnyClassMarker(title) {
  const t = String(title || '').replace(/QDII/gi, '').replace(/LOF/gi, '');
  return /(?:[A-Z]类|[A-Z]人民币|人民币[A-Z]|[A-Z][（(]|份额)/.test(t);
}
/* 从公告列表中挑出“属于该份额的最新《基金产品资料概要》” */
function pickSummary(list, fund) {
  const cands = (list || []).filter((a) =>
    /产品资料概要/.test(a.TITLE || '') && !/提示性公告/.test(a.TITLE || '') &&
    !/美元|现汇|现钞/.test(a.TITLE || ''));
  if (!cands.length) return null;
  const scored = cands.map((a) => ({ a, s: classScore(a.TITLE, fund.share) }));
  if (scored.some((x) => x.s > 0)) {
    const best = scored.filter((x) => x.s > 0).sort((x, y) => String(y.a.PUBLISHDATEDesc).localeCompare(String(x.a.PUBLISHDATEDesc)))[0];
    return best.a;
  }
  // 没有类别字母的合并概要（如万家 A/C/T 共用一份、国泰单一份额）：仅当标题不含任何份额标记时接受最新
  const noClass = scored.filter((x) => !hasAnyClassMarker(x.a.TITLE));
  if (noClass.length) return noClass.sort((x, y) => String(y.a.PUBLISHDATEDesc).localeCompare(String(x.a.PUBLISHDATEDesc)))[0].a;
  return null;
}
/* 综合费率原文多处出现时（万家 A/C/T 合并概要）：取“费率前最近一个份额字母”等于本基金份额的那处 */
function nearestShareBefore(before) {
  const t = String(before || '').replace(/QDII/gi, '').trimEnd();
  const m = t.match(/(?:^|[^A-Za-z])([A-Z])\s*$/);
  return m ? m[1] : null;
}
function extractFee(text, share) {
  const occ = [];
  let m; const re = /基金\s*运作\s*综合\s*费率/g;
  while ((m = re.exec(text))) occ.push(m.index);
  if (!occ.length) {
    const re2 = /综合\s*费率/g;
    while ((m = re2.exec(text))) occ.push(m.index);
  }
  const vals = [];
  for (const i of occ) {
    const mm = text.slice(i, i + 160).match(/(\d+(?:\.\d+)?)\s*%/);
    if (mm) vals.push({ value: mm[1], before: text.slice(Math.max(0, i - 120), i) });
  }
  if (!vals.length) return null;
  // 同一份文件里重复出现（如同文重复/多次援引）且数值一致 → 直接采用
  const uniq = [...new Set(vals.map((v) => v.value))];
  if (uniq.length === 1) return uniq[0];
  if (vals.length === 1) return vals[0].value;
  const hits = vals.filter((v) => nearestShareBefore(v.before) === share);
  const hv = [...new Set(hits.map((h) => h.value))];
  if (hv.length === 1) return hv[0];
  return null;
}

async function fetchNoticeText(id) {
  let all = '';
  for (let p = 1; p <= 5; p++) {
    let c = null;
    for (let round = 0; round < 2 && c == null; round++) {
      for (const host of NOTICE_HOSTS) {
        try {
          const j = await getJson(`https://${host}/api/content/ann?art_code=${id}&client_source=web&page_index=${p}`, { tries: 1, timeout: 15000 });
          const cc = j && j.data && j.data.notice_content;
          if (cc) { c = cc; break; }
        } catch (e) { /* 换下一个域名 */ }
        await sleep(250);
      }
      if (c == null) await sleep(800);
    }
    if (c == null) break;
    if (all.includes(c)) break;                 // 后续页重复上一页 → 结束
    all += c;
    // 必须翻到“综合费率…数字%”完整出现才停（有时字样在第1页末尾、数值在第2页，如 539001）
    if (/综合\s*费率[^%]{0,80}\d+(?:\.\d+)?\s*%/.test(cleanHtml(all))) break;
    await sleep(200);
  }
  return cleanHtml(all);
}

/* PDF 兜底通道：公告正文接口被限流时，从 pdf.dfcfw.com 下载公告 PDF，用 pdftotext 转文本
 * （GitHub Actions ubuntu runner 一般自带 poppler-utils；本机若没有该命令则自动跳过） */
let _pdfTool = null;
function pdfToolAvailable() {
  if (_pdfTool !== null) return _pdfTool;
  try { _pdfTool = spawnSync('pdftotext', ['-v'], { timeout: 5000 }).status === 0; } catch (e) { _pdfTool = false; }
  return _pdfTool;
}
async function fetchNoticeTextFromPdf(id) {
  if (!pdfToolAvailable()) return '';
  const tmp = path.join(os.tmpdir(), 'nq-ann-' + id + '.pdf');
  try {
    const r = await fetch('https://pdf.dfcfw.com/pdf/H2_' + id + '_1.pdf', { headers: UA, signal: AbortSignal.timeout(30000) });
    if (!r.ok) return '';
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    const rr = spawnSync('pdftotext', ['-layout', tmp, '-'], { encoding: 'utf8', timeout: 40000, maxBuffer: 32 * 1024 * 1024 });
    if (rr.status !== 0) return '';
    return cleanHtml(rr.stdout);
  } catch (e) { return ''; }
  finally { try { fs.unlinkSync(tmp); } catch (e) { } }
}

const jjggCache = new Map();
async function getAnnouncements(code) {
  if (jjggCache.has(code)) return jjggCache.get(code);
  let list = [];
  try {
    const j = await getJson(`https://api.fund.eastmoney.com/f10/JJGG?fundcode=${code}&pageIndex=1&pageSize=100&type=0`, { tries: 5, timeout: 20000 });
    list = j.Data || [];
  } catch (e) { log('  [公告列表失败]', code, String(e).slice(0, 100)); }
  if (list.length) jjggCache.set(code, list);   // 失败不缓存，便于重试
  return list;
}

async function updateFees() {
  log('== 1) 综合费率自动更新 ==');
  let checked = 0, updated = 0, unchanged = 0, noFee = 0, failed = 0;
  for (const f of FUNDS) {
    const idx = fundLineIndex(f.code);
    if (idx < 0) continue;
    let done = false, lastErr = '';
    for (let attempt = 1; attempt <= 3 && !done; attempt++) {
      try {
        const list = await getAnnouncements(f.code);
        if (!list.length) { lastErr = '公告列表获取失败'; if (attempt < 3) await sleep(1500); continue; }
        const cand = pickSummary(list, f);
        if (!cand) { lastErr = '无概要候选'; if (attempt < 3) await sleep(1200); continue; }
        let text = await fetchNoticeText(cand.ID);
        if (!/综合费率/.test(text)) {
          const pdfText = await fetchNoticeTextFromPdf(cand.ID);
          if (/综合费率/.test(pdfText)) { text = pdfText; log('  （正文接口受限，改用 PDF 文本）', f.code); }
        }
        const val = extractFee(text, f.share);
        const rate = val ? Number(val).toFixed(2) + '%' : null;
        checked++;
        if (!rate) {
          // 未披露（如华安T/博时T/华泰柏瑞T）或提取失败：保持原值，不覆盖已有正确值
          if (f.fee != null) log('  [未提取到费率，保留原值]', f.code, f.fee, '|', cand.TITLE.slice(0, 60));
          else noFee++;
          done = true; break;
        }
        if (f.fee !== rate || f.feeDate !== cand.PUBLISHDATEDesc) {
          let line = lines[idx];
          line = setProp(line, 'fee', "'" + rate + "'");
          line = setProp(line, 'feeDate', "'" + cand.PUBLISHDATEDesc + "'");
          line = removeProps(line, ['feeNote']);
          lines[idx] = line;
          const oldDesc = f.fee == null ? 'null' : f.fee + '（' + (f.feeDate || '') + '）';
          changes.push('fee ' + f.code + ': ' + oldDesc + ' → ' + rate + '（' + cand.PUBLISHDATEDesc + '）');
          autoApplied.push('综合费率 ' + f.code + ' ' + f.name + '：' + (oldDesc === 'null' ? '未披露' : oldDesc) + ' → ' + rate + '（' + cand.PUBLISHDATEDesc + ' 概要）');
          updated++;
        } else unchanged++;
        done = true;
      } catch (e) {
        lastErr = String(e).slice(0, 120);
        if (attempt < 3) await sleep(1500);
      }
    }
    if (!done) { failed++; log('  [费率检查失败]', f.code, lastErr); }
    await sleep(250);
  }
  log('  检查 ' + checked + ' 只，更新 ' + updated + ' 只，一致 ' + unchanged + ' 只，未披露 ' + noFee + ' 只，失败 ' + failed + ' 只');
}

/* =============================================================================
 * 2) 蚂蚁代销状态快照（fund123.cn）—— 能连上就同步，连不上自动跳过
 * ============================================================================= */
async function fund123Probe() {
  // 直连
  try {
    const h = await getText(F123 + FUNDS[0].code, { tries: 1, timeout: 9000 });
    if (/"saleStatus":"/.test(h)) return { mode: 'direct' };
  } catch (e) { }
  // 公共代理兜底（GitHub 海外 runner 可能可用）
  for (const p of PROXIES) {
    try {
      const h = await getText(p + encodeURIComponent(F123 + FUNDS[0].code), { tries: 1, timeout: 15000 });
      if (/"saleStatus":"/.test(h)) return { mode: 'proxy', proxy: p };
    } catch (e) { }
  }
  return null;
}
async function fetchAntStatus(code, probe) {
  const url = F123 + code;
  try {
    const h = probe.mode === 'direct' ? await getText(url, { tries: 1, timeout: 9000 }) : await getText(probe.proxy + encodeURIComponent(url), { tries: 1, timeout: 15000 });
    const m = h.match(/"saleStatus":"([^"]*)"/);
    return m ? m[1] : null;
  } catch (e) { return null; }
}
function applyAntStatus(code, status) {
  if (!['正常申购', '暂停销售', '不可售'].includes(status)) return false;
  const idx = fundLineIndex(code);
  const f = FUNDS.find((x) => x.code === code);
  if (idx < 0 || !f) return false;
  const newAlipay = status !== '不可售';
  if (f.alipay === newAlipay && f.alipayStatus === status) return false;
  let line = lines[idx];
  line = setProp(line, 'alipay', String(newAlipay));
  line = setProp(line, 'alipayStatus', "'" + status + "'");
  lines[idx] = line;
  changes.push('alipay ' + code + ': ' + f.alipay + '/' + f.alipayStatus + ' → ' + newAlipay + '/' + status);
  autoApplied.push('蚂蚁代销状态 ' + code + ' ' + f.name + '：' + f.alipayStatus + ' → ' + status + (newAlipay !== f.alipay ? '（代销名单同步：' + (newAlipay ? '纳入' : '移出') + '）' : ''));
  f.alipay = newAlipay; f.alipayStatus = status;
  return true;
}
async function syncAntStatus() {
  log('== 2) 蚂蚁代销状态同步（fund123.cn） ==');
  const probe = await fund123Probe();
  if (!probe) { log('  fund123 不可达（GitHub 海外 runner 常见）→ 跳过，页面继续使用内置快照'); return false; }
  log('  可达性探测通过：' + probe.mode + (probe.proxy ? ' ' + probe.proxy : ''));
  let ok = 0, changed = 0, fail = 0;
  for (const f of FUNDS) {
    const st = await fetchAntStatus(f.code, probe);
    if (st == null) { fail++; }
    else { ok++; if (applyAntStatus(f.code, st)) changed++; }
    await sleep(120);
  }
  log('  成功 ' + ok + ' 只，状态变更 ' + changed + ' 只，失败 ' + fail + ' 只');
  return ok > 0;
}

/* =============================================================================
 * 3) 名单：从 t8 全量列表发现新的纳指100候选基金 → 加入“待核实候选”排除组
 * ============================================================================= */
const NAZ_KW = /纳斯达克\s*100|纳指\s*100|NASDAQ\s*[-]?\s*100|纳斯达克１００/i;
async function loadT8() {
  log('== 3) 拉取天天基金 t8 全量列表 ==');
  try {
    const url = 'https://fund.eastmoney.com/Data/Fund_JJJZ_Data.aspx?t=8&page=1,50000&js=nqT8auto&sort=fcode,asc&_=' + Date.now();
    const txt = await getText(url, { tries: 2, timeout: 90000 });
    const ctx = {};
    vm.runInNewContext(txt, ctx, { timeout: 10000 });
    const datas = ctx.nqT8auto && ctx.nqT8auto.datas;
    if (!Array.isArray(datas)) throw new Error('datas 为空');
    log('  t8 共 ' + datas.length + ' 行');
    return datas;
  } catch (e) { log('  t8 拉取失败：' + String(e).slice(0, 140)); return null; }
}
function t8QuotaValue(row) {
  if (!row) return null;
  const st = row[5] || '';
  if (st === '开放申购') return Infinity;
  if (st === '限大额') { const v = parseFloat(row[9]); return (isFinite(v) && !isNaN(v) && v > 0) ? v : null; }
  if (st === '暂停申购' || st === '封闭期') return 0;
  return null;
}
function addExcludedCandidate(code, name) {
  const item = "{ code: '" + escStr(code) + "', name: '" + escStr(name) + "' }";
  if (lines.some((l) => l.includes('group: \'待核实候选\''))) {
    const gi = lines.findIndex((l) => l.includes("group: '待核实候选'"));
    for (let j = gi; j < lines.length; j++) {
      if (lines[j].trim() === '] }' || lines[j].trim() === '] },') {
        lines.splice(j, 0, '      ' + item + ',');
        return true;
      }
    }
    return false;
  }
  // 在 excluded 数组末尾追加新组
  let lastClose = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === '] }') { lastClose = i; break; }
  }
  if (lastClose < 0) return false;
  lines[lastClose] = lines[lastClose].replace(/\s*$/, '') + ',';
  lines.splice(lastClose + 1, 0,
    "    { group: '待核实候选', reason: '自动发现的新候选基金，待人工核实后决定是否纳入（暂不计入汇总）', items: [",
    '      ' + item,
    '    ] }');
  return true;
}
function checkCandidates(t8) {
  if (!t8) return;
  const have = new Set([...FUNDS.map((f) => f.code), ...EXCLUDED.flatMap((g) => g.items.map((i) => i.code))]);
  const found = t8.filter((r) => NAZ_KW.test(r[1] || '') && !have.has(r[0]));
  if (!found.length) { log('  无新候选基金（名称含纳指100 的 ' + t8.filter((r) => NAZ_KW.test(r[1] || '')).length + ' 只均已在名单/排除清单）'); return; }
  for (const r of found) {
    const code = r[0], name = r[1];
    if (state.candidates[code]) {
      if (!state.reported['cand:' + code]) {
        reportItems.push({ key: 'cand:' + code, section: 'candidates', text: '候选基金 **' + name + '（' + code + '）**（此前已发现过，仍未处理）' });
      }
      continue;
    }
    if (addExcludedCandidate(code, name)) {
      state.candidates[code] = name;
      changes.push('新候选基金 ' + code + ' ' + name + ' → 已加入「待核实候选」排除清单');
      autoApplied.push('发现新候选基金 ' + code + ' ' + name + '：已加入已排除清单 →「待核实候选」组（未计入汇总），请人工确认是否纳入');
      reportItems.push({ key: 'cand:' + code, section: 'candidates', text: '候选基金 **' + name + '（' + code + '）**：已自动加入「自动排除清单 → 待核实候选」组（未计入汇总），请确认是否纳入主名单（份额/类别/代销/直销）。t8 状态：' + (r[5] || '?') + ' / 限额 ' + (r[9] || '—') });
      log('  发现新候选：' + code + ' ' + name + ' → 已加入待核实候选');
    }
  }
}

/* =============================================================================
 * 4) 修正值：自动清理过期代销修正 + 新公告 / t8 变化监测
 * ============================================================================= */
const LIMIT_KW = /(暂停|恢复|限制|调整|放开|取消|变更|修改|新增).{0,12}(申购|大额|额度|限购)|申购.{0,8}(限额|限制|暂停|恢复)|大额申购|申购上限|限购|日累计|金额限制|限制金额|限额调整/;
function fundAnnUrl(code, id) { return 'https://data.eastmoney.com/notices/detail/' + code + '/' + id + '.html'; }
function checkCorrections(t8) {
  log('== 4) 修正值检查 ==');
  if (!t8) { log('  t8 不可用，跳过修正值检查'); return; }
  const t8map = new Map(t8.map((r) => [r[0], r]));

  // 4a) 自动清理已过时的“代销额度”内置修正（仅当 t8 已给出明确正限额；暂停不自动清理，避免节假日临时暂停误删仍有效的公告修正）
  for (const f of FUNDS) {
    if (f.alipayQuota == null) continue;
    const row = t8map.get(f.code);
    const q = t8QuotaValue(row);
    const idx = fundLineIndex(f.code);
    if (idx < 0) continue;
    let remove = false, why = '';
    if (q != null && q > 0) { remove = true; why = 't8 已给出有效限额 ' + (q === Infinity ? '不限' : q + ' 元/日'); }
    // 2026-12-26：不再因 t8 显示“暂停申购”自动删除代销修正——QDII 基金在境外节假日会临时暂停
    // （如 12-25 圣诞），节后常回到“限大额 + 限额字段 0”；此前据此清理把仍有效的 022525 天弘D 100 元修正误删。
    // 暂停期间 resolveAlipay 会按 t8 暂停把额度算 0，保留修正不会造成错误显示。
    if (q === 0 && f.alipayQuotaOnHalt !== true) {
      log('  [保留代销修正] ' + f.code + ' t8 显示暂停申购 → 不自动清理（等待恢复/公告确认）');
    }
    if (remove) {
      let line = lines[idx];
      line = removeProps(line, ['alipayQuota', 'alipayQuotaOnHalt', 'quotaNote', 'alipaySgzt']);
      lines[idx] = line;
      changes.push('清理过时代销修正 ' + f.code + '：' + why);
      autoApplied.push('已清理过时代销修正 ' + f.code + ' ' + f.name + '（' + why + '），页面将直接采用实时 t8 数据');
      reportItems.push({ key: 'clean:' + f.code + ':' + why, section: 'applied', text: '**' + f.code + ' ' + f.name + '**：原内置代销修正 ' + f.alipayQuota + ' 元/日 已过时（' + why + '），已自动移除修正、改用实时 t8 数据，请核对。' });
      f.alipayQuota = null;
    }
  }

  // 4b) t8 相对上次的运行是否变化（仅修正值基金）
  const corrected = FUNDS.filter((f) => f.alipayQuota != null || f.directQuota != null);
  for (const f of corrected) {
    const row = t8map.get(f.code);
    const sig = row ? (row[5] || '') + '|' + (row[9] || '') : 'NO_T8';
    const prev = state.t8[f.code];
    if (prev == null) { state.t8[f.code] = sig; continue; }
    if (prev !== sig && state.t8Snoozed?.[f.code] !== sig) {
      const what = f.directQuota != null ? '直销修正 ' + f.directQuota + ' 元/日' : '代销修正 ' + f.alipayQuota + ' 元/日';
      reportItems.push({ key: 't8:' + f.code + ':' + sig, section: 't8', text: '**' + f.code + ' ' + f.name + '**：t8 数据由 `' + prev + '` 变为 `' + sig + '`（限大额/限额字段），当前内置' + what + '。请核对公告/修正是否仍适用。' });
      state.t8[f.code] = sig;
    }
  }

  // 4c) 新公告（与申购限额/暂停/恢复相关）→ 提醒核对
  let newAnn = 0;
  for (const f of FUNDS) {
    const list = jjggCache.get(f.code) || [];
    const rel = list.filter((a) => LIMIT_KW.test(a.TITLE || '') && a.ID);
    if (!rel.length) continue;
    const newest = rel.slice().sort((a, b) => String(b.PUBLISHDATEDesc).localeCompare(String(a.PUBLISHDATEDesc)))[0];
    const old = state.limitAnn[f.code];
    if (!old) { state.limitAnn[f.code] = newest.ID; continue; }  // 首次基线
    if (newest.ID !== old) {
      newAnn++;
      state.limitAnn[f.code] = newest.ID;
      const item = { key: 'ann:' + f.code + ':' + newest.ID, section: 'ann', text: '**' + f.code + ' ' + f.name + '**：[' + newest.TITLE + '](' + fundAnnUrl(f.code, newest.ID) + ')（' + (newest.PUBLISHDATEDESC || newest.PUBLISHDATEDesc) + '）' };
      reportItems.push(item);
      newLimitAnns.push({ code: f.code, id: newest.ID, title: newest.TITLE || '', date: newest.PUBLISHDATEDESC || newest.PUBLISHDATEDesc || '', item: item });
    }
  }
  log('  修正值基金 ' + corrected.length + ' 只已检查；新增相关公告 ' + newAnn + ' 条');
}

/* =============================================================================
 * 4d) 新公告 → 修正值自动改数（高置信才写；不确定仍交 4c 的 issue 人工核对）
 * -----------------------------------------------------------------------------
 * 只处理“已有内置修正(alipayQuota / directQuota)的基金”的新限额公告：
 *   - 排除节假日/境外主要投资场所等临时暂停公告（不改额度）；
 *   - 从“调整后限额 / 调整为 / 不得超过 / 高于…元 / 单笔…元以上”等句式中抽金额；
 *   - 用份额（D 类 / 基金代码）与渠道（直销 / 代销）过滤，过滤后候选金额必须唯一；
 *   - 写回 alipayQuota 或 directQuota 及备注；记录 changes / autoApplied，并保留 issue 供核对。
 * 任何一步不确定 → 不改数，保留 4c 的 issue 交人工。
 * ============================================================================= */
const ANN_TEMP_KW = /境外主要投资场所|境外主要投资市场|港股通|非交易日|节假日|圣诞节|元旦|春节|清明节|劳动节|端午节|中秋节|国庆节/;

function normalizeAnnText(t) {
  return String(t || '')
    .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
    .replace(/(\d)\s+(?=\d)/g, '$1')
    .replace(/(\d)\s+(?=元)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/* 从公告正文抽“本基金份额、本渠道”的限额（返回 { ok:true, amount } 或 { ok:false, why }） */
function extractQuotaFromAnnouncement(text, fund, channel) {
  const t = normalizeAnnText(text);
  if (!t || t.length < 40) return { ok: false, why: '公告正文为空/过短' };
  if (ANN_TEMP_KW.test(t)) return { ok: false, why: '节假日/临时暂停类公告，不改额度' };
  const sents = t.split(/[。\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
  const pats = [
    /(?:调整后(?:的)?(?:限额|限制金额|申购限额|限制申购金额)?|调整为|调整至|调整到)[^。]{0,18}?(\d+(?:\.\d+)?)\s*元/g,
    /(?:该基金份额的)?(?:限制金额|限制申购金额|申购限额|限额|限购金额)\s*(?:为|是|[:：])?\s*(\d+(?:\.\d+)?)\s*元/g,
    /(?:不得超过|不超过|不得高于|不高于|上限为|限额为)\s*(\d+(?:\.\d+)?)\s*元/g,
    /(?:单日|每日|单笔)[^。]{0,40}?(?:高于|超过|上限|限额)[^。]{0,12}?(\d+(?:\.\d+)?)\s*元/g,
    /(\d+(?:\.\d+)?)\s*元\s*以上/g,
  ];
  const cands = [];
  for (let si = 0; si < sents.length; si++) {
    const s = sents[si];
    if (!/(限额|限制|申购|定投|大额|累计|单笔|高于|超过|不得超过|不超过)/.test(s)) continue;
    for (const re of pats) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) cands.push({ amt: m[1], si: si, s: s });
    }
  }
  // 去重（同一句同一金额）
  const uniq = [];
  for (const c of cands) if (!uniq.some(function (x) { return x.amt === c.amt && x.si === c.si; })) uniq.push(c);
  if (!uniq.length) return { ok: false, why: '正文未解析到明确限额金额' };

  // 份额标记/代码：判断候选句是否在说本基金
  const shareRe = fund.share && fund.share.length === 1
    ? new RegExp('(?:^|[^A-Za-z])' + fund.share + '\\s*(?:类|人民币|份额|[)）])')
    : new RegExp(String(fund.share || ''), 'i');
  const codeRe = new RegExp(fund.code);
  const isHit = function (c) { return shareRe.test(c.s) || codeRe.test(c.s); };

  // ① 渠道＋份额：先筛“同时属于本渠道且提到本份额/代码”的候选；渠道子集里没提本份额时回退全部候选
  let use = uniq;
  if (channel === 'direct') {
    const d = uniq.filter(function (c) { return /直销/.test(c.s); });
    if (d.length) use = d;
  } else {
    const ag = uniq.filter(function (c) { return /代销/.test(c.s); });
    if (ag.length) use = ag;
    else { const ng = uniq.filter(function (c) { return !/直销/.test(c.s); }); if (ng.length) use = ng; }
  }
  let hit = use.filter(isHit);
  if (!hit.length) hit = uniq.filter(isHit);
  if (hit.length) use = hit;
  const amounts = [];
  for (const c of use) if (amounts.indexOf(c.amt) < 0) amounts.push(c.amt);
  if (amounts.length === 1) {
    const v = Number(amounts[0]);
    if (!isFinite(v) || v <= 0) return { ok: false, why: '解析金额无效：' + amounts[0] };
    return { ok: true, amount: v };
  }

  // ② 份额子句级：同一公告多个份额金额不同时（如“A/C/T 类 2 元，I 类 40 元”），
  //    用“含本份额标记的子句”单独取金额；唯一才采用，否则交人工。
  if (fund.share && fund.share.length === 1) {
    const markRe = new RegExp('(?:^|[^A-Za-z])' + fund.share + '\\s*(?:类|份额)');
    const clauses = t.split(/[，,。；;\n]/).map(function (x) { return x.trim(); }).filter(Boolean);
    const sv = [];
    for (const c of clauses) {
      if (!markRe.test(c)) continue;
      for (const re of pats) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(c))) if (sv.indexOf(m[1]) < 0) sv.push(m[1]);
      }
    }
    if (sv.length === 1) {
      const v = Number(sv[0]);
      if (isFinite(v) && v > 0) return { ok: true, amount: v };
    }
  }

  return { ok: false, why: '候选金额不唯一：' + amounts.join(' / ') };
}

/* 更新备注中的金额（旧备注里是旧数字），并追加公告日期 */
function autoUpdateQuotaNote(oldNote, oldAmount, newAmount, date, kind) {
  let n = String(oldNote || '');
  if (n) n = n.replace(new RegExp(String(oldAmount) + '(?=\\s*元)'), String(newAmount));
  n = n.replace(/（\d{4}-\d{2}-\d{2}）\s*$/, '');   // 去掉旧的纯日期括号，避免新旧日期并列
  if (!n) n = (kind === 'direct' ? '直销公告 ' : '公告限购 ') + newAmount + '元/日';
  if (n.indexOf(String(newAmount)) < 0) n += '；公告限额 ' + newAmount + '元/日';
  if (date) n += '（' + date + ' 公告自动更新）';
  return n;
}

async function autoApplyFromAnnouncements() {
  if (!newLimitAnns.length) return;
  log('== 4d) 新公告 → 修正值自动改数 ==');
  for (const ev of newLimitAnns) {
    const f = FUNDS.find(function (x) { return x.code === ev.code; });
    if (!f) continue;
    const hasAli = f.alipayQuota != null;
    const hasDir = f.directQuota != null;
    if (!hasAli && !hasDir) continue;   // 只自动维护“已有修正”的基金；其余仍走 issue
    let text = '';
    try { text = await fetchNoticeText(ev.id); } catch (e) { }
    if (!text || text.length < 80) { try { text = await fetchNoticeTextFromPdf(ev.id); } catch (e) { } }
    if (!text || text.length < 80) {
      log('  [' + ev.code + '] 公告正文未取到 → 留给 issue 人工核对');
      continue;
    }
    const channel = hasDir ? 'direct' : 'alipay';
    const r = extractQuotaFromAnnouncement(text, f, channel);
    if (!r.ok) { log('  [' + ev.code + '] 未自动改数：' + r.why + ' → 留给 issue'); continue; }
    const cur = hasDir ? f.directQuota : f.alipayQuota;
    if (r.amount === cur) {
      autoApplied.push('已自动核对 ' + ev.code + ' ' + f.name + '：新公告限额仍为 ' + cur + ' 元/日，无需修改');
      if (ev.item) { ev.item.section = 'applied'; ev.item.text += '；**自动解析公告限额 ' + r.amount + ' 元/日 → 与内置修正一致（无需修改）**'; }
      log('  [' + ev.code + '] 新公告限额 ' + r.amount + ' = 现有修正，仅核对');
      continue;
    }
    const idx = fundLineIndex(f.code);
    if (idx < 0) continue;
    let line = lines[idx];
    if (hasDir) {
      line = setProp(line, 'directQuota', String(r.amount));
      line = setProp(line, 'directQuotaNote', "'" + escStr(autoUpdateQuotaNote(f.directQuotaNote, cur, r.amount, ev.date, 'direct')) + "'");
      f.directQuota = r.amount;
    } else {
      line = setProp(line, 'alipayQuota', String(r.amount));
      line = setProp(line, 'quotaNote', "'" + escStr(autoUpdateQuotaNote(f.quotaNote, cur, r.amount, ev.date, 'alipay')) + "'");
      f.alipayQuota = r.amount;
    }
    lines[idx] = line;
    changes.push('公告自动更新 ' + ev.code + ' ' + (hasDir ? '直销' : '代销') + '额度：' + cur + ' → ' + r.amount + ' 元/日（公告 ' + ev.id + '）');
    autoApplied.push('已根据新公告自动更新 ' + ev.code + ' ' + f.name + '：' + (hasDir ? '直销' : '代销') + '额度 ' + cur + ' → ' + r.amount + ' 元/日（请留意）');
    if (ev.item) { ev.item.section = 'applied'; ev.item.text += '；**已自动解析并改数：' + (hasDir ? 'directQuota' : 'alipayQuota') + ' ' + cur + ' → ' + r.amount + ' 元/日**'; }
    state.quotaAuto = state.quotaAuto || {};
    state.quotaAuto[ev.code] = { amount: r.amount, annId: ev.id, date: ev.date || TODAY, updatedAt: TODAY };
    log('  [' + ev.code + '] 自动改数 ' + cur + ' → ' + r.amount + ' 元/日（' + ev.id + '）');
  }
}

/* =============================================================================
 * 输出 / 写回
 * ============================================================================= */
let snapshotDateChanged = false;
function setSnapshotDate() {
  const i = lines.findIndex((l) => /snapshotDate:\s*'/.test(l));
  if (i < 0) return;
  if (!lines[i].includes("'" + TODAY + "'")) {
    lines[i] = lines[i].replace(/(snapshotDate:\s*')[^']*'/, "$1" + TODAY + "'");
    snapshotDateChanged = true;
  }
}

function buildIssueBody(items) {
  const sections = { candidates: '新发现的纳指100候选基金（已自动加入「待核实候选」排除清单，不计入汇总）', ann: '新增的「申购限额 / 暂停 / 恢复」相关公告（可能影响额度或修正值）', t8: '内置修正对应的 t8 接口数据发生变化（请核对修正值是否仍适用）', applied: '已自动处理的修正值变化（请留意）' };
  let body = '> 由 GitHub Actions 自动更新脚本生成（' + TODAY + '）。综合费率与蚂蚁代销状态已自动更新；以下项目需要人工核对，确认后请修改 `data.js`（或使用页面上的「✎ 编辑」临时覆盖）。\n\n';
  for (const k of Object.keys(sections)) {
    const arr = items.filter((x) => x.section === k);
    if (!arr.length) continue;
    body += '### ' + sections[k] + '\n\n' + arr.map((x) => '- ' + x.text).join('\n') + '\n\n';
  }
  body += '---\n### 本次自动更新摘要\n\n' + (autoApplied.length ? autoApplied.map((x) => '- ' + x).join('\n') : '- （无自动变更）') + '\n';
  return body;
}

async function createIssue(items) {
  const title = '[自动检查] 名单 / 修正值有变化待确认（' + TODAY + '）';
  const body = buildIssueBody(items);
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) { log('（本地运行，未创建 issue）\n' + body); return false; }
  try {
    const r = await fetch('https://api.github.com/repos/' + repo + '/issues', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'nasdaq100-auto-update' },
      body: JSON.stringify({ title, body })
    });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    log('已创建 issue：' + j.html_url);
    return true;
  } catch (e) { log('创建 issue 失败：' + String(e).slice(0, 200)); return false; }
}

async function main() {
  log('自动更新开始：' + TODAY + (DRY ? '（DRY RUN，不写文件）' : ''));

  await updateFees();

  let t8 = null;
  if (!FEES_ONLY) {
    const antSynced = await syncAntStatus();
    t8 = await loadT8();
    checkCandidates(t8);
    checkCorrections(t8);
    await autoApplyFromAnnouncements();
    // 蚂蚁状态确有同步（至少一只返回）时，才把名单快照日期更新为今天
    if (antSynced) setSnapshotDate();
  }

  // 写回 data.js（如果有变化）
  const newSrc = lines.join('\n');
  const dataChanged = newSrc !== src0;
  if (dataChanged && !DRY) fs.writeFileSync(DATA_FILE, newSrc, 'utf8');

  // 报告 issue：仅上报尚未 reported 的项
  const fresh = reportItems.filter((x) => !state.reported[x.key]);
  if (fresh.length) {
    log('\n发现 ' + fresh.length + ' 项需要确认的变化：');
    fresh.forEach((x) => log('  - [' + x.section + '] ' + x.text.replace(/\*\*/g, '')));
    // 只有确实有需人工确认的项（非 applied）才创建 issue
    const needHuman = fresh.filter((x) => x.section !== 'applied');
    if (needHuman.length || fresh.some((x) => x.section === 'applied')) {
      const ok = await createIssue(fresh);
      if (ok) for (const x of fresh) state.reported[x.key] = true;
    }
  } else {
    log('\n没有需要人工确认的新变化。');
  }

  // 状态文件：只在内容变化时写入（避免每天无意义的空提交）
  const newStateStr = JSON.stringify(state, null, 2) + '\n';
  let oldStateStr = '';
  try { oldStateStr = fs.readFileSync(STATE_FILE, 'utf8'); } catch (e) { }
  const stateChanged = newStateStr !== oldStateStr;
  if (stateChanged && !DRY) {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, newStateStr, 'utf8');
  }

  log('\n===== 汇总 =====');
  log('数据变更：' + (dataChanged ? changes.length + ' 项' : '无'));
  changes.forEach((c) => log('  · ' + c));
  if (snapshotDateChanged) log('  · snapshotDate → ' + TODAY);
  log('状态文件：' + (stateChanged ? '有更新' : '无变化'));
  if (DRY) log('（DRY RUN：未写入任何文件）');

  // GitHub Actions 摘要
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = '# 自动更新 ' + TODAY + '\n\n' + (dataChanged ? '数据变更 ' + changes.length + ' 项：\n\n' + changes.map((c) => '- ' + c).join('\n') : '无数据变更') + '\n\n' + (fresh.length ? '需人工确认 ' + fresh.length + ' 项（已开 issue）。' : '无待确认项。') + '\n';
    try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md); } catch (e) { }
  }
}

main().catch((e) => { console.error('自动更新脚本异常：', e); process.exit(1); });
