# 见微 Genway 3.0 · 模型驱动架构审计报告

- 审计日期：2026-11-29
- 审计对象：`/Users/zhaohf/Downloads/app002/jianwei-main`（线上 3.2.2 / release `20261129-1145`）
- 方法：只读代码审计 + 线上 SQLite 只读统计（`/opt/jianwei/data/corpus.db`，文件最后写入 2026-11-29 10:47，查询时刻 11:50 左右）。不以文件名或文档推断模型存在，所有结论均对应到实际读写代码。
- 范围：本阶段只审计与设计，不改代码、不迁移数据、不动页面。

---

## 0. 一句话结论

见微已经有一套**可运行的事实与证据骨架**（Article / Source / Event / Claim / Evidence / Timeline / PredictionContract），但其中 **Claim 和 Evidence 目前是“标题派生层”，不是事实陈述层**；研究问题、假设、判断、知识分散在浏览器本地与多个互不引用的表里；专题与跨事件关联是页面内即时计算，没有进入共享模型。因此现状更接近“模型雏形 + 页面驱动”，不是“模型驱动”。

---

## A. 当前真实架构图

```
L1 来源层
  RSS/Atom（44 条 sources 记录，27 条启用）→ 抓取 → 原始正文/摘要
        │
L2 数据处理层（服务端，同步）
  feeds.ts 抓取解析 → corpus 内存语料 → articleEventMap
  buildEventBundles()（前后端共用同一函数）→ 事件聚合
  processingPipeline / 队列：补正文、引句核验、AI 分析（按需）
        │
L3 持久层（SQLite，39 张真实表）
  articles / article_content_stats / article_regions / article_analyses
  events / event_articles / event_edits / event_overrides / event_timeline
  claims / evidence / claim_evidence / claim_conflicts / evidence_revisions
  sources / source_checks / source_coverage_daily
  prediction_contracts / prediction_outcome_reviews / prediction_ledger_snapshots
  shadow_judgments / after_action_reviews / event_outcome_reviews
  users / user_sessions / user_preferences / user_feedback / audit_events …
        │
L4 智能层（按请求调用，不建模型）
  /api/analyze、/api/ask-nuance、/api/briefing/chat、/api/predict
  输出 sevenElements / logicTree / evidenceChain / grayscale / causalGraph
  结果多数随响应返回，只有 /api/analyze 路径写 article_analyses
        │
L5 体验层（React，页面驱动）
  首页 / 看变化 / 做判断 / 事件库 / 专题 / 地区 / 结构分析 / 文章详情 7 个 Tab
  研究案、判断草稿、关注、雷达词、知识条目大多在 localStorage，
  登录用户经 /api/preferences 整体覆盖式同步
```

关键事实：**同一个 `buildEventBundles()` 既在服务端落库，也在浏览器里即时重算**；浏览器首页的“变化”不走 `/api/events`，而事件库、事件详情走数据库。两套读取路径目前结果一致，但属于同一逻辑的两份运行时。

---

## B. 当前真实模型清单

| 对象 | 是否存在 | 真实存储位置 | 谁写入 | 谁读取 | 唯一 ID | 版本/历史 | 来源引用 |
|---|---|---|---|---|---|---|---|
| Source | 是 | `sources` 表 | 管理端/初始化 | `/api/admin/sources`、来源核验 | `id` | 只有 payload 与更新时间 | domain、url |
| Document（文章） | 是 | `articles.payload` JSON + 6 个列 | 抓取管线 | `/api/corpus`、事件库 | `id` | 覆盖更新，无旧版本 | `source_name`、url |
| Entity | 否（仅字段） | 文章 payload 的 `entityMentions`（2,398/15,296 篇，15.7%） | AI 分析 | 文章详情、知识图谱、地区 | 无实体 ID | 无 | 无独立来源引用 |
| Event | 是 | `events` + `event_articles` | 快照派生落库 | `/api/events`、首页即时计算 | 稳定哈希 ID | `event_edits` 审计、状态字段 | 文章集合 |
| Claim | 表存在，语义不足 | `claims`（6,469 条，活跃 3,000） | 由文章标题/一句话结论派生 | `/api/admin/events/:id/claims` | 稳定哈希 ID | 覆盖更新，无历史 | 有 evidenceIds，但证据几乎不支撑 |
| Evidence | 表存在，语义单一 | `evidence`（6,503 条，活跃 3,024） | 由文章与引句派生 | 同上 | 稳定哈希 ID | `evidence_revisions` 仅人工修正 | 有 url、quote、content_hash |
| Relation | 否 | 只有 `claim_conflicts`（0 条） | — | — | — | — | — |
| Timeline | 是 | `event_timeline`（14,350 条活跃） | 事件快照 | `/api/admin/events/:id/timeline`、事件档案 | 稳定 ID | 只增不删（active 切换） | article_id、source_url |
| Question | 部分 | `research-cases-v1`（仅本机）、`user_preferences.payload.researchLogs` | 用户 | 研究空间、研究日志 | 本地 ID | 无版本 | 事件/文章 ID |
| ResearchContext | 否（拼装态） | 研究案 + 研究日志 + 判断三处各存一份 | 多处 | 各处 | 不统一 | 无 | 部分 |
| Hypothesis | 否（临时） | ACH 覆盖在 localStorage；灰度隶属度在 AI 响应里 | AI/用户 | 对应页面 | 无 | 无 | 弱 |
| Judgment | 是，但四套 | `prediction_contracts`（0 行）、`shadow_judgments`、`decisionPackets`（本机+prefs）、`personalJudgments`（本机+prefs） | 客户端 / 少量 API | 做判断各面板 | 各自 ID | 契约有快照；个人判断追加式 | 部分 |
| Knowledge | 部分是 | `knowledgeItems`（本机+prefs） | 用户沉淀 | 知识账本 | 本地 ID | 无 | 有 articleId/eventId |

### B1. 生产数据揭示的真实缺口

- **主张全是推断**：活跃 claim 3,000 条，`verdict` 100% 为 `inference`；`supported`/`contested` 为 0。
- **证据几乎全是背景**：活跃 evidence 3,024 条，`relation='context'` 占 3,022，`supports` 仅 2；来源类型 100% 为 `reported_media`，没有一条 `primary_document` / `official_statement`。
- **引句核验覆盖低**：`quote_verified` 358 条，`paraphrase` 2,608 条，`linked` 55 条。
- **独立来源极少**：2,964 个活跃事件中，2,945 个只有 1 个独立来源，仅 19 个达到 2 个。
- **AI 深度结构稀缺**：`evidenceChain` 仅 299 篇（2.0%），`sevenElements` 仅 304 篇（2.0%），`article_analyses` 仅 6 行。
- **事件时间大多未知**：`event_time`（原文明确的事件发生时间）仅 36 条；`published_at` 2,700、`first_public_at` 2,683、`ingested_at` 3,000、`event_first_seen` 2,964。
- **人工冲突检测未使用**：`claim_conflicts` 0 条。
- **服务端判断账本为空**：`prediction_contracts` 0 行，说明预测契约目前实际上只活在浏览器。
- **来源结构**：44 条注册来源（27 启用），媒体 23、官方 7、研究 7、公司 3、社区 3、聚合 1。

结论：**Claim/Evidence 目前更像“每篇文章一句话 + 一篇报道一条上下文证据”的索引层，不能承担“可核验事实陈述”的职责。** 这不是实现 bug，而是模型定义问题。

---

## C. 数据库表与模型映射

| 表 | 对应目标模型 | 现状评价 |
|---|---|---|
| `articles` | Document | 主体字段在 payload JSON，SQL 只能按少量列过滤；无版本 |
| `sources` | Source | 较完整（权威度、国别、独立性分组、许可状态） |
| `events` / `event_articles` | Event | 可用；事件标题与摘要来自聚合算法 |
| `event_timeline` | Timeline | 好：区分 published/first_public/ingested/event_time/correction |
| `claims` | Claim | 语义不足：无类型（计划/公告/事实/预测）、无“已发生 vs 已宣布”、无有效时间 |
| `evidence` | Evidence | 单一来源类型；无“独立/转载”字段（独立组只在列里，未用于统计口径展示） |
| `claim_evidence` | Claim↔Evidence | 存在，但证据关系几乎全是 context |
| `claim_conflicts` | 冲突 | 表与检测端点齐全，生产 0 条 |
| `evidence_revisions` | 修正历史 | 仅人工修正，AI 重抽取不写历史 |
| `prediction_contracts` 等 | Judgment | 设计完整（哈希、快照、复盘），生产为空 |
| `shadow_judgments` | 前瞻判断 | 服务端可用，客户端使用有限 |
| `user_preferences` | 用户偏好聚合 | 整包覆盖写入，包含关注事件、判断草稿、研究日志；无逐对象版本 |
| `article_analyses` | AI 分析结果 | 仅 `/api/analyze` 写入，覆盖式 upsert |
| 不存在的表 | Entity / Relation / Question / Hypothesis / Knowledge / ResearchContext / ViewSpec | 均无 |

---

## D. API 与模型读写关系（核心）

| API | 读模型 | 写模型 | 备注 |
|---|---|---|---|
| `GET /api/corpus` | Article | — | 单次窗口（默认 500），非全库分页 |
| `GET /api/events`、`/api/events/:id` | Event/Claim/Evidence/Timeline | — | 事件库与事件档案的真实来源 |
| `GET /api/events/by-article/:id` | Event 关联 | — | 文章详情侧栏 |
| `POST /api/analyze` | Article | `article_analyses` | 只有这条路径持久化 AI 结构 |
| `POST /api/ask-nuance`、`/api/briefing/chat` | Article/Event | — | 问答结果不落模型 |
| `POST /api/predict` | Article | — | 推演结果不落模型 |
| `POST /api/predictions/*` | Contract | `prediction_contracts` | 生产 0 行 |
| `GET/PUT /api/preferences` | 用户聚合 | `user_preferences` | 整包覆盖，最后写入者胜 |
| `POST /api/conflicts`、`/api/admin/events/:id/conflicts/detect` | Claim/Evidence | `claim_conflicts` | 生产 0 条 |
| `POST /api/causal-feedback` | 因果节点反馈 | `causal_node_feedback` | 只记录反馈，不改因果模型 |
| `GET /api/event-outcomes`、`POST …/reviews` | Event 结局 | `event_outcome_reviews` | 人工登记 |

---

## E. 现有数据流

1. **采集流**：RSS → 解析 → 去重/同题合并 → corpus → 事件快照 → `events/claims/evidence/timeline`。
2. **阅读流**：corpus → 浏览器 `buildEventBundles` → 首页“今日变化” → 研究案。
3. **研究流**：变化卡/共现候选 → ResearchCase（本机）→ 研究空间 → 判断草稿（本机/prefs）→ 预测契约（本机，可选同步）。
4. **核验流**：引句抽取 → quote 核验任务 → `evidence.verification` 更新。
5. **AI 流**：文章/问题 → 模型 → 结构化 JSON → 页面直接渲染；除 `/api/analyze` 外不回写。

---

## F. 数据孤岛、重复模型与结构性问题

1. **Claim 语义空心化**：claim = 标题或一句话结论；无法区分“宣布/计划/已发生/外部确认”。这是可信度体系最大的结构缺口。
2. **Evidence 关系退化**：99.9% 为 context、100% 为媒体报道，无法支撑“支持/反驳/独立来源”叙事。
3. **专题是页面内计算**：`TopicsView` 用 `buildTopicClusters(articles)` 现算；`App.tsx` 传给搜索框的 `TOPIC_CLUSTERS` 是空数组，导致**搜索里的“专题档案”永远为 0**。
4. **研究案只在本机**：`research-cases-v1` 未进入 `/api/preferences` 同步载荷，换设备即丢；而研究日志、判断、知识都同步，口径不一致。
5. **判断四套存储**：`prediction_contracts`（服务端，空）、`shadow_judgments`、`decisionPackets`、`personalJudgments`；字段、生命周期、复盘方式各不相同。
6. **知识条目同步不对称**：`knowledgeItems` 会写入 `/api/preferences`，但恢复函数 `applyServerPreferences` 没有读回它；换设备后知识账本消失。
7. **实体无表**：实体只存在于文章 JSON，无法跨文章合并、无法建关系、无法稳定引用。
8. **关系无表**：跨事件共现、产业链、因果假设都是即时计算或 AI 响应，不能持久、不能反向查询、不能给展示层共享。
9. **AI 分析不留档**：除单一入口外，七要素/因果图等只存在于当次响应，刷新即失，无法复盘“当时依据”。
10. **双运行时**：事件与变化在浏览器重算、在服务端落库；短期一致，长期有漂移风险。
11. **偏好整包覆盖**：多标签页/多设备同时编辑会互相覆盖，无对象级合并。
12. **无表达协议**：所有视图是手写页面；同一个研究对象在不同页面各自取数、各自格式化。

---

## G. 缺失模型与关键能力

- Entity（主体）、Relation（分类型关系）、Question、Hypothesis、ResearchContext、Knowledge（服务端）、ViewSpec。
- Claim 类型与状态机：`announced / planned / in_progress / completed / denied / corrected`。
- 双时间：valid time（现实有效）与 transaction time（系统记录）在 Claim/Relation 上分开；目前只有 Timeline 的 kind 近似做到了“时间来源”。
- 来源独立性在证据层的显式字段与统计口径（表里有 `independence_group`，但未参与主要结论）。
- 模型完整度指标（覆盖/来源/独立/时间/可追溯），目前只有事件级 evidence grade。
- 模型注册中心与表达注册中心：完全不存在。

---

## H. 建议的统一核心模型架构（与现有表兼容）

原则：**不推倒现有表，用适配层 + 统一 ID + 关联表逐步长出。**

```
                 ┌───────────── ViewSpec（表达层协议）─────────────┐
                 │ timeline / network / matrix / evidence / map … │
                 └──────────────────▲─────────────────────────────┘
                                    │ 只读
        ┌─────────────── ResearchContext（用户研究上下文）───────────────┐
        │ question / scope / entities / events / claims / hypotheses /   │
        │ evidence / judgments / open questions / history                │
        └──────────────▲──────────────────────────────▲─────────────────┘
                       │                              │
   ┌───────────────────┴──────────┐      ┌────────────┴───────────────┐
   │ 世界模型（客观）              │      │ 认知模型（主观，按用户）     │
   │ Source/Document/Entity/Event │      │ Judgment/Hypothesis/Review  │
   │ Claim/Evidence/Relation      │      │ Knowledge/Interest          │
   │ Timeline（双时间）            │      │                             │
   └──────────────────────────────┘      └─────────────────────────────┘
```

增量落地方式：

1. **Claim 升级**：保留 `claims` 表，新增列 `claim_type`、`claim_status`、`valid_from`、`valid_to`、`asserted_at`、`confirmed_at`、`independence_note`；旧行默认 `claim_type='headline'`、`claim_status='unknown'`，不破坏现有读取。
2. **Evidence 升级**：新增 `independence`（independent / syndicated / primary / secondary）、`extraction`（human/model/deterministic）、`locator`（段落/字符偏移）；`relation` 补 `refutes` 语义（现有 contradicts 可映射）。
3. **Entity 适配层**：先建 `entities`（id、name、type、aliases）与 `mention_links`（article_id、entity_id、offset），由现有 `entityMentions` 回填；不要求 AI 立即重跑。
4. **Relation 表**：`relations`（from_id、from_type、to_id、to_type、relation_type、evidence_ids、confidence、valid_from/to、status、asserted_by）；首批只写入已有把握的三类：事件成员、来源转载（syndication graph）、人工确认的冲突。
5. **ResearchContext**：以 `research_cases` 服务端表为锚，`context_id` 关联 question/events/claims/evidence/judgments；旧本地研究案通过一次性导入迁移。
6. **Judgment 归一**：保留 `prediction_contracts` 作为“可结算契约”，`personal_judgments` 作为“阶段性判断”，`decision_packets` 降级为“判断草稿视图”，不再作为独立模型。
7. **Knowledge**：补服务端表或在 preferences 中恢复读取；短期先修恢复不对称。

---

## I. Model Registry 设计

```json
{
  "modelId": "event.v1",
  "modelName": "事件模型",
  "modelVersion": 1,
  "description": "现实世界中一组报道指向的同一变化",
  "entityTypes": ["Event", "Article", "Claim", "Evidence"],
  "relationshipTypes": ["event_member", "claim_supported_by", "claim_contradicted_by"],
  "requiredData": ["event.id", "event.title", "event.articleIds"],
  "optionalData": ["event.summary", "event.independentSourceCount"],
  "availableOperations": ["timeline", "evidence_check", "impact_analysis"],
  "supportedViews": ["timeline", "evidence_chain", "event_card"],
  "validationRules": ["articleIds 非空", "firstSeenAt 不晚于 lastChangedAt"],
  "completenessRules": {
    "independentSources": { "target": 2, "weight": 0.3 },
    "timelineKinds": { "target": 3, "weight": 0.2 },
    "verifiedQuotes": { "target": 2, "weight": 0.3 },
    "explicitEventTime": { "target": 1, "weight": 0.2 }
  }
}
```

首批注册 6 个：`event.v1`、`claim.v1`、`evidence.v1`、`research_question.v1`、`judgment.v1`、`source.v1`。注册中心只声明能力与数据要求，不存业务数据；新增领域（地缘、产业）只追加模型文件，不改核心表。

---

## J. Adaptive Representation Engine 设计

**协议先行，渲染稳定。** AI 只输出 ViewSpec，前端只渲染已注册组件：

```json
{
  "viewType": "timeline",
  "title": "稀土管制演进",
  "purpose": "understand_history",
  "modelRefs": ["evt_123", "clm_9", "evd_44"],
  "timeRange": { "start": "2025-01-01", "end": "2026-11-29" },
  "displayOptions": { "showEvidence": true, "showUncertainty": true, "groupBy": "quarter" },
  "interactions": ["open_event", "show_evidence"],
  "degrade": { "ifInsufficient": "structured_narrative", "reason": "事件时间仅 1 条" }
}
```

组件与最低数据要求（首批 6 个，全部复用现有实现）：

| viewType | 现有组件 | 最低数据 | 不足时降级 |
|---|---|---|---|
| timeline | 事件档案时间线 | ≥2 条带 kind 的时间点 | 单点卡片 + 说明“只有发布时间” |
| evidence_chain | 七要素/证据链 | ≥1 条 claim + ≥2 条 evidence | 列出来源与原文，不给“支持/反驳”结论 |
| network | 蝴蝶效应/知识图谱 | ≥2 个实体 + ≥1 条有证据的关系 | 列表式“相关主体”，标注未建关系 |
| matrix | 跨专题对照 / ACH | ≥2 个对象 × ≥2 个可比维度 | 只显示可比维度，不补空值 |
| trend | 密度/热力/趋势 | ≥3 个时间点 | 数值摘要 + 样本量 |
| narrative | 七要素/深读 | ≥1 篇全文 | 标题 + 摘要 + 明确“仅摘要” |

硬规则：**没有证据不画因果；样本不足不画趋势；关系未确认不画连线。** 所有视图必须能点回 `modelRefs` 对应的真实对象。

---

## K. ResearchContext 设计

一个可持续的研究上下文，最少包含：

```
context_id, owner, question, scope{entities, regions, timeRange},
linked{eventIds, articleIds, claimIds, evidenceIds},
hypotheses[], judgments[], openQuestions[], knownGaps[],
history[{at, action, objectRef, note}], createdAt, updatedAt, version
```

与现状的衔接：
- 现有 `ResearchCase` 字段（title/question/entities/sources/evidence/unknowns/notes）直接映射；
- 现有 `ResearchLog` 作为 history 的一部分；
- `personalJudgments` / `predictionContracts` 通过 `context_id` 关联，而不是复制问题文本；
- 用户操作（隐藏事件、标记证据不可信、加假设）写入 `history` 与对象级评价，**不覆盖客观证据**。

---

## L. 与现有系统兼容的增量迁移

1. **加列不删列**：SQLite `ALTER TABLE ADD COLUMN`，旧行给默认值；所有旧 API 返回保持不变。
2. **双写期**：新模型先影子写入（`claims_v2` / `relations`），页面仍读旧路径；对比 2 周后再切读。
3. **回填脚本**：从 `articles.payload.entityMentions` 生成 `entities/mention_links`；从 `event_articles` 生成 `event_member` 关系；从引句核验结果生成 evidence.independence。
4. **本地数据迁移**：`research-cases-v1` 一次性导入服务端（登录用户），本地保留只读副本；游客继续本地。
5. **表达层**：先加 `ViewSpec` 类型与 6 个适配器，页面暂不接 AI 选择，仅用于“同一数据多视图切换”验证。
6. **回滚**：每个阶段独立开关（环境变量/设置项），关闭即回到旧读取路径；数据库有每日备份。

---

## M. 分阶段路线与优先级

| 阶段 | 内容 | 依赖 | 风险 |
|---|---|---|---|
| P0（1–2 天） | 修三处一致性缺陷：搜索专题为空、研究案不同步、知识条目不恢复 | 无 | 低 |
| P1（1 周） | Claim/Evidence 升级（加列 + 回填 + 口径展示） | P0 | 中：需重跑部分派生 |
| P2（1–2 周） | Entity/Relation 适配层 + 事件成员/转载关系回填 | P1 | 中 |
| P3（2 周） | ResearchContext 服务端化，研究案/日志/判断挂到同一上下文 | P2 | 中 |
| P4（2 周） | ViewSpec + 6 个表达适配器，同一对象切换视图 | P3 | 中 |
| P5（持续） | 判断版本、证据变化提醒、复盘与模型完整度 | P4 | 低 |

优先级理由：P0 是“已有能力没接通”，成本最低、用户可感知；P1 决定可信度上限；P2/P3 决定研究能否持续；P4 才是“表达随需而变”。**现在不做**：自动生成任意页面、全量知识图谱、3D/空间化表达、跨领域模型一次性铺开。

---

## N. 每阶段真实验收标准

- **P0**：搜索“专题档案”能命中 TopicsView 中真实存在的专题；登录用户换浏览器后研究案、知识条目仍在；游客明确提示仅本机。
- **P1**：随机抽 20 个事件，claim 能区分“宣布/计划/已发生/未知”且与原文逐字可对上；evidence 的 supports/contradicts 不再全为 context；`quote_verified` 占比与抽样人工核验一致。
- **P2**：任选 5 个实体，能列出跨文章的全部提及与已确认关系；未确认关系不显示为事实；关系均可点回证据。
- **P3**：同一研究问题在首页、事件库、做判断三处打开，指向同一 `context_id`；新增证据后上下文自动更新，历史判断仍可回看当时依据。
- **P4**：同一研究对象在时间线/证据链/关系图之间切换，对象 ID 与证据集合不变；数据不足时按降级规则显示，不出现空图或假结论。
- **P5**：每条判断有版本与复盘；模型完整度分维度展示，且每个缺口能定位到缺失的数据类型。

---

## 最后五个问题

**1. 当前系统离模型驱动架构还有多远？**
约 40%。世界侧的 Source/Event/Timeline 已可用；Claim/Evidence 只有索引层语义；Entity/Relation/Question/Hypothesis/Knowledge/ResearchContext 缺失或分散；表达层完全页面驱动。不是从零开始，但核心事实层需要一次“语义升级”，不是换皮。

**2. 哪些现有能力可以直接复用？**
事件聚合与快照落库、 `event_timeline` 的时间来源区分、引句核验、来源注册与独立性分组、转载关系图、预测契约的哈希/快照/复盘设计、AI 的七要素/证据链/灰度输出结构、现有 7 个详情视图组件。这些都能成为新模型的读写端，不需要重写。

**3. 哪些地方必须调整？**
Claim 语义与状态、Evidence 关系与独立性、同步不对称（研究案/知识）、专题与搜索共用同一模型、判断四套存储归一、AI 结果留档、偏好整包覆盖改为对象级合并。

**4. 哪些能力不应该现在开发？**
AI 任意生成页面、全量知识图谱、3D 空间化、跨领域模型全家桶、自动因果推断。它们会放大当前的模型空洞。

**5. 最小可行的第一阶段应该做什么？**
先做 P0 的三处“接线”修复，再做 P1 的 Claim/Evidence 加列与回填，用 20 个事件做人工验收。**在 Claim 能区分“宣布 vs 发生”之前，不进入表达引擎。**

---

## 附：本次审计未做的事

- 未修改任何业务代码、数据库结构或线上数据。
- 未把审计结论写成新功能；报告中所有数字来自线上库只读查询，代码结论均标注了文件位置。
