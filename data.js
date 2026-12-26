/* =============================================================================
 * 纳斯达克100基金 基础数据集（内置快照）
 * 快照日期: 2026-12-20（由 fund123.cn 蚂蚁基金销售官网 + 天天基金数据实测生成）
 *
 * 说明：
 *  - 本文件是"渠道名单"快照（支付宝是否代销、直销是否覆盖）。名单变化缓慢，
 *    页面提供"编辑"功能可针对每只基金手动修正并保存在浏览器本地。
 *  - 每日额度、申购状态为实时数据，页面打开/刷新时从天天基金接口获取。
 *  - 支付宝代销状态以 fund123.cn（蚂蚁基金销售有限公司官网，即支付宝基金
 *    频道的销售主体）当日快照为准，页面会尝试实时刷新该状态。
 * ============================================================================= */

window.NQDATA = {
  snapshotDate: '2026-12-26',
  snapshotSource: 'fund123.cn（蚂蚁基金销售官网）实测 + 天天基金 Fund_JJJZ_Data.aspx',

  /* sharedQuotaGroups: 多份额「共用额度」组——同一只基金多个份额合并计算每日额度（单日单个基金账户合计限额）。
   * 列表中各份额仍显示各自额度，但汇总只计一次（不按份额重复相加）。
   * 依据：华泰柏瑞 2026-09-22 公告「A、C、I 份额合并计算」；2026-12-04 开放 T 类份额公告延续为「A、C、I、T 份额合并计算」5 元/日。
 * 注：codes 仍只列参与支付宝代销汇总的 A/C/I 三行（T 类单列在 T 类投顾份额表，不参与汇总；四类共用一个 5 元额度，汇总计一次即正确）。 */
  sharedQuotaGroups: [
    {
      id: 'huatai-nasdaq100-link',
      name: '华泰柏瑞纳斯达克100ETF发起式联接（QDII）',
      codes: ['019524', '019525', '022664'],
      label: 'A/C/I/T 共用额度（合并计算）',
      source: '2026-12-04 开放T类份额公告（A/C/I/T 合并计算；09-22 公告为 A/C/I）',
    },
  ],

  /* funds: 人民币份额的纳斯达克100指数/ETF联接基金（场外）
   *   code    基金代码
   *   name    基金简称
   *   company 基金公司简称
   *   kind    'link'=ETF联接基金 | 'index'=指数基金(含LOF)
   *   share   份额类别字母
   *   alipay  支付宝(蚂蚁基金)是否代销【快照】
   *   alipayStatus 快照销售状态：正常申购/暂停销售/不可售
   *   direct  基金公司直销APP/官网是否覆盖（默认判断，可编辑）
   *   note    备注
   *   fee / feeDate  基金运作综合费率（年化）及来源《基金产品资料概要》日期（静态快照，公告更新时需更新）
   *   feeNote  fee 为 null 时的原因（最新概要未披露综合费率）
   *   alipayQuota 内置代销额度修正（接口缺失/误报时兜底）
   *   alipayQuotaOnHalt  true = 接口误报“暂停申购”时仍按公告修正（摩根A）；其余基金接口若明确暂停则按 0 计
   *   directQuota / directQuotaNote 内置直销额度修正（直销公告口径，优先于 t8 代销口径）
   */
  funds: [
    // ---------------- ETF联接基金 ----------------
    { code: '000834', fee: '1.00%', feeDate: '2026-06-30', name: '大成纳斯达克100ETF联接(QDII)A', company: '大成基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '008971', fee: '1.30%', feeDate: '2026-06-30', name: '大成纳斯达克100ETF联接(QDII)C', company: '大成基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '006479', fee: '1.20%', feeDate: '2026-11-30', name: '广发纳指100ETF联接人民币(QDII)C', company: '广发基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '270042', fee: '1.00%', feeDate: '2026-11-30', name: '广发纳指100ETF联接人民币(QDII)A', company: '广发基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '021778', fee: '1.18%', feeDate: '2026-11-30', name: '广发纳指100ETF联接(QDII)人民币F', company: '广发基金', kind: 'link', share: 'F', alipay: false, alipayStatus: '不可售', direct: false, note: 'F类份额（ETF联接，直销除外）' },
    { code: '030959', fee: '0.86%', feeDate: '2026-11-30', name: '广发纳指100ETF联接(QDII)人民币T', company: '广发基金', kind: 'link', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 直销暂不销售（11-30 公告）；当前暂停申购' },
    { code: '040046', fee: '0.80%', feeDate: '2026-09-18', name: '华安纳斯达克100ETF联接(QDII)A', company: '华安基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '014978', fee: '1.00%', feeDate: '2026-09-18', name: '华安纳斯达克100ETF联接(QDII)C', company: '华安基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '030911', fee: null, feeNote: '最新概要未披露综合费率', name: '华安纳斯达克100ETF联接(QDII)T', company: '华安基金', kind: 'link', share: 'T', alipay: true, alipayStatus: '暂停销售', direct: false, note: 'T类投顾份额 · 直销/代销可办（12-09 公告）；t8 无状态' },
    { code: '015299', fee: '0.84%', feeDate: '2026-05-29', name: '华夏纳斯达克100ETF发起式联接(QDII)A', company: '华夏基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '015300', fee: '1.14%', feeDate: '2026-05-29', name: '华夏纳斯达克100ETF发起式联接(QDII)C', company: '华夏基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '016055', fee: '0.66%', feeDate: '2026-06-26', name: '博时纳斯达克100ETF发起式联接(QDII)A人民币', company: '博时基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '016057', fee: '0.96%', feeDate: '2026-06-26', name: '博时纳斯达克100ETF发起式联接(QDII)C人民币', company: '博时基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '024237', fee: '0.81%', feeDate: '2026-06-26', name: '博时纳斯达克100ETF发起式联接(QDII)I人民币', company: '博时基金', kind: 'link', share: 'I', alipay: false, alipayStatus: '不可售', direct: true, note: 'I类份额 · ETF联接（直销除外）' },
    { code: '030171', fee: null, feeNote: '最新概要未披露综合费率', name: '博时纳斯达克100ETF发起式联接(QDII)T人民币', company: '博时基金', kind: 'link', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 仅直销（12-14 公告）；12-16 起暂停申购（12-15 公告）' },
    { code: '018966', fee: '0.66%', feeDate: '2026-08-14', name: '汇添富纳斯达克100ETF发起式联接(QDII)人民币A', company: '汇添富基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '018967', fee: '1.06%', feeDate: '2026-08-14', name: '汇添富纳斯达克100ETF发起式联接(QDII)人民币C', company: '汇添富基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '021773', fee: '0.76%', feeDate: '2026-08-14', name: '汇添富纳斯达克100ETF发起式联接(QDII)人民币E', company: '汇添富基金', kind: 'link', share: 'E', alipay: true, alipayStatus: '暂停销售', direct: false, note: 'E类份额 · 蚂蚁在售' },
    { code: '030574', fee: '0.66%', feeDate: '2026-11-30', name: '汇添富纳斯达克100ETF发起式联接(QDII)人民币T', company: '汇添富基金', kind: 'link', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 12-01 起暂停申购（公告）' },
    { code: '019547', fee: '0.66%', feeDate: '2026-11-27', name: '招商纳斯达克100ETF发起式联接(QDII)A', company: '招商基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '019548', fee: '1.06%', feeDate: '2026-11-27', name: '招商纳斯达克100ETF发起式联接(QDII)C', company: '招商基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '031611', fee: '0.66%', feeDate: '2026-11-30', name: '招商纳斯达克100ETF发起式联接(QDII)T', company: '招商基金', kind: 'link', share: 'T', alipay: true, alipayStatus: '暂停销售', direct: false, note: 'T类投顾份额 · 当前暂停申购（t8）' },
    { code: '016532', fee: '0.61%', feeDate: '2026-06-10', name: '嘉实纳斯达克100ETF发起联接(QDII)A人民币', company: '嘉实基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '016533', fee: '0.86%', feeDate: '2026-06-10', name: '嘉实纳斯达克100ETF发起联接(QDII)C人民币', company: '嘉实基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '021838', fee: '0.71%', feeDate: '2026-06-10', name: '嘉实纳斯达克100ETF发起联接(QDII)I人民币', company: '嘉实基金', kind: 'link', share: 'I', alipay: false, alipayStatus: '不可售', direct: true, note: 'I类份额 · ETF联接（直销除外）' },
    { code: '019524', fee: '0.66%', feeDate: '2026-11-27', name: '华泰柏瑞纳斯达克100ETF发起式联接(QDII)A', company: '华泰柏瑞基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '019525', fee: '0.91%', feeDate: '2026-11-27', name: '华泰柏瑞纳斯达克100ETF发起式联接(QDII)C', company: '华泰柏瑞基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '022664', fee: '0.76%', feeDate: '2026-11-27', name: '华泰柏瑞纳斯达克100ETF发起式联接(QDII)I', company: '华泰柏瑞基金', kind: 'link', share: 'I', alipay: true, alipayStatus: '正常申购', direct: true, note: 'I类份额' },
    { code: '032048', fee: null, feeNote: '最新概要未披露综合费率', name: '华泰柏瑞纳斯达克100ETF发起式联接(QDII)T', company: '华泰柏瑞基金', kind: 'link', share: 'T', alipay: true, alipayStatus: '暂停销售', direct: false, note: 'T类投顾份额 · 直销暂不开通；代销 11 家；A/C/I/T 共用 5 元/日（12-04 公告）' },
    { code: '012870', fee: '0.91%', feeDate: '2026-10-30', name: '易方达纳斯达克100ETF联接(QDII-LOF)C(人民币)', company: '易方达基金', kind: 'link', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '161130', fee: '0.61%', feeDate: '2026-10-30', name: '易方达纳斯达克100ETF联接(QDII-LOF)A(人民币)', company: '易方达基金', kind: 'link', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },

    // ---------------- 指数基金（含LOF） ----------------
    { code: '539001', fee: '1.01%', feeDate: '2026-08-04', name: '建信纳斯达克100指数(QDII)A人民币', company: '建信基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '', directQuota: 50, directQuotaNote: '直销公告 50元/日（2026-08-19；与代销10元独立、可同时购买）', coexist: true },
    { code: '012752', fee: '1.31%', feeDate: '2026-08-04', name: '建信纳斯达克100指数(QDII)C人民币', company: '建信基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '', directQuota: 50, directQuotaNote: '直销公告 50元/日（2026-08-19；与代销10元独立、可同时购买）', coexist: true },
    { code: '023422', fee: '1.31%', feeDate: '2026-08-04', name: '建信纳斯达克100指数(QDII)D人民币', company: '建信基金', kind: 'index', share: 'D', alipay: true, alipayStatus: '暂停销售', direct: true, note: 'D类份额 · 蚂蚁在售；直销可购（2026-08-19 公告：直销 10元/日，区别于 A/C 的 50元/日）' },
    { code: '031065', fee: '0.89%', feeDate: '2026-12-02', name: '建信纳斯达克100指数(QDII)T人民币', company: '建信基金', kind: 'index', share: 'T', alipay: true, alipayStatus: '暂停销售', direct: false, note: 'T类投顾份额 · 代销限10元、直销限50元（12-11 公告；直销柜台仅限固有资金）' },
    { code: '016452', fee: '0.65%', feeDate: '2026-10-21', name: '南方纳斯达克100指数发起(QDII)A', company: '南方基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '016453', fee: '0.75%', feeDate: '2026-10-21', name: '南方纳斯达克100指数发起(QDII)C', company: '南方基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '021000', fee: '0.75%', feeDate: '2026-10-21', name: '南方纳斯达克100指数发起(QDII)I', company: '南方基金', kind: 'index', share: 'I', alipay: false, alipayStatus: '不可售', direct: true, note: 'I类份额', directQuota: 200, directQuotaNote: 'I类限额 200元/日（2026-07-20）' },
    { code: '032025', fee: '0.55%', feeDate: '2026-11-30', name: '南方纳斯达克100指数发起(QDII)T', company: '南方基金', kind: 'index', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 12-07 开放（直销+代销，公告未提限额）；t8 限额待核实' },
    { code: '018043', fee: '0.60%', feeDate: '2026-06-26', name: '天弘纳斯达克100指数发起(QDII)A', company: '天弘基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '018044', fee: '0.80%', feeDate: '2026-06-26', name: '天弘纳斯达克100指数发起(QDII)C', company: '天弘基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
 { code: '022525', fee: '0.80%', feeDate: '2026-06-26', name: '天弘纳斯达克100指数发起(QDII)D', company: '天弘基金', kind: 'index', share: 'D', alipay: true, alipayStatus: '正常申购', direct: false, note: 'D类份额 · 蚂蚁专属', alipayQuota: 100, quotaNote: '接口缺数据，公告限购 100元/日' },
    { code: '030178', fee: '0.60%', feeDate: '2026-12-01', name: '天弘纳斯达克100指数发起(QDII)T', company: '天弘基金', kind: 'index', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 12-01 开放，单日限 1000 元（11-30 公告）；t8 限额待核实' },
    { code: '019172', fee: '0.62%', feeDate: '2026-08-26', name: '摩根纳斯达克100指数(QDII)人民币A', company: '摩根基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '', alipayQuota: 1, alipayQuotaOnHalt: true, alipaySgzt: '限大额', quotaNote: '代销限购 1元/日；直销暂停申购' },
    { code: '019173', fee: '0.92%', feeDate: '2026-08-26', name: '摩根纳斯达克100指数(QDII)人民币C', company: '摩根基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '暂停销售', direct: true, note: '' },
    { code: '160213', fee: '1.01%', feeDate: '2026-09-21', name: '国泰纳斯达克100指数', company: '国泰基金', kind: 'index', share: 'LOF', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '019441', fee: '0.68%', feeDate: '2026-11-30', name: '万家纳斯达克100指数发起式(QDII)A', company: '万家基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '019442', fee: '0.88%', feeDate: '2026-11-30', name: '万家纳斯达克100指数发起式(QDII)C', company: '万家基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '031256', fee: '0.68%', feeDate: '2026-11-30', name: '万家纳斯达克100指数发起式(QDII)T', company: '万家基金', kind: 'index', share: 'T', alipay: false, alipayStatus: '不可售', direct: false, note: 'T类投顾份额 · 暂未开放申购（12-11 公告）' },
    { code: '019736', fee: '0.66%', feeDate: '2026-03-21', name: '宝盈纳斯达克100指数发起(QDII)A人民币', company: '宝盈基金', kind: 'index', share: 'A', alipay: true, alipayStatus: '正常申购', direct: true, note: '' },
    { code: '019737', fee: '0.91%', feeDate: '2026-03-21', name: '宝盈纳斯达克100指数发起(QDII)C人民币', company: '宝盈基金', kind: 'index', share: 'C', alipay: true, alipayStatus: '正常申购', direct: true, note: '' }
  ],

  /* excluded: 按需求排除的基金（仅展示、不参与汇总）
   *   group: 'usd' 美元现汇/现钞份额 | 'etf' 场内ETF | 'other' 跟踪指数非纳斯达克100或主动基金
   */
  excluded: [
    { group: 'usd', reason: '美元现汇/现钞份额（按需求排除）', items: [
      { code: '000055', name: '广发纳指100ETF联接美元(QDII)A' },
      { code: '006480', name: '广发纳指100ETF联接美元(QDII)C' },
      { code: '003722', name: '易方达纳斯达克100ETF联接(QDII-LOF)A(美元现汇)' },
      { code: '012871', name: '易方达纳斯达克100ETF联接(QDII-LOF)C(美元现汇)' },
      { code: '012751', name: '建信纳斯达克100指数(QDII)A美元现汇' },
      { code: '012753', name: '建信纳斯达克100指数(QDII)C美元现汇' },
      { code: '015518', name: '华夏纳斯达克100ETF发起式联接(QDII)A美元现汇' },
      { code: '016056', name: '博时纳斯达克100ETF发起式联接(QDII)A美元现汇' },
      { code: '016058', name: '博时纳斯达克100ETF发起式联接(QDII)C美元现汇' },
      { code: '016534', name: '嘉实纳斯达克100ETF发起联接(QDII)A美元现汇' },
      { code: '016535', name: '嘉实纳斯达克100ETF发起联接(QDII)C美元现汇' },
      { code: '018968', name: '汇添富纳斯达克100ETF发起式联接(QDII)美元现汇' },
      { code: '018969', name: '汇添富纳斯达克100ETF发起式联接(QDII)美元现钞' },
      { code: '019174', name: '摩根纳斯达克100指数(QDII)美元现汇A' },
      { code: '019175', name: '摩根纳斯达克100指数(QDII)美元现汇C' },
      { code: '019738', name: '宝盈纳斯达克100指数发起(QDII)A美元现汇' },
      { code: '019739', name: '宝盈纳斯达克100指数发起(QDII)C美元现汇' },
      { code: '040047', name: '华安纳斯达克100ETF联接(QDII)A美元现钞' },
      { code: '040048', name: '华安纳斯达克100ETF联接(QDII)A美元现汇' }
    ] },
    { group: 'etf', reason: '场内ETF（申赎需一篮子股票，无场外每日申购额度概念）', items: [
      { code: '159501', name: '纳指ETF嘉实' },
      { code: '159513', name: '纳斯达克100ETF大成' },
      { code: '159632', name: '纳斯达克ETF华安' },
      { code: '159659', name: '纳斯达克100ETF招商' },
      { code: '159941', name: '纳指ETF广发' },
      { code: '513100', name: '纳指ETF国泰' },
      { code: '513110', name: '纳指ETF华泰柏瑞' },
      { code: '513300', name: '纳斯达克ETF华夏' },
      { code: '513390', name: '纳指100ETF博时' },
      { code: '513870', name: '纳指ETF富国' }
    ] },
    { group: 'other', reason: '跟踪指数非纳斯达克100，或为主动管理基金', items: [
      { code: '017091', name: '景顺长城纳斯达克科技ETF联接(QDII)A人民币（纳斯达克科技市值加权指数）' },
      { code: '017092', name: '景顺长城纳斯达克科技ETF联接(QDII)A美元现汇' },
      { code: '017093', name: '景顺长城纳斯达克科技ETF联接(QDII)C人民币' },
      { code: '019118', name: '景顺长城纳斯达克科技ETF联接(QDII)E人民币' },
      { code: '030815', name: '景顺长城纳斯达克科技ETF联接(QDII)T人民币' },
      { code: '017894', name: '汇添富纳斯达克生物科技ETF发起式联接(QDII)人民币A（纳斯达克生物科技指数）' },
      { code: '017895', name: '汇添富纳斯达克生物科技ETF发起式联接(QDII)人民币C' },
      { code: '017951', name: '汇添富纳斯达克生物科技ETF发起式联接(QDII)美元现汇' },
      { code: '017952', name: '汇添富纳斯达克生物科技ETF发起式联接(QDII)美元现钞' },
      { code: '030547', name: '汇添富纳斯达克生物科技ETF发起式联接(QDII)人民币T' },
      { code: '017436', name: '华宝纳斯达克精选股票发起式(QDII)A（主动管理）' },
      { code: '017437', name: '华宝纳斯达克精选股票发起式(QDII)C（主动管理）' },
      { code: '032204', name: '华宝纳斯达克精选股票发起式(QDII)T（主动管理）' },
      { code: '159509', name: '纳指科技ETF景顺（场内·纳斯达克科技）' },
      { code: '513290', name: '纳指生物科技ETF汇添富（场内·纳斯达克生物科技）' }
    ] },
    { group: 'link', reason: '仅基金公司直销部分除外，支付宝代销部分不除外', items: [
      { code: '024237', name: '博时纳斯达克100ETF发起式联接(QDII)I人民币' },
      { code: '021838', name: '嘉实纳斯达克100ETF发起联接(QDII)I人民币' },
      { code: '021778', name: '广发纳指100ETF联接(QDII)人民币F' }
    ] }
  ]
};
