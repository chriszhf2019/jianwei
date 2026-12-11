# 见微 Genway · 模块深挖（逐模块全解）

> 生成时间：2026-10-11。本文按「启动装配 → 安全 → 数据 → 信源 → AI → 路由 → 前端状态 → 前端视图 → 工具 → 契约 → 小程序 → 脚本」自底向上逐一深挖每个模块，并标注每个模块的**职责、关键实现、数据流、与诚实性边界**。

---

## 0. 一句话架构回顾

见微 Genway 是一个「AI 认知深读新闻」平台，单仓全栈：React 19 + Vite + Tailwind 4（前端）→ Express 5（后端）→ SQLite `node:sqlite`（持久层），AI 走 Gemini / DeepSeek 双通道。三层结构：

```
浏览器（3 层嵌套 Context：AuthProvider → UserPrefsProvider → CorpusProvider）
   └─ /api/* (≈70 端点，12 路由模块 + annotations + deepEndpoints)
        └─ data/corpus.db（WAL）+ data/settings.json（密钥加密）+ localStorage/IndexedDB
```

五条贯穿全项目的设计原则：
1. **零假数据**：默认不加载任何演示语料，只有显式 `JIANWEI_ENABLE_DEMO_DATA=1` 才注入 `CURATED_ARTICLES`。
2. **诚实标注**：所有 AI 产物带 `aiFieldMeta`（provider/model/promptVersion/calibrationStatus=uncalibrated），界面标注「模型自评·未校准」。
3. **确定性降级**：无 AI Key 时走本地规则引擎（如预测的 `localBaselinePrediction`、时间轴的确定性 fallback），**绝不编造**。
4. **单一事实源**：语料以 `corpus.db` 为准，`corpus.json` 是冗余镜像。
5. **安全优先**：SSRF 防护、AES-256-GCM 密钥加密、审计/预测账本的哈希链完整性、CSRF 同源校验。

---

## 1. 启动与装配层

### 1.1 `server.ts`（142 行）— 装配入口
- 加载 `dotenv/config`，解析 `PORT`、`JIANWEI_AUTH_TOKEN`、`JIANWEI_BIND_HOST`、TLS 证书路径、`JIANWEI_SECRET`、预设管理员。
- **`assessPublicExposure()` 自检**：对外监听（非回环）但缺令牌/加密密钥/管理员账号/TLS 时，直接 `process.exit(1)` 拒绝启动 —— 防止把无鉴权实例暴露到公网。
- `AUTH_ENABLED` 时用 `resolvePresetAdmin()` 引导管理员（`ensureBootstrapUser`）。
- `repairEvidenceQuoteChecks()` 做一次性证据引句修复。
- 按固定顺序挂载：`mountHttpMiddleware` → `mountAuthMiddleware` → `mountDestructiveLocalOnlyGuard` → 12 路由模块 + annotations + deepEndpoints → `startServer`。
- **关键点**：`authEnabled = !!AUTH_TOKEN`；未配置令牌时，破坏性端点仅允许本机回环（`mountDestructiveLocalOnlyGuard`）。

### 1.2 `startServer.ts`（131 行）— 监听与资源服务
- 非生产：用 `createViteServer({ middlewareMode: true })` 挂载 Vite 中间件（开发热更）。
- 生产：自实现 **gzip 静态资源缓存**（内存 Map 缓存 gzip 产物 + ETag/304），再 `express.static` + SPA `get("*")` 回退到 `index.html`。
- 启动成功后：`startFeedScheduler()`（预热一次摄取）+ `startBackupScheduler()` + 每小时 `cleanupExpiredUserSessions()`。
- 支持进程级 TLS（读 cert/key 用 `https.createServer`），失败回退 HTTP。

### 1.3 `httpMiddleware.ts`（52 行）— HTTP 层
- `app.disable("x-powered-by")`；`compression()`；安全头 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy: camera=(), microphone=(), geolocation=()`。
- 自定义 gzip：`Accept-Encoding` 含 gzip 且 body ≥1KB 时才压缩，压缩后才设 `Content-Length`。
- `express.json({ limit: "5mb" })`；`/api/evaluation` 统一 `Cache-Control: private, no-store`。

### 1.4 `publicExposure.ts`（79 行）— 公网暴露自检
- `resolveBindHost`：未显式配置则 `127.0.0.1`。
- `assessPublicExposure`：`exposed = !isLoopbackHost(bindHost)`；对外时逐项检查缺失（令牌、`JIANWEI_SECRET`、管理员账号、`JIANWEI_NO_SETTINGS` 禁持久化、TLS/反代），任一缺失即 `ok:false`。
- `tls` 判定三态：`node`（进程 TLS）| `upstream`（反代终止）| `none`。

### 1.5 `presetAdmin.ts` + `shared/passwordPolicy.ts`
- 预设管理员**无写死凭据**：仅当 `JIANWEI_ADMIN_USER` + `JIANWEI_ADMIN_PASSWORD` 均设置且密码满足规则（≥10 位且含三类字符）才创建；否则跳过并告警。创建后首登强制改密。

---

## 2. 安全与访问控制层

### 2.1 `authMiddleware.ts`（289 行）— 鉴权 + 游客限流 + 角色门禁
- `safeTokenEqual`：`crypto.timingSafeEqual` 常量时间比较，防时序侧信道。
- 三路令牌承载：`Authorization: Bearer`、`x-jianwei-token` 头、`jw_session` HttpOnly Cookie（`authTokenCandidates` 头优先）。
- `resolveRequestAuth`：共享令牌命中 → `legacyToken: true`（token-admin）；`jw_` 前缀 → 查 `resolveUserSession`；否则游客。
- **CSRF 防线**：`source === "cookie" && 写方法 && isCrossSiteRequest` → 403。`isCrossSiteRequest` 判据：`Sec-Fetch-Site: cross-site` 或 Origin 与 Host 不同源。
- **游客三级读权限**：只读路由白名单（corpus/snapshot/auth/me/preferences/predictions）；`/skill/plain`（大白话）为轻量试读不耗额度；深度路由（enrich/skill/analyze/predict/…）耗一次性 `GUEST_DEEP_READ_LIMIT`（默认 1）。
- 角色门禁：`mustChangePassword` 只放行改密/登出；`/admin`、`/users`、`POST /settings` 需 admin；`viewer` 不能写（除 auth/preferences）。
- `mountDestructiveLocalOnlyGuard`：无令牌时 10 个破坏性端点仅回环可访问。

### 2.2 `sessionCookie.ts`（66 行）— 会话 Cookie 编解码（纯函数）
- `jw_session` HttpOnly + SameSite（默认 Strict）+ 可选 Secure；`sessionCookieMaxAge` 由会话过期时间换算，下限 60s。
- Cookie 与头鉴权并存（Cookie 是浏览器增量，头服务小程序等无 Cookie 客户端）。

### 2.3 `sourceVerification.ts`（407 行）— SSRF 防护 + 引句核验（**安全核心**）
- `isPublicAddress`：拦截 0/10/127/100.64/169.254/172.16-31/192.168/198.18/203.0.113/组播等私有、链路本地、保留段；IPv6 拦截 `::`、`::1`、`fc/fd`（ULA）、`fe80-febf`（链路本地）、`ff`（组播）、`2001:db8`（文档）、`64:ff9b`（NAT64）。
- `resolvePublicAddress`：DNS 解析后只挑公网记录，否则 `blocked_private_network`。
- `validateSourceUrl`：仅 http/https、禁 URL 内嵌凭据、禁非 80/443 端口、禁 localhost/内网。
- `inspectSource`：≤3 次重定向，每个重定向都重校验；超时 12s、上限 1.5MB；抽取标题/canonical/正文；**引句核验** `evaluateQuoteMatch`（归一化后子串匹配，引句 <12 字判定 `quote_too_short`）。
- `inspectSourceDeduplicated`：同 URL+引句并发去重。`revalidateCachedQuote` 用缓存正文快照确定性重算，旧缓存缺快照则要求重抓（不信任旧结论）。
- `sourceCheckKey`：SHA-256 键；`findQuoteContext` 返回引句 ±120 字上下文。

### 2.4 `cache.ts`（206 行）— 限流 + AI 结果缓存
- `applyRateLimit`：按 IP 滑动窗口（60s/300 次）。
- `enrichKey`/`predictKey`：djb2 哈希，键包含**内容 + provider + model + promptVersion**，保证换模型/换提示词不命中旧缓存。
- `getOrCreateCached` / `getOrCreatePredict`：`cacheGet`（LRU，enrich 上限 1000、predict 上限 500）+ `inFlight` 去重（并发同一请求只执行一次）。
- TTL：enrich 24h、predict 10min。

### 2.5 `settings.ts`（201 行）— 运行时设置与密钥加密
- `NO_PERSIST = JIANWEI_NO_SETTINGS === "1"`。
- 默认信源含英文源：36kr、solidot、sspai、ftchinese（中文）+ `sciencedaily education_learning`、`arxiv cs.AI`（**英文**）。
- **AES-256-GCM**：`JIANWEI_SECRET` 存在时 Key 以 `v1:iv:tag:cipher` 落盘为 `*Encrypted` 字段；`buildPersistedPayload()` **永不写明文 Key**（无 secret 时直接剔除 Key 字段、清历史明文）。
- `persistSettings` 落盘后 `chmod 600`。

---

## 3. 数据持久层 `src/server/database/`

### 3.1 `connection.ts`（324 行）— Schema 与迁移
`openDatabase()` 建 16 张表（均 `IF NOT EXISTS` + 列迁移 + 索引回填）：

| 表 | 职责 | 关键字段 |
|---|---|---|
| `articles` | 语料正文 | title/summary/category/sourceName/sourceUrl/publishedAt/isExternal、`content`、JSON 化的深层认知字段（sevenElements/logicTree/spectrumLayers/evidenceChain/tongsuSummary/…）、`regionMentions`/`entityMentions`/`zhAnnotation`（本次新增） |
| `article_regions` | 地区标注（归一化后的数组，供按地区筛选） | region/confidence/scope |
| `article_search` | **FTS5 虚拟表**（`tokenize='trigram'`），不支持时降级 LIKE | title/summary/sourceName |
| `source_checks` | 引句核验缓存 | url/quote/key/status/内容哈希 |
| `ai_usage_events` | AI 用量（计费） | provider/model/tokens/chars/status |
| `audit_events` | 审计日志 | actor/action/entityType/entityId/`integrity_hash` |
| `article_analyses` | 已分析语料快照（管理端可查/删） | key/category/payload |
| `users` / `user_sessions` / `user_preferences` | 账号/会话/偏好 | password 哈希、approvalStatus、过期时间 |
| `guest_usage` | 游客深度解读计数 | guestId/used |
| `evaluation_annotations` / `evaluation_adjudications` / `evaluation_gold_sets` | 评测标注/仲裁/冻结金标 | task/sampleKey/label/annotator |
| `prediction_contracts` | 预测契约 | 用户/AI 预测、status、`integrity_hash` |
| `prediction_outcome_reviews` / `prediction_ledger_snapshots` | 裁决复核/账本快照 | reviewer/decision/dataHash |

**审计与账本完整性**：`audit_events` 与 `prediction_contracts` 用 `integrity_hash` 做哈希链（每条记录哈希链上前一条哈希），防篡改。

### 3.2 其余 database 子文件
- `articles.ts`：`loadArticlesFromDatabase`/`persistArticlesToDatabase`/`queryArticlesPage`（分页 + region/q 过滤）/FTS5 检索。
- `predictions.ts`：契约 CRUD + `resolvePredictionContract`（结果只能锁一次）+ `recordPredictionOutcomeReview` + 账本导出/快照冻结，全程校验 `integrity_hash`。
- `users.ts`：`createUser`/`createUserSession`/`resolveUserSession`/`changeUserPassword`/`resetUserPassword`/`passwordPolicyError`（≥10 位三类字符）。
- `aiUsage.ts`：`checkAiBudget`（日调用/令牌上限）/`getAiUsageToday`/`getAiCostToday`。
- `audit.ts`：`recordAuditEvent`（链式哈希）/`listAuditEvents`（返回 `chain.valid` 校验结果）。
- `sourceChecks.ts`：引句核验缓存读写。
- `evaluation.ts`：标注/仲裁/金标冻结持久化 + `importEvaluationRecords`。
- `backups.ts`：`backupDatabase`/`listDatabaseBackups`/`verifyDatabaseBackup`/`restoreDatabaseBackup`（回滚文件 + 确认串）。
- `analyses.ts`：`getDatabaseOverview`/`listDatabaseAnalyses`/`getDatabaseAnalysisDetail`/删除（单条/批量）。

---

## 4. 信源与语料层

### 4.1 `feeds.ts`（903 行）— RSS/Atom 摄取
- `parseRSS`/`parseAtom`/`parseFeed`：解析 item 的 title/link/description/pubDate，`validateFeedUrl` 复用 SSRF 校验。
- `ingestAllFeeds`：并发拉取所有源，返回 `{ items, result }`（含每源 `sourceResults`：ok/attempts/itemCount/durationMs/error）。
- `pingFeed`/`pingAllFeeds`：连通性探测（healthy/warning/error）。
- `diagnoseFeedContract`：结构化契约探针，输出诊断 + 修复建议。
- **去重键**：`normalizedTitleKey`（标题归一）+ `canonicalFeedUrl`（URL 归一）。

### 4.2 `corpus.ts`（501+ 行）— 语料生命周期（**事实源核心**）
- `loadCorpus()`：优先 `loadArticlesFromDatabase()`；否则 `corpus.json`；两者皆空且 `ALLOW_DEMO_DATA` 才注入演示数据。加载后跑一串**规范化流水线**：`withoutLegacyDemo` → `dedupeCanonicalUrls`（按 canonical URL 去重，合并 `sourceOccurrences`）→ `withCanonicalRegionMentions` → `withCanonicalEntityMentions` → `withCanonicalCategory` → `withLegacyAiMetadata`（补 AI 字段元信息）。
- `toFeedArticle(raw, index)`：把 RSS item 转成文章对象。**关键点（本次改动）**：`isEnglishNews(title, summary)` 判定英文原文 → 打 `isEnglish: true` + `zhAnnotation: { status: "untranslated" }`。英文 title/summary 原样保存（`isExternal: true`），中文注释由翻译任务补。
- `appendFeedItems`：按标题/URL 去重；同事件不同源 → 合并 `sourceOccurrences`、`sourceCount`；超龄跳过；写回 `persistCorpus()`。
- `pruneExternalCorpus(maxAgeDays)`：清理过期外部条目（默认 45 天）。
- `backupCorpus(reason)`：reset/大批量写回前自动备份（保留最近 10 份，`.json` + `.db`）。

### 4.3 `scheduler.ts`（101 行）— 定时摄取
- 启动即预热一次（避免语料为空）；`setInterval` 每 6h 摄取（可 `FEED_INGEST_INTERVAL_MS` 覆盖），`timer.unref()`。
- **本次改动**：摄取后调用 `annotateEnglishNews()` 补英文中文注释，并把 `zhTranslated` 计入审计元数据。
- `running` 标志防重入。

### 4.4 `backupScheduler.ts` — 定时备份（周期快照 `corpus.db`）

### 4.5 `taskQueue.ts`（87 行）— 内存异步任务队列
- 轻量 `AsyncTaskQueue`：pending/running/completed/failed + progress 0-100，上限 200 条 FIFO 淘汰。`/api/tasks` 查询。

### 4.6 `annotations.ts`（288 行）— 地区/实体标注器
- `jobTodo()` 目标：`isExternal` 且缺 `regionMentions`/`entityMentions` 的文章，每批 20 条。
- `runJob()` 调 AI 全量标注写回；`/api/regions`、`/api/entities` 查询，`/annotate`、`/cancel`、`/status` 控制。
- `REGION_VALUES`：中国大陆/美国/欧洲/日韩/东南亚/中东/拉美/其他。

### 4.7 `translate.ts`（新增）— 英文新闻中文注释
- `annotateEnglishNews()`：遍历 `isEnglish` 且未翻译的文章，用 `callAI` 翻译标题+摘要；每次受 `ZH_ANNOTATION_BATCH_LIMIT`（默认 5）约束，防 AI 预算失控。
- 无 AI Key 时：仅确保英文文章带诚实 `untranslated` 标记，不调用模型。
- 翻译失败/解析失败 → `untranslated`（`note: "英文原文，暂无可用的中文翻译"`），绝不写半成品。
- `ZH_ANNOTATION_PROMPT_VERSION = "zh-annotation-v1"` 用于审计提示词变更。

---

## 5. AI 层

### 5.1 `ai.ts`（305 行）— 双通道抽象
- `activeProvider()`：按 `aiChoice`（auto/gemini/deepseek）与 Key 可用性选通道。
- `isPlaceholderApiKey`：拦截 `changeme/your_/sk-test/example` 等占位 Key。
- `runAI()`：预算检查（`checkAiBudget`）→ 45s 超时 → 记录用量（`recordAiUsageEvent`）+ 审计（`recordAuditEvent`）→ 返回 `{ text, reasoning }`。Gemini 走 `@google/genai`（json 时 `responseMimeType`），DeepSeek 走 OpenAI 兼容 `fetch`（reasoner 不带 temperature，返回 `reasoning_content`）。
- `callAI`/`callAIWithReasoning` 包装。**每次 AI 调用都有用量+审计记录**。

### 5.2 `aiValidation.ts`（293 行）— 输出净化与字段元信息
- `PROMPT_VERSIONS`；`sanitizeEvidenceChain`（引句/来源清理，`verificationStatus` 由服务端派生、模型不能写）；`sanitizeGrayscaleAssessment`（0-100 隶属度 + 阈值：top≥70、≥2 支持、证据强度≠低、支持≥反对，才给「行动」）；`sanitizeEnrichPayload`/`sanitizeRegionImpact`/`sanitizeFrequencyAnalysis`。
- `createFieldMeta`/`attachFieldMeta`：给每个 AI 字段打 `{ provider/model/promptVersion/method/certificationStandard/calibrationStatus }`。

### 5.3 `prompts/`（5 文件）— 统一提示词注册表
- `sevenElementsPrompt.ts`（7W + AI 裁决）、`causalTreePrompt.ts`（因果树）、`personaPrompt.ts`（身份影响）、`forecastPrompt.ts`（预测契约）；`index.ts` 导出 `UNIFIED_PROMPT_REGISTRY`（各提示词版本号）。全部要求严格 JSON 输出。

### 5.4 `deepEndpoints.ts`（719 行）— 深读端点 + 12 技能
- `/api/enrich`：核心深读，提示词内置**「核心语言规则」——无论输入英文还是中文，一律 100% 简体中文输出**（这是英文新闻的深层分析为何是中文的原因）。
- `/api/region/interpret`、`/api/intelligence/frequency`。
- 12 个 `/api/skill/*`：`plain`（大白话）、`dehydrate`（脱水）、`interpret`（解读）、`sevenw`、`trend`、`risk`、`timeline`、`stakeholders`、`corelogic`、`debate`、`relatednews`、`personaforecast`，经 `runSingleSkill()` 骨架复用净化+元信息+缓存。

### 5.5 `repairEvidenceQuoteChecks.ts` — 启动时一次性修复证据引句核验缓存
### 5.6 `sectors.ts` / `date.ts`
- `sectors.ts`：`serverDetectSectors`（服务端赛道词典命中）/`serverSectorList`（赛道清单，与前端 `sectorTaxonomy.ts` 对应）。
- `date.ts`：`zhFullDate`/`isoToday`/`nowHHmm` 中文/ISO 日期格式化。

---

## 6. 路由层（12 模块，≈70 端点）

| 模块 | 端点 | 职责 |
|---|---|---|
| **corpusRoutes** | `/api/snapshot`、`/api/feeds/status|ping|diagnose-contract|ingest`、`/api/corpus`、`/api/settings`(GET/POST 脱敏)、`/api/ai/test` | 语料快照派生、信源管理、分页检索（region/q 过滤 + 游客限额）、设置（脱敏返回不泄露 Key）、AI 连通测试 |
| **aiChatRoutes** | `/api/analyze`、`/api/strategic-advisor`、`/api/ask-nuance`、`/api/briefing/chat`、`/api/predict` | 认知拆解、战略顾问、追问、简报对话、预测（`localBaselinePrediction` 确定性兜底） |
| **sourceRoutes** | `/api/syndication/graph`、`/api/source/inspect|reextract-evidence|archive`、`/api/fetch-article` | 转载关系图、来源核验/证据重抽/归档、正文抓取 |
| **analysisRoutes** | `/api/tasks`、`/api/tasks/:id`、`/api/trend-comparison` | 异步任务查询、宏观趋势对比（确定性窗口词频，非全网热度） |
| **predictionRoutes** | `/api/predictions`(GET/POST/DELETE)、`/export`、`/snapshots`、`/freeze`、`/:id/resolve`、`/:id/reviews` | 预测契约账本：立约/裁决/复核/冻结快照，哈希链完整性 |
| **authRoutes** | `/api/auth/login|register|me|logout|change-password`、`/api/users*`、`/api/preferences`(GET/PUT) | 登录（含登录失败限流）、注册（pending 审批）、用户管理、偏好同步（版本乐观锁） |
| **adminRoutes** | `/api/admin/reset|status|database/*|backups*|audit|activity/log|behavior-insights|user-activity` | 复位、状态、数据库管理、备份/恢复/校验、审计、行为洞察（AI+统计兜底） |
| **evaluationRoutes** | `/api/evaluation/queue|annotate|adjudicate|summary|freeze|gold-sets*|import` | 评测队列（分层抽样）、标注/仲裁、Krippendorff α + macro-F1、金标冻结 |
| **articleTimelineRoutes** | `/api/article-timeline` | 文章全景时间轴（AI + 确定性降级） |
| **conflictsRoutes** | `/api/conflicts` | 多源立场冲突仲裁（同赛道分组 + 在线判定，无 Key 如实返回） |
| **healthRoutes** | `/api/health` | 健康检查 + 构建指纹（防假成功） |
| **annotations** | `/api/regions|entities` + `/annotate|/cancel|/status` | 地区/实体全量标注 |
| **deepEndpoints** | `/api/enrich` + `/api/skill/*` ×12 + `/api/region/interpret` + `/api/intelligence/frequency` | 深读 + 技能 |

---

## 7. 前端状态层

### 7.1 `state/AppProviders.tsx` — 三层嵌套 Provider
`AuthProvider → UserPrefsProvider → CorpusProvider`（鉴权在外、语料在最内，语料可读到偏好与身份）。

### 7.2 `state/AuthContext.tsx` + `hooks/useAuthSession.ts`
- 登录态由 **HttpOnly 会话 Cookie** 承载，前端**不落地令牌**（`apiClient.ts` 不碰 `localStorage`，单测强制校验）。
- 监听 `jianwei:auth-required` 事件（401/403 鉴权信号）弹出登录/审批提示。

### 7.3 `state/CorpusContext.tsx` + `hooks/useCorpusStore.ts`
- IndexedDB（`localforage`）缓存语料，`/api/corpus` 分页拉取（pageSize 200，上限 10000）。
- `mergeSkillArticle` 把 13 个技能字段写回文章；`runNewsSkill`/`runPersonaForecast` 调 `/api/skill/*`。
- `derived`：今天扫描 ≥20 篇用「今日」，否则回退「30 天」统计。

### 7.4 `state/UserPrefsContext.tsx` + `hooks/useUserPrefsStore.ts`
- 身份/雷达词/收藏/契约/知识库全走 `useLocalState`（版本化 localStorage + 旧键迁移）。
- 服务端 `/api/preferences` 同步（版本乐观锁，冲突返回 409）；预测契约 CRUD 同步服务端账本。

### 7.5 `hooks/useLocalState.ts` — 版本化 localStorage，带 `legacyKey` 迁移
### 7.6 `utils/apiClient.ts` — 统一 `apiFetch`：`credentials: "same-origin"` + 鉴权失效广播

---

## 8. 前端视图层

- **`App.tsx`**（492 行）：路由编排，懒加载全部视图，`useAppStorage()` 组合 Corpus+UserPrefs；渲染 HomeView / IntelligenceHubView / TopicsView / RegionIntelligencePage / MyFocusView / AdminConsoleView / NewsDetailView + 模态栈 + TopLoadingBar。
- **`components/home/`**（10 文件）：`HomeView`（首页编排，含 `NewsSkill` 类型）、`StandardModeFeed`（标准流：前 5 大卡 + 紧凑列表）、`TongsuModeFeed`（大白话）、`DehydratedModeFeed`（脱水）、`HomeHeroStatus`、`TopicClusterSection`、`TopicSpectrumModal`、`TrendComparisonCard`。
  - **本次改动**：`StandardModeFeed` 在英文新闻标题下渲染「译」徽章 + 中文标题注释，摘要区并列中文摘要；未翻译时如实显示「英文原文 · 暂无中文注释」。
- **`components/detail/`**：`NewsDetailView`（四篇章认知：七要素/因果树/蝴蝶效应/身份/五层光谱/预测擂台/架构图）。
- **`components/intelligence/`**：情报中心（市场情绪/热力/密度/信源健康/盲区/明日关注）。
- **`components/topics/`**：专题档案（话题聚类、时间轴）。
- **`components/focus/`**：我的关注（跟踪/契约/知识库）。
- **`components/admin/`**：管理控制台（状态/数据库/备份/审计/行为洞察）。
- **`components/common/`**：`SentimentPair`、`KeyTermHighlight`、`EvidenceBadge` 等复用件。
- **`components/modals/`**：模态栈。

> 全项目 **98 个组件**、**44 个 utils**。

---

## 9. 工具层（44 个 utils，按用途分组）

- **时间/日期**：`articleTime`、`dateUtils`、`publishedAt`。
- **语料统计/检索**：`corpusMetrics`（情绪/派生）、`corpusSnapshot`、`textRetrieval`（BM25 + n-gram 分词）、`topicCluster`、`eventCandidates`、`relatedArticles`。
- **实体/地区/信源**：`entityGraph`（实体归一/别名聚合/共现图）、`regionSemantics`、`mentionRegion`、`sourceRegion`、`sourceGrouping`（集团合并）、`mediaAuthority`（媒体档位）、`syndication`（转载判定）。
- **赛道/情感/关键词**：`sectorTaxonomy`、`categoryClassifier`（四大类互斥归类）、`sentimentClassify`、`monitorKeywords`、`keyTermTone`、`todayBrief`（热词/突发）。
- **预测/校准/账本**：`localTrendModel`、`predictionCalibration`、`predictionLedger`（到期状态）、`forecastReference`、`methodRegistry`（认证标准）、`evaluationMetrics`（macro-F1/Krippendorff α/NDCG）。
- **内容生成/简报**：`sevenElementsBrief`、`featureSummaries`、`briefingImage`、`briefingReportExport`、`intelExport`、`arrivalPanels`（到达热力/密度/跨事件）、`evidenceProfile`。
- **其它**：`activityTracker`、`aiClientErrors`、`aiPriceTable`、`actionMemo`、`claimReview`、`offlineStorage`、`articleTimeline`、`articleTime`。
- **本次新增**：`languageDetect`（`isEnglishNews`/`isPredominantlyEnglish`/`hasChinese` 确定性判定）。

---

## 10. 类型契约 `types.ts`

`NewsArticle` 是核心契约（含 7W、因果树、五层光谱、证据链、身份影响、预测、地区/实体标注、`aiFieldMeta`）。本次新增 `isEnglish`/`zhAnnotation`（`ZhAnnotation` 接口）。预测/评测/快照/知识库等均有完整接口定义。

---

## 11. 小程序 `miniprogram/`

小程序是**网页版的薄客户端扩展，不部署独立后端、也不使用单独的 API Key**：它调用同一套 `/api/*`，AI 能力（`/api/enrich`、`/api/analyze`、`/api/ask-nuance` 等）由服务端用自身 `settings` 里配置的 Gemini/DeepSeek Key 处理，小程序侧不接触任何 AI Key。

- 5 个页面：`index`（首页）、`detail`（详情）、`analyze`（AI 提交/解读）、`mine`（我的）、`login`（登录）；`utils/api.js` 是统一请求封装。
- **鉴权**：小程序无 Cookie，登录复用同一 `/api/auth/login`（同一账号体系，含预设管理员），拿到 token 后走 `Authorization: Bearer <token>` + `x-jianwei-token` 头；`auth: false` 时可匿名访问游客只读端点。
- **唯一需配置项**：`utils/storage.js` 里的「API 基址」（后端 HTTPS 地址），而非任何 Key；未登录深度额度用 `x-jianwei-guest-id` 头维护。

---

## 12. 脚本 `scripts/`

- 测试：`unit.test.ts`（59 项纯函数单测，含本次新增 `languageDetect`）、`functional-test.mjs`、`feature-test.mjs`、`smoke.mjs`。
- 运维：`rebuild.sh`、`release-check.sh`、`start-server.sh`、`com.news.jianwei.server.plist`（launchd）。
- 数据回填/迁移：`backfill-annotations.mjs`、`backfill-deep.mjs`、`re-enrich-legacy.mjs`、`reextract-evidence.mjs`、`verify-sources.mjs`。

---

## 13. 本次新增：英文新闻中文注释（完整实现说明）

**缺口**：默认 RSS 含英文源（arXiv cs.AI、ScienceDaily），`toFeedArticle()` 原样保存英文 title/summary，首页在深度解读前显示英文；`/api/enrich` 虽强制中文输出，但只在用户点开深读后生效。

**实现（5 处改动 + 1 个新测试）**：
1. `src/utils/languageDetect.ts`（新）：`isEnglishNews` 确定性判定——纯英文触发、含中文术语的中文标题不误判。
2. `src/types.ts`：新增 `ZhAnnotation` 接口 + `NewsArticle.isEnglish`/`zhAnnotation` 字段。
3. `src/server/corpus.ts`：`toFeedArticle` 摄取时打 `isEnglish` + `zhAnnotation`（未翻译）标记，不阻塞摄取。
4. `src/server/translate.ts`（新）：`annotateEnglishNews()` best-effort AI 翻译（标题+摘要），受 `ZH_ANNOTATION_BATCH_LIMIT` 约束；无 Key/失败 → 诚实 `untranslated` 标记；翻译带 provider/model/版本。
5. 接线：`scheduler.ts`（定时摄取后）+ `corpusRoutes.ts`（手动摄取后）调用翻译；审计记录 `zhTranslated`。
6. UI：`StandardModeFeed.tsx` 英文标题下渲染「译」徽章 + 中文注释，摘要区并列中文摘要，未翻译时如实标注。
7. 测试：`scripts/unit.test.ts` 新增 `languageDetect` 用例。

**诚实性边界**：翻译是「AI 机器翻译注释」，界面用「译」徽章区分于原文，未翻译时明确提示，绝不静默混入或伪造中文。

---

*（全文完。类型检查 `tsc --noEmit` 通过，59 项单测全绿。）*
