# 见微 Genway 3.0 · Phase 0 现状审计

版本：v1.0 · 2026-11-24 · 审计人：Zephyr
审计对象：`/Users/zhaohf/Downloads/app002/jianwei-main`（new.velolabs.top 源码与线上实例）
配套：`docs/acceptance-3.0.zh.md`（验收方案）、`docs/methodology.zh.md`（方法学 v1.4）

---

## 0. 结论摘要

1. **3.0 不是从零开始。** Event / Claim / Evidence / ACH / 冲突仲裁 / 引用核验 / 追踪 / 个人判断的类型与逻辑都已存在（`src/types.ts`、`src/utils/ach.ts`、`src/server/sourceVerification.ts`），缺的是**持久化、稳定标识、独立性判定与管理闭环**。
2. **最大的结构性缺口：事件是"每次请求即时派生"的，不落库。** `buildTopicClusters` → `buildEventBundles` 全在内存里跑，没有 events/claims/evidence 表，事件没有跨会话稳定 ID，无法人工纠错、无法版本化。3.0 的地基必须先把这四类对象持久化。
3. **信源只有一层。** 内置目录 21 条、5 个领域（AI/IT/科技/财经/教育），全部为 RSS；没有政府/交易所/企业 IR/开放网络层级，没有国家、语言、许可状态、独立来源组字段。线上语料 12,019 篇，可追溯来源占 84.5%。
4. **研究装置（预测契约/校准/影子/复盘/AAR/赛季/H1–H6）是现有系统里最完整、最接近"科研"的部分**，3.0 的个人认知系统应沿用它，而不是另起一套。
5. **工程风险**：项目目录不是 git 仓库；单一 SQLite 文件（Node 24 内置 `node:sqlite`）；关注/知识库存在浏览器本地再同步偏好；新增表必须只增不改、迁移前备份。

---

## 1. 审计方法与取数

| 项 | 方式 | 结果 |
| --- | --- | --- |
| 代码 | 目录清点、路由/表/类型 grep、关键文件通读 | 组件 126 文件 51,983 行；服务端 69 文件 15,799 行；工具 94 文件 15,816 行 |
| 接口 | `app.get/post/...` 全量抽取 | 102 个端点，20 个路由模块（`src/server/routes/` + annotations） |
| 数据库 | 线上只读快照 `/api/snapshot`、连接层 DDL 通读 | 27 张业务表 + FTS5 虚拟表 `article_search` |
| 线上实例 | `https://new.velolabs.top/api/snapshot`（2026-11-24 05:14 +08 生成）、`/api/health` | 语料 12,019 篇，demo=false，AI=deepseek，构建启动于 2026-11-23 12:33（即 123317 版） |
| 语料质量 | snapshot 派生统计 | 可追溯来源 10,150 篇（84.5%）；类目 AI 3,062 / 科技 3,004 / IT 2,741 / 财经 2,411 / 教育 801；地区标注 11,642 |

---

## 2. 技术架构实况

| 层 | 实况 |
| --- | --- |
| 前端 | React 19 + Vite（`@vitejs/plugin-react`）+ Tailwind v4 + lucide-react + d3/recharts/mermaid；`App.tsx` 懒加载 18 个视图/弹窗 |
| 服务端 | Express 4.22，`server.ts`（166 行）只做装配，业务在 `src/server/**`；`esbuild` 打包为 `dist/server.cjs` |
| 数据库 | SQLite 单文件 `data/corpus.db`（本地快照 76 MB），Node 24 内置 `node:sqlite`（同步 API `DatabaseSync`），FTS5 可用时启用 `article_search` |
| 分析存储 | `article_analyses` 以 JSON 存整篇分析（UPSERT，`src/server/database/analyses.ts`） |
| AI | 双供应商 gemini / deepseek，`auto` 选择（`src/server/ai.ts`）；线上当前 DeepSeek；每次调用记 `ai_usage_events` |
| 采集 | 启动预热 + 默认 6 小时定时（`FEED_INGEST_INTERVAL_MS`，`src/server/scheduler.ts`），45 天清理，失败写 `source_checks` |
| 认证 | `users` / `user_sessions` / cookie；线上 `authRequired: true`；管理端独立路由 |
| 部署 | 静态 `dist/assets`+`index.html` 放到 `118.25.141.173`（登录账号 `ubuntu`）的 `/var/www/news.velolabs.top/releases/<ts>`，翻 `current` 软链；后端换 `/opt/jianwei/dist/server.cjs` 后 `sudo systemctl restart jianwei.service`。**2026-12-13 实测重启窗口 140 秒**（22:35:08 停 → 22:37:28 监听；2.5 万篇语料的 `loadCorpus` 归一轮要跑约 2 分钟，内存峰值约 980MB，不是早先记的 20 秒） |
| 版本控制 | 目录**是** git 仓库（`main`），但**没有 remote**，改动长期挂在工作区；回滚仍靠 `releases/` 目录与 `server.cjs.bak-<ts>`，`data/backups/` 每天一份、保留 10 份 |

---

## 3. 数据与持久化实况

### 3.1 已有 27 张表（按用途）

- 语料：`articles`、`article_regions`、`article_analyses`、`article_search`(FTS5)
- 来源：`source_checks`（逐 URL 抓取检查，无来源注册表）
- 用户：`users`、`user_sessions`、`user_preferences`（JSON payload）、`guest_usage`
- 研究：`prediction_contracts`、`prediction_outcome_reviews`、`prediction_ledger_snapshots(_v2)`、`event_outcome_reviews`、`shadow_judgments`、`error_attributions`、`after_action_reviews`、`evaluation_annotations/adjudications/gold_sets`
- 其他：`audit_events`、`ai_usage_events`、`app_settings`、`user_feedback`、`causal_node_feedback`、`batch_run_events`、`wechat_*`

### 3.2 存在于类型层、但**没有表**的对象

| 对象 | 类型定义 | 实际形态 |
| --- | --- | --- |
| `EventRecord` / `FollowedEvent` | `src/types.ts:36`、`:60` | 由文章聚类在内存派生（`decisionWorkflow.ts:238`） |
| `ClaimRecord` | `src/types.ts:100` | 同上；事实来自 AI 一句话结论/七要素，仅存在于分析 JSON |
| `EvidenceRecord` | `src/types.ts:115` | 同上；证据 = 文章 + 引文，不落库 |
| Timeline（事件/披露） | 无独立类型 | 详情页 `EventEvolutionTimeline` 由文章时间推；`/api/article-timeline` 是 AI 即时生成，不落库 |
| 事件关系（caused_by 等） | 无 | 因果图在分析 JSON 内，`causal_node_feedback` 只存反馈 |
| 信源（Source） | 仅 `SourceCatalogItem`（`src/data/sourceCatalog.ts`，21 条，客户端常量） | 采集只用 `app_settings` 里的 feed URL 列表 |

### 3.3 存在浏览器、再同步到偏好 JSON 的对象

`watchlists`、`jianwei-knowledge-ledger`、`followedEvents` 等（`src/hooks/useUserPrefsStore.ts:83-98`），同步进 `user_preferences.payload`（同文件 604-606 行回填）。没有服务端表、没有跨设备合并、没有服务端检索。

---

## 4. 数据流实况

```
app_settings.feedUrls → scheduler(6h/启动) → ingestAllFeeds → 去重合并 → articles + FTS
                                   ↘ 失败记录 source_checks / audit_events
articles(12k) → 浏览器端聚类 buildTopicClusters → EventBundle(内存) → 看变化/事件画布/决策包
articles → /api/analyze(按需, DeepSeek) → article_analyses(JSON) → 详情页七个认知 Tab
articles → /api/conflicts /api/article-timeline /api/source/inspect（均为即时 AI，不落库）
用户操作 → 浏览器 localforage → /api/preferences(JSON) 同步
预测契约 → prediction_contracts → 复核/快照/影子/复盘/AAR → 校准与方法页
```

---

## 5. 功能地图（A–F，带证据）

### A. 已实现并正常运行

| 功能 | 证据 |
| --- | --- |
| RSS 采集闭环（启动预热、6h 调度、去重合并、45 天清理、失败记录） | `src/server/scheduler.ts`、`feeds.ts`、`corpus.ts` |
| 语料库 12,019 篇、84.5% 可追溯 | 线上 snapshot |
| 首页三种读法（标准/通俗/脱水）、今日重点、热词 | `src/components/home/*` |
| 详情页七 Tab（七要素/逻辑树/蝴蝶效应/身份/五层/预测擂台/架构图） | `NewsDetailView.tsx`、`types.ts:214` |
| 看变化、事件画布、事件版本对比 | `ChangeBriefView.tsx`、`EventCanvasView.tsx`、`EventVersionDiffPanel.tsx` |
| 专题聚类（词面相似度 + 立档阈值） | `src/utils/topicCluster.ts`（320 行） |
| 情报中心 37 个面板（地区/供应链/情绪/频率/来源档案等） | `src/components/intelligence/*` |
| 预测契约 + 校准 + 影子 + 决断点 + 判错复盘 + AAR + 赛季 + H1–H6 + 方法页导出 | `prediction_*`、`shadow_judgments`、`error_attributions`、`after_action_reviews`、`researchLedger.ts` |
| 引用核验与来源检查 | `sourceVerification.ts`、`/api/source/inspect`、`/api/source/reextract-evidence` |
| 多源立场冲突对照 | `/api/conflicts`（即时 AI） |
| 管理台：用户、备份、排行权重、行为日志 | `adminRoutes.ts`、`backupScheduler.ts` |
| 审计日志与 AI 用量计量 | `audit_events`（1,082 条本地样例）、`ai_usage_events` |

### B. 已实现但体验不佳

| 问题 | 证据 |
| --- | --- |
| 事件无稳定 ID，刷新后聚类结果可能变化，不能收藏"某个事件"、不能跨会话引用 | 事件每次请求现算（`decisionWorkflow.ts:238`） |
| 情报中心 30+ 面板平铺，入口拥挤，无研究层次 | `intelligence/` 37 个组件 |
| 信源管理实为"feed URL 列表"，无启用/许可/健康可视化 | `settings.ts` + `source_checks` |
| 关注/知识库存浏览器再同步，换设备冲突、无法服务端搜索 | `useUserPrefsStore.ts:83-98` |

### C. 已实现但数据质量不足

| 问题 | 证据 |
| --- | --- |
| 聚类只有词面相似（`headlineSimilarity`/`textOverlap`），无向量、无标注评估 | `topicCluster.ts`、`decisionWorkflow.ts` |
| 独立来源是近似（`mediaProfile`/`sourceGroupKey`），不识别转载传播链 | `sourceGrouping.ts`（67 行） |
| 事实只有"AI 一句话结论/七要素"口径，无逐条 Claim 状态机 | `eventCase.ts`（`FACT_MIN_LENGTH=6`） |
| 时间只有 `published_at` 与采集时间；无事件发生时间、无披露时间分离 | `articles` 表结构 |
| 15.5% 文章无可追溯来源；平均每篇来源数 1（文章层无多源关联） | snapshot `traceableCount`、`sourceStats` |
| 信源 21 条、5 个领域，缺政府/交易所/企业一手/开放网络 | `sourceCatalog.ts` |

### D. 部分实现

- Event/Claim/Evidence/ACH 类型与算法齐全，但只在内存/前端使用（`ach.ts` 369 行）。
- 冲突仲裁有 AI 判定，但无冲突事实台账、无修订版本。
- 因果图有节点反馈表，但因果节点本身不持久化。
- Watchlist 有类型/状态/提醒级别，监测逻辑在前端（`radarWatchlist.ts`），无服务端任务。
- 后台任务队列 `taskQueue.ts` 内存态 + `batch_run_events` 部分持久化。
- 时间线 `/api/article-timeline` 有 AI + 确定性降级，但结果不落库、不复用。

### E. 尚未实现（3.0 的实质新增）

1. Source 注册表（六层、国家、语言、许可、独立来源组）与覆盖率矩阵、管理端 Source Intelligence Center。
2. Event 持久化：稳定 ID、文章归属、置信度、人工合并/拆分、版本。
3. Claim/Evidence 图谱持久化：逐条事实、支持/反驳/语境、引文定位、核验状态机、独立性计数、冲突台账与修订历史。
4. 双时间线持久化：事件时间 vs 披露时间 vs 采集时间，精度与依据。
5. Why-It-Happened 六层分析（引用强制、五种标注、竞争解释）。
6. 服务端监测：关注 → 新证据 → 复核 → 判断更新（不覆盖旧判断）。
7. 服务端个人认知档案（判断/证据/知识库从浏览器迁入）。
8. 事件关系：`caused_by` 等八类，有证据才允许因果。

### F. 本次 3.0 需要新增

=E 的八项 + 页面分层改造（详情页升为事件研究页）+ 管理端信源中心 + 四案例验收工装。

---

## 6. 与 3.0 目标的差距映射

| 3.0 目标 | 现状 | 差距性质 |
| --- | --- | --- |
| 六层信源网络 | 21 条 RSS，5 领域 | 新建注册表 + 扩目录 + 接多通道 |
| 权威/全面/及时 | 84.5% 可追溯；6h 一轮 | 来源模型 + 频次分档 + 健康监控 |
| Event 中心 | 内存派生 | 持久化 + 人工纠错 + 稳定 ID |
| Claim/Evidence | 类型与核验工具已有 | 落库 + 状态机 + 独立性 + 冲突台账 |
| 双时间线 | 仅发布时间 | 新表 + 抽取规则（不猜日期） |
| 为什么发生 | 逻辑树/因果图在分析 JSON | 独立模块 + 引用强制 + 五标注 |
| 智能分析升级 | 七 Tab + spectrumLayers 完整 | 以事件/证据为输入，保留原输出 |
| 持续追踪 | 前端监测 + 偏好同步 | 服务端 watch_targets + findings |
| 个人认知 | 研究装置完整、知识库在浏览器 | 迁服务端 + 复核链路 |
| 页面分层 | 详情页已分 Tab，但事件页不存在 | 新增事件研究页 + 分层阅读 |

---

## 7. 关键风险

| # | 风险 | 影响 | 对策 |
| --- | --- | --- | --- |
| R1 | 事件"派生即真"：现有 UI 上的事件是聚类结果，直接在其上加因果分析会放大错误 | S2 级结论错误 | 先持久化 + 置信度闸门 + 人工确认，再开放分析 |
| R2 | 词面聚类质量未知 | 错并污染事件页 | Phase 2 先建 120 对标注集（验收 A-EVT），按精确率 ≥95% 验收 |
| R3 | 客户端状态迁移：关注/知识库在 localforage | 迁移丢数据 | 新增服务端表，单向导入并保留原 payload 只读兼容 |
| R4 | 信源授权：付费墙/登录/robots | 法律与合规 | 只接公开 RSS/API/公告页；付费源标 🔒，不绕过 |
| R5 | AI 成本：六层 why 分析全量生成 | 费用失控 | 按需触发 + 事件级缓存 + 预算与用量表核对（A-COST） |
| R6 | 无 git，回滚靠 releases 与备份 | 误改难恢复 | 迁移前 `data/backups/` 快照；每次发布保留 `dist.previous-*`；建议尽快 `git init`（待用户决定） |
| R7 | 单文件 SQLite + node:sqlite 同步 API | 写放大/锁 | 新表只增不改；大任务走后台队列；索引按查询建；不引入 ORM |
| R8 | 管理端新增页暴露 | 越权 | 沿用 auth 中间件；所有 `/api/sources*` 管理端点强制管理员；验收 A-WCH-4 |

---

## 8. 数据库迁移计划（只增不改）

原则：**不改既有表结构、不删列、不重命名**；新能力全部新表；`PRAGMA user_version` 记迁移版本；迁移前自动备份。

| 新表 | 关键列 | 服务于 |
| --- | --- | --- |
| `sources` | id, name, domain, country, region, language, source_type, authority_category, independence_group, access_method, rss_url, license_status, enabled, update_frequency, last_success_at, last_failure_at | Phase 1 |
| `source_coverage_daily` | day, country, domain, language, source_type, enabled, success, failed | Phase 1 覆盖率 |
| `events` | event_id, title, summary, event_type, event_time, time_precision, first_disclosed_at, first_ingested_at, status, importance, confidence | Phase 2 |
| `event_articles` | event_id, article_id, confidence, method, confirmed | Phase 2 |
| `event_edits` | event_id, kind(merge/split/edit), payload, operator, created_at | Phase 2 纠错留痕 |
| `claims` | claim_id, event_id, text, claim_type, status, confidence, first_seen_at, last_verified_at | Phase 3 |
| `claim_evidence` | claim_id, article_id, source_id, relation, excerpt, location, quote_verified, independence_group | Phase 3 |
| `claim_revisions` | claim_id, old_value, new_value, reason, source_id, created_at | Phase 3 冲突/修订 |
| `event_timeline_nodes` | event_id, kind(fact/disclosure), at, precision, label, claim_id | Phase 4 |
| `event_relations` | from_event, to_event, relation, evidence_claim_id | Phase 4 |
| `watch_targets` | owner, kind, target, created_at, status | Phase 6 |
| `monitor_findings` | target_id, event_id, change_type, summary, status, created_at | Phase 6 |

兼容：旧 `articles`/`article_analyses`/`user_preferences` 不动；新表通过 `article_id` 关联旧数据；`source_checks` 保留，新增 `source_id` 列（可空 ALTER）向前兼容。

回滚：每个迁移脚本配 down；验收 A-MIG 要求在冻结库副本上 up→down→up 后行数与哈希复原。

---

## 9. 分阶段实施计划

| 阶段 | 交付 | 复用 | 闸门 |
| --- | --- | --- | --- |
| P0 审计 | 本文档 + 验收工装清单 | — | G0 ✅ |
| P1 信源 | `sources` 表 + 目录扩六层字段 + 多通道采集 + 覆盖率与健康页 + 失败重试 | `sourceCatalog.ts`、`source_checks`、`feeds.ts` | G1 |
| P2 事件 | `events`/`event_articles`/`event_edits`；聚类落库（稳定 ID、增量、置信度）；人工合并拆分；事件页 | `topicCluster.ts`、`decisionWorkflow.ts`、`EventCanvasView` | G2 |
| P3 证据 | `claims`/`claim_evidence`/`claim_revisions`；从分析与七要素抽取；引文核验复用；独立性组；冲突台账 | `sourceVerification.ts`、`ach.ts`、`eventCase.ts` | G3 |
| P4 时间线与起源 | `event_timeline_nodes`/`event_relations`；双时间线抽取（禁猜日期）；Why 六层 + 引用强制 + 五标注 | `articleTimelineRoutes`、`EventEvolutionTimeline` | G4 |
| P5 分析与页面 | 详情页升事件研究页（分层阅读）；spectrumLayers 接入事件/证据上下文；生成状态与缓存 | 七个 Tab、`article_analyses` | G5 |
| P6 追踪与认知 | `watch_targets`/`monitor_findings`；服务端监测→复核→判断更新；客户端数据迁移 | `radarWatchlist`、`useDecisionCases`、研究装置 | G6 |
| P7 全站验收 | 执行 `docs/acceptance-3.0.zh.md`，四案例跑通，回归与回滚演练 | `release-check.sh`、`production-e2e.mjs` | G7 |

每阶段先补验收工装（`scripts/acceptance/*`），再写功能；每阶段结束产出证据包。

---

## 10. 第一批增量（P1-1，已完成 · release 20261124-051931）

**目标：把"信源"从 URL 列表变成可管理的注册表，且页面上的每个数字可用 SQL 复算。**

1. `sources` 表 + 从 `SOURCE_CATALOG`（21 条）与 `app_settings.feedUrls` 播种，字段补 layer/country/region/language/license/independence_group。
2. 只读管理接口 `GET /api/sources`（管理员）与 `GET /api/sources/coverage`（按维度聚合，全部来自 SQL）。
3. 管理台新增"信源中心"只读页：总量、按国家/语言/类型分布、成功率（来自 `source_checks`）、长期失效源、单一来源依赖提示。
4. 单测：播种幂等、覆盖率聚合、未授权 401；不改变现有采集行为。

完成后再接 P1-2（多通道采集与重试）。这样 G1 验收的"接通矩阵"从第一天起就有真实数据可填。

**P1-2（已完成 · release 20261124-052056）**：定时与手动采集后把逐源结果回填到 `sources.last_success_at / last_failure_at`，健康状态由"未检查"变成真实数据；线上 28 条启用来源中 27 条成功、1 条失败（`dedicated.wallstreetcn.com`）。

**P1-3（已完成 · release 20261124-061013）**：
1. 采集频次分档（官方 12h、研究 24h、企业 6h、社区/聚合 2h、通讯社 1h）+ 逾期判断（容忍 3 倍间隔，停用与无记录不判断）。
2. 单源依赖度：头部/前五份额、HHI、≥40% 单源依赖警示，份额以全部文章为分母。
3. `source_coverage_daily` 每日快照（北京时间），由真实采集触发、同日幂等，供 7 天观察期与验收复算。
4. 补齐第 3/6 层：新增白宫、联邦公报、GOV.UK、欧盟委员会、欧洲央行（L3）与 Techmeme、Hacker News、Lobsters、Product Hunt（L6），九条 URL 发布前逐个实测可用，当前为"注册·停用"，待管理员在信源设置中启用后才会采集。
5. 线上现状：注册 44 条（L1=3、L2=20、L3=7、L4=7、L5=3、L6=4），启用 28；当天快照已写入真实数据。

**G1 基线（工具完成，闸门未通过 · 2026-11-24）**：`scripts/acceptance/source-matrix.mjs` + `docs/g1-source-matrix.zh.md`。生产实测 28 条启用来源成功率 92.9%（失败：cnbc.com、hnrss.org 搜索地址）；重试与幂等演练通过；L6 启用 0 条、观察期第 1 天，故未判通过。

**P2-1（已完成 · release 20261124-062858）**：事件快照落库。
1. 新表 `events` / `event_articles` / `event_edits`；事件 id 沿用既有聚类锚点，成员与状态变化逐条留痕，快照外事件标记退役不删除。
2. 重建口径固定（最近 14 天、最多 3,000 篇），定时与手动采集后自动重建；线上首跑 2,935 个活跃事件（多篇事件 56），耗时 176ms。
3. 管理台"事件中心（落库）"：统计、列表、成员、变更留痕、手动重建。
4. 未做（P2-2）：人工合并/拆分与重建尊重人工决定；用户侧事件页在 P5。

**P2-2（已完成 · release 20261124-063512）**：人工合并/拆分，重建尊重人工决定。
1. 新表 `event_overrides`（人工决定，软删除撤销）+ 既有 `event_edits` 留痕（merge / split / undo / update{reactivated}）。
2. 重建顺序：先按既有聚类引擎派生 → 再应用生效中的人工决定 → 落库；合并把来源事件文章并入目标、来源退出快照；拆分按文章集合生成稳定子事件 id，claim/evidence 不跟随（未落库，不编造归属）。
3. 管理台：列表勾选合并、详情勾选文章拆分、人工决定面板一键撤销。
4. 演练中复现并修复一个真实缺陷：撤销后曾退役的事件 id 重新出现会撞主键，改为重新激活并留痕；统计口径改为只计活跃事件成员。
5. 线上现状：`event_overrides` 0 条（尚无人工操作），启动采集重建正常（created=1 / retired=1 / members+1，380ms）。

**P3（已完成 · release 20261124-064708）**：Claim/Evidence 落库。
1. 新表 `claims` / `evidence` / `claim_evidence`；与事件快照同一事务写入，只落既有派生结果，不生成新内容。
2. 证据保留原文引文、来源 URL、发布时间、核验状态、匹配偏移与内容哈希；独立性分组复用 `sourceGroupKey`（同一通讯社/同一来源地址归一组）。
3. 重复重建幂等（链接表按主张重建），主张/证据只在离开快照时退役、不删除；合并时跟随并集、拆分不跟随（沿用 P2-2 规则）。
4. 管理台事件详情可直接看主张、verdict、生成方式与每条证据的引文/来源/分组/核验；接口 `GET /api/admin/events/:id/claims`。
5. 线上现状：`claims` 3,000（覆盖 2,935 个事件）、`evidence` 3,010、独立性分组 22 个；`quote_verified` 0——上游派生目前只产出 linked/unverified，按原值落库，不伪造核验状态。

**P4（已完成 · release 20261124-065614）**：双时间轴落库。
1. 新表 `event_timeline`（每条带明确 kind：published_at / ingested_at / event_first_seen / snapshot_written / event_time）+ `articles.first_ingested_at` 列（ALTER，历史行留空）。
2. 纯函数 `buildTimelineEntries()`：只从真实字段生成条目，缺字段不补；`event_time` 只留给原文明确给出的事件发生时间，本期不自动生成。
3. 重复重建幂等（同日 snapshot_written 稳定、跨天退役旧的），条目离开快照只退役不删除。
4. 管理台事件详情可看时间线（升序、来源标签、原文链接），接口 `GET /api/admin/events/:id/timeline?kind=`。
5. 线上现状：活跃条目 8,383（event_first_seen 2,935 / published_at 2,513 / snapshot_written 2,935）；2,513 之外的事件没有原文发布时间，故无 published_at；历史文章无首次入库时间，`ingested_at` 从本版起才有。

**P5（已完成 · release 20261124-070540）**：用户侧事件库。
1. 公开只读接口 `GET /api/events`（标题检索、分页）与 `GET /api/events/:id`（成员文章、主张-证据、时间线、独立性分组）；退役事件 404。
2. 前端「事件库」页面：搜索 + 事件列表 + 详情（时间线按来源标签、主张与证据含引文与原文链接、独立性分组、成员文章）；入口在「更多」菜单。
3. 游客可读白名单加入 `/events` 与 `/events/*`；首次部署发现被 401 拦截，修正后重新发布。
4. 线上实测：列表 200（真实事件）、详情 200（1 主张 / 4 时间线 / 1 分组）、不存在 id 404、管理接口未登录仍 401。

**P6-1（已完成 · release 20261124-120707）**：文章页接入事件档案 + 汇率口径统一。
1. `GET /api/events/by-article/:articleId`：文章 → 所属活跃事件，返回事件、成员文章、主张-证据、时间线、独立性分组；无归属 404。
2. 文章详情页标题下方新增「事件档案」面板（时间线、主张与证据、来源独立性），无归属事件时不显示任何占位。
3. 汇率：识别原文自带换算（如 IT之家 233.8/1871），原文已给时不再叠加系统 7.1 估算；提示词增加金额规则；口径说明改为「固定估算，非实时汇率；原文自带换算时以原文标注为准」。
4. 线上实测：柯达 Slide Tag 文章 → `evt_tgzh7x` 200（1 文章 / 1 分组 `domain:ithome.com` / 1 条 supported 主张 / 3 条时间线），不存在文章 404，其余公开接口与 401 门禁不变。

**P6-2（已完成 · release 20261124-121505）**：个人判断档案。
1. 判断写下时固化基线（当时的文章 id、主张与 verdict、来源分组）；复评以「上次复评看到的快照」为基准，只追加记录，判断正文与基线不改。
2. 复评为确定性计算：新增文章数、主张状态变化、新来源分组；没有变化如实写没有变化；不调用 AI，不做推测。
3. 「我的判断」在事件库详情：写判断（问题/判断/依据/信心/观察期）、复评、标记已验证/已推翻（作为结果复评追加）；观察期到期只提示，不自动裁决。
4. 存储随 `/api/preferences` 同步：登录用户写服务端，游客只存本机。
5. 未做：到观察期或事件更新时的自动提醒/推送；判断尚未接入首页「我的关注」列表。

下一步是 P7：分阶段验收执行（L0–L4、G0–G7）与四个真实验收案例。

---

## 11. 对 2026-11-24 体验评估（7.2/10）的回应

结论：评估方向与 3.0 分阶段一致；文章页缺事件研究过程是事实，P6-1 已补第一步。其余问题的真实状态如下，未做的部分不宣称已有。

| 评估问题 | 现状（代码/数据） | 未做/下一步 |
| --- | --- | --- |
| 一、新闻事实仍无交叉验证 | P3 已落 claim/evidence 与独立性分组（同通讯社/同域归一组），转载不重复计独立信源；P6-1 文章页可见 | 尚无「系统查找过哪些资料、哪些没查到」的尝试记录；`quote_verified` 现为 0，不伪造 |
| 二、相关新闻与历史背景未关联 | P1–P2 事件聚合；P5 事件库；P6-1 文章→事件档案（成员文章/时间线/主张证据） | 事件↔事件关系（前序/同期/后续）未建，需新实体与派生规则 |
| 三、时间线未真正发挥作用 | P4 已分列 published_at / ingested_at / event_first_seen / snapshot_written，event_time 不猜；P6-1 在文章页可见 | 「信息披露时间线」与事件发展时间线的串联、跨事件时间轴未做 |
| 四、因果分析仍静态 | 七要素/逻辑树/因果图为单篇模型推断，未按「已证实 / 有证据 / 待验证 / 竞争解释」分层落库 | 需 Hypothesis / 竞争性解释实体，排在 P7 验收后评估 |
| 五、AI 分析偏静态 | 有探针问答与按需生成，不继承事件上下文与历史判断 | 依赖 P6 判断档案与连续研究 |
| 六、个人认知闭环未建立 | P6-2：个人判断档案（基线固化、复评只追加、结果标注），随偏好同步 | 自动提醒/复盘推送；判断尚未汇总进「我的关注」 |

补充事实：
1. 汇率不一致的成因已查清——`233.8 / 1871 元` 是 IT之家原文自带的换算，`248.50 / 1988 元` 是界面按固定 `1 USD≈7.1` 估算；本版改为原文已给换算时不再叠加系统估算，并把「固定估算、非实时」写进口径说明与提示词。
2. 信息层级（五分钟简报、快速事实版、原文摘要、专业提炼等模块重复）本次未重排，留到 P7 验收后统一做，避免在数据层未稳定时反复改版。
3. 模型/版本信息位置（`deepseek/deepseek-chat · skill-… · AI 单模型推断`）保留在阅读区，尚未移入溯源区。

## 12. 审计结论

3.0 可行，且是增量而非重写：研究装置、分析管线、引用核验、ACH、事件派生逻辑都可复用。**必须先建的四根柱子是 `sources`、`events`、`claims/claim_evidence`、`event_timeline_nodes`**——它们不落地，后续因果分析、追踪与个人认知都会退化成"看起来智能"的表面功能，与本产品自己的方法学纪律相违。

G0 通过条件：本审计的功能地图每一行有代码证据；迁移只增不改；验收工装清单（`scripts/acceptance/*`）随 P1 开工补齐。
