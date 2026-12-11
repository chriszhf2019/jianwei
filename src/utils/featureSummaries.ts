export type FeatureSummaryId =
  | 'home'
  | 'home-reading'
  | 'changes'
  | 'event-canvas'
  | 'card-ai'
  | 'card-7w'
  | 'card-trend'
  | 'card-risk'
  | 'card-related'
  | 'global-search'
  | 'ai-submit'
  | 'audio-brief'
  | 'persona'
  | 'intelligence-overview'
  | 'intelligence-signals'
  | 'intelligence-sources'
  | 'intelligence-regions'
  | 'intelligence-advisor'
  | 'situation-readout'
  | 'frequent-pattern'
  | 'topics'
  | 'region-matrix'
  | 'region-flow'
  | 'region-entities'
  | 'region-drill'
  | 'region-aggregate'
  | 'region-impact'
  | 'focus-overview'
  | 'focus-contracts'
  | 'focus-watchlist'
  | 'focus-butterfly'
  | 'focus-knowledge'
  | 'focus-graph'
  | 'focus-decisions'
  | 'focus-evaluation'
  | 'detail-seven'
  | 'detail-logic'
  | 'detail-identity'
  | 'detail-forecast'
  | 'detail-spectrum'
  | 'settings-profile'
  | 'settings-ai'
  | 'settings-feeds'
  | 'settings-taxonomy'
  | 'settings-radar'
  | 'settings-usage'
  | 'settings-backups'
  | 'settings-audit'
  | 'settings-users';

export interface FeatureSummarySpec {
  title: string;
  purpose: string;
  when: string;
  output: string;
  boundary: string;
}

export const FEATURE_SUMMARIES: Record<FeatureSummaryId, FeatureSummarySpec> = {
  home: {
    title: '今日新闻',
    purpose: '先看今日重点，再打开详情判断影响；统计口径和完整信息流放在后层。',
    when: '每天第一次进入，或需要回答「今天先看什么」时。',
    output: '今日重点、下一步行动、看板指标和完整信息流。',
    boundary: '只代表当前订阅语料的今日切片，不回退近 30 天充数；不等于全网，排序不等于重要性。',
  },
  'home-reading': {
    title: '阅读模式',
    purpose: '用不同信息密度展示同一批新闻，适应快速浏览或完整理解。',
    when: '时间有限时用脱水模式，需要解释时用通俗模式，需要完整信息时用标准模式。',
    output: '标准、通俗和脱水三种阅读排版。',
    boundary: '模式只改变呈现方式，不改变事实内容。',
  },
  changes: {
    title: '看变化',
    purpose: '只汇总关注对象与已关注事件在上次确认已读之后出现的新事实、证据冲突和判断变化。',
    when: '已经建立关注，需要快速判断哪些进展值得进入预测或决策时。',
    output: '按关注对象分组的变化简报；优先核对具体事件，再决定是否形成判断。',
    boundary: '「仅标记已读」只隐藏当前版本的提醒，不推进事件基线；后续出现新事实时会重新进入变化。只代表当前订阅语料，不代表全网事实变化。',
  },
  'event-canvas': {
    title: '事件证据画布',
    purpose: '把一个事件的多篇来源、主张、支持证据、相反证据和证据缺口放在同一处核对。',
    when: '从关注变化进入具体事件，需要先核对证据再形成预测或决策时。',
    output: '事件主张、证据关系、来源核验入口、预测依据选择和决策草稿；没有匹配关注对象时可在当前页新建并继续。',
    boundary: '事件聚合与证据关系可能受语料范围影响；来源链接存在不等于引述内容已逐字核验。',
  },
  'card-ai': {
    title: 'AI综合解读',
    purpose: '综合事实、影响和边界，并输出隶属度、支持证据、反对证据和不确定变量。',
    when: '需要快速形成初步判断，但不能只得到一个极端结论时。',
    output: '核心判断、灰度隶属度、三清单、反向风险和黑白决策。',
    boundary: '有密钥时仍是AI单模型推断，不是已核验事实；隶属度未校准，不等于真实概率。',
  },
  'card-7w': {
    title: '7W事件模型',
    purpose: '用What、Who、When、Where、Why、How、So What整理事件基本结构。',
    when: '需要先弄清事实，再进入判断和预测时。',
    output: '七个结构化事实或未说明项。',
    boundary: '有密钥时仍是模型结构化摘要，不是已核验事实；不替代原文。',
  },
  'card-trend': {
    title: '趋势模型',
    purpose: '按短期、中期、关键变量和失效条件推演可能变化。',
    when: '需要判断接下来可能往哪里走时。',
    output: '四行条件情景和观察信号。',
    boundary: '有密钥时仍是情景推演，不是概率预测，也不是已核验事实。',
  },
  'card-risk': {
    title: '风险模型',
    purpose: '主动寻找主要风险、误读、盲点和需要观察的指标。',
    when: '需要检查乐观判断遗漏了什么时。',
    output: '风险、误解、盲点和关注指标。',
    boundary: '有密钥时仍是对抗审稿提出的风险假设，不证明风险一定发生，也不是已核验事实。',
  },
  'card-related': {
    title: '关联背景',
    purpose: '从当前语料中查找同主体或同题材的旧闻，补充事件背景。',
    when: '当前新闻缺少前情，需要回看此前报道时。',
    output: '站内相关文章和原文链接。',
    boundary: '基于BM25文本相似度，只代表检索相关，不代表因果或事实一致。',
  },
  'global-search': {
    title: '全局搜索',
    purpose: '按关键词查找当前语料中的新闻、实体和关注线索。',
    when: '已经知道要查什么，不想逐页浏览时。',
    output: '匹配文章和可进入的详情入口。',
    boundary: '搜索范围是当前订阅语料，不是全网搜索。',
  },
  'ai-submit': {
    title: '分析外部文章',
    purpose: '提交站外新闻链接或正文，生成结构化解读。',
    when: '看到站外新闻，或手头有一段原文，希望用同一套认知流程读懂时。',
    output: '七要素、逻辑、影响和证据线索（模型推断）。',
    boundary: '输入材料质量决定输出质量；抓取正文不等于事实核验；AI 推断仍需对照原文核对。',
  },
  'audio-brief': {
    title: '今日音频简报',
    purpose: '把今日语料核心变化整理成短音频摘要。',
    when: '不方便阅读但需要快速了解今日情报时。',
    output: '语音简报和可回看的文本要点。',
    boundary: '语音生成为辅助摘要，不替代原文。',
  },
  persona: {
    title: '身份透镜',
    purpose: '按投资者、管理者、创业者等身份重新评估新闻影响。',
    when: '需要回答“这件事和我有什么关系”时。',
    output: '机会、风险、影响和行动建议。',
    boundary: '身份映射是分析框架，不是个性化投资建议。',
  },
  'intelligence-overview': {
    title: '最近态势概览',
    purpose: '汇总近窗（默认近 7 日）语料规模、信号强度、来源覆盖和主要赛道。',
    when: '需要看「最近一段时间」而不是仅看今天时。',
    output: '近窗态势、行动指引和关键指标。',
    boundary: '派生统计只描述近窗运行时语料，不代表总体世界；当日大盘请回首页。',
  },
  'intelligence-signals': {
    title: '最近信号观察',
    purpose: '在近窗语料上发现跨事件共振、时间分布和内容密度异常。',
    when: '需要寻找近几日热点、突变或潜在关联时。',
    output: '共振候选、热力时间和密度曲线。',
    boundary: '文本共振和时间聚集是启发式信号，不等于因果关系。',
  },
  'intelligence-sources': {
    title: '来源与实体',
    purpose: '检查语料来源完整性、实体覆盖和转载传播结构。',
    when: '需要判断某个热点是否只有单一来源时。',
    output: '来源健康、实体覆盖、转载和独立来源线索。',
    boundary: '来源数量增加不等于内容真实，可能仍基于同一原始消息。',
  },
  'intelligence-regions': {
    title: '地区观察',
    purpose: '从语料中发现地区集中、依赖和跨地区影响线索。',
    when: '需要先判断哪些地区值得深潜时。',
    output: '地区分布、依赖预警和深潜入口。',
    boundary: '地区标注来自AI或词典，范围仍需复核。',
  },
  'intelligence-advisor': {
    title: '行动与推演',
    purpose: '按需切换行动模板、AI 问询或情景假设，再把推演结果带回同一篇原文形成判断。',
    when: '已经确认变化值得行动，需要比较方案或做压力测试时。',
    output: '单一方法工作区、可核对证据、行动模板 / AI 回答 / 情景结果。',
    boundary: '行动模板和情景参数是编辑假设；语料命中只表示相关。只有回到同一篇证据保存预测或决策，才算推演进入判断。',
  },
  'situation-readout': {
    title: '态势解读',
    purpose: '把统计指标翻译成“怎么解读”和“下一步怎么做”。',
    when: '看到图表但不能直接判断含义时。',
    output: '来源、多源、单源、赛道集中度和行动指引。',
    boundary: '解读基于派生统计和启发式信号。',
  },
  'frequent-pattern': {
    title: '频发归因',
    purpose: '分析近期同类事件为什么集中出现，并给出替代解释。',
    when: '发现某个赛道或主体短期内频繁出现时。',
    output: '频发模式、候选原因、支持证据、反对证据和观察指标。',
    boundary: '候选原因不是已证实因果，来源集中也可能造成频发错觉。',
  },
  topics: {
    title: '专题档案',
    purpose: '把同一主体的多篇报道组织成时间线和长期脉络。',
    when: '需要从单条新闻上升到长期跟踪时。',
    output: '实体覆盖、来源数量、相关报道时间线和解读指引。',
    boundary: '自动档案表示报道集中度，不代表事实因果或企业基本面。',
  },
  'region-matrix': {
    title: '地区行业矩阵',
    purpose: '观察不同地区和行业的报道交叉分布。',
    when: '需要定位某地区最集中的产业主题时。',
    output: '地区和行业交叉计数矩阵。',
    boundary: '计数代表当前语料覆盖，不代表现实产业规模。',
  },
  'region-flow': {
    title: '跨区流动与阻尼',
    purpose: '从当前语料中供应链/关税/出口管制相关条目，归纳候选跨区域供应链航线。',
    when: '评估出海建厂、出口管制、供应链关税摩擦与跨国转运风险时。',
    output: '2-4 条候选航线卡，每条附链路概括、涉事实体与证据文章（可点开原文）。',
    boundary: '航线由 AI 仅依据当前语料归纳，语料不足或未配置 Key 时显示空态；不输出文章中没有的税率、交期等数字。',
  },
  'region-entities': {
    title: '主体抽样',
    purpose: '查看地区语料中反复出现的公司、机构和人物。',
    when: '需要找到地区热点背后的主要参与者时。',
    output: '主体样本和相关文章。',
    boundary: '共现不代表合作、投资或控制关系。',
  },
  'region-drill': {
    title: '三级下钻',
    purpose: '从地区逐步下钻到行业、主体和具体事件。',
    when: '需要从宏观地区分布进入单条事件时。',
    output: '逐层筛选后的文章集合。',
    boundary: '下钻是导航流程，不自动证明地区与行业存在因果。',
  },
  'region-aggregate': {
    title: '组合聚合',
    purpose: '组合多个地区和行业条件，查看共同出现的新闻。',
    when: '需要比较多个地区或产业组合时。',
    output: '组合筛选结果和文章集合。',
    boundary: '结果是当前语料交集，不代表现实世界同时发生。',
  },
  'region-impact': {
    title: '地区影响推演',
    purpose: '解释为什么事件在该地区出现，以及可能向哪里传导。',
    when: '已经选中某个地区和行业，需要判断外部影响时。',
    output: '原因、驱动因素、跨地区影响、观察指标和失效条件。',
    boundary: '条件情景推演，不是概率预测或事实裁决。',
  },
  'focus-overview': {
    title: '个人概览',
    purpose: '汇总判断链路当前卡点、到期预测、待复盘决策和相关关注材料。',
    when: '进入个人工作台时先看要处理什么。',
    output: '一条判断链路、优先案件和唯一下一步动作；视角与个人备忘默认收起。',
    boundary: '只展示当前账号的数据。',
  },
  'focus-contracts': {
    title: '预测验证',
    purpose: '把可证伪判断登记下来，并在到期后核对结果。',
    when: '已经形成明确预测，希望以后验证时。',
    output: '预测问题、时间窗、到期状态和结果记录；推演依据与方法课堂按需展开。',
    boundary: '未校准预测不能当作真实概率，结果必须按规则裁决。',
  },
  'focus-watchlist': {
    title: '关注',
    purpose: '集中管理关注对象、已关注事件与收藏文章，并查看它们对应的变化。',
    when: '希望长期跟踪特定主体或主题时。',
    output: '关注对象、已关注事件、收藏文章三个独立标签；概览数字可直达对应内容。',
    boundary: '处理优先级目前只作个人整理标记，不会自动发送即时通知或每日摘要。',
  },
  'focus-butterfly': {
    title: '个人材料推演',
    purpose: '从已收藏和已沉淀的个人材料出发，梳理一个变化可能传导到哪些主体、行业与决策。',
    when: '已经确认事件重要，且需要基于个人知识库推演二阶、三阶连带影响时。',
    output: '影响链、关联主体、可用证据与待核验假设。',
    boundary: '推演仅基于个人材料，是条件情景，不是已发生事实或概率预测；与情报中心的近期语料推演口径不同。',
  },
  'focus-knowledge': {
    title: '战略知识库',
    purpose: '把新闻中的事实、判断、证据和行动启示沉淀为可检索的个人材料。',
    when: '需要为后续研究、汇报或决策复盘保留结构化依据时。',
    output: '知识条目、来源链接、决策启示与可编辑标签。',
    boundary: '入库表示材料已被整理，不代表条目中的每条判断都已被事实核验。',
  },
  'focus-graph': {
    title: '知识图谱',
    purpose: '查看知识条目之间的主体、主题与引用关系，发现重复线索和知识空白。',
    when: '知识库已经积累多条材料，需要查找关联或断点时。',
    output: '实体节点、关系边和可回跳的原始材料。',
    boundary: '共现和文本关联不等于因果，图谱只用于导航与研究假设。',
  },
  'focus-decisions': {
    title: '决策与复盘',
    purpose: '冻结立约时的事件与证据，记录后续变化，并复盘原判断是否需要维持、调整或关闭。',
    when: '已经形成行动判断，并设置了明确的复盘日期时。',
    output: '决策快照、事件变化、复盘结论和下一复盘日期。',
    boundary: '复盘评价的是当时判断与后续证据的关系，不把事后结果倒推成当时必然可知。',
  },
  'focus-evaluation': {
    title: '质量评测',
    purpose: '管理标注任务、评价指标和评测数据集。',
    when: '需要验证模型或规则质量时。',
    output: '标注、一致性、分类和校准指标。',
    boundary: '样本不足时不能推断总体表现。',
  },
  'detail-seven': {
    title: '事实与证据',
    purpose: '整理新闻的事实、逻辑、影响、证据和扩展分析。',
    when: '需要完整理解单条新闻时。',
    output: '七要素、证据链、利益相关方和正反方博弈。',
    boundary: '事实与AI推断分开显示，生成内容仍需核验。',
  },
  'detail-logic': {
    title: '逻辑与影响',
    purpose: '展示事件因果链和多阶影响。',
    when: '需要理解事件如何传导到上下游时。',
    output: '逻辑树、变量权重和阶段性影响。',
    boundary: '逻辑结构是解释模型，不是已证实因果。',
  },
  'detail-identity': {
    title: '决策与行动',
    purpose: '按当前身份评估机会、风险和行动方向。',
    when: '需要把新闻转成个人或组织决策影响时。',
    output: '身份化影响、双向情景和行动清单。',
    boundary: '身份分析不构成个性化投资建议。',
  },
  'detail-forecast': {
    title: '推演与预测',
    purpose: '让用户和AI分别给出可验证预测，并记录到期结果。',
    when: '需要对某个明确命题做前瞻判断时。',
    output: '可证伪命题、主观概率、到期状态和结果账本；详细推演与差异诊断按需展开。',
    boundary: '未校准结果不能称为真实概率，必须按到期结果评估。',
  },
  'detail-spectrum': {
    title: '深度全览',
    purpose: '把事实、因果、证据、利益和推演排版成完整长文。',
    when: '需要系统通读全部认知维度时。',
    output: '一体化深度阅读页面。',
    boundary: '排版完整不等于每条推断都已证实。',
  },
  'settings-profile': {
    title: '用户与新闻兴趣',
    purpose: '设置昵称、兴趣领域和关注标签。',
    when: '希望首页优先展示自己关心内容时。',
    output: '兴趣筛选和关注范围。',
    boundary: '领域来自可编辑赛道词表（产品配置），不等于人工认证分类，也不是实时情报。',
  },
  'settings-ai': {
    title: 'AI通道',
    purpose: '配置AI供应商、模型和接口凭据。',
    when: '需要启用深度分析或更换模型时。',
    output: '当前生效的AI通道和模型。',
    boundary: '密钥只存服务端；有密钥时模型输出仍是推断，不是已核验事实。',
  },
  'settings-feeds': {
    title: '信源与摄取',
    purpose: '管理RSS来源并执行新闻抓取。',
    when: '需要增加媒体、修复来源或更新语料时。',
    output: '来源状态、摄取结果和语料规模。',
    boundary: '来源可访问不代表内容权威或事实正确。',
  },
  'settings-taxonomy': {
    title: '赛道词库',
    purpose: '调整赛道关键词，影响盲区、密度和领域匹配。',
    when: '现有词表造成误分类或遗漏时。',
    output: '更新后的赛道覆盖规则。',
    boundary: '赛道词是产品配置的编辑种子，词典匹配是启发式，不是实时情报，也不保证语义正确。',
  },
  'settings-radar': {
    title: '快捷关注词',
    purpose: '用关键词快速创建并关联关注对象。',
    when: '需要快速跟踪公司、技术或政策词时。',
    output: '关注对象和当前语料命中文章。',
    boundary: '关键词命中不代表事件重要或因果关系成立。',
  },
  'settings-usage': {
    title: 'AI用量',
    purpose: '查看调用次数、Token和参考费用。',
    when: '需要控制预算或排查调用异常时。',
    output: '真实调用记录和费用估算。',
    boundary: '只乘价格表里能唯一对应的公开标价。没有 token、型号对不上，或分不出缓存和峰谷时，不估算费用。',
  },
  'settings-backups': {
    title: '备份与恢复',
    purpose: '创建、校验和恢复数据库备份。',
    when: '迁移环境或进行高风险操作前。',
    output: '备份文件、哈希和完整性状态。',
    boundary: '恢复操作会替换数据库，必须明确确认。',
  },
  'settings-audit': {
    title: '审计记录',
    purpose: '查看关键操作的哈希链记录。',
    when: '需要追踪设置、用户、预测或备份变更时。',
    output: '操作人、时间、动作和完整性校验。',
    boundary: '审计证明记录未被修改，不证明业务内容正确。',
  },
  'settings-users': {
    title: '用户与审批',
    purpose: '创建用户、批准注册、调整角色和撤销会话。',
    when: '管理团队成员和访问权限时。',
    output: '用户状态、角色和审批结果。',
    boundary: '权限由服务端执行，前端隐藏不能代替权限控制。',
  },
};
