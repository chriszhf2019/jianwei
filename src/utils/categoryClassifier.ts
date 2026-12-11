import { NewsArticle } from '../types';

export type CanonicalCategory = 'AI' | '财经' | '科技' | 'IT' | '教育';

/** 可供分类纠偏选择的规范分类（不含历史别名） */
export const CANONICAL_CATEGORIES: CanonicalCategory[] = ['AI', '财经', '科技', 'IT', '教育'];

export interface CategoryTheme {
  name: CanonicalCategory;
  badgeCls: string;
  dotCls: string;
  desc: string;
}

export const CATEGORY_THEMES: Record<CanonicalCategory, CategoryTheme> & Record<string, CategoryTheme> = {
  'AI': {
    name: 'AI',
    badgeCls: 'bg-rose-50 text-rose-800 border-rose-200',
    dotCls: 'bg-rose-500',
    desc: '聚焦大模型、智能体、生成式 AI、推理基础设施、模型安全与企业 AI 应用',
  },
  '财经': {
    name: '财经',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotCls: 'bg-emerald-500',
    desc: '聚焦美联储与央行货币政策、宏观流动性、资本市场、财报数据与产业金融定价',
  },
  '科技': {
    name: '科技',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
    dotCls: 'bg-sky-500',
    desc: '聚焦半导体制造与光刻、先进封装、量子计算、新能源动力与硬核工程科研突破',
  },
  'IT': {
    name: 'IT',
    badgeCls: 'bg-purple-50 text-purple-800 border-purple-200',
    dotCls: 'bg-purple-500',
    desc: '聚焦软件工程、云计算、开源生态、数据库、开发者工具与网络安全',
  },
  '教育': {
    name: '教育',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    dotCls: 'bg-amber-500',
    desc: '聚焦高等教育、高校前沿科研、职业培训与产教融合、数字课堂与EdTech教育科技',
  },
  // 兼容旧别名映射
  '全球财经': {
    name: '财经',
    badgeCls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotCls: 'bg-emerald-500',
    desc: '聚焦美联储与全球央行货币政策、离岸流动性、汇率利率波动、债券与资本市场定价',
  },
  '科技前沿': {
    name: '科技',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
    dotCls: 'bg-sky-500',
    desc: '聚焦半导体制造、先进封装与Chiplet、晶圆物理极限、量子计算与前沿硬件',
  },
  'AI 前沿': {
    name: 'AI',
    badgeCls: 'bg-rose-50 text-rose-800 border-rose-200',
    dotCls: 'bg-rose-500',
    desc: '聚焦 AI Agent、大语言模型架构、智能体自主工作流与算法范式演进',
  },
  'AI 与软件': {
    name: 'AI',
    badgeCls: 'bg-rose-50 text-rose-800 border-rose-200',
    dotCls: 'bg-rose-500',
    desc: '旧分类别名，统一归入 AI 主领域',
  },
  '产业纵深': {
    name: '科技',
    badgeCls: 'bg-sky-50 text-sky-800 border-sky-200',
    dotCls: 'bg-sky-500',
    desc: '聚焦新能源车出海关税、动力电池、跨国供应链重构与高端工业制造实业',
  },
};

/**
 * 规范化赛道判定（互斥归类）：
 * 主体划分为「AI」、「IT」、「科技」、「财经」、「教育」五大核心领域
 */
export function getArticleCanonicalCategory(article: {
  category?: string;
  title?: string;
  subtitle?: string;
  summary?: string;
  tags?: string[];
  sourceUrl?: string;
  sourceName?: string;
}): CanonicalCategory {
  const cat = (article.category || '').trim();

  // 0. 信源特定领域白名单映射
  const src = `${article.sourceName || ''} ${article.sourceUrl || ''}`.toLowerCase();
  if (
    /sciencedaily\.com|education_learning|edsurge\.com|insidehighered\.com|moe\.gov\.cn|jyb\.cn|eol\.cn|edu\.cn|芥末堆|多知网|中国教育报/i.test(
      src
    )
  ) {
    return '教育';
  }
  if (/openai\.com|anthropic\.com|deepseek\.com|ai\.google|arxiv\.org/i.test(src)) {
    return 'AI';
  }

  // 1. 显式类别与旧别名直接归入五个核心领域
  if (
    cat === '教育' ||
    cat === '高等教育' ||
    cat === '职业教育' ||
    cat === '在线教育' ||
    cat === '智慧教育' ||
    cat === '高校' ||
    cat === 'EdTech' ||
    cat === 'Education' ||
    cat === 'Education & Learning'
  ) {
    return '教育';
  }

  if (
    cat === 'AI' ||
    cat === 'AI 前沿' ||
    cat === 'AI 与软件' ||
    cat === '人工智能' ||
    cat === '大模型' ||
    cat === 'Artificial Intelligence'
  ) {
    return 'AI';
  }

  if (
    cat === 'IT' ||
    cat === 'I T' ||
    cat === '信息技术' ||
    cat === '软件' ||
    cat === '计算机' ||
    cat === '云计算' ||
    cat === '互联网' ||
    cat === 'Information Technology'
  ) {
    return 'IT';
  }

  if (
    cat === '财经' ||
    cat === '全球财经' ||
    cat === '资本市场' ||
    cat === '宏观' ||
    cat === '金融' ||
    cat === '宏观金融' ||
    cat === '宏观经济' ||
    cat === 'Finance'
  ) {
    return '财经';
  }

  if (
    cat === '科技' ||
    cat === '科技前沿' ||
    cat === '半导体芯片' ||
    cat === '半导体' ||
    cat === '芯片' ||
    cat === '硬件' ||
    cat === '产业纵深' ||
    cat === '新能源' ||
    cat === 'Technology'
  ) {
    return '科技';
  }

  // 2. 标题、副标题、标签以及摘要关键词语义特征判定
  // 摘要常以「IT之家 11 月 28 日消息」开头；这类媒体署名不是报道领域，
  // 不去掉会让所有 IT之家的稿子因为一个 it 被判成 IT（本田智驾曾被这样误分）。
  const headline = `${article.title || ''} ${article.subtitle || ''} ${(article.tags || []).join(' ')} ${String(article.summary || '').slice(0, 400)}`
    .toLowerCase()
    .replace(/it之家|ithome\.com/gi, '');

  // 2.1 教育（强信号优先判定；但「高校/大学」单独出现且报道实质是科研/技术突破时，让位给 AI/科技/IT）
  // 只有「招生 / 课堂 / 师资 / 学位论文 / 教育部」这类明确指向教育行业的词才无条件归教育；
  // 「大学/高校/学院」属于机构词，需结合领域动作判定（例如「浙江大学团队用脑机接口治疗抑郁症」→ 科技）。
  // 「教育」「论文」「学习」「人才」「科研」单独出现时属于弱信号，留到 AI/财经/IT/科技 之后兜底。
  const EDUCATION_DOMAIN_STRONG =
    /高考|中考|考研|考公|考博|保研|双一流|985|211|教育部|教委|教育局|教育厅|留学生|留学|在校生|应届生|毕业生|校招|职业培训|学科|教学|教改|教案|导师|学位论文|学术论文|论文发表|产教融合|工匠学院|慕课|课堂|教师|师资|师范|师德|校长|中小学|双减|edtech|智慧教育|教育科技|研招|人才培养|学前|幼教|早教|家教|学位|文凭|通识课|通识教育|奖学金|助学金|学费|考证|四六级|雅思|托福|研学|育儿|青少年/i;
  const EDUCATION_DOMAIN_STRONG_EN =
    /\b(education|educational|school|schools|students?|teachers?|teaching|classroom|curricula|curriculum|pedagogy|edtech|campus|tuition|professors?|scholars?|academics?|degree|degrees|admissions?|k-12|kindergarten|preschool|childhood|child\s+development|cognitive\s+development|infancy|adolescent|teenagers?|dyslexia|literacy|stem\s+education)\b/i;
  const EDUCATION_INSTITUTION = /大学|高校|学院|大专|高职|中职|\b(university|universities|college|colleges)\b/i;
  // 弱信号：只在没有更强领域信号时才归教育
  const EDUCATION_WEAK = /教育|论文|学习|人才|科研|\b(learning|learners?)\b/i;
  if (
    EDUCATION_DOMAIN_STRONG.test(headline) ||
    EDUCATION_DOMAIN_STRONG_EN.test(headline) ||
    /教育|高校|教学|人才|科研|edu/i.test(cat)
  ) {
    return '教育';
  }
  const hasEduInstitution = EDUCATION_INSTITUTION.test(headline);

  // 2.2 AI（优先于 IT 和财经；教育强领域词已在上面处理）
  if (
    /人工智能|生成式\s*ai|大模型|语言模型|基础模型|智能体|多模态|推理模型|模型训练|模型推理|模型安全|模型架构|openai|anthropic|claude|chatgpt|gemini|deepseek|llm|agent/i.test(
      headline
    ) ||
    /\b(ai|llm|llms|genai|generative\s+ai|agent|agents|gpt|chatgpt|openai|anthropic|claude|gemini|deepseek|copilot|foundation\s+model|language\s+model|multimodal|model\s+safety|inference\s+model)\b/i.test(
      headline
    )
  ) {
    return 'AI';
  }

  // 2.3 财经：美联储、央行、利率、外汇、套利、债券、国债、股市、流动性、资本市场、财报、营收、利润、估值、融资、ipo、上市、银行、证券、通胀、货币政策、财政
  if (
    /美联储|加息|降息|欧央行|央行|利率|汇率|通胀|国债|债券|主权基金|套利|流动性|资本市场|股市|外汇|货币政策|金融|财政|财报|营收|利润|估值|融资|ipo|招股书|银行|证券|基金|行情/i.test(
      headline
    ) ||
    /\b(fed|rate\s+cut|rate\s+hike|inflation|treasury|bond|bonds|stock\s+market|wall\s+street|nasdaq|s&p|ipo|liquidity|central\s+bank|monetary\s+policy|forex|etf)\b/i.test(
      headline
    ) ||
    /财经|宏观|金融|资本/i.test(cat)
  ) {
    return '财经';
  }

  // 2.4 IT（软件、云计算、系统架构、数据库、开源、编程、网络安全）
  if (
    /\b(saas|api|app|apps|os|software|cloud|database|cybersecurity|linux|github|developer|developers|programming|code|coding|devops|backend|frontend|framework)\b/i.test(
      headline
    ) ||
    /数据中心|智算|超算|服务器|软件|操作系统|云计算|云原生|数据库|开源|github|linux|开发者|编程|代码|网络安全|信息安全|黑客|漏洞|运维|容器|架构师|程序员|微服务|前端|后端|互联网|信息技术|数码|数字生产力/i.test(
      headline
    ) ||
    /it|软件|云|代码|信息技术|software/i.test(cat)
  ) {
    return 'IT';
  }

  // 2.5 科技（硬件、半导体、芯片、先进封装、量子、物理极限、新能源、动力电池、光伏、储能、机器人、航天、卫星、超导、新材料、脑机接口与生物医药）
  if (
    /芯片|半导体|先进封装|chiplet|cowos|晶圆|台积电|日月光|光刻|hbm|集成电路|量子计算|物理极限|硬件|光模块|cpo|新能源|电动车|动力电池|光伏|储能|机器人|航天|卫星|超导|材料|生物医药|脑机接口|精准治疗|临床试验|基因编辑|合成生物/i.test(
      headline
    ) ||
    /\b(semiconductor|chip|chips|wafer|tsmc|lithography|quantum|superconductor|satellite|aerospace|robotics|battery|photovoltaic|brain-computer|bci|clinical\s+trial)\b/i.test(
      headline
    ) ||
    /科技|tech|硬件|芯片|制造/i.test(cat)
  ) {
    return '科技';
  }

  // 2.6 高校机构词或教育弱信号：没有 AI/IT/财经/科技 的明确指向时，归入教育
  if (hasEduInstitution || EDUCATION_WEAK.test(headline)) {
    return '教育';
  }

  // 默认兜底按科技
  return '科技';
}
