# 见微 Genway 产品功能说明（程序文档）

> 版本基线：2026-11-06，对应线上构建 `20261105-214111`（`new.velolabs.top`）。
> 文档原则：以当前代码为准；每个功能按「作用 / 实现 / 好处 / 优化」四段说明。
> 证据类型标注：`派生统计`（可由语料复算）、`AI 推断`（模型生成，非事实）、`配置项`（人工设置）、`已核验事实`（有原文/快照依据）。
> 产品铁律：用户可见数字必须可溯源；不可用显示诚实空态；不把编辑预设或推断包装成事实。

---

## 目录

1. [系统总览与数据流](#一系统总览与数据流)
2. [首页与阅读（11 项）](#二首页与阅读11-项)
3. [情报中心（7 项）](#三情报中心7-项)
4. [专题与地区（7 项）](#四专题与地区7-项)
5. [变化与事件工作流（补充）](#五变化与事件工作流补充)
6. [详情页认知（5 个主分区 + 2 个扩展）](#六详情页认知5-个主分区--2-个扩展)
7. [我的关注（4 项 + 5 个补充模块）](#七我的关注4-项--5-个补充模块)
8. [设置与治理（9 项）](#八设置与治理9-项)
9. [后台管理控制台（9 个标签页）](#九后台管理控制台9-个标签页)
10. [系统能力与运维](#十系统能力与运维)
11. [优化优先级汇总](#十一优化优先级汇总)
12. [附录：接口与数据表](#十二附录接口与数据表)

---

## 一、系统总览与数据流

### 1.1 技术栈与目录

- 前端：React 19 + Vite 6 + Tailwind CSS 4，组件位于 `src/components/`，派生算法位于 `src/utils/`。
- 服务端：Express 4 + TypeScript，通过 esbuild 打包为 `dist/server.cjs`，入口 `server.ts`，路由在 `src/server/routes/`，深度 AI 接口在 `src/server/deepEndpoints.ts`。
- 数据：Node 内置 `node:sqlite`，数据库文件默认 `data/corpus.db`（`JIANWEI_DB_FILE` 可覆盖），建表与迁移集中在 `src/server/database/connection.ts`。
- 配置：`data/settings.json`（API Key 用 `JIANWEI_SECRET` 加密）+ 环境变量；运行时可变配置存 `app_settings` 表（如首页排序权重）。
- 部署：nginx 以 `/var/www/news.velolabs.top/current` 为静态根，`/api/` 反向代理到 `127.0.0.1:3006`；Node 服务由 `jianwei.service` 常驻。

### 1.2 请求与数据流

```
RSS/站点
  → 定时抓取（scheduler.ts，默认 6 小时）
  → 解析/去重/合并同题（feeds.ts、corpus.ts）
  → 分类（categoryClassifier.ts）· 赛道（sectorTaxonomy.ts）
     · 地区（mentionRegion.ts）· 情绪（corpusMetrics.ts）
  → articles 表（payload JSON + 索引）
  → 正/反向 API（corpusRoutes.ts 等）
  → 前端派生（今日切片 filterToday、聚类 topicCluster、排序 rankingWeights、聚合 regionAggregation）
  → AI 技能（/api/skill/*、/api/enrich 等，结果落 article_analyses 缓存）
```

三条贯穿全站的设计约束：

1. **派生与推断分离**：统计类数字只来自语料计数；AI 字段单独标注「模型推断」。
2. **失败不伪造**：无 Key、无样本、抓取失败时显示不可用/空态，不用演示数据填充。
3. **可回溯**：统计口径以 `<details>` 折叠说明；原文、来源、证据逐条可查。

---

## 二、首页与阅读（11 项）

### 2.1 当日看板与情报流（`home`）

- **作用**：把当前订阅语料切成「今天」这一段，输出当日情绪、赛道分布、突发事件和新闻列表；回答「今天整体怎样」。
- **实现**：入口 `PrimaryNavTab=home`；视图 `src/components/home/HomeView.tsx`，指标条 `HomeHeroStatus.tsx`，每日重点 `DailyFocusSection.tsx`。数据由 `src/hooks/useCorpusStore.ts` 分页拉取 `GET /api/corpus`；今日切片用 `filterTodayBoardArticles`（`src/utils/articleTime.ts`）；情绪用 `sentimentCounts / toneFromNet`（`src/utils/corpusMetrics.ts`）；赛道用 `detectSectors`（`src/utils/sectorTaxonomy.ts`）；排序用 `rankDailyEvents`（`src/utils/smartBrief.ts`）。游客被服务端强制限制为 `GUEST_ARTICLE_LIMIT`（`corpusRoutes.ts`，默认 4 条）。
- **好处**：替代逐个刷 RSS；指标与列表同源，能当场复算；未登录也有可读的最小样本。
- **优化**：游客 4 条限制处显示「登录查看全部 N 条」的可点击提示；给情绪/赛道指标加样本窗口与分母的折叠口径；首页首屏对 `limit` 做快照并提供「加载更多」骨架屏。

### 2.2 阅读模式（`home-reading`）

- **作用**：同一批新闻提供标准 / 通俗 / 脱水三种信息密度，适配不同阅读预算。
- **实现**：`StandardModeFeed.tsx`、`TongsuModeFeed.tsx`、`DehydratedModeFeed.tsx`；通俗与脱水由批量技能 `POST /api/skill/plain`、`POST /api/skill/dehydrate` 生成，批量入口 `useBatchSkillRun.ts` 统一并发、失败重试与埋点上报。
- **好处**：不改变事实，只改变呈现密度；新手与老手共用一套语料。
- **优化**：批量生成前显示预计调用数与耗时；脱水模式补「展开原文」；模式选择持久化到 `user_preferences` 并在跨设备生效。

### 2.3 AI 综合解读（`card-ai`）

- **作用**：对单条新闻输出核心判断、灰度隶属度、支持证据、反对证据和不确定变量，避免单一极端结论。
- **实现**：卡片组件 `CardInsightBox.tsx` 调用 `POST /api/skill/interpret`；服务端经 `deepEndpoints.ts` 的 `runSkill` 统一处理，提示词版本 `skill-2026-10-25-v8`（`src/server/aiValidation.ts`），结果按 `skillKey + 内容哈希` 缓存到 `article_analyses`。
- **好处**：把「读完全文再判断」压缩成结构化输出，同时保留反证，降低确认偏误。
- **优化**：隶属度加「非概率、未校准」徽标；同文重复请求显示缓存命中时间；失败时给可重试错误码而非空白。

### 2.4 7W 事件模型（`card-7w`）

- **作用**：用 What / Who / When / Where / Why / How / So What 抽取事实骨架，显性化信息缺口。
- **实现**：`POST /api/skill/sevenw`；提示词版本 `skill-2026-10-25-v8`，修复链 `seven_elements_repair-2026-10-25-v1`；缺项统一提示「原文未说明」。
- **好处**：先对齐事实再进入判断，减少「观点先行」。
- **优化**：「So What」强制输出传导链而非口号；每个字段附原文句定位；七字段支持一键复制为结构化 Markdown。

### 2.5 趋势模型（`card-trend`）

- **作用**：按短期 / 中期 / 关键变量 / 失效条件做条件情景推演，不给伪概率。
- **实现**：`POST /api/skill/trend`，同一 `runSkill` 通道，结果缓存；输出为条件分支与观察信号。
- **好处**：把「新闻只讲已发生」补成可观察的未来分支，便于提前布点。
- **优化**：观察信号一键加入监控雷达（写入 `user_preferences`）；每个情景标注触发条件与证伪时间窗。

### 2.6 风险模型（`card-risk`）

- **作用**：对抗审稿，主动寻找主要风险、常见误读、盲点和需观察指标。
- **实现**：`POST /api/skill/risk`；提示词要求风险项对应原文事实或明确标为假设。
- **好处**：强制补反证，避免只看支持证据。
- **优化**：风险项增加「影响对象 / 触发条件 / 观察窗口」三列；与预测契约联动，风险触发即提醒复盘。

### 2.7 关联背景（`card-related`）

- **作用**：从站内语料检索同主体/同题材旧闻，补足事件前情。
- **实现**：`POST /api/skill/relatednews`；检索底座 `rankDocumentsBM25`（`src/utils/textRetrieval.ts`），范围是当前语料而非全网。
- **好处**：单篇新闻获得时间纵深；检索结果可点原文核对。
- **优化**：按「近 7 天 / 更早」分组；显示相似度分档，弱相关不混入；明确标注「检索相关，非因果」。

### 2.8 全局搜索（`global-search`）

- **作用**：对当前语料做关键词检索，返回文章与实体入口。
- **实现**：`SearchModal.tsx` → `GET /api/corpus` 过滤参数；SQLite FTS 表 `article_search`（`connection.ts` 中 `ensureArticleSearchFts`）提供全文索引，未启用时回退内存过滤。
- **好处**：信息流按时间排，搜索补足回溯能力；结果只来自已订阅语料，口径诚实。
- **优化**：支持「主体 + 时间窗」组合检索；命中词高亮；记录最近 10 条搜索到本地。

### 2.9 读懂新闻（`ai-submit`）

- **作用**：抓取站外链接正文或粘贴文本，套用同一套七要素/逻辑/影响流程。
- **实现**：`AnalyzeModal.tsx` → `POST /api/fetch-article`（抓取，`sourceRoutes.ts`，带 SSRF/私网限制）→ `POST /api/analyze`（`aiChatRoutes.ts`，提示词 `analyze-2026-09-12-v2`）；结果落 `article_analyses`。
- **好处**：站外信息不必换一套认知标准；抓取失败不阻断手动粘贴兜底。
- **优化**：展示抓到的正文供核对；反爬站点给明确原因与白名单提示；输出统一标注「模型推断」。

### 2.10 今日音频简报（`audio-brief`）

- **作用**：把今日语料核心变化整理成短音频 + 可回看文本。
- **实现**：`AudioBriefingModal.tsx` → `POST /api/briefing/chat`（`aiChatRoutes.ts`）生成脚本；播放使用浏览器 `window.speechSynthesis`，不依赖付费 TTS。
- **好处**：通勤场景可用；语音失败时文本仍在。
- **优化**：文本要点带原文跳转；显示条数与时长上限；失败态提供「改用文字简报」按钮。

### 2.11 身份透镜（`persona`）

- **作用**：按 6 类身份（二级市场投资者、企业决策与高管、科技创业者、产品经理、技术开发者、销售/市场）重新评估新闻影响。
- **实现**：身份定义 `src/data/intelligenceData.ts` 的 `USER_PERSONAS`；`CognitiveModelModal.tsx` 与详情页 `RelevanceIdentityTab.tsx`；AI 通道 `POST /api/skill/personaforecast`。
- **好处**：同一事实对不同角色给出不同的机会/风险/行动路径。
- **优化**：行动建议给「可验证的下一步动作 + 观察指标」；切换身份保留原文上下文；显式标注「非个性化投资建议」。

---

## 三、情报中心（7 项）

### 3.1 最近态势概览（`intelligence-overview`）

- **作用**：近窗（默认近 7 日）语料规模、信号强度、来源覆盖、主要赛道的派生统计与行动指引。
- **实现**：`IntelligenceHubView.tsx` 顶部 `StrategicMetricsBar.tsx`；快照接口 `GET /api/snapshot`（`corpusRoutes.ts`）汇总条数、来源、赛道；统计口径可回算到 `articles` 表。
- **好处**：首页只看今日，概览补足持续性判断；指标与语料同源。
- **优化**：窗口可切 7/14/30 日；每项指标显示样本数与分母；概览与首页指标共用同一派生函数，避免口径漂移。

### 3.2 最近信号观察（`intelligence-signals`）

- **作用**：发现跨事件共振、时间分布与密度异常。
- **实现**：`DynamicHeatTrendChart.tsx`、`DynamicSentimentTrendChart.tsx`、`SentimentHeatmap24h.tsx`、`IntelligenceDensityCurve.tsx`、`CrossEventNexusPanel.tsx`；AI 侧 `POST /api/intelligence/frequency`（`deepEndpoints.ts`），服务端用语料构造频发样本。
- **好处**：单条新闻看不出「同时发生」；热度与密度把共振显性化。
- **优化**：阈值（频次、时间窗）做成运行时配置并显示当前值；共振候选给出共同实体/共同词依据；图表支持导出 PNG。

### 3.3 来源与实体（`intelligence-sources`）

- **作用**：检查来源完整性、实体覆盖与转载传播结构，识别「看似多源、实为同源」。
- **实现**：`DataSourceHealthPanel.tsx`（`POST /api/conflicts`）、`EntityCoveragePanel.tsx`、`SyndicationPanel.tsx` → `GET /api/syndication/graph`；转载判定 `findSyndicationCandidates`（`src/utils/syndication.ts`）：正文 ≥200 字参与比较，标题相似度 ≥0.9，或标题 ≥0.45 且摘要相似度 ≥0.78。
- **好处**：把「多来源」与「独立验证」分开，避免被转载刷屏误导。
- **优化**：给「独立来源」写定义并显示判定依据；面板缓存用语料指纹（已实现 djb2 哈希）显示命中时间；单源热点加醒目标记。

### 3.4 地区观察（`intelligence-regions`）

- **作用**：发现地区集中、依赖与跨地区影响线索，作为深潜入口。
- **实现**：`MentionRegionAIPanel.tsx` → `POST /api/regions/annotate`、`POST /api/regions`、`GET /api/regions/status`；标注任务在 `src/server/annotations.ts`，每批 `BATCH=20`，地区枚举固定 8 类（中国大陆/美国/欧洲/日韩/东南亚/中东/拉美/其他），可 `persist:true` 写回 `regionMentions` 与 `article_regions` 表；词典兜底 `detectMentionRegions`（`mentionRegion.ts`）。
- **好处**：地区维度从单条新闻不可见；AI 标注可持久化复用，避免重复扣费。
- **优化**：主线地区唯一化（同一文章只归一个主地区）；标注进度显示剩余条数与失败原因；阈值收紧并给样例。

### 3.5 AI 战略顾问（`intelligence-advisor`）

- **作用**：基于当前语料的 RAG 问答，输出结构化回答、依据与边界。
- **实现**：`AIStrategicAdvisor.tsx` → `POST /api/strategic-advisor`（`aiChatRoutes.ts`）；服务端选材而非上传全量语料（P1-4），回答带引用；今日/全量热点在客户端按 `articleSortTime` 分桶（P3-8）。
- **好处**：搜索给文章，顾问给「针对问题的组织答案」；引用可回原文核验。
- **优化**：引用条目可点击跳转详情；回答下方显示本次检索范围与条数；支持追问并保留会话上下文。

### 3.6 态势解读（`situation-readout`）

- **作用**：把统计指标翻译成「怎么解读 / 下一步怎么做」。
- **实现**：`SituationReadoutPanel.tsx`；阈值集中在导出常量 `SITUATION_THRESHOLDS`（最小来源数 5、单源占比 0.6、头部赛道占比 0.5），建议文案同时显示「当前值 vs 阈值」。
- **好处**：图表给数字，解读给判断；阈值公开可解释。
- **优化**：每条解读附「依据指标 + 数值」脚注并链接到对应图表；阈值改为后台可配置。

### 3.7 频发归因（`frequent-pattern`）

- **作用**：解释同类事件为何集中出现，给候选原因、支持/反对证据与观察指标。
- **实现**：`FrequentPatternPanel.tsx` → `POST /api/intelligence/frequency`；服务端按实体/赛道频次筛选样本，AI 输出替代解释。
- **好处**：区分「真实变化」与「来源集中造成的错觉」。
- **优化**：观察指标一键加入监控雷达；显示样本数与时间分布；强制输出至少一条替代解释。

---

## 四、专题与地区（7 项）

### 4.1 专题档案（`topics`）

- **作用**：把同一主体的多篇报道组织成时间线与长期脉络。
- **实现**：`src/components/topics/TopicsView.tsx`；聚类由 `buildTopicClusters`（`src/utils/topicCluster.ts`，P1-6 改为倒排索引，避免 O(n²)）；媒体视角分级 `classifyMediaPerspective`；专题因果图 `TopicCausalGraph.tsx`、播报 `TopicPodcastModal.tsx`、失效提醒 `InvalidationAlertBanner.tsx`。
- **好处**：单篇新闻上升为可跟踪线索；聚类在本地完成，不额外调用 AI。
- **优化**：档案补「首次出现 / 最近更新 / 报道密度」三指标；支持导出时间线 Markdown；聚类阈值与最小簇大小可视化。

### 4.2 地区行业矩阵（`region-matrix`）

- **作用**：地区 × 行业报道交叉计数，定位某地区最集中的产业主题。
- **实现**：`RegionIntelligencePage.tsx` 的 `src/components/intelligence/RegionSectorMatrix.tsx`；计数来自当前筛选语料的 `detectSectors` + 地区标注；矩阵格点击下钻。
- **好处**：交叉关系无法从列表看出；计数可复算。
- **优化**：单元格低于样本阈值灰显；空格与 0 分开展示；显示每格样本数并可导出 CSV。

### 4.3 跨区流动与阻尼（`region-flow`）

- **作用**：从当前语料的供应链/关税/出口管制条目，归纳候选跨区域航线。
- **实现**：`src/components/intelligence/CrossRegionFlowPanel.tsx` → `POST /api/region/flows`；AI 仅依据当前语料归纳 2–4 条候选航线，每条附链路概括、涉事实体与证据文章。
- **好处**：把单点事件放回跨区传导路径；无依据时显示空态而非编造税率。
- **优化**：显式列出假设条件（语料范围、时间窗）；每条航线标注证据强度；支持切换「只看出境 / 只看入境」。

### 4.4 主体抽样（`region-entities`）

- **作用**：地区语料中高频出现的公司/机构/人物。
- **实现**：`EntitySamplePanel.tsx` → `POST /api/entities`（标注任务 `JOBS.entities`）；聚合改为纯函数 `pickEntitySampleArticles / buildEntityAggregate`（`src/utils/regionAggregation.ts`，P3-13），输入校验、去重、按次数排序均有单测。
- **好处**：地区标签太粗，主体才是行动单元；共现统计可复算。
- **优化**：主体加类型与出现趋势；区分「被提及」与「主动发声」；显示样本条数上限（默认 24/10）。

### 4.5 三级下钻（`region-drill`）

- **作用**：地区 → 行业 → 主体 → 事件逐层筛选。
- **实现**：`src/components/intelligence/ThreeLevelDrill.tsx` 维护层级筛选状态，筛选结果直接作用于文章集合；面包屑可回退。
- **好处**：避免一次性展示所有维度造成过载。
- **优化**：加「清除全部筛选」；每层显示剩余条数；支持 URL 参数保存筛选态便于分享。

### 4.6 组合聚合（`region-aggregate`）

- **作用**：多地区/多行业条件的交集筛选。
- **实现**：`ComboAggregate.tsx` → `buildComboAggregate(articles, limit=8)`（`regionAggregation.ts`），同输入稳定、共现去重、limit 截断，均有单测。
- **好处**：表达「A 且 B」，而不是单条件替代。
- **优化**：同时显示各条件单独计数与交集计数，帮助判断组合是否过窄；空交集给可操作建议。

### 4.7 地区影响推演（`region-impact`）

- **作用**：解释事件为何在该地区出现、可能向哪传导。
- **实现**：`MentionRegionAIPanel.tsx` → `POST /api/region/interpret`（提示词 `region-interpret-2026-09-13-v1`）；输入为选中地区+行业与该格样本，样本超过 12 篇时提示「推演仅取前 12 篇」；口径说明改为可展开 `<details>`（P3-11/12）。
- **好处**：给失效条件、不造概率；影响路径可回原文。
- **优化**：影响路径画成可点击链路；每条影响标注证据强度；推演输入样本可手动调整。

---

## 五、变化与事件工作流（补充）

### 5.1 今日变化简报（Change Brief）

- **作用**：把「关注对象 / 关注事件 / 待读更新 / 语料事件」相对某个对比起点发生的变化集中呈现。
- **实现**：`src/components/workflow/ChangeBriefView.tsx`；事件组装 `buildEventBundles`、变化判定 `isEventChangedSince`、关注匹配 `relatedEventsForWatchlist`（`src/utils/decisionWorkflow.ts`）；已读状态用 `followedEventHasUpdate / markFollowedEventSeen`（`src/utils/eventFollow.ts`）。
- **好处**：不必每次从头翻列表，只看「相对上次多了什么」。
- **优化**：对比起点可手动指定；每类变化显示新增条数与首次出现时间；空态给「先建立第一个关注对象」的可点击引导。

### 5.2 事件画布（Event Canvas）

- **作用**：围绕一个事件冻结决策上下文，展示结论/假设、来源时间线与证据画布，并生成决策草稿。
- **实现**：`EventCanvasView.tsx`；证据核验 `POST /api/source/inspect`（`sourceRoutes.ts`）；决策草稿由 `createDecisionPacketDraft` 生成，可保存到个人决策包。
- **好处**：证据与判断同屏，避免「先下结论再找证据」；上下文冻结后可复盘。
- **优化**：证据支持逐条取舍与批注；画布布局可保存；支持从画布直接发起预测契约。

### 5.3 关注事件（Followed Events）

- **作用**：对事件建立持续跟踪，记录新增文章与新增事实，标记已读。
- **实现**：`src/utils/eventFollow.ts`（`createFollowedEvent / createHistoricalBundle / followedEventNewArticleIds / followedEventNewFacts`）；事件数据随个人偏好保存。
- **好处**：把一次性阅读变成持续跟踪；「新增事实」而非「新增文章」减少噪音。
- **优化**：增加事件级提醒（站内 + 微信）；支持按事件导出更新日志；显示跟踪时长与更新频率。

---

## 六、详情页认知（5 个主分区 + 2 个扩展）

详情页 `NewsDetailView.tsx` 的认知分区定义见 `src/types.ts` 的 `CognitiveDetailTab`。

### 6.1 事实全貌与溯源（`seven_elements` / `detail-seven`）

- **作用**：单条新闻的七要素、证据链、利益相关方与正反博弈，事实与推断分区。
- **实现**：`SevenElementsTab.tsx`、`ArticleBodyParserSection.tsx`；数据来自 `POST /api/enrich`（提示词 `enrich-2026-10-26-v8`）与修复链 `causal-repair / seven-elements-repair / bull-bear-repair / stakeholder-repair`；证据逐句核验在 `sourceVerification.ts`，状态写入 `source_checks`（`verified_quote / quote_not_found / quote_too_short`）。原始正文折叠区 `#raw-article-body` 的段落带 `data-article-paragraph`，支持「在本文定位」并高亮（P3-17）。
- **好处**：把「读完」推进到「读懂」；每条推断有原文落点。
- **优化**：生成中显示分段进度；证据核验失败时给出重新抓取入口；七要素支持导出为 Markdown 并保留定位锚点。

### 6.2 底层逻辑与因果（`logic_tree` / `detail-logic`）

- **作用**：事件因果链 + 涟漪传导，含变量权重与阶段影响。
- **实现**：`LogicTreeTab.tsx`、`RippleEffectTab.tsx`、`InteractiveLogicAnnotation.tsx`、`EventEvolutionTimeline.tsx`。
- **好处**：新闻只讲结果，逻辑树补足传导路径。
- **优化**：空泛节点收敛而非硬凑；每条边标证据强度；支持节点级批注导出。

### 6.3 蝴蝶效应关联网（`butterfly_effect`）

- **作用**：D3 力导向的连带认知关联网，展示事件的多阶关联与反馈。
- **实现**：`ButterflyEffectGraph.tsx`；节点反馈 `GET/POST /api/causal-feedback`（`causalFeedbackRoutes.ts`，表 `causal_node_feedback`，`UNIQUE(user_id, article_id, node_id)`）；统计支持时间窗（0/30 天）与角色过滤，接口返回 `scope`（P3-18）。
- **好处**：把线性因果升级为网络视角；用户判断可沉淀为可统计的反馈。
- **优化**：节点反馈按角色分层展示（已实现）；增加「争议节点」高亮；支持导出网络图与反馈分布。

### 6.4 未来推演与预测（`forecast_arena` / `detail-forecast`）

- **作用**：用户与 AI 对同一可证伪命题分别给出预测，到期裁决并记录。
- **实现**：`ForecastArenaTab.tsx` → `POST /api/predict`（`aiChatRoutes.ts`）生成 AI 侧预测；命题质检 `PREDICTION_QUESTION_RULES`（`src/utils/predictionQuestions.ts`，硬性/建议规则计数显示）；契约落 `prediction_contracts`，裁决走 `POST /api/predictions/:id/resolve`、复核走 `POST /api/predictions/:id/reviews`。
- **好处**：让「我觉得」变成留痕、可复盘；命题质检降低含糊预测。
- **优化**：命题模板化（主体 + 指标 + 阈值 + 时间）；质检规则阈值后台可配；到期前 7 天自动提醒（站内 + 微信）。

### 6.5 切身决策与行动（`relevance_identity` / `detail-identity`）

- **作用**：按当前身份评估机会、风险与行动方向。
- **实现**：`RelevanceIdentityTab.tsx`；身份来自 `USER_PERSONAS`，AI 通道 `POST /api/skill/personaforecast`。
- **好处**：把公共新闻转成与自身角色相关的动作清单。
- **优化**：行动清单给优先级与验证方式；切换身份时保留同一原文上下文；显式标注非投资建议。

### 6.6 深度全览（`deep_spectrum` / `detail-spectrum`）

- **作用**：把事实、因果、证据、利益、推演排成一体化长文。
- **实现**：`DeepSpectrumTab.tsx`，复用各分区数据；证据补充 `POST /api/source/inspect`。
- **好处**：适合通读与写材料，不必在 tab 间跳转。
- **优化**：加目录锚点与阅读进度；导出 Markdown 保留证据链接；长文懒加载分段。

### 6.7 架构全景图（`architecture_diagram`）

- **作用**：用 Mermaid 与 AI 视觉模型展示因果传导与技术管线拓扑，并提供通俗比喻卡。
- **实现**：`ArchitectureDiagramTab.tsx`：边界前提与触发源 → 核心处理与转化 → 结果与反馈三段式；Mermaid 代码可直接复制。
- **好处**：复杂管线一图读懂；专业版与通俗版并存。
- **优化**：图节点可点击跳转到对应分区；导出 SVG/PNG；图规模超限时给降级提示。

### 6.8 智能简报与 AI 辨析（补充）

- **作用**：生成单篇智能简报，并可对文中细节做追问辨析。
- **实现**：`SmartBriefPanel.tsx`；辨析 `POST /api/ask-nuance`（`aiChatRoutes.ts`）；AI 侧错误统一经 `aiClientErrors.ts` 分类（额度不足、限流、超时等）。
- **好处**：无需离开详情页即可追问；错误原因可读。
- **优化**：辨析回答引用原文句；会话可保存到知识库；额度不足时提示切换模型或稍后再试。

---

## 七、我的关注（4 项 + 5 个补充模块）

### 7.1 个人概览（`focus-overview`）

- **作用**：汇总到期待办、关注事件、收藏与评测状态，作为个人工作台第一屏。
- **实现**：`MyFocusView.tsx` 的 `overview` 分区；契约到期用 `predictionDueInfo`（`predictionLedger.ts`），决策包到期用 `decisionDueInfo`（`decisionReviewSchedule.ts`），按 `overdue / due_today / due_soon / upcoming` 排序。
- **好处**：个人任务一屏收口，避免漏到期项。
- **优化**：从「计数」升级为「今日最该处理的 3 件事」并给排序理由；支持一键批量处理。

### 7.2 预测契约（`focus-contracts`）

- **作用**：登记可证伪判断，到期裁决，形成个人预测账本。
- **实现**：`MyFocusView.tsx` 的 `contracts` 分区；接口 `GET/POST /api/predictions`、`POST /api/predictions/:id/resolve`、`POST /api/predictions/:id/reviews`、`DELETE /api/predictions/:id`、`GET /api/predictions/export`、`POST /api/predictions/freeze`、`GET /api/predictions/snapshots`；表 `prediction_contracts`（含 `integrity_hash`、`owner_user_id`）、`prediction_outcome_reviews`（`UNIQUE(contract_id, reviewer)`）、`prediction_ledger_snapshots`。
- **好处**：强制留痕，校正「只记得猜对」的记忆偏差；快照/哈希可证明账本未被篡改。
- **优化**：按主题统计命中率与 Brier；到期微信提醒（已支持契约 handoff）；支持导出复盘报告（Markdown）。

### 7.3 关注与收藏（`focus-watchlist`）

- **作用**：管理关注标签、监控词、关注对象与收藏文章。
- **实现**：`WatchlistManager.tsx`、`AddRadarModal.tsx`；数据随 `user_preferences` 版本化保存，接口 `GET/PUT /api/preferences`（`authRoutes.ts`，带 `version` 乐观锁）；命中匹配 `monitorKeywords.ts` / `radarWatchlist.ts`。
- **好处**：公共信息流中的个人过滤器；跨设备一致。
- **优化**：显示每个监控词近 7 日命中数，帮助清理无效词；命中提醒给出「为何命中」与是否首次出现。

### 7.4 评测中心（`focus-evaluation`）

- **作用**：管理标注任务、指标与数据集，验证模型/规则质量。
- **实现**：`EvaluationLabPanel.tsx` → `GET /api/evaluation/queue`、`POST /api/evaluation/annotate`、`POST /api/evaluation/adjudicate`、`GET /api/evaluation/summary`、`POST /api/evaluation/freeze`、`GET /api/evaluation/gold-sets`、`POST /api/evaluation/import`；任务含 `sentiment`（情感词典）、`event_same`（同事件判断）；指标实现 `macroF1`、`expectedCalibrationError`、`precisionAtK`、`recallAtK`、`ndcgAtK`、`krippendorffAlphaNominal`（`src/utils/evaluationMetrics.ts`）；表 `evaluation_annotations / adjudications / gold_sets`。
- **好处**：改动后可判断「变好还是变坏」；gold set 可冻结复用。
- **优化**：分类器误判一键沉淀为 gold set；样本不足时显示功效提示；支持导入历史评测做回归对比。

### 7.5 知识库（补充）

- **作用**：把文章中的机制要点、行动启示与个人批注沉淀为战略知识条目，可搜索、编辑、导出 Markdown。
- **实现**：`KnowledgeBasePanel.tsx`；条目类型 `KnowledgeItem`（`src/types.ts`），随个人偏好持久化；支持手动录入与从文章沉淀。
- **好处**：阅读成果可复用，避免「读完就忘」。
- **优化**：条目自动抽取关键词与关联文章；支持标签树与全文检索；导出时保留原文链接。

### 7.6 知识图谱（补充）

- **作用**：把知识条目渲染为可缩放/拖拽的拓扑图，展示核心研判与逻辑传导链。
- **实现**：`KnowledgeGraphView.tsx`，节点/边来自知识条目与文章实体；可调引力间距、斥力强度、赛道过滤。
- **好处**：分散条目之间的结构关系可视化。
- **优化**：节点点击显示来源条目与原文；布局参数持久化；支持导出图片。

### 7.7 蝴蝶效应圆桌（补充）

- **作用**：以「种子事件 E₀ + 最新增量 ΔSignal」拆解三阶蝴蝶效应链条，并组织多角色 AI 专家圆桌辩论与历史沉淀。
- **实现**：`ButterflyRoundtablePanel.tsx`；链条与圆桌内容由 AI 生成，界面显示跨度与共振分。
- **好处**：把单事件放入跨时空传导框架；多角色辩论提供反对视角。
- **优化**：共振分给出计算口径与样本；圆桌结论可转为预测契约；支持固定角色配置。

### 7.8 决策包（补充）

- **作用**：冻结证据快照，记录当前判断、关键假设、替代解释、失效条件与复盘日期。
- **实现**：`DecisionPacketPanel.tsx` + `src/utils/decisionReview.ts` / `decisionReviewRecord.ts`；证据来自 `POST /api/source/inspect`；保存后按复盘日期到期提醒；微信提醒走 `POST /api/wechat/reminders/handoff`（`wechatReminderRoutes.ts`）。
- **好处**：决策与当时证据绑定，事后可追责/纠偏。
- **优化**：复盘时强制填写「假设是否成立」；到期自动生成复盘草稿；决策包支持版本对比。

### 7.9 认知偏差雷达与预测校准（补充）

- **作用**：统计主观概率出价分布（高置信占比等），并用 Brier / Log Loss 回测真实契约。
- **实现**：`CognitiveBiasRadarPanel.tsx`（出价均值、高置信占比，标注「非命中率」与口径说明）、`PredictionCalibrationPanel.tsx`（用户/模型命中数、Brier、Log Loss、月度回测，无回测日期时显示空态）。
- **好处**：把「过度自信」量化；校准指标可复核。
- **优化**：样本不足时显示最小样本要求；按主题拆分校准；支持导出校准报告。

---

## 八、设置与治理（9 项）

### 8.1 用户与新闻兴趣（`settings-profile`）

- **作用**：设置昵称、兴趣领域与关注标签，影响首页优先展示。
- **实现**：`SettingsModal.tsx` 个人页；`GET/PUT /api/preferences`，写入 `user_preferences`（带 `version` 乐观锁）；兴趣领域来自 `sectorTaxonomy.ts` 的赛道词表。
- **好处**：公共语料按个人兴趣过滤，减少无关信息。
- **优化**：每个兴趣显示近 7 日条数，避免选到无内容领域；兴趣变更后给「首页已更新」提示。

### 8.2 AI 通道（`settings-ai`）

- **作用**：配置 AI 供应商、模型与凭据。
- **实现**：`useAdminKeys.ts` → `GET/POST /api/settings`、`POST /api/ai/test`（`corpusRoutes.ts`）；供应商 `gemini | deepseek`（`src/server/ai.ts`），`AI_PROVIDER` 默认 `auto`；Key 仅存服务端，落盘前用 `JIANWEI_SECRET` 加密（`src/server/settings.ts`）。
- **好处**：任务可按能力/成本切模型；Key 不下发前端。
- **优化**：显示余额与最近调用错误；按技能指定模型；Key 轮换与失效预警。

### 8.3 信源与摄取（`settings-feeds`）

- **作用**：管理 RSS 来源并执行抓取/诊断。
- **实现**：`FeedHealthPanel.tsx`、`useAdminFeeds.ts` → `GET /api/feeds/status`、`POST /api/feeds/ping`、`POST /api/feeds/diagnose-contract`、`POST /api/feeds/ingest`（`corpusRoutes.ts`）；入站实现 `src/server/feeds.ts` + `scheduler.ts`（默认 6 小时，清理 45 天前外部语料）。
- **好处**：语料质量可运营；失效源可诊断。
- **优化**：按「最近成功时间 / 连续失败次数」排序并自动降权；抓取结果显示新增/去重/剪枝明细；支持单源试抓预览。

### 8.4 赛道词库（`settings-taxonomy`）

- **作用**：调整赛道关键词，影响盲区、密度与领域匹配。
- **实现**：后台 `TaxonomyTab.tsx` 编辑词表；匹配 `keywordMatches / detectSectors`（`sectorTaxonomy.ts`，含 `SECTOR_TAXONOMY` 与默认词表）；分类 `categoryClassifier.ts`（词典 + ML teacher/student 语境规则，已修 escape/去重/误判）。
- **好处**：系统性误判可人工校准，不必改代码。
- **优化**：加「用当前语料试跑」预览，显示受影响文章数与样例；支持词表版本回滚；分类置信度低时提示人工复核。

### 8.5 监控雷达 / 快捷关注词（`settings-radar`）

- **作用**：用关键词快速创建关注对象并持续命中。
- **实现**：`AddRadarModal.tsx`；命中匹配 `radarWatchlist.ts`，数据存 `user_preferences`。
- **好处**：不必每天重复搜索同一词。
- **优化**：命中提醒显示关键词来源（标题/正文/实体）与首次出现；支持命中频率上限防轰炸。

### 8.6 AI 用量（`settings-usage`）

- **作用**：查看调用次数、Token 与参考费用，控制预算。
- **实现**：`ai_usage_events` 表（`src/server/database/aiUsage.ts`）记录 provider/model/prompt/output/token/status；费用估算 `src/utils/aiPriceTable.ts`，只对能唯一匹配公开标价的记录估算，缺 token 或型号不匹配时不给数字。
- **好处**：成本透明，避免滥用或超支。
- **优化**：预算阈值告警；按技能显示平均 token 与失败率；明细导出 CSV。

### 8.7 备份与恢复（`settings-backups`）

- **作用**：创建、校验、恢复数据库备份。
- **实现**：后台 `AuditTab.tsx`（与审计同页）→ `GET/POST /api/admin/backups`、`POST /api/admin/backups/verify`、`POST /api/admin/backups/restore`（`adminRoutes.ts`）；备份实现 `src/server/database/backups.ts`；自动备份 `backupScheduler.ts`（默认 24 小时，启动后 5 分钟首跑，带 manifest 与哈希）。
- **好处**：数据是唯一不可再生资产；恢复有哈希校验与二次确认。
- **优化**：恢复前自动做一次安全快照；保留策略可配置（按天数/份数）；备份失败告警。

### 8.8 审计记录（`settings-audit`）

- **作用**：关键操作哈希链留痕，证明「谁在什么时间改了什么」。
- **实现**：`audit_events` 表（`src/server/database/audit.ts`），字段含 `previous_hash / integrity_hash`；接口 `GET /api/admin/audit`；登录、设置、用户、预测、备份、排序权重修改均写入。
- **好处**：异常变更可追查；记录不可编辑。
- **优化**：增加「异常变更」视图（批量删除、权限变更、连续失败登录）；支持导出签名审计包。

### 8.9 用户与审批（`settings-users`）

- **作用**：创建用户、批准注册、调整角色、撤销会话。
- **实现**：后台 `UsersTab.tsx`、`useAdminUsers.ts` → `GET/POST /api/users`、`PATCH /api/users/:id`、`POST /api/users/:id/reset-password`、`DELETE /api/users/:id/sessions`（`authRoutes.ts`）；注册默认待审批，登录成功下发 HttpOnly 会话 Cookie（`sessionCookie.ts`）；权限在服务端中间件校验（`authMiddleware.ts`）。
- **好处**：访客转正、离职撤权流程完整；前端隐藏不等于权限。
- **优化**：角色权限矩阵可视化；批量审批；离职一键撤销全部会话并冻结账号。

---

## 九、后台管理控制台（9 个标签页）

后台入口 `PrimaryNavTab=admin`，仅管理员可见；视图 `AdminConsoleView.tsx`。

| 标签页 | 作用 | 实现要点 | 优化 |
|---|---|---|---|
| 数据库与分析语料 | 查看语料/分析缓存规模，检索、删除、批量删除、重分析 | `GET /api/admin/database/overview`、`GET/DELETE /api/admin/database/analyses`、`POST /api/admin/database/analyses/batch-delete`、`POST /api/analyze`；表 `articles`、`article_analyses` | 删除前显示影响面（被引用分析数）；支持按时间窗清理 |
| 系统行为日志 | 用户行为与高频操作画像 | `POST /api/activity/log`、`POST /api/admin/behavior-insights`、`GET /api/admin/user-activity` | 增加异常行为告警；支持按用户导出 |
| 全局 AI 引擎与模型中枢 | 供应商/模型/Key 配置与连通测试 | `GET/POST /api/settings`、`POST /api/ai/test`、`GET /api/health` | 按技能绑定模型；Key 失效预警 |
| 全局信源管道与数据源 | RSS 增删、ping、诊断、抓取 | `/api/feeds/status|ping|diagnose-contract|ingest` | 源健康排序与自动降权 |
| 行业板块与关键词规则 | 赛道词库编辑 + 首页排序权重 + 纠偏反馈复核 + 批量成功率 | 词库 `TaxonomyTab`；排序权重 `GET/PUT/DELETE /api/admin/ranking-weights`（表 `app_settings`）；反馈 `GET /api/admin/user-feedback`、`POST /api/admin/user-feedback/:id/process`；批量指标 `GET /api/admin/batch-run-metrics` | 词库试跑预览；反馈批量处理；权重变更显示影响样例 |
| 用户账号与权限分配 | 用户/角色/审批/会话管理 | `/api/users*` | 权限矩阵；批量审批 |
| 使用情况与活跃画像 | 活跃度、技能使用、批量生成成功率（近 30 天） | `GET /api/admin/user-activity`；`GET /api/admin/batch-run-metrics`；表 `batch_run_events` | 增加留存与转化指标；按技能拆分失败原因 |
| 安全审计与数据备份 | 审计链查看、备份创建/校验/恢复 | `/api/admin/audit`、`/api/admin/backups*` | 异常变更视图；恢复前快照 |
| 用量与成本（并入活动/键页） | Token 与费用 | `ai_usage_events` + `aiPriceTable` | 预算告警；按技能成本 |

新增的三个运行时可调能力（P3 落地）：

1. **首页排序权重**：`GET /api/ranking-weights`（公开只读，游客可读）与 `GET/PUT/DELETE /api/admin/ranking-weights`；默认值以 `DEFAULT_DAILY_RANKING_WEIGHTS` 为准（`rankingWeights.ts`），写入 `app_settings('daily_ranking_weights')`，删除即恢复默认；首页「入选依据」可展开分项得分明细。
2. **纠偏反馈复核**：`user_feedback` 增加 `status / processed_at / processed_by`；后台按类型/状态/近 7 天/30 天筛选，可标记已处理或恢复待处理；反馈只供人工复核，不即时改变线上分类。
3. **批量生成埋点**：`batch_run_events` 记录 skill/total/succeeded/failed/duration/stopped_reason；`useBatchSkillRun.ts` 结束后上报 `POST /api/metrics/batch-run`，不阻塞界面。

---

## 十、系统能力与运维

### 10.1 认证与权限

- 登录：`POST /api/auth/login`，支持账号密码或 `accessToken`（`JIANWEI_AUTH_TOKEN`）。
- 会话：HttpOnly Cookie（`jw_` 前缀）+ `user_sessions` 表；Header 鉴权优先于 Cookie，Cookie 写请求做同源校验（CSRF 防线）。
- 角色：`admin / analyst / editor / viewer`；预设管理员由环境变量创建（`presetAdmin.ts`）。
- 游客：只读接口白名单（`authMiddleware.ts` 的 `isGuestReadRoute`），深度解读默认 1 次（`GUEST_DEEP_READ_LIMIT`，`authMiddleware.ts`），`/api/skill/plain` 不消耗额度；语料默认 4 条（`GUEST_ARTICLE_LIMIT`，`corpusRoutes.ts`）。

### 10.2 AI 技能通道

- 统一入口 `runSkill`（`deepEndpoints.ts`）：校验 Key → 构造 prompt → 调用 `ai.ts` → JSON 宽松解析（`src/utils/parseJsonLoose.ts`）→ 字段元数据（provider/model/promptVersion）→ 落缓存。
- 技能清单：`plain / dehydrate / interpret / sevenw / trend / risk / timeline / stakeholders / corelogic / debate / relatednews / personaforecast`，另有 `/api/enrich`、`/api/analyze`、`/api/strategic-advisor`、`/api/briefing/chat`、`/api/predict`、`/api/ask-nuance`。
- 缓存：`article_analyses`（按 analysis_key）+ 进程内 LRU（`src/server/cache.ts`）；语料哈希用 djb2（`SyndicationPanel` 与排序缓存）。
- 降级：无 Key 返回明确不可用；AI 错误分类见 `src/utils/aiClientErrors.ts`（额度不足/限流/超时），前端展示原因。

### 10.3 数据摄取与调度

- `scheduler.ts`：按 `FEED_INGEST_INTERVAL_MS`（默认 6 小时）抓取全部源，追加去重、合并同题来源、清理 45 天前外部语料，写审计。
- `feeds.ts`：RSS/Atom 解析、URL 规范化、正文抓取（私网与跨域限制由 `JIANWEI_ALLOW_PRIVATE_FEEDS / ALLOW_CROSS_DOMAIN_FEEDS` 控制）。
- 启动维护：语料索引（FTS、地区表）在 `openDatabase()` 中增量补齐，避免旧数据缺索引。

### 10.4 证据核验与来源可信

- `sourceVerification.ts`：抓取页面快照（`source_checks.page_text`），逐引句匹配，状态 `verified_quote / quote_not_found / quote_too_short`；旧版无快照记录在迁移时清理并重算。
- `src/utils/sourceAttribution.ts / src/utils/mediaAuthority.ts`：来源归属与媒体分级；`src/utils/sourceConsensus.ts`：多源共识模型。
- 原则：核验失败不隐藏，直接在详情页显示「未找到原句」。

### 10.5 微信提醒与小程序

- 链路：前端 `POST /api/wechat/reminders/handoff` 生成一次性 code（表 `wechat_reminder_handoffs`）→ 小程序 `navigateTo` 订阅页 → `POST /api/wechat/reminders/subscribe` 写 `wechat_subscriptions` → 服务端定时发送。
- 支持对象：决策包（`decision:<id>`）与预测契约（`contract:<id>`，P3 新增），`wechat.ts` 定期对账（契约不存在/非 pending/已到期则取消或更新）。
- 失败：记录 `attempts / last_error`，可查 `GET /api/wechat/reminders/status`。

### 10.6 备份、审计与发布

- 自动备份：`backupScheduler.ts`，默认每日一次，manifest + 哈希；手动接口见 8.7。
- 审计：哈希链（`previous_hash → integrity_hash`），覆盖登录、设置、用户、预测、备份、权重、反馈处理。
- 发布：`bash scripts/release-check.sh`（tsc → vite → esbuild → 纯净实例 smoke/functional）；生产为 releases + `current` 符号链接 + `jianwei.service` 重启；`/api/health` 回报 `build.bundleMtimeMs` 可校验是否加载新包。

---

## 十一、优化优先级汇总

| 优先级 | 事项 | 涉及功能 | 具体动作 |
|---|---|---|---|
| P0 | 游客样本提示 | 首页 | 在列表顶部显示「游客仅显示 4 条，登录查看全部 N 条」，点击进入注册 |
| P0 | AI 输出与事实分离标识 | 卡片/详情 | 所有 AI 字段统一「模型推断 · 未校准」徽标；隶属度加非概率说明 |
| P1 | 口径与阈值统一 | 情报中心/态势解读 | 阈值抽到共享常量并后台可配；每条解读带指标与数值 |
| P1 | 影响面预览 | 词库/权重/备份 | 保存前显示受影响文章数；恢复前自动快照 |
| P1 | 到期提醒闭环 | 预测契约/决策包 | 站内 + 微信提醒；到期自动生成复盘草稿 |
| P2 | 检索与聚类体验 | 搜索/专题/关联背景 | 主体+时间窗组合检索；相似度分档；结果分组 |
| P2 | 评测回归 | 评测中心 | 误判样例一键入 gold set；导入历史评测对比 |
| P2 | 导出能力 | 详情/专题/知识库 | 统一 Markdown/PNG 导出并保留原文与证据链接 |
| P3 | 性能与缓存 | 情报中心/首页 | 语料指纹缓存失效可视化；大语料分页与骨架屏 |

---

## 十二、附录：接口与数据表

### 12.1 主要接口分组

- 语料与快照：`GET /api/corpus`、`GET /api/snapshot`、`GET /api/settings`、`POST /api/settings`、`POST /api/ai/test`
- 信源：`GET /api/feeds/status`、`POST /api/feeds/ping`、`POST /api/feeds/diagnose-contract`、`POST /api/feeds/ingest`
- 分析：`POST /api/analyze`、`POST /api/enrich`、`POST /api/ask-nuance`、`POST /api/briefing/chat`、`POST /api/strategic-advisor`、`POST /api/predict`、`POST /api/conflicts`
- 技能：`POST /api/skill/{plain|dehydrate|interpret|sevenw|trend|risk|timeline|stakeholders|corelogic|debate|relatednews|personaforecast}`
- 地区与实体：`POST /api/regions`、`POST /api/regions/annotate`、`GET /api/regions/status`、`POST /api/entities`、`GET /api/entities/status`、`POST /api/region/interpret`、`POST /api/region/flows`
- 来源与转载：`GET /api/syndication/graph`、`POST /api/source/inspect`、`POST /api/source/reextract-evidence`、`GET /api/source/archive`、`POST /api/fetch-article`
- 预测契约：`GET/POST /api/predictions`、`POST /api/predictions/:id/resolve`、`POST /api/predictions/:id/reviews`、`DELETE /api/predictions/:id`、`GET /api/predictions/export`、`POST /api/predictions/freeze`、`GET /api/predictions/snapshots`
- 评测：`GET /api/evaluation/queue`、`POST /api/evaluation/annotate`、`POST /api/evaluation/adjudicate`、`GET /api/evaluation/summary`、`POST /api/evaluation/freeze`、`GET /api/evaluation/gold-sets`、`POST /api/evaluation/import`
- 认证与用户：`POST /api/auth/login|register|logout`、`GET /api/auth/me`、`GET/POST /api/users`、`PATCH /api/users/:id`、`POST /api/users/:id/reset-password`、`DELETE /api/users/:id/sessions`、`GET/PUT /api/preferences`
- 管理与运营：`GET /api/admin/status`、`GET /api/admin/audit`、`GET/POST /api/admin/backups`、`POST /api/admin/backups/verify|restore`、`GET /api/admin/database/overview`、`GET/DELETE /api/admin/database/analyses`、`POST /api/admin/behavior-insights`、`GET /api/admin/user-activity`、`GET /api/ranking-weights`、`GET/PUT/DELETE /api/admin/ranking-weights`、`GET /api/admin/user-feedback`、`POST /api/admin/user-feedback/:id/process`、`GET /api/admin/batch-run-metrics`
- 微信：`POST /api/wechat/reminders/handoff`、`POST /api/wechat/reminders/subscribe`、`GET /api/wechat/reminders/status`、`DELETE /api/wechat/reminders/:decisionId`
- 因果反馈：`GET/POST /api/causal-feedback`、`GET /api/admin/causal-feedback`

### 12.2 主要数据表（`src/server/database/connection.ts`）

| 表 | 用途 |
|---|---|
| `articles` | 语料主表（payload JSON、sort_time、来源、payload_hash） |
| `article_regions` | 文章-地区索引，供地区筛选/矩阵 |
| `article_search` | FTS 全文索引（可用时启用） |
| `article_analyses` | AI 分析结果缓存（按 analysis_key） |
| `source_checks` | 来源抓取与证据核验快照 |
| `ai_usage_events` | AI 调用记录（token/费用核对） |
| `audit_events` | 哈希链审计 |
| `users` / `user_sessions` | 用户、审批与会话 |
| `user_preferences` | 个人偏好（版本化 JSON） |
| `prediction_contracts` / `prediction_outcome_reviews` / `prediction_ledger_snapshots` | 预测契约、复核与账本快照 |
| `causal_node_feedback` | 蝴蝶效应节点反馈 |
| `wechat_reminder_handoffs` / `wechat_subscriptions` | 微信提醒交接与订阅 |
| `guest_usage` | 游客深度解读额度 |
| `evaluation_annotations` / `evaluation_adjudications` / `evaluation_gold_sets` | 评测标注、裁决与数据集 |
| `app_settings` | 运行时配置（首页排序权重） |
| `user_feedback` | 纠偏反馈（含处理状态） |
| `batch_run_events` | 批量生成埋点与成功率统计 |

---

## 维护约定

- 新增功能时，必须同时更新本文档对应条目与 `src/utils/featureSummaries.ts` 的边界说明。
- 任何用户可见数字，必须能指向「语料/表/接口」三类来源之一；无来源则显示空态。
- AI 相关描述一律保留「推断 / 未校准」限定词，不得改写为事实。
- 本文档为产品与实现说明，不替代 `scripts/release-check.sh` 的发布校验。
