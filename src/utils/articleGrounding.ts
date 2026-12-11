/**
 * 把深度分析面板的 KPI / 追问 chips / 战术提示锚定到文章实体与赛道，
 * 避免出现与本文无关的 SOFR/DXY/良品率/财报等模板泄漏。
 */
import { detectSectors, SECTOR_TAXONOMY } from './sectorTaxonomy';
import { detectAnalysisDomain, type AnalysisDomainId } from './analysisDomain';

export type GroundableArticle = {
  title?: string;
  summary?: string;
  category?: string;
  tags?: string[];
  entityMentions?: Array<{ name?: string; type?: string } | string>;
  regionMentions?: Array<{ region?: string } | string>;
  oneSentenceVerdict?: string;
};

function entityNames(article: GroundableArticle): string[] {
  const raw = article.entityMentions || [];
  const names = raw
    .map((item) => (typeof item === 'string' ? item : String(item?.name || '').trim()))
    .filter((name) => name.length >= 2);
  return Array.from(new Set(names)).slice(0, 8);
}

function regionNames(article: GroundableArticle): string[] {
  const raw = article.regionMentions || [];
  const names = raw
    .map((item) => (typeof item === 'string' ? item : String(item?.region || '').trim()))
    .filter(Boolean);
  return Array.from(new Set(names)).slice(0, 4);
}

function sectorNames(article: GroundableArticle): string[] {
  const ids = detectSectors({
    title: article.title,
    summary: article.summary,
    tags: article.tags,
  });
  return ids
    .map((id) => SECTOR_TAXONOMY.find((s) => s.id === id)?.name || id)
    .slice(0, 4);
}

export interface WatchMetric {
  label: string;
  /** 该指标验证什么，避免只堆术语不给口径。 */
  note: string;
}

export interface WatchPointSet {
  domain: string;
  metrics: WatchMetric[];
}

/**
 * 按行业选择“机制验证盯盘数据点”。
 * 关键原则：先按内容判断行业，再给该行业真正可观察的指标；
 * 金融/宏观模板放在最后，避免把 SOFR/CCS/VIX 套到电影、教育等新闻上。
 */
const DOMAIN_WATCH_SETS: Array<{ domain: string; keywords: RegExp; metrics: WatchMetric[] }> = [
  {
    domain: '影视资产风控验证',
    keywords: /电影|影片|票房|游戏改编|影视|导演|制片|上映|首周末|烂番茄|流媒体|宣发|视效|VFX|剧集|IP\s*工业化/i,
    metrics: [
      {
        label: '宣发预售转化比（Pre-sales Ratio）',
        note: '验证核心玩家能否在上映首周快速转化为票房保底',
      },
      {
        label: '海外分账与流媒体买断价（Pre-distribution Deals）',
        note: '验证能否在开机前通过版权预售提前收回 40% 以上硬性成本',
      },
      {
        label: '后劲跌幅比（Weekend-to-Weekend Legs）',
        note: '验证是否仅靠死忠粉冲第一周，还是具备破圈长尾穿透力',
      },
      {
        label: 'VFX 外包工期与预算溢出率（Cost Overrun Rate）',
        note: '监控重度视效工业管线是否存在二次追加预算的失控风险',
      },
    ],
  },
  {
    domain: '半导体产业验证',
    keywords: /芯片|半导体|晶圆|光刻|封装|HBM|良率|制程|代工/i,
    metrics: [
      { label: '晶圆良率 · 先进制程爬坡进度', note: '验证量产能力与单位成本是否按计划改善' },
      { label: '产能利用率 · 交付周期', note: '验证订单兑现与供应链瓶颈' },
      { label: '库存周转 · 客户集中度', note: '验证需求真实性与周期风险' },
    ],
  },
  {
    domain: '新能源车经营验证',
    keywords: /新能源|电动车|汽车|电池|充电|车企|锂|固态/i,
    metrics: [
      { label: '月度交付量 · 订单积压', note: '验证需求与产能匹配度' },
      { label: '单车毛利 · 电池成本', note: '验证价格战下的盈利能力' },
      { label: '海外销量占比 · 渠道扩张', note: '验证出海兑现度' },
    ],
  },
  {
    domain: 'AI 与软件商业化验证',
    keywords: /AI|人工智能|大模型|智能体|Agent|算法|SaaS|软件|开源/i,
    metrics: [
      { label: '付费转化率 · ARPU', note: '验证商业化能力与客单价' },
      { label: '推理成本 · 单位经济模型', note: '验证规模扩张下的毛利结构' },
      { label: '留存率 · 调用量/使用时长', note: '验证产品黏性与真实需求' },
    ],
  },
  {
    domain: '能源与电力验证',
    keywords: /电力|电网|绿电|光伏|风电|能源|储能|液冷|数据中心/i,
    metrics: [
      { label: '装机/并网进度 · 利用小时数', note: '验证产能兑现与消纳情况' },
      { label: '电价 · 度电成本', note: '验证盈利模型与政策敏感性' },
      { label: '订单储备 · 项目回款周期', note: '验证现金流质量' },
    ],
  },
  {
    domain: '教育与人才培养验证',
    keywords: /教育|高校|大学|招生|就业率|职业培训|产教融合|EdTech/i,
    metrics: [
      { label: '招生完成率 · 报到率', note: '验证需求与生源质量' },
      { label: '就业率 · 起薪变化', note: '验证培养结果与市场匹配度' },
      { label: '政策口径 · 财政投入', note: '验证外部约束与资源保障' },
    ],
  },
  {
    domain: '医疗与生命科学验证',
    keywords: /医药|医疗|临床|审批|医保|疫苗|生物|器械/i,
    metrics: [
      { label: '临床进度 · 入组速度', note: '验证研发兑现度' },
      { label: '审批节点 · 医保准入', note: '验证商业化路径' },
      { label: '放量/处方渗透率', note: '验证真实需求与销售能力' },
    ],
  },
  {
    domain: '消费与零售验证',
    keywords: /消费|零售|门店|同店|客单价|库存|品牌|电商/i,
    metrics: [
      { label: '同店增长 · 客单价', note: '验证存量门店的经营质量' },
      { label: '库存周转 · 折扣率', note: '验证供需匹配与毛利压力' },
      { label: '会员复购率 · 获客成本', note: '验证用户资产质量' },
    ],
  },
  {
    domain: '互联网平台验证',
    keywords: /平台|电商|外卖|抖音|微信|拼多多|京东|腾讯|阿里|直播|种草/i,
    metrics: [
      { label: 'MAU/DAU · 使用时长', note: '验证用户基本盘' },
      { label: '获客成本 · 留存率', note: '验证增长质量' },
      { label: '变现率 · ARPU', note: '验证商业化效率' },
    ],
  },
  {
    domain: '宏观金融验证',
    keywords: /央行|美联储|利率|降息|加息|汇率|国债|债券|通胀|流动性|SOFR|利差|信用/i,
    metrics: [
      { label: '政策利率路径 · 期限利差', note: '验证宏观流动性与定价锚' },
      { label: '汇率 · 跨境资本流向', note: '验证外部约束与资金成本' },
      { label: '信用利差 · 市场波动率', note: '验证风险偏好与再融资压力' },
    ],
  },
];

/** 供 Prompt 使用的行业路由表：与前端确定性指标库同源，新增行业只改一处。 */
export function buildDomainRoutingRules(): string {
  return DOMAIN_WATCH_SETS.map(
    (set) => `- ${set.domain}：${set.metrics.map((metric) => metric.label).join('、')}`
  ).join('\n');
}

/** 按文章内容选择行业盯盘指标；无行业命中时回落到实体/赛道锚点。 */
export function groundedWatchPointSet(article: GroundableArticle): WatchPointSet {
  const text = `${article.title || ''} ${article.summary || ''} ${(article.tags || []).join(' ')}`;
  for (const set of DOMAIN_WATCH_SETS) {
    if (set.keywords.test(text)) {
      return { domain: set.domain, metrics: set.metrics };
    }
  }

  const entities = entityNames(article);
  if (entities.length > 0) {
    return {
      domain: '主体公开信号验证',
      metrics: entities.slice(0, 3).map((name) => ({
        label: `${name} 公开进展`,
        note: '跟踪官方披露、订单/交付或监管进展',
      })),
    };
  }

  const sectors = sectorNames(article);
  if (sectors.length > 0) {
    return {
      domain: '赛道公开信号验证',
      metrics: sectors.slice(0, 3).map((name) => ({
        label: `${name} 关键公开指标`,
        note: '跟踪该赛道的公开数据与政策口径',
      })),
    };
  }

  return { domain: '暂无可用锚点', metrics: [] };
}

function rippleDomain(article: GroundableArticle): AnalysisDomainId {
  return detectAnalysisDomain(article);
}

type RippleStageMeta = {
  kpis: string[];
  tacticalStrategy: string;
  falsification: string;
};

/**
 * 行业专属的三阶涟漪指标与策略。
 * 非金融行业不出现 SOFR/CCS/VIX/主权债/黄金储备等宏观模板。
 */
const DOMAIN_RIPPLE_META: Record<string, [RippleStageMeta, RippleStageMeta, RippleStageMeta]> = {
  film: [
    {
      kpis: ['联合出品方注资比例（自留敞口目标 <45%）', '海外预售保底金额（MG）', '工会工时预算申报'],
      tacticalStrategy:
        '审慎观望：跟踪 A24 外部联合注资与海外预售；若坚持 100% 独资承担 2 亿美元，应下调该厂牌未来两年现金流与估值安全性评级。',
      falsification: '若片方确认全额独资且无外部合投，一阶风险判断升级。',
    },
    {
      kpis: ['顶级 VFX 订单饱和度与报价溢价', '游戏 IP 跨媒介授权费指数', '竞品 3A 改编立项进度'],
      tacticalStrategy:
        '增配拥有顶级游戏 IP 库的资产（角川/索尼/万代南梦宫）；规避缺乏超级 IP 储备的中腰部传统影视制作公司。',
      falsification: '若 VFX 产能未紧张、IP 授权费未上涨，则二阶传导降权。',
    },
    {
      kpis: ['北美首周末票房倍率（Legs）', '全球票房距盈亏平衡线进度', 'IMAX/杜比特种厅排片占比'],
      tacticalStrategy:
        '事件驱动：预售爆棚则布局游戏衍生品产业链；首周末口碑两极分化则对冲相关发行与宣发承保方。',
      falsification: '若全球票房未达 5.5–6 亿美元回本线，三阶终局判断失效。',
    },
  ],
  semiconductor: [
    {
      kpis: ['产能利用率与交付周期', '关键客户订单/砍单信号', '库存周转天数'],
      tacticalStrategy: '跟踪产能与订单兑现；规避库存高企、客户集中度过高的中腰部标的。',
      falsification: '若关键客户公开砍单或交付周期显著拉长，一阶判断失效。',
    },
    {
      kpis: ['良率爬坡与单位成本', '竞品制程进度', '设备/材料供应瓶颈'],
      tacticalStrategy: '增配良率领先的上游设备/材料龙头；规避制程落后且资本开支过重的厂商。',
      falsification: '若良率停滞或单位成本未改善，二阶传导降权。',
    },
    {
      kpis: ['终端渗透率与价格', '行业资本开支周期', '客户集中度'],
      tacticalStrategy: '周期顶部保持谨慎，关注资本开支拐点与终端需求真实性。',
      falsification: '若行业资本开支进入下行周期，三阶判断失效。',
    },
  ],
  ev: [
    {
      kpis: ['月度交付量与订单积压', '单车毛利', '电池成本'],
      tacticalStrategy: '跟踪交付与毛利；规避价格战敞口大、现金流紧张的中腰部车企。',
      falsification: '若交付连续两期低于指引或单车毛利转负，一阶判断失效。',
    },
    {
      kpis: ['供应链产能与电池价格', '竞品新车型进度', '渠道库存'],
      tacticalStrategy: '增配电池与上游资源龙头；关注渠道库存与价格战传导。',
      falsification: '若电池成本未下降且渠道库存高企，二阶传导降权。',
    },
    {
      kpis: ['海外销量占比与关税', '充电网络覆盖率', '二手车残值'],
      tacticalStrategy: '关注出海兑现与基础设施；对高关税暴露标的保持谨慎。',
      falsification: '若海外销量占比停滞或关税显著上升，三阶判断失效。',
    },
  ],
  ai: [
    {
      kpis: ['付费转化率与 ARPU', '推理成本', '客户留存/调用量'],
      tacticalStrategy: '跟踪商业化与单位经济模型；规避只有 Demo、无付费留存的标的。',
      falsification: '若付费转化或调用量连续下滑，一阶判断失效。',
    },
    {
      kpis: ['算力成本与推理效率', '竞品模型进度', '开源替代压力'],
      tacticalStrategy: '增配算力与推理优化环节；关注开源替代对定价权的侵蚀。',
      falsification: '若推理成本未下降且竞品快速追平，二阶传导降权。',
    },
    {
      kpis: ['行业渗透率', '监管与版权口径', '平台格局'],
      tacticalStrategy: '关注监管与版权落地；平台格局稳定后再判断长期赢家。',
      falsification: '若监管口径发生重大不利变化，三阶判断失效。',
    },
  ],
  finance: [
    {
      kpis: ['政策利率路径与期限利差', '汇率与跨境资本流向', '信用利差'],
      tacticalStrategy: '跟踪政策路径与流动性；在信用利差走阔时降低风险资产敞口。',
      falsification: '若政策路径与市场定价出现方向性背离，一阶判断失效。',
    },
    {
      kpis: ['社融/信贷脉冲', '债券供给', '风险偏好指标'],
      tacticalStrategy: '关注信用扩张与债券供给节奏；避免在流动性拐点加久期。',
      falsification: '若社融与信贷脉冲持续低于预期，二阶传导降权。',
    },
    {
      kpis: ['通胀与政策周期', '汇率制度', '主权评级'],
      tacticalStrategy: '在政策周期尾部保持防守；关注主权评级与汇率制度变化。',
      falsification: '若通胀与政策周期出现反向变化，三阶判断失效。',
    },
  ],
};
export function groundedRippleStageMeta(article: GroundableArticle): Array<{
  kpis: string[];
  tacticalStrategy: string;
  falsification: string;
}> {
  // 先按行业给出三阶专属指标；非金融行业不会命中 SOFR/CCS/VIX 模板。
  const bucket = rippleDomain(article);
  const domainMeta = DOMAIN_RIPPLE_META[bucket];
  if (domainMeta) {
    return domainMeta.map((item) => ({
      kpis: [...item.kpis],
      tacticalStrategy: item.tacticalStrategy,
      falsification: item.falsification,
    }));
  }

  const entities = entityNames(article);
  const sectors = sectorNames(article);
  const regions = regionNames(article);
  const focus = [...entities, ...sectors].slice(0, 6);

  if (focus.length === 0) {
    return [0, 1, 2].map(() => ({
      kpis: [] as string[],
      tacticalStrategy: '本文暂无足够实体/赛道锚点，请先完成深度分析或补充原文关键主体后再生成战术提示。',
      falsification: '若原文关键事实被权威来源证伪或关键主体公开撤回，则本推演失效。',
    }));
  }

  const short = focus.slice(0, 3);
  return [
    {
      kpis: short.map((name) => `${name} · 近窗公开信号`),
      tacticalStrategy: `跟踪 ${short.join(' / ')} 的近期公开进展与表态，避免套用无关宏观模板。`,
      falsification: `若 ${short[0]} 相关关键事实被权威来源否定，则一阶冲击判断失效。`,
    },
    {
      kpis: (sectors.length ? sectors : short).slice(0, 3).map((name) => `${name} · 供给/需求传导`),
      tacticalStrategy: regions.length
        ? `关注 ${regions.join('、')} 相关供给与渠道变化，核对是否波及 ${short.join('、')}。`
        : `核对 ${short.join('、')} 的上下游传导是否出现在站内相关报道中。`,
      falsification: '若产业链传导仅停留在媒体叙事、无订单/产能/政策旁证，则二阶判断降权。',
    },
    {
      kpis: short.slice(0, 3).map((name) => `${name} · 中长期验收指标`),
      tacticalStrategy: article.oneSentenceVerdict
        ? `围绕「${article.oneSentenceVerdict.slice(0, 48)}」设定可观察验收点，而不是套用利率/PMI 模板。`
        : `为 ${short.join('、')} 设定可观察的中长期验收指标（交付、份额、监管口径等）。`,
      falsification: '若关键主体商业化或政策路径在约定窗口内无任何可核验进展，则三阶推演失效。',
    },
  ];
}

/** 机制验证盯盘点（字符串版）：按行业返回指标名，供失效条件等旧调用点复用。 */
export function groundedWatchPoints(article: GroundableArticle): string {
  const set = groundedWatchPointSet(article);
  return (
    set.metrics.map((metric) => metric.label).join(' · ') ||
    '暂无可用实体/赛道锚点 — 请先完成深度分析'
  );
}

/** 追问 chips：从实体/标题抽问题；无则给中性空态提示，不出现良品率/财报。 */
export function groundedFollowUpChips(article: GroundableArticle): string[] {
  const entities = entityNames(article);
  const title = String(article.title || '').trim();
  const chips: string[] = [];
  if (entities[0]) chips.push(`${entities[0]} 在本文中的关键主张是否有可核验证据？`);
  if (entities[1]) chips.push(`${entities[1]} 与 ${entities[0] || '本文主体'} 的关系如何影响后续走向？`);
  if (title) chips.push(`围绕《${title.slice(0, 24)}${title.length > 24 ? '…' : ''}》未来 3 个月最值得盯的公开信号是什么？`);
  if (chips.length === 0) {
    return ['本文暂无足够实体锚点，请先阅读摘要后再追问。'];
  }
  return chips.slice(0, 3);
}

/** 时间线 fallback：用本文标题/摘要，不用良品率模板。 */
export function groundedTimelineFallback(article: GroundableArticle): Array<{
  phase: 'antecedent' | 'current' | 'stakeholder' | 'future';
  phaseLabel: string;
  timeLabel: string;
  title: string;
  detail: string;
  impact: string;
}> {
  const entities = entityNames(article);
  const focus = entities[0] || '相关主体';
  return [
    {
      phase: 'antecedent',
      phaseLabel: '📜 前因与溯源',
      timeLabel: '前序积累期',
      title: `${focus} 相关前置条件与公开背景`,
      detail: '在事件公开前，相关主体/赛道已有可检索的政策、技术或市场前置信号。',
      impact: '构成当前报道的解释背景',
    },
    {
      phase: 'current',
      phaseLabel: '⚡ 当前实质节点',
      timeLabel: '当前',
      title: String(article.title || '当前事件'),
      detail: String(article.summary || '使用本文已收录摘要作为当前节点。'),
      impact: String(article.oneSentenceVerdict || '待深度分析后补充影响判断'),
    },
    {
      phase: 'future',
      phaseLabel: '🔮 后续观察窗',
      timeLabel: '未来 1-6 个月',
      title: `${focus} 后续可核验进展`,
      detail: entities.length
        ? `关注 ${entities.slice(0, 3).join('、')} 的公开交付、监管或市场反馈，避免套用无关行业模板。`
        : '关注原文主张是否被后续权威来源确认或证伪。',
      impact: '验证本文主张是否成立',
    },
  ];
}
