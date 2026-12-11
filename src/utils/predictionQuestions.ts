/**
 * 任意新闻的预测命题生成器 + 命题质量闸门。
 *
 * 目标：不再对每篇文章复用同一条“核心主张是否会被确认或证伪”的通用问题。
 * 根据文章所属行业、核心实体、作品/IP 与行业观测指标，生成 3 条可证伪、
 * 有明确判定口径与核验来源的预测命题。没有历史样本时如实说明“不提供基准率”。
 */
import type { NewsArticle, PresetPredictionQuestion } from '../types';
import { groundedWatchPointSet } from './articleGrounding';
import { extractRoleEntities } from './roleEntities';
import { detectAnalysisDomain, type AnalysisDomainId } from './analysisDomain';

export interface PredictionQuestionIssue {
  severity: 'hard' | 'soft';
  code:
    | 'too_short'
    | 'no_horizon'
    | 'vague_wording'
    | 'no_measurable_outcome'
    | 'no_evidence_source'
    | 'no_resolution_criteria'
    | 'nested_title'
    | 'cross_domain_template'
    | 'generic_policy_phrase';
  message: string;
}

/** 去掉嵌套书名号与“消息称”前缀，避免《消息称《X》…》这类脏命题。 */
export function normalizePredictionQuestion(question: string): string {
  let q = String(question || '').trim();
  const outer = q.match(/^《([\s\S]+)》$/);
  if (outer && outer[1].includes('《')) q = outer[1].trim();
  q = q.replace(/^消息称\s*/, '').trim();
  return q;
}

/** 命题质检规则：文案、级别、判定谓词都在此单点定义，UI 只消费规则产出的 issue。 */
export interface PredictionQualityRule {
  code: PredictionQuestionIssue['code'];
  severity: 'hard' | 'soft';
  message: string;
  /** q 为归一化后的命题，raw 为原始输入（书名号嵌套需要看原文） */
  test: (q: string, raw: string) => boolean;
}

export const PREDICTION_QUESTION_RULES: readonly PredictionQualityRule[] = [
  {
    code: 'too_short',
    severity: 'hard',
    message: '命题过短，至少需要 12 个字',
    test: (q) => q.length < 12,
  },
  {
    code: 'nested_title',
    severity: 'hard',
    message: '命题存在书名号嵌套，请改成标准预测语法',
    test: (_q, raw) => /《[^》]*《/.test(raw),
  },
  {
    code: 'no_horizon',
    severity: 'hard',
    message: '命题缺少明确的时间窗口',
    test: (q) => !/(未来|天内|个月内|季度|年底|之前|截至|\d+\s*天|\d+\s*个月)/.test(q),
  },
  {
    code: 'vague_wording',
    severity: 'hard',
    message: '命题过于模糊，无法判定成立/不成立',
    test: (q) => /(是否发展|前景如何|会不会好|值得关注|影响如何|怎么看|走势如何)/.test(q),
  },
  {
    code: 'no_measurable_outcome',
    severity: 'hard',
    message: '命题缺少可判定的结果动作或指标',
    test: (q) => !/(是否|能否|会不会|达到|超过|低于|披露|宣布|确认|交付|上线|获批|签署|公布)/.test(q),
  },
  {
    code: 'no_evidence_source',
    severity: 'soft',
    message: '建议在命题中写明可核验的公开来源或指标',
    test: (q) => !/(公开|官方|财报|公告|披露|媒体|数据|销量|票房|良率|交付|审批|监管|预售|分账)/.test(q),
  },
];

/** 可立约的硬性规则清单（供 UI 展示“需要满足什么”而不重复硬编码文案）。 */
export const PREDICTION_QUESTION_HARD_RULES = PREDICTION_QUESTION_RULES.filter(
  (rule) => rule.severity === 'hard'
);

/** 自定义命题质量闸门：模糊、无时间窗、无判定标准的命题不得进入契约。 */
export function assessPredictionQuestionQuality(question: string): PredictionQuestionIssue[] {
  const raw = String(question || '');
  const q = normalizePredictionQuestion(question);
  return PREDICTION_QUESTION_RULES.filter((rule) => rule.test(q, raw)).map((rule) => ({
    severity: rule.severity,
    code: rule.code,
    message: rule.message,
  }));
}

/** 前提与证伪线的行业一致性检查：影视新闻不得出现硬件/宏观模板。 */
export function assessForecastAssumptionQuality(input: {
  premises: string[];
  falsifiable: string;
  domain?: string;
}): PredictionQuestionIssue[] {
  const text = [...input.premises, input.falsifiable].join(' ');
  const domain = String(input.domain || '');
  const issues: PredictionQuestionIssue[] = [];
  const finance = /宏观金融|债券|外汇|利率|银行|证券|固收/.test(domain);
  const film = /影|IP|文娱/.test(domain) || /电影|影片|票房|导演|制片/.test(text);

  if (!finance && /供应链良品率|晶圆|光刻|PMI|SOFR|CCS|VIX|外债利差/i.test(text)) {
    issues.push({
      severity: 'hard',
      code: 'cross_domain_template',
      message: '前提/证伪线出现了与本文行业无关的硬件或宏观指标',
    });
  }
  if (film && /政策支持明确|下游行业需求旺盛|产业政策扶持|发改委/.test(text)) {
    issues.push({
      severity: 'hard',
      code: 'generic_policy_phrase',
      message: '影视项目不应套用“政策支持明确/下游需求旺盛”等政经模板',
    });
  }
  return issues;
}

const KNOWN_COMPANIES = [
  'A24', 'OpenAI', 'Anthropic', 'NVIDIA', '英伟达', '微软', '谷歌', '苹果', 'Meta', '亚马逊',
  '特斯拉', '台积电', '腾讯', '阿里', '华为', '字节跳动', '百度', '索尼', '华纳', '迪士尼',
  '环球', 'FromSoftware', '角川', '小米', '三星', '高通', '英特尔', 'AMD', '美联储', '央行',
];

export interface ForecastGap {
  userPositiveProb: number;
  aiPositiveProb: number;
  delta: number | null;
  comparable: boolean;
  directionConflict: boolean;
}

/**
 * 把用户与模型的方向+置信度统一折算为“正面兑现概率”。
 * 例：用户 75% 正面 vs 模型 68% 负面 → 75% vs 32%，分歧度 +43。
 */
export function computeForecastGap(input: {
  userDirection: 'positive' | 'negative' | 'neutral';
  userConfidence: number;
  aiDirection: 'positive' | 'negative' | 'neutral';
  aiConfidence: number;
  probabilityKind?: 'model_estimate' | 'direction_strength';
}): ForecastGap {
  const localStrength = input.probabilityKind === 'direction_strength';
  const directionConflict =
    input.userDirection !== 'neutral' &&
    input.aiDirection !== 'neutral' &&
    input.userDirection !== input.aiDirection;
  const userPositiveProb =
    input.userDirection === 'positive'
      ? input.userConfidence
      : input.userDirection === 'negative'
        ? 100 - input.userConfidence
        : 50;
  const aiPositiveProb =
    input.aiDirection === 'positive'
      ? input.aiConfidence
      : input.aiDirection === 'negative'
        ? 100 - input.aiConfidence
        : 50;
  const comparable =
    !localStrength && input.userDirection !== 'neutral' && input.aiDirection !== 'neutral';
  return {
    userPositiveProb,
    aiPositiveProb,
    delta: comparable ? userPositiveProb - aiPositiveProb : null,
    comparable,
    directionConflict,
  };
}

/** 判断一段前提/证伪线是否混入了跨行业模板词。 */
export function isCrossDomainForecastText(text: string, domain?: string): boolean {
  const value = String(text || '');
  const domainValue = String(domain || '');
  const finance = /宏观金融|债券|外汇|利率|银行|证券|固收/.test(domainValue);
  const film = /影|IP|文娱/.test(domainValue);
  if (!finance && /供应链良品率|晶圆|光刻|PMI|SOFR|CCS|VIX|外债利差/i.test(value)) return true;
  if (film && /政策支持明确|下游行业需求旺盛|产业政策扶持|发改委/.test(value)) return true;
  return false;
}

/** 把“用户套错模板”的甩锅文案改成系统自检语气。 */
export function normalizeBlindspotText(text: string): string {
  let value = String(text || '').trim();
  value = value.replace(/用户把(.+?)套用到/g, '上一版模板曾把$1套用到');
  value = value.replace(/用户将(.+?)套用到/g, '上一版模板曾将$1套用到');
  value = value.replace(/用户误用/g, '上一版模板误用');
  if (/良品率|供应链|制造业|审批延期|跨行业/.test(value) && !/系统自检|概念修正/.test(value)) {
    value = `【系统自检 · 概念修正】${value}`;
  }
  return value;
}

function primaryEntity(article: NewsArticle): string {
  const named = (article.entityMentions || [])
    .map((item) => (typeof item === 'string' ? item : String(item?.name || '').trim()))
    .filter(Boolean);
  if (named.length > 0) return named[0];

  const text = `${article.title || ''}\n${article.summary || ''}`;
  const known = KNOWN_COMPANIES.find((name) => text.includes(name));
  if (known) return known;

  const role = extractRoleEntities(text)[0]?.name;
  if (role) return role;

  const title = String(article.title || '');
  const beforeVerb = title.match(/([一-龥A-Za-z0-9·\-]{2,12})(?:宣布|发布|推出|计划|拟|将|被曝|据悉)/);
  if (beforeVerb) return beforeVerb[1];

  return '该主体';
}

function workName(article: NewsArticle): string {
  const text = `${article.title || ''}\n${article.summary || ''}`;
  const match = text.match(/《([^》]{2,40})》/);
  if (match) return match[1];
  const title = String(article.title || '').trim();
  return title.length > 24 ? `${title.slice(0, 24)}…` : title || '该事件';
}

function shortTopic(article: NewsArticle): string {
  const title = String(article.title || '').trim();
  return title.length > 22 ? `${title.slice(0, 22)}…` : title || '该事件';
}

function domainBucket(article: NewsArticle): AnalysisDomainId {
  return detectAnalysisDomain(article);
}

function horizonLabel(days: number): string {
  if (days <= 30) return '30 天后验证';
  if (days <= 90) return '3 个月后验证';
  if (days <= 180) return '6 个月后验证';
  return '12 个月后验证';
}

function buildQuestion(
  index: number,
  bucket: string,
  question: string,
  options: { positive: string; negative: string; neutral?: string },
  resolutionCriteria: string,
  evidenceSources: string[],
  horizonDays = 90,
  domainLabel = '自动生成命题'
): PresetPredictionQuestion {
  return {
    id: `auto-${bucket}-${index}`,
    question,
    category: domainLabel,
    horizonDays,
    horizonLabel: horizonLabel(horizonDays),
    baseRateHistory: '该命题暂无同类已确认回测样本，不提供基准率。',
    resolutionCriteria,
    yesCriteria: resolutionCriteria,
    noCriteria: '官方明确否认、项目取消，或至到期日仍无官方背书 / 未满足上述“是”的条件。',
    evidenceSources,
    domain: domainLabel,
    defaultOptions: options,
  };
}

/** 根据文章行业与实体生成 3 条可证伪的预测命题。 */
export function generatePredictionQuestions(article: NewsArticle): PresetPredictionQuestion[] {
  const entity = primaryEntity(article);
  const work = workName(article);
  const topic = shortTopic(article);
  const bucket = domainBucket(article);
  const metrics = groundedWatchPointSet(article).metrics;
  const metric = metrics[0]?.label || '核心公开指标';
  const actor = entity === work ? '片方/发行方' : entity;

  if (bucket === 'film') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${actor} 是否会在公开渠道确认「${work}」项目的最终预算或开拍时间？`,
        {
          positive: '官方确认预算或开拍时间',
          negative: '未确认，或公开宣布延期/调整',
          neutral: '仅媒体传闻，无官方口径',
        },
        '以片方、导演、主演或发行方的官方声明为准；Tier 1 媒体独立信源可作为辅助，但不得替代官方确认。',
        ['片方/导演/主演官方声明', '《华尔街日报》《综艺》《好莱坞报道者》', 'Box Office Mojo（涉及票房时）'],
        90,
        '影视文娱 / IP'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，是否会有至少 2 家 Tier 1 媒体给出独立信源，确认「${work}」进入制作？`,
        {
          positive: '至少 2 家 Tier 1 独立确认',
          negative: '少于 2 家独立确认，或出现否认',
          neutral: '仅同一信源被反复转载',
        },
        '只统计彼此独立的 Tier 1 信源；同一篇报道被多家转载不重复计数。',
        ['《华尔街日报》', '《综艺》', '《好莱坞报道者》', '片方官方声明'],
        180,
        '影视文娱 / IP'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 12 个月内，「${work}」是否会在导演、主演、上映档期中至少公布一项正式信息？`,
        {
          positive: '至少公布导演/主演/档期之一',
          negative: '三项均未正式公布',
          neutral: '仅公布早期开发意向',
        },
        '以片方官方新闻稿或主创本人公开表态为准；媒体转述需有直接引语。',
        ['片方官方新闻稿', '导演/主演公开表态', '发行方档期公告'],
        365,
        '影视文娱 / IP'
      ),
    ];
  }

  if (bucket === 'semiconductor') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${entity} 是否会公开披露下一代产品的良率、产能或交付进展？`,
        { positive: '公开披露且达到当前路线图', negative: '未披露或低于路线图', neutral: '仅定性表态' },
        '以公司财报、法说会或官方公告为准；第三方拆解仅作辅助。',
        ['公司财报/法说会', '官方公告', '客户公开披露'],
        90,
        '半导体'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 是否会上调或下调产能/交付目标？`,
        { positive: '上调目标', negative: '下调或推迟目标', neutral: '维持不变' },
        '以公司正式指引或财报口径为准。',
        ['公司财报', '法说会指引', '官方公告'],
        180,
        '半导体'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，${entity} 的库存周转或客户集中度是否出现公开恶化信号？`,
        { positive: '出现恶化信号', negative: '未恶化或改善', neutral: '数据不足以判断' },
        '以公司财报披露的库存/客户集中度口径为准。',
        ['公司财报', '行业研究机构公开数据'],
        90,
        '半导体'
      ),
    ];
  }

  if (bucket === 'ev') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${entity} 的月度交付量是否会出现环比增长？`,
        { positive: '连续或单月环比增长', negative: '环比下滑或持平', neutral: '数据未披露' },
        '以公司月度交付公告或行业协会数据为准。',
        ['公司交付公告', '行业协会数据', '交易所公告'],
        90,
        '新能源 / 汽车'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 的单车毛利或电池成本是否会出现公开改善？`,
        { positive: '毛利或成本改善', negative: '恶化或低于指引', neutral: '基本持平' },
        '以公司财报或正式经营指引为准。',
        ['公司财报', '经营指引', '官方公告'],
        180,
        '新能源 / 汽车'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，${entity} 的海外销量占比是否提升？`,
        { positive: '占比提升', negative: '占比下降或停滞', neutral: '未单独披露' },
        '以公司公告或海关/行业协会数据为准。',
        ['公司公告', '海关数据', '行业协会'],
        90,
        '新能源 / 汽车'
      ),
    ];
  }

  if (bucket === 'ai') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${entity} 是否会公开披露付费转化、ARPU 或调用量的增长？`,
        { positive: '至少一项公开增长', negative: '未增长或下滑', neutral: '未披露' },
        '以公司财报、官方博客或产品公告为准。',
        ['公司财报', '官方博客/公告', '产品数据披露'],
        90,
        'AI / 软件'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 的推理成本或单位经济模型是否出现公开改善？`,
        { positive: '成本下降或单位经济改善', negative: '成本上升或恶化', neutral: '未披露' },
        '以公司官方披露或可复核的定价/成本变化为准。',
        ['官方定价页', '公司财报', '开发者文档'],
        180,
        'AI / 软件'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，${entity} 是否会出现留存率或使用时长下滑的公开信号？`,
        { positive: '出现下滑信号', negative: '未下滑或增长', neutral: '数据不足' },
        '以公司披露或第三方公开监测数据为准。',
        ['公司披露', '第三方监测', '应用商店数据'],
        90,
        'AI / 软件'
      ),
    ];
  }

  if (bucket === 'finance') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${entity} 是否会在下一次政策会议中调整利率或指引？`,
        { positive: '调整利率或明确转向', negative: '维持不变', neutral: '措辞微调但无实质变化' },
        '以央行/监管机构正式公告为准。',
        ['央行/监管机构公告', '会议纪要', '官方新闻发布会'],
        90,
        '宏观金融 / 债券'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 90 天内，${entity} 相关的期限利差或汇率是否出现超过 25bp 的公开变动？`,
        { positive: '出现超过 25bp 的变动', negative: '变动小于 25bp', neutral: '数据不可比' },
        '以指定市场收盘数据为准，需写明数据源与统计窗口。',
        ['央行/交易所数据', '主流财经数据终端'],
        90,
        '宏观金融 / 债券'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 180 天内，${entity} 相关的信用利差或市场波动率是否显著走阔？`,
        { positive: '显著走阔', negative: '未走阔或收窄', neutral: '震荡无方向' },
        '以公开市场指数与信用利差数据为准。',
        ['市场指数', '信用利差数据', '交易所公告'],
        180,
        '宏观金融 / 债券'
      ),
    ];
  }

  if (bucket === 'energy') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 180 天内，${entity} 的装机/并网进度是否达到公开目标？`,
        { positive: '达到或超过目标', negative: '低于目标或延期', neutral: '未披露' },
        '以公司公告或行业主管部门数据为准。',
        ['公司公告', '能源主管部门数据'],
        180,
        '能源 / 电力'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 90 天内，电价或度电成本是否出现对${entity}不利的公开变化？`,
        { positive: '出现不利变化', negative: '未出现或改善', neutral: '数据不足' },
        '以官方电价文件或公司成本披露为准。',
        ['官方电价文件', '公司财报'],
        90,
        '能源 / 电力'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 180 天内，${entity} 的订单储备或回款周期是否改善？`,
        { positive: '改善', negative: '恶化', neutral: '基本持平' },
        '以公司财报或正式经营数据为准。',
        ['公司财报', '经营公告'],
        180,
        '能源 / 电力'
      ),
    ];
  }

  if (bucket === 'education') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 180 天内，${entity} 的招生/报到率是否达到公开目标？`,
        { positive: '达到或超过目标', negative: '低于目标', neutral: '未披露' },
        '以学校/机构官方公告或教育主管部门数据为准。',
        ['学校/机构公告', '教育主管部门数据'],
        180,
        '教育 / 人才培养'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 的就业率或起薪是否出现公开改善？`,
        { positive: '改善', negative: '下滑', neutral: '基本持平' },
        '以官方就业质量报告或第三方公开数据为准。',
        ['就业质量报告', '教育主管部门数据'],
        180,
        '教育 / 人才培养'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，是否有新的政策口径影响${entity}？`,
        { positive: '出台明确新政策', negative: '无新政策', neutral: '仅征求意见' },
        '以教育主管部门正式文件为准。',
        ['教育主管部门文件', '官方新闻发布会'],
        90,
        '教育 / 人才培养'
      ),
    ];
  }

  if (bucket === 'healthcare') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 180 天内，${entity} 的临床/审批是否推进到下一公开节点？`,
        { positive: '推进到下一节点', negative: '延期或终止', neutral: '无新披露' },
        '以监管机构公告或公司正式披露为准。',
        ['监管机构公告', '公司公告', '临床试验登记'],
        180,
        '医疗 / 生命科学'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 是否进入医保或获得新的准入？`,
        { positive: '获得准入', negative: '未获得或被拒', neutral: '仍在审评' },
        '以医保局/监管机构正式文件为准。',
        ['医保局公告', '监管机构公告'],
        180,
        '医疗 / 生命科学'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，${entity} 的处方渗透率/放量是否出现公开改善？`,
        { positive: '改善', negative: '下滑或停滞', neutral: '数据不足' },
        '以公司披露或第三方公开销售数据为准。',
        ['公司财报', '第三方销售数据'],
        90,
        '医疗 / 生命科学'
      ),
    ];
  }

  if (bucket === 'retail' || bucket === 'internet') {
    return [
      buildQuestion(
        1,
        bucket,
        `未来 90 天内，${entity} 的同店增长/MAU 是否出现公开改善？`,
        { positive: '改善', negative: '下滑或停滞', neutral: '未披露' },
        '以公司财报或官方经营数据为准。',
        ['公司财报', '官方经营数据'],
        90,
        bucket === 'retail' ? '消费 / 零售' : '互联网平台'
      ),
      buildQuestion(
        2,
        bucket,
        `未来 180 天内，${entity} 的库存周转/获客成本是否改善？`,
        { positive: '改善', negative: '恶化', neutral: '基本持平' },
        '以公司财报或正式经营指引为准。',
        ['公司财报', '经营指引'],
        180,
        bucket === 'retail' ? '消费 / 零售' : '互联网平台'
      ),
      buildQuestion(
        3,
        bucket,
        `未来 90 天内，${entity} 的客单价/ARPU 是否出现公开变化？`,
        { positive: '提升', negative: '下降', neutral: '基本持平' },
        '以公司披露或官方经营数据为准。',
        ['公司财报', '官方经营数据'],
        90,
        bucket === 'retail' ? '消费 / 零售' : '互联网平台'
      ),
    ];
  }

  return [
    buildQuestion(
      1,
      bucket,
      `未来 90 天内，${entity} 是否会就「${topic}」发布可核验的官方进展？`,
      { positive: '发布可核验进展', negative: '未发布或否认', neutral: '仅媒体传闻' },
      '以主体官方声明或可核验的公开文件为准。',
      ['官方声明', '公司/机构公告', 'Tier 1 媒体独立报道'],
      90,
      '通用事件验证'
    ),
    buildQuestion(
      2,
      bucket,
      `未来 180 天内，是否有至少 2 家独立信源确认该事件的后续落地？`,
      { positive: '至少 2 家独立确认', negative: '少于 2 家或出现否认', neutral: '仅同一信源转载' },
      '只统计彼此独立的信源；同一报道被转载不重复计数。',
      ['Tier 1 媒体', '官方公告', '监管部门文件'],
      180,
      '通用事件验证'
    ),
    buildQuestion(
      3,
      bucket,
      `未来 90 天内，${metric} 是否出现可量化的公开变化？`,
      { positive: '出现可量化变化', negative: '无明显变化', neutral: '数据不足' },
      '以该指标的公开数据源为准，需写明统计窗口。',
      ['公司财报/公告', '行业公开数据', '官方统计'],
      90,
      '通用事件验证'
    ),
  ];
}

/** 按行业生成用户立论前提，避免“技术突破/资本开支”这类跨行业默认值。 */
export function buildForecastPremises(article: NewsArticle): [string, string] {
  const bucket = domainBucket(article);
  if (bucket === 'film') {
    return [
      '超级 IP + 作者导演的组合仍处于资本溢价窗口，A24 有动力推进项目',
      '加兰与 A24 已有合作基础，项目已进入实质筹备/谈判阶段',
    ];
  }
  if (bucket === 'semiconductor') {
    return ['良率与产能按公开路线图爬坡', '关键客户订单未出现公开砍单或大幅下修'];
  }
  if (bucket === 'ev') {
    return ['月度交付与订单未出现公开下修', '电池成本与价格战未进一步恶化'];
  }
  if (bucket === 'ai') {
    return ['付费转化与调用量维持当前趋势', '推理成本未被上游涨价或算力约束打断'];
  }
  if (bucket === 'finance') {
    return ['政策利率路径与市场流动性维持当前预期', '信用利差未出现急剧走阔'];
  }
  if (bucket === 'energy') {
    return ['装机/并网进度按公开目标推进', '电价与补贴政策未出现重大不利变化'];
  }
  if (bucket === 'education') {
    return ['招生与就业政策维持当前口径', '机构未出现公开的重大资质或经营变化'];
  }
  if (bucket === 'healthcare') {
    return ['临床/审批按公开时间表推进', '监管与医保政策未出现重大不利变化'];
  }
  return ['原文关键主体未公开否认或撤回核心主张', '约定窗口内未出现重大突发政策或黑天鹅事件'];
}

/** 按行业生成可证伪触发线。 */
export function buildFalsifiableLine(article: NewsArticle, horizonDays: number): string {
  const bucket = domainBucket(article);
  const date = new Date();
  date.setDate(date.getDate() + horizonDays);
  const iso = date.toISOString().slice(0, 10);
  const metric = groundedWatchPointSet(article).metrics[0]?.label || '核心公开指标';

  if (bucket === 'film') {
    return `若在 ${iso} 前出现以下任一情况，则本次判断失效：① A24/加兰/发行方公开否认项目；② 加兰签约其他重工业新片导致档期冲突；③ A24 在投资者报告或季报中声明未来两年无单片超 1 亿美元的制作规划；④ Tier 1 媒体确认预算/档期大幅下调。`;
  }
  if (bucket === 'semiconductor') {
    return `若在 ${iso} 前，公司财报/法说会确认良率或产能目标下修，则本次判断失效。`;
  }
  if (bucket === 'ev') {
    return `若在 ${iso} 前，月度交付或单车毛利公开数据连续两期低于当前方向，则本次判断失效。`;
  }
  if (bucket === 'finance') {
    return `若在 ${iso} 前，政策利率、汇率或信用利差出现与判断相反的方向性变化，则本次判断失效。`;
  }
  return `若在 ${iso} 前，${metric} 未出现公开可核验的方向性变化，或出现相反证据，则本次判断失效。`;
}
