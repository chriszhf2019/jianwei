import type { EvidenceTier, GradeLetter } from './shared/judgmentVocabulary';

export type PrimaryNavTab = 'changes' | 'home' | 'intelligence' | 'events' | 'topics' | 'region' | 'my_focus' | 'admin' | 'method';

export type WatchlistKind = 'company' | 'theme' | 'region' | 'policy' | 'thesis';
export type WatchlistStatus = 'active' | 'paused' | 'archived';
export type AlertLevel = 'instant' | 'daily' | 'in_app_only';

export interface WatchlistItem {
  id: string;
  ownerUserId: string;
  kind: WatchlistKind;
  title: string;
  aliases: string[];
  /** 由「快捷关注词」创建或关联时保留来源，便于统一管理。 */
  sourceRadarId?: string;
  thesis: string;
  keyAssumptions: string[];
  invalidationSignals: string[];
  alertLevel: AlertLevel;
  status: WatchlistStatus;
  relatedEntityIds: string[];
  relatedArticleIds: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 事件生命周期状态。
 * `dormant` 是 2026-12-14 补上的一档：派生只吃「最新 N 篇」截断窗口，
 * 掉出窗口 ≠ 事件消失。以前这种情况直接被 `retire`（`reason: not_in_snapshot`），
 * 于是线上活跃事件最长只有 5 天（实测最早 first_seen = 2026-12-08，14 天窗口内 8,857 篇 vs 上限 3,000 篇）。
 * 现在掉出窗口但成员仍在库里的，标 `dormant` 继续留存；只有成员被删或静默超期才退役。
 */
export type EventState = 'new' | 'changed' | 'stable' | 'resolved' | 'dormant';
export type ClaimVerdict = 'supported' | 'contested' | 'unsupported' | 'inference' | 'unknown';

export interface EventDelta {
  newFacts: string[];
  changedFacts: string[];
  contradictions: string[];
  missingEvidence: string[];
}

export interface EventRecord {
  id: string;
  canonicalTitle: string;
  summary: string;
  watchlistIds: string[];
  articleIds: string[];
  claimIds: string[];
  evidenceIds: string[];
  state: EventState;
  delta: EventDelta;
  firstSeenAt: string;
  lastChangedAt: string;
  sourceCount: number;
  independentSourceCount: number;
}

/** 关注事件时的证据状态快照：用于把"当时的证据强度"和"后来的结局"配对，避免事后口径。 */
export interface EvidenceSnapshot {
  /** 证据轴档位（唯一判据：独立来源数 + 逐字引文核验），证实率按它分组。 */
  tier: EvidenceTier;
  /** 同一档位的字母别名，纯显示；不要拿它做分组，verified 会裂成 A/C 两组。 */
  grade: GradeLetter;
  /** 独立来源数（同集团只算一家），与判据同口径。旧快照存的是来源名去重数，含义略宽。 */
  independentSources: number;
  contradictionCount: number;
  capturedAt: string;
}

export interface FollowedEvent {
  id: string;
  ownerUserId: string;
  eventId: string;
  title: string;
  evidenceSnapshot?: EvidenceSnapshot;
  category: string;
  articleIds: string[];
  knownArticleIds: string[];
  knownFacts: string[];
  knownClaims: Array<{
    text: string;
    verdict: ClaimVerdict;
  }>;
  versions?: EventVersionSnapshot[];
  lastChangedAt: string;
  lastSeenAt: string;
  followedAt: string;
  updatedAt: string;
}

export interface EventVersionSnapshot {
  id: string;
  capturedAt: string;
  articleIds: string[];
  facts: string[];
  claims: Array<{
    text: string;
    verdict: ClaimVerdict;
  }>;
  diff: {
    newArticleCount: number;
    newFacts: string[];
    strengthenedClaims: string[];
    challengedClaims: string[];
    resolvedQuestions: string[];
    openQuestions: string[];
  };
}

export interface ClaimRecord {
  id: string;
  eventId: string;
  text: string;
  verdict: ClaimVerdict;
  confidence?: number;
  generatedBy: 'human' | 'model' | 'deterministic';
  evidenceIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type EvidenceRelation = 'supports' | 'contradicts' | 'context' | 'missing';
export type EvidenceVerification =
  | 'unverified'
  | 'linked'
  | 'quote_verified'
  | 'quote_not_found'
  | 'quote_too_short'
  | 'blocked'
  | 'paraphrase';

export interface EvidenceRecord {
  id: string;
  eventId: string;
  claimId?: string;
  articleId?: string;
  relation: EvidenceRelation;
  sourceType:
    | 'primary_document'
    | 'official_statement'
    | 'reported_media'
    | 'user_document'
    | 'unknown';
  sourceName: string;
  sourceUrl?: string;
  publishedAt?: string;
  quote?: string;
  verification: EvidenceVerification;
  contentHash?: string;
  matchedOffset?: number;
  note?: string;
}

export type DecisionType = 'observe' | 'act' | 'avoid' | 'forecast';
export type DecisionStatus = 'draft' | 'committed' | 'tracking' | 'due' | 'reviewed' | 'archived';

export interface DecisionAction {
  ifCondition: string;
  thenAction: string;
  owner?: string;
}

export interface DecisionEventSnapshot {
  event: EventRecord;
  claims: ClaimRecord[];
  evidence: EvidenceRecord[];
  articles: Array<{
    id: string;
    title: string;
    sourceName?: string;
    sourceUrl?: string;
    publishedAt?: string;
    sourceDate?: string;
    date?: string;
  }>;
  frozenAt: string;
}

export type DecisionReviewOutcome = 'hold' | 'adjust' | 'close';

export interface DecisionReviewRecord {
  id: string;
  reviewedAt: string;
  eventVersionId?: string;
  eventVersionAt: string;
  originalThesis: string;
  originalConfidence: number;
  updatedThesis: string;
  updatedConfidence: number;
  outcome: DecisionReviewOutcome;
  nextReviewAt: string;
  summary: string;
  keyFacts: string[];
  strengthenedClaims: string[];
  challengedClaims: string[];
  integrityHash: string;
}

export interface DecisionPacket {
  id: string;
  ownerUserId: string;
  watchlistId: string;
  primaryEventId: string;
  /** 立约时的不可变事件快照；旧数据缺失时回退到主事件查询。 */
  eventSnapshot?: DecisionEventSnapshot;
  sourceEventVersionId?: string;
  sourceEventVersionAt?: string;
  decisionType: DecisionType;
  title: string;
  thesis: string;
  changeSince: string;
  claimIds: string[];
  evidenceIds: string[];
  keyAssumptions: string[];
  alternatives: string[];
  invalidationSignals: string[];
  action?: DecisionAction;
  confidence: number;
  reviewAt: string;
  status: DecisionStatus;
  integrityHash?: string;
  reviews?: DecisionReviewRecord[];
  createdAt: string;
  committedAt?: string;
  updatedAt: string;
}


export type HomeReadingMode = 'standard' | 'tongsu' | 'dehydrated';

export type CognitiveDetailTab = 
  | 'seven_elements'       // 事实：七要素 + AI 裁决
  | 'logic_tree'           // 推演：因果树 + 涟漪传导（两段合并）
  | 'butterfly_effect'     // 🦋 蝴蝶效应：D3 连带认知关联网 (Butterfly Effect Network)
  | 'relevance_identity'   // 身份：与我何干 (6大身份)
  | 'deep_spectrum'        // 通读：五层光谱深度全览
  | 'forecast_arena'       // 前瞻：人机预测擂台 (约定时间验证与方法论比对)
  | 'architecture_diagram'; // 🎨 架构：AI 架构全景图 (因果传导与技术管线拓扑)

export type DetailCognitiveTab = CognitiveDetailTab;

export type UserPersonaId = 
  | 'investor'     // 投资者
  | 'manager'      // 企业管理者
  | 'founder'      // 创业者
  | 'pm'           // 产品经理
  | 'dev'          // 开发者/工程师
  | 'sales_mkt';   // 销售/市场人员

export interface UserPersona {
  id: UserPersonaId;
  name: string;
  avatarIcon: string;
  tagline: string;
  focusKeywords: string[];
}

export type ReadingMode = 
  | 'classic'          // 经典报刊节奏（DeepSpectrumTab 内联实现）
  | 'fast_dialogue'    // 对话快读 (Axios · The Browser)
  | 'data_driven'      // 数据驱动 (Bloomberg · Nikkei Asia)
  | 'magazine'         // 现代杂志 (Kinfolk · 界面新闻)
  | 'immersive';       // 沉浸叙事 (NYT Longform · The Pudding)

export type ReadingDensity = 'comfortable' | 'compact';

/** 设置页可选的默认通读节奏。杂志和沉浸仍可在光谱页临时切换。 */
export type DefaultReadingRhythm = 'classic' | 'fast_dialogue' | 'data_driven';

export type SpectrumLayerType = 'micro_signal' | 'interests' | 'logic_chain' | 'data_signal' | 'deduction';

export interface SpectrumLayer {
  layer: SpectrumLayerType;
  name: string;
  color: string;
  headline: string;
  content: string;
  keyIndicators: string[];
}

export interface EvidenceItem {
  id: string;
  claim: string;
  sourceFact: string;
  reliability: string;
  confidenceScore: number;
  /** 模型给出的来源链接；有链接仅代表可点击核验，不代表平台已确认内容。 */
  sourceUrl?: string | null;
  /** 支持该论断的原文短引句。 */
  quote?: string;
  sourceName?: string;
  publishedAt?: string | null;
  sourceType?: 'primary_document' | 'official_statement' | 'reported_media' | 'unknown' | string;
  relation?: 'supports' | 'contradicts' | 'context';
  /** 由服务端派生，模型不能写入。 */
  verificationStatus?: 'linked' | 'unlinked';
  verificationNote?: string;
  matchedOffset?: number;
}

export interface IndustrySignal {
  sector: string;
  strength: number; // 0 - 100
  trend: 'up' | 'down' | 'neutral';
  detail: string;
}

export interface FastReadPoint {
  tag: string;
  text: string;
}

export interface NarrativeSection {
  chapter: string;
  paragraphs: string[];
}

// 7 Elements + AI Verdict
export interface SevenElementsData {
  what: string;
  who: string;
  when: string;
  where: string;
  why: string;
  how: string;
  soWhat: string;
  aiVerdict: {
    confidenceScore: number; // e.g. 92%
    volatility: '高' | '中' | '低';
    actionLevel: '行动' | '关注' | '观望';
    verdictSummary: string;
  };
}

export type SevenElements = SevenElementsData;

/** 七要素确定性质量闸门结果：实体召回、未披露矛盾、置信度阈值。 */
export interface SevenElementsQualityMeta {
  passed: boolean;
  issues: string[];
  repaired?: boolean;
  /** 服务端从原文扫描到的角色实体（导演/编剧/主演等），供 UI 复核。 */
  roleEntities?: string[];
}

/** 首页卡片按需生成的 7W 精简摘要；与详情页完整 sevenElements 分开存储，避免互相覆盖。 */
export interface SevenWSummary {
  what: string;
  who: string;
  when: string;
  where: string;
  why: string;
  how: string;
  soWhat: string;
}

/** 趋势为条件情景，不包含伪精确概率。 */
export interface TrendForecastData {
  shortTerm: string;
  midTerm: string;
  keyVariables: string;
  invalidation: string;
}

/** 风险审稿固定四问，便于快速阅读和逐项复核。 */
export interface RiskReviewData {
  mainRisk: string;
  misread: string;
  blindSpot: string;
  watchMetrics: string;
}

/** 首页卡片 AI 综合解读：判断、依据、影响与边界分开，避免与 7W 事实摘要混用。 */
export interface GrayscaleMembership {
  hypothesis: string;
  score: number; // 模型隶属度 0-100，不是校准概率
}

export interface GrayscaleAssessment {
  memberships: GrayscaleMembership[];
  evidenceStrength: '高' | '中' | '低';
  support: string[];
  oppose: string[];
  uncertain: string[];
  reverseRisks: string[];
  decision: '行动' | '持续观察';
  decisionReason: string;
}

export interface AiInterpretationData {
  core: string;
  basis: string;
  impact: string;
  limits: string;
  grayscale?: GrayscaleAssessment;
}

// Logic Tree Node
export interface LogicTreeNode {
  id: string;
  label: string;
  category: 'cause' | 'mid_effect' | 'market_impact';
  description: string;
  dataPoint?: string;
  children?: string[]; // node IDs
}

export interface VariableWeight {
  name: string;
  weight: number; // percentage (e.g. 35)
  impactDirection: 'up' | 'down' | 'neutral';
  description: string;
}

export interface LogicTreeData {
  rootCause: string;
  nodes: LogicTreeNode[];
  variableWeights: VariableWeight[];
}

// Persona Impact ("与我何干")
export interface PersonaImpactItem {
  personaId: UserPersonaId;
  coreImpact: string;
  opportunity: string;
  threatRisk: string;
  recommendedAction: string;
}

/** 概率带口径：AI 只给 低/中/高 估计，不做伪精确百分比 */
export type ProbabilityBand = '低' | '中' | '高';

/** 身份化「正反双向预测」（AI 情景 + 本地主线模型口径分离；AI 观点非事实结论） */
export interface PersonaForecastItem {
  personaId: UserPersonaId;
  /** 生成时间（ISO，服务端写回时打点） */
  generatedAt?: string;
  /** 主推演时间窗，如 “3-6 个月” */
  horizon?: string;
  /** 主线更可能利好 / 利空该身份，或方向不明 */
  directionBias?: 'positive' | 'negative' | 'mixed';
  bull: {
    scenario: string; // 正向情景：事件如何展开会兑现利好
    band: ProbabilityBand; // 情景兑现的概率带估计
    horizon?: string;
    payoff: string; // 最具体的受益点
    triggers: string[]; // 触发该路径的关键条件（若…则…）
    falsify: string[]; // 出现即证伪的信号
  };
  bear: {
    scenario: string; // 反向情景：事件如何展开会兑现风险
    band: ProbabilityBand;
    horizon?: string;
    impact: string; // 最具体的受损点
    triggers: string[];
    falsify: string[];
  };
  keyMonitor: string; // 一句话：盯什么来验证哪条路径更可能
}

export type PersonaImpact = PersonaImpactItem;

// Ripple Effect
export interface RippleStage {
  stage: '一阶影响' | '二阶影响' | '三阶影响';
  title: string;
  timeframe: string;
  items: string[];
  severity: '高' | '中' | '低';
}

export interface MultiSourceFact {
  sourceName: string;
  tier: 'Tier 1 顶级权威' | 'Tier 2 主流媒体' | 'Tier 3 行业论坛/自媒体' | string;
  stance: '正面' | '中性' | '负面' | '预警' | string;
  verified: boolean;
  excerpt: string;
}

export type KnowledgeGraphRole =
  | 'ip_owner'
  | 'developer'
  | 'author'
  | 'director'
  | 'producer'
  | 'vfx'
  | 'distributor'
  | 'merchandise'
  | 'platform'
  | 'regulator'
  | 'other';

export interface KnowledgeGraphNode {
  id: string;
  name: string;
  type: 'company' | 'tech' | 'policy' | 'market' | 'person' | string;
  relationToMain: string;
  /** 产业角色：决定在“IP 源头 → 制片/工业化 → 分销/衍生”三列中的位置。 */
  role?: KnowledgeGraphRole;
  /** 关系类型：所有权 / 改编授权 / 供应 / 发行 / 衍生 / 融资。 */
  relationType?: 'ownership' | 'adaptation' | 'supply' | 'distribution' | 'merchandise' | 'finance' | 'other';
  parentId?: string;
}

/** 蝴蝶效应因果图谱的层级（由根因到远期）。 */
export type CausalTier = 'root' | 'cause' | 'ripple1' | 'ripple2' | 'ripple3';

/** 从原文抽取的原子事实：两阶段因果图谱的第一阶段产物。 */
export interface CausalFact {
  id: string;
  /** 具体主体（公司/机构/人物/产品） */
  subject: string;
  /** 具体动作 */
  action: string;
  /** 动作对象/标的 */
  object?: string;
  /** 具体影响 */
  impact: string;
  timeWindow?: string;
  /** 原文逐字短引句；空字符串表示模型未能定位原文。 */
  evidenceQuote: string;
  /** 服务端确定性核验：引句是否逐字出现在标题/正文中。 */
  quoteVerified?: boolean;
  sourceField?: 'title' | 'content';
}

export interface CausalGraphNode {
  id: string;
  tier: CausalTier;
  /** 实体化节点标题：主体 + 动作 + 具体影响（禁止“供给侧变动”这类空话）。 */
  label: string;
  description: string;
  /** 上游节点：用于表达分叉/合流，而不是单线糖葫芦。 */
  parentIds?: string[];
  timeWindow?: string;
  confidence?: number;
  sectors?: string[];
  /** 该节点依据的事实表条目（由第二阶段模型填写，服务端校验）。 */
  factIds?: string[];
  /** 服务端从已核验事实中回填的原文引句，模型不能自报“已核实”。 */
  evidenceQuote?: string;
  evidenceVerified?: boolean;
}

export interface CausalGraphLink {
  source: string;
  target: string;
  label?: string;
}

/**
 * 显式因果图谱。由 /api/enrich 生成，服务端清洗后落库；
 * 旧数据没有该字段时，前端从 rippleEffect.stages 派生（并如实少画，不编造）。
 */
export interface CausalGraph {
  nodes: CausalGraphNode[];
  links: CausalGraphLink[];
}

export interface CausalGraphQualityMeta {
  /** 是否通过确定性质量闸门（节点数、分叉、套话、实体锚点）。 */
  passed: boolean;
  /** 未通过或修复时记录的问题说明（供审计与 UI 提示）。 */
  issues: string[];
  /** 是否经过一次模型修复重写。 */
  repaired?: boolean;
}

export interface RippleEffectData {
  stages: RippleStage[];
  knowledgeGraph: KnowledgeGraphNode[];
  multiSources: MultiSourceFact[];
  causalGraph?: CausalGraph;
  causalGraphQuality?: CausalGraphQualityMeta;
  /** 第一阶段抽取的事实表；节点证据引句由它回填。 */
  factTable?: CausalFact[];
}

// Full News Article
export interface EntityMention {
  /** 本地规范化后的稳定 ID；未知实体使用名称哈希，不做强制归并。 */
  id?: string;
  /** 模型返回的原始表面词，保留用于复核和实体链接。 */
  surface?: string;
  name: string;
  type: string;
  confidence: number;
  /** 仅在输入标题或摘要中逐字定位成功时写入。 */
  evidence?: {
    field: 'title' | 'summary';
    start: number;
    end: number;
    exact: true;
  };
}

export type RegionScope = 'mentioned' | 'event' | 'affected' | 'unspecified';

export interface RegionMention {
  region: string;
  confidence: number;
  scope: RegionScope;
}

/**
 * 英文原文新闻的中文注释（由摄取/翻译任务写回）。
 * - `translated`：已由 AI 翻译出标题与摘要的简体中文，界面可用它替换/并列展示。
 * - `untranslated`：检测到英文但尚无可用翻译（未配置 Key 或翻译失败），界面应如实标注。
 */
export interface ZhAnnotation {
  status: 'translated' | 'untranslated';
  titleZh?: string;
  summaryZh?: string;
  provider?: string;
  model?: string;
  generatedAt?: string;
  /** 未翻译时的诚实说明。 */
  note?: string;
}

export interface NewsArticle {
  id: string;
  title: string;
  subtitle: string;
  oneSentenceVerdict: string; // 一句话结论 / 解读
  category: string;
  tags: string[];
  /** 跨领域关联标签：政策、监管、供应链、地缘、财报、公司事件。 */
  relationTags?: Array<'policy' | 'regulation' | 'supply_chain' | 'geopolitics' | 'earnings' | 'corporate_event'>;
  date: string;
  timeAgo: string;
  readTimeMinutes: number;
  summary: string;
  coreQuote: string;
  quoteAuthor: string;
  sourceName: string;
  sourceDate: string;
  sourceCount: number;
  credibilityStars?: number; // 历史字段：兼容保留；运行逻辑已不读
  impactScope: '全球' | '区域' | '特定行业' | '本地' | string;
  changeVelocity?: '↑↑ 极快' | '↑ 快速' | '→ 稳定' | '↓ 放缓' | string; // 历史字段：兼容保留；运行逻辑已不读
  coverImage?: string;
  
  // Accessible / Tongsu mode content
  tongsuSummary: {
    simpleSay: string;       // 简单说
    whyExplanation: string;  // 为什么？（生活化比喻）
    whatItMeans: string;     // 这意味着什么？
    jargonTerms: string[];   // 涉及的可点击术语
  };

  // Dehydrated mode items
  dehydratedItems: {
    coreEntity: string;      // 例如: NVIDIA / 美联储
    keyAction: string;       // 核心动作/异动
    relatedCount: number;    // 相关新闻条数
    coreShifts: string[];    // 核心转变点 (3条)
    impactHighlights: string[]; // 影响亮点
  };

  // 4-Stage Cognitive Architecture
  sevenElements?: SevenElementsData;
  /** 七要素质量闸门结果（实体召回/未披露矛盾/置信度阈值）。 */
  sevenElementsQuality?: SevenElementsQualityMeta;
  /** 首页卡片 7W 精简摘要（按需生成，不替代完整七要素） */
  sevenWBrief?: SevenWSummary;
  /** 首页卡片 AI 综合解读（按需生成，属于模型推断） */
  aiInterpretation?: AiInterpretationData;
  logicTree?: LogicTreeData;
  personaImpacts?: PersonaImpactItem[];
  rippleEffect?: RippleEffectData;

  // Deep layers & Evidence
  spectrumLayers: SpectrumLayer[];
  evidenceChain?: EvidenceItem[];
  industrySignals?: IndustrySignal[];
  fastReadPoints?: FastReadPoint[];
  narrativeSections?: NarrativeSection[];
  isCustom?: boolean;
  /** 技能产物：AI 一句话解读（quickVerdictText）等，均为可复核文本（非事实结论） */
  quickVerdictText?: string | { text?: string };
  trendForecastText?: string | TrendForecastData | { text?: string };
  riskReviewText?: string | RiskReviewData | { text?: string };
  /** 全景时间轴：本篇之前的关键相关节点（AI 深读生成，date 正序） */
  backstoryTimeline?: Array<{
    date: string;
    event: string;
    relevance: string;
    /** 线索归属：标的史 / 主体史 / 行业史。 */
    thread?: string;
    /** 日期精度：day / month / year。 */
    precision?: 'day' | 'month' | 'year';
  }>;
  /** 影响力与利益相关方（AI 深读生成）：每方的受益/承压方向与强度 */
  stakeholderImpact?: Array<{
    name: string;
    type: string;
    direction: 'benefit' | 'pressure' | 'neutral';
    strength: number;
    why: string;
    /** 利益相关方角色：用于 2×2 对撞矩阵。 */
    role?: '极限承压方' | '最大得益方' | '双刃剑博弈方' | '观望对抗方' | '中性观察方';
    /** 该方手里的核心筹码。 */
    chips?: string;
  }>;
  /** 利益相关方质量闸门结果。 */
  stakeholderImpactQuality?: { passed: boolean; issues: string[]; repaired?: boolean };
  /** 底层逻辑分析（AI 深读生成）：本质一句话 + 核心逻辑 + 反直觉点 */
  coreLogic?: {
    essence: string;
    points: string[];
    counterIntuitive?: string;
    /** AI 判定的行业领域，用于选择机制验证指标。 */
    industryDomain?: string;
    /** 行业专属的机制验证盯盘指标（AI 生成；前端有确定性兜底）。 */
    watchMetrics?: Array<{ label: string; note: string }>;
  };
  /** 正反方博弈（AI 深读生成）：多空论点 + 分歧焦点 + 力量判断 */
  bullBearDebate?: {
    bull: Array<{ point: string; basis?: string }>;
    bear: Array<{ point: string; basis?: string }>;
    coreDispute?: string;
    read?: string;
    /** 结构化胜负判断：不由论点数量推断。 */
    verdict?: 'bull' | 'bear' | 'balanced' | 'conditional';
    /** 决定胜负的关键变量（胜负手）。 */
    keySwingFactor?: string;
  };
  /** 正反方博弈质量闸门结果。 */
  bullBearDebateQuality?: { passed: boolean; issues: string[]; repaired?: boolean };
  /** AI 补充相关报道线索（记忆召回，非实时联网） */
  relatedNews?: Array<{ title: string; media: string; why: string }>;
  /** 身份化「正反双向预测」（/api/skill/personaforecast 生成，按 personaId 累积） */
  personaForecasts?: PersonaForecastItem[];
  /** 由外部信源（RSS ingest）摄取：无深层认知字段，可触发 /api/enrich 懒加载补全 */
  isExternal?: boolean;
  /** 英文原文新闻标记（摄取时确定性判定），配合 zhAnnotation 为中文读者补中文注释 */
  isEnglish?: boolean;
  /** 英文新闻的中文注释（标题与摘要的简体中文翻译，未翻译时如实标注） */
  zhAnnotation?: ZhAnnotation;
  /** 外部信源原文链接（ingest 时写入） */
  sourceUrl?: string;
  /** 文章正文全文（若已通过页面抓取或入库获取） */
  content?: string;

  /** 正文真实字数：列表页只下发前 1200 字（全文走 GET /api/article/:id/body），界面用这个字段判断「有没有正文」而不是看截断后的长度 */
  contentChars?: number;
  /**
   * 服务端已确认「在来源页逐字命中过」的原句（每篇最多 2 条，随列表下发）。
   * 正文在列表里被截到 1200 字，命中句常落在截断之外，界面靠正文重撞指纹会漏掉档位；
   * 这个字段把结论本身交给界面，不再依赖能不能拿到全文。
   */
  verifiedQuotes?: string[];
  /** 认知生成的内容基准：full_article (基于正文全文) | rss_summary_only (仅根据 RSS 摘要) */
  contentBasis?: 'full_article' | 'rss_summary_only' | string;
  /** 同一事件的真实发布记录；用于识别跨媒体转载而不重复渲染文章。 */
  sourceOccurrences?: Array<{
    sourceName: string;
    sourceUrl: string;
    publishedAt?: string | null;
    title?: string;
  }>;
  /** 外部信源发布时间（RSS pubDate 原始串；用于 24H 到达热力等真实时间统计） */
  publishedAt?: string;
  /** AI 全量标注写回的内容涉事地区（/api/regions/annotate） */
  regionMentions?: RegionMention[];
  /** AI 全量标注写回的涉事主体（/api/entities/annotate） */
  entityMentions?: EntityMention[];
  /** 各 AI 字段的生成来源与版本；用于审计模型切换、提示词更新和缓存命中。 */
  aiFieldMeta?: Record<string, AiFieldMeta>;
}

export interface AiFieldMeta {
  generatedAt?: string;
  provider: 'gemini' | 'deepseek' | 'unknown';
  model: string;
  promptVersion: string;
  method: 'ai_generation' | 'legacy_unknown';
  certificationStandard: 'ai_single' | 'ai_consensus' | 'scenario' | 'unverified';
  calibrationStatus: 'uncalibrated';
}

export interface SourceInspectionResult {
  status:
    | 'verified_quote'
    | 'quote_not_found'
    | 'quote_too_short'
    | 'reachable_unverified'
    | 'blocked'
    | 'timeout'
    | 'too_large'
    | 'unsupported'
    | 'http_error'
    | 'network_error';
  requestedUrl: string;
  finalUrl?: string;
  httpStatus?: number;
  title?: string;
  canonicalUrl?: string;
  excerpt?: string;
  contentHash?: string;
  quoteFound?: boolean;
  matchedContext?: string;
  matchedOffset?: number;
  cached?: boolean;
  fetchedAt: string;
  reason?: string;
  /** 页面自带的 schema.org ClaimReview。没有该标记时不出现。 */
  claimReviews?: Array<{
    claimReviewed: string;
    url?: string;
    authorName?: string;
    datePublished?: string;
    ratingLabel?: string;
    ratingValue?: number;
    bestRating?: number;
    worstRating?: number;
  }>;
}

// Intelligence Hub Types
export interface MarketStatusMetrics {
  optimismScore: number; // e.g. 68
  optimismTrend: number; // e.g. +12%
  policySensitivity: number; // e.g. 82
  policyTrend: number; // e.g. +8%
  techBreakthroughs: number; // e.g. 17
  techTrend: number; // e.g. +23%
  netOptimism: number; // e.g. +18
  optimismRatio: number; // e.g. 68%
  pessimismRatio: number; // e.g. 32%
  majorSignals: number; // e.g. 8
  importantChanges: number; // e.g. 23
  normalEvents: number; // e.g. 127
}

export interface HeatmapCell {
  category: string;
  timeSlot: string; // '00:00' | '04:00' | '08:00' | '12:00' | '16:00' | '20:00' | '24:00'
  intensity: number; // 0 to 5 (0=none, 5=peak)
  reason: string; // 为什么这个时间段突然变热？
  triggerArticles: string[];
}

export interface HeatmapTimeSlot {
  time: string;
  intensity: number;
  label: string;
}

export interface IntelligenceDensityPoint {
  hour: string;
  count: number;
  burstEvent?: string;
}

export interface SourceHealthData {
  healthScore: number; // e.g. 92
  tier1Ratio: number; // 38%
  tier2Ratio: number; // 44%
  tier3Ratio: number; // 18%
  stars5Ratio: number; // 62%
  stars4Ratio: number; // 27%
  stars3Ratio: number; // 8%
  stars2Ratio: number; // 2%
  stars1Ratio: number; // 1%
  activeConflicts: SourceConflictCase[];
  overallHealthScore?: number;
  tierBreakdown?: {
    tier1: number;
    tier2: number;
    tier3: number;
  };
  credibilityDistribution?: {
    stars5: number;
    stars4: number;
    stars3: number;
    stars2: number;
    stars1: number;
  };
  conflictCases?: SourceConflictCase[];
  totalSourcesMonitored?: number;
}

export interface SourceConflictCase {
  id: string;
  topic: string;
  sourcesStance: Array<{
    source: string;
    stance: '正面' | '中性' | '负面' | string;
    claim: string;
  }>;
  aiJudgment: string;
  confidenceScore: number;
}

export interface BlindspotItem {
  id: string;
  sector: string;
  coverageRatio: number; // e.g. 15% (under-covered)
  alertMessage: string;
  recommendedTopic: string;
  missedKeyPoint: string;
  category?: string;
  coveragePercent?: number;
  mainstreamBiasDesc?: string;
  blindspotFinding?: string;
  actionGuidance?: string;
}

export interface TomorrowForecastItem {
  id: string;
  rank: number;
  event: string;
  probability: number; // e.g. 82%
  potentialImpact: string;
  disclaimer: string;
  category?: string;
  eventName?: string;
  impactExpected?: string;
  evidenceCount?: number;
}

export interface RadarKeyword {
  id: string;
  keyword: string;
  count: number;
  countChange: string; // e.g. +42%
  sentimentTrend: string; // e.g. +18%
  marketAttention: string; // e.g. +67%
  level: 'red' | 'orange' | 'green';
  recentNewsTitle: string;
}

export interface TopicCluster {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  articleCount: number;
  updatedAt: string;
  summary: string;
  coreConflict: string;
  tags: string[];
  /** 仅编辑部种子索引携带：用于全局搜索命中实体词（如“英伟达”“硫化锂”） */
  keywords?: string[];
  articleIds: string[];
  timeline: Array<{
    date: string;
    milestone: string;
    impact: string;
  }>;
}

export interface TerminologyDefinition {
  term: string;
  category: string;
  simpleExplain: string;
  metaphor: string;
  oppositeTerm?: string;
  oppositeExplain?: string;
  memoryRule: string;
  exampleContext: string;
}

// Cross-Event Synergy & Hidden Nexus
export interface CrossEventSynergy {
  id: string;
  title: string;
  resonanceLevel: '突变级共振' | '结构级交汇' | '周期级传导';
  resonanceScore: number; // 0 - 100
  articleIds: string[]; // 2 or more articles
  articleTitles: string[];
  hiddenNexusTheme: string; // 底层暗线主题 (e.g. 算力能耗与物理电网的硬性碰撞)
  sharedBottleneck: string; // 共同底层瓶颈
  synergyChain: Array<{
    step: string;
    sourceArticle: string;
    mechanism: string;
  }>;
  jointImpacts: {
    firstOrder: string;
    secondOrder: string;
    thirdOrder: string;
  };
  aiJointVerdict: string;
  recommendedAction: string;
}

// ==========================================
// Superforecasting & Human-AI Prediction Arena
// ==========================================
export type AIModelChoice = 
  | 'deepseek-r1' 
  | 'gemini-2.5-pro' 
  | 'deepseek-v3' 
  | 'gemini-3.7-flash'
  | 'jianwei-local'; // 见微本地加权引擎（确定性规则，不是在线模型）

export interface ModelProviderInfo {
  id: AIModelChoice;
  name: string;
  provider: 'DeepSeek' | 'Google' | 'OpenAI' | 'Anthropic';
  tag: string;
  badgeBg: string;
  badgeText: string;
  description: string;
  specialty: string;
}

export interface PresetPredictionQuestion {
  id: string;
  question: string;
  category: string;
  horizonDays: number;
  horizonLabel: string;
  baseRateHistory: string; // e.g. "历史同类技术跨越平均耗时 14.2 个月，基准成功率 38%"
  /** 判定口径：以什么公开信息、什么标准判定命题成立/不成立。 */
  resolutionCriteria?: string;
  /** 判定为“是”的明确条件。 */
  yesCriteria?: string;
  /** 判定为“否”的明确条件（含到期未表态）。 */
  noCriteria?: string;
  /** 核验来源：官方公告、财报、指定媒体或数据库。 */
  evidenceSources?: string[];
  /** 行业领域，用于指标与口径展示。 */
  domain?: string;
  defaultOptions: {
    positive: string;
    negative: string;
    neutral?: string;
  };
}

export interface UserPredictionInput {
  question: string;
  selectedDirection: 'positive' | 'negative' | 'neutral';
  directionText: string;
  confidenceScore: number; // 0 - 100
  targetHorizonDays: number;
  targetVerificationDate: string;
  corePremises: string[]; // 用户立论前提
  falsifiableIndicator: string; // 用户自设可证伪关键触发指标
  userNotes?: string;
}

export interface AIPredictionOutput {
  modelChoice: AIModelChoice;
  modelName: string;
  modelRationale: string;
  direction: 'positive' | 'negative' | 'neutral';
  directionText: string;
  confidenceScore: number; // 0 - 100；具体语义由 probabilityKind 决定
  /** model_estimate=模型估计概率；direction_strength=本地方向强度，不是概率。 */
  probabilityKind?: 'model_estimate' | 'direction_strength';
  /** 未经本地历史样本校准时，界面不得把它作为真实概率或“基准达成率”展示。 */
  calibrationStatus?: 'uncalibrated' | 'empirically_calibrated';
  certificationStandard?: 'heuristic' | 'ai_single' | 'prediction_uncalibrated' | 'prediction_calibrated';
  baseRatePercentage?: number; // 仅在存在真实历史样本时才是基准概率
  causalLogicChain: Array<{
    step: string;
    deduction: string;
  }>;
  keyAssumptions: string[];
  counterIntuitiveBlindspot: string; // AI 发现的反直觉认知盲区
  falsifiableTriggers: string[]; // 触发该预测失效的硬性量化指标
  verdictSummary: string;
  /** 在线 reasoner 模型的思考链原文（如 DeepSeek reasoning_content），本地引擎无此字段 */
  thinkingTrace?: string;
}

export interface MethodologyLessonItem {
  id: string;
  title: string;
  authorOrOrigin: string; // e.g. "菲利普·泰特洛克《超级预测》"
  principle: string;
  explanation: string;
  actionablePractice: string;
}

export interface CognitiveGapReport {
  probabilityDelta: number; // User - AI (e.g. +23%)
  sentimentDivergence: '过度乐观溢价' | '审慎保守折价' | '变量权重分歧' | '高度共识协同';
  divergenceDiagnosis: string;
  blindspotComparison: {
    userFocused: string;
    aiHighlighted: string;
    divergenceReason: string;
  };
  methodologyLessons: MethodologyLessonItem[];
}

/** 事件结局登记：H2（证据强度是否预测后续证实）的数据单元。 */
export type EventOutcomeVerdict = 'confirmed' | 'refuted' | 'undetermined';

export interface EventOutcomeRecord {
  eventId: string;
  title: string;
  verdict: EventOutcomeVerdict;
  /** 登记时间（ISO）。 */
  labeledAt: string;
  /** 结局发生的自然日。 */
  observedAt: string;
  /** 登记时所依据的证据强度快照；一旦写入不回改。 */
  tier: EvidenceTier;
  sourceCount: number;
  contradictionCount: number;
  /** follow：关注事件时就记下了；label：登记结局时才有快照（有事后偏差风险，分析时单列）。 */
  snapshotTiming: 'follow' | 'label';
  caliberVersion: string;
  note?: string;
}

export interface PredictionContract {
  id: string;
  articleId: string;
  /** 签约时关联的事件；聚合案件时优先于 articleId 推断。 */
  eventId?: string;
  articleTitle: string;
  articleCategory: string;
  question: string;
  /** 人类可读的契约编号，如 FC-20261025-A24-0092。 */
  contractNumber?: string;
  /** 判定口径与核验来源：到期时按此判定，避免事后解释。 */
  resolutionCriteria?: string;
  evidenceSources?: string[];
  /** 仲裁条款：明确“是/否/到期未表态”的判定方式。 */
  resolutionOracle?: {
    yesCriteria: string;
    noCriteria: string;
    sources: string[];
  };
  /** 结算考评规则（Brier Score / 天梯）。 */
  scoringRule?: string;
  domain?: string;
  watchMetrics?: Array<{ label: string; note: string }>;
  createdAt: string;
  /** 命题签发时可用的数据截止时间，防止使用未来信息回测。 */
  dataCutoffAt?: string;
  targetVerificationDate: string;
  userPred: {
    direction: 'positive' | 'negative' | 'neutral';
    directionText: string;
    confidence: number;
    premises: string[];
    falsifiableIndicator: string;
  };
  aiPred: {
    modelName: string;
    direction: 'positive' | 'negative' | 'neutral';
    directionText: string;
    confidence: number;
    verdict: string;
  };
  gapSummary: string;
  status: 'pending' | 'verified_hit_user' | 'verified_hit_ai' | 'verified_both_win' | 'verified_both_miss';
  actualOutcome?: string;
  outcomeEvidence?: string;
  outcomeSourceUrl?: string;
  outcomeSourceName?: string;
  resolutionDate?: string;
  reflectionNotes?: string;
  brierScore?: number; // 0 (perfect) - 2 (worst)
  ledger?: 'server' | 'local';
  integrityHash?: string;
  integrityValid?: boolean;
  dueState?: 'resolved' | 'overdue' | 'due_today' | 'due_soon' | 'upcoming' | 'invalid';
  daysUntilDue?: number | null;
  outcomeReviews?: Array<{
    reviewer: string;
    decision: 'confirm' | 'dispute';
    notes?: string;
    createdAt: string;
    integrityValid: boolean;
  }>;
  reviewStatus?: 'provisional' | 'confirmed' | 'disputed';
  reviewCount?: number;
  confirmationCount?: number;
  disputeCount?: number;
}

// ==========================================
// 个人判断档案 (Personal Judgment Archive, 3.0 P6)
// 判断一旦写下不覆盖；复评只追加记录，旧判断与旧复评永久保留。
// ==========================================

export interface JudgmentBaseline {
  capturedAt: string;
  articleCount: number;
  articleIds: string[];
  claims: Array<{ text: string; verdict: ClaimVerdict }>;
  independenceGroups: string[];
}

export type JudgmentStatus = 'open' | 'confirmed' | 'refuted' | 'revised' | 'withdrawn';

export interface JudgmentReview {
  id: string;
  reviewedAt: string;
  trigger: 'manual' | 'outcome';
  /** 本次复评看到的事件状态（快照，不回写基线）。 */
  articleCount: number;
  newArticleIds: string[];
  verdictChanges: Array<{ text: string; from: ClaimVerdict; to: ClaimVerdict }>;
  newIndependenceGroups: string[];
  summary: string;
  note: string;
  statusAfter?: JudgmentStatus;
  /** 本次复评看到的状态快照；下一次复评以它为比较基准（不覆盖判断基线）。 */
  snapshotArticleIds: string[];
  snapshotGroups: string[];
  snapshotClaims: Array<{ text: string; verdict: ClaimVerdict }>;
}

export interface PersonalJudgment {
  id: string;
  ownerUserId: string;
  eventId: string;
  eventTitle: string;
  question: string;
  judgment: string;
  basis: string;
  confidence: number;
  horizonDays: number;
  status: JudgmentStatus;
  baseline: JudgmentBaseline;
  reviews: JudgmentReview[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 研究进展记录（3.0 增量 · 连续研究）：围绕事件/文章的提问与答复只追加，
 * 用于把「问过什么、结论是什么」沉淀下来，并与判断、知识库互相引用。
 */
export interface ResearchLog {
  id: string;
  ownerUserId: string;
  eventId?: string;
  articleId: string;
  articleTitle: string;
  question: string;
  answer: string;
  /** 回答是否走了 AI 失败回落（未生成内容） */
  fallback?: boolean;
  createdAt: string;
}

// ==========================================
// 战略知识库沉淀数据契约 (Knowledge Base)
// ==========================================

export interface KnowledgeItem {
  id: string;
  articleId?: string;
  /** 来源追溯：从事件判断/研究进展沉淀时记录来源 id（3.0 增量） */
  sourceEventId?: string;
  sourceJudgmentId?: string;
  title: string;
  category: string;
  tags: string[];
  sourceName?: string;
  publishedAt?: string;
  oneSentenceVerdict: string;
  keyTakeaways: string[];
  coreMechanisms?: string;
  decisionImplication?: string;
  personalNote?: string;
  createdAt: string;
}

// ==========================================
// Snapshot（服务端 /api/snapshot 派生数据契约）

// ==========================================

export interface SnapshotMeta {
  generatedAt: string;
  corpus: string; // 'curated' | 'live'
  corpusSize: number;
  demo: boolean; // 无真实信源/无 Key 时为 true
  note?: string;
}

export interface SnapshotDerived {
  categoryCounts: Record<string, number>;
  /** 历史兼容字段：恒为空对象。运行逻辑已不读 credibilityStars，不再派生星级分布。 */
  starDistribution: Record<number, number>;
  /** 历史兼容字段：恒为空对象。运行逻辑已不读 changeVelocity，不再派生速度分布。 */
  velocityCounts: Record<string, number>;
  tagFrequency: Array<{ tag: string; count: number }>;
  sourceStats: { total: number; avgPerArticle: number };
  traceableCount?: number;
  /** AI 涉事地区标注（/api/regions/annotate 写回后才有） */
  regionMentionDistribution?: Array<{ region: string; weight: number }>;
  regionAnnotatedCount?: number;
  /** 来源构成与可追溯计数，不合成健康分 */
  sourceHealth?: {
    total: number;
    externalCount: number;
    curatedCount: number;
    distinctExternalHosts: number;
    topSources: Array<{ name: string; count: number }>;
    withOriginalLink: number;
    withTimestamp: number;
    fullyTraceable: number;
    knownGroupCount: number;
    unknownDomainCount: number;
  };
  /** 赛道覆盖扫描。低覆盖是相对候选，不是全局盲区 */
  blindspots?: {
    total: number;
    matchedTotal: number;
    maxCount: number;
    coveredSectorCount: number;
    lowCoverage: Array<{ sectorId: string; name: string; count: number; samples: string[] }>;
  };
  /** 最近窗口的赛道热度。share 是占比，不是概率 */
  tomorrowWatch?: {
    corpusSize: number;
    totalWindow: number;
    maxCount: number;
    list: Array<{ sectorId: string; name: string; keywords: string[]; count: number; share: number }>;
  };
  /** 近 30 天到达热力。六种行列组合都按同一计数口径，intensity 只是相对峰值分级 */
  arrivalHeat?: import('./utils/arrivalPanels').ArrivalHeatBundle;
  /** 2 小时槽到达密度。按来源、按赛道从同一批计数拆出 */
  density?: import('./utils/arrivalPanels').DensityCurveSnapshot;
  /** 跨篇信号重叠前 5 对。共振分是加权统计，不是因果强度 */
  crossEvent?: import('./utils/arrivalPanels').CrossEventSnapshot;
}

export interface SnapshotResponse {
  meta: SnapshotMeta;
  derived: SnapshotDerived;
  notYetDerived: string[];
}
