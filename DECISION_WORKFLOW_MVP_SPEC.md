# 见微 Genway：Decision Workflow MVP 规格

> 目标：把「新闻阅读器」收敛为「关注 -> 发现变化 -> 核验 -> 形成决策包 -> 复盘」的决策工作流。
>
> 本文只定义产品对象、TypeScript 契约、页面状态、API 和里程碑，不直接修改现有实现。
>
> 2026-10-18 实施状态：M1 的本地闭环已落地，包括领域类型、旧雷达迁移、关注对象管理、今日变化、只读事件画布、证据筛选/核验和决策包草稿。服务端 Watchlist/DecisionPacket API 与真实投递仍属于 M2。

## 1. 核心原则

1. **文章不是主对象。** 主对象是 `WatchlistItem`、`EventRecord`、`EvidenceRecord`、`DecisionPacket` 和 `ReviewRecord`。
2. **快速探索，谨慎承诺。** 浏览、追问、比较保持轻量；保存、分享、创建提醒前执行一次「假设门」。
3. **证据优先于对话。** Chat 只能操作证据画布，不能成为唯一的结论来源。
4. **提醒必须有预算。** 每条关注列表分别设置即时、每日或仅站内，并记录接受、忽略和静音。
5. **服务端是提醒和决策快照的权威来源。** localStorage 仅用于草稿、阅读偏好和离线缓存。
6. **渐进迁移。** 不删除现有 `RadarKeyword`、`PredictionContract` 和 `KnowledgeItem`；先适配，再逐步收敛。

## 2. 产品对象关系

```mermaid
flowchart LR
  W[WatchlistItem] --> E[EventRecord]
  E --> C[ClaimRecord]
  C --> V[EvidenceRecord]
  E --> D[DecisionPacket]
  V --> D
  D --> R[ReviewRecord]
  R --> W
  E --> T[CaseTrailEntry]
  D --> T
```

- 一个 `WatchlistItem` 可以关联多个 `EventRecord`。
- 一个 `EventRecord` 聚合多篇文章，并包含多个 `ClaimRecord`。
- 每个 `ClaimRecord` 可以有支持、反对、背景和缺失四类证据。
- 一个 `DecisionPacket` 必须绑定一个主事件，可关联多个证据和假设。
- 到期后必须生成一条 `ReviewRecord`，并回写关注列表。

## 3. TypeScript 契约

以下类型建议放入 `src/types.ts`，或拆到 `src/types/decisionWorkflow.ts` 后由 `src/types.ts` 重新导出。

```ts
export type WatchlistKind = 'company' | 'theme' | 'region' | 'policy' | 'thesis';
export type WatchlistStatus = 'active' | 'paused' | 'archived';
export type AlertLevel = 'instant' | 'daily' | 'in_app_only';

export interface WatchlistItem {
  id: string;
  ownerUserId: string;
  kind: WatchlistKind;
  title: string;
  aliases: string[];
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

export type EventState = 'new' | 'changed' | 'stable' | 'resolved';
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
export type EvidenceVerification = 'unverified' | 'linked' | 'quote_verified' | 'blocked';

export interface EvidenceRecord {
  id: string;
  eventId: string;
  claimId?: string;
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

export interface DecisionPacket {
  id: string;
  ownerUserId: string;
  watchlistId: string;
  primaryEventId: string;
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
  createdAt: string;
  committedAt?: string;
  updatedAt: string;
}

export interface ReviewRecord {
  id: string;
  decisionPacketId: string;
  outcome: string;
  outcomeEvidenceIds: string[];
  whatAiMissed: string;
  whatUserMissed: string;
  decisionQualityNotes: string;
  reviewedAt: string;
  nextWatchlistId?: string;
}

export type CaseTrailEntryType =
  | 'question'
  | 'source_opened'
  | 'evidence_verified'
  | 'assumption_edited'
  | 'decision_committed'
  | 'review_completed';

export interface CaseTrailEntry {
  id: string;
  ownerUserId: string;
  eventId?: string;
  decisionPacketId?: string;
  type: CaseTrailEntryType;
  label: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}
```

## 4. 与现有对象的适配

| 现有对象 | 新对象 | 迁移规则 |
|---|---|---|
| `RadarKeyword` | `WatchlistItem` | 首次迁移时创建 `kind='theme'` 的关注列表；原关键词存入 `aliases` |
| `TopicCluster` | `EventRecord` | 复用 `buildTopicClusters`；稳定 ID 由规范化标题、共享实体和时间窗哈希生成 |
| `EvidenceItem` | `EvidenceRecord` | 直接映射来源、引句、核验状态；补齐 `claimId` |
| `PredictionContract` | `DecisionPacket` | 新增可选的 `legacyPredictionContractId`，不立即删除旧表 |
| `KnowledgeItem` | `ReviewRecord` / `DecisionPacket` | 作为决策结果和复盘证据展示，不强制改写 |
| `NewsArticle` | Event 来源 | 保留为 `articleIds`，不再作为首页主卡片 |

兼容策略：

1. 保留旧 localStorage key，读取时转换，不删除用户数据。
2. 新对象首次保存后写入服务端；本地副本仅作草稿和离线缓存。
3. `PredictionContract` 继续可用，等决策包稳定后再合并预测擂台入口。

## 5. 状态机

### 5.1 WatchlistItem

```text
draft -> active -> paused -> active
active/paused -> archived
```

- `draft` 只存在于前端，不参与提醒。
- 只有 `active` 可以接收变化简报和提醒。
- `paused` 保留历史，不发送新提醒。

### 5.2 DecisionPacket

```text
draft -> committed -> tracking -> due -> reviewed -> archived
```

- `draft` 可自动保存。
- `committed` 时写入完整性哈希和冻结快照。
- `due` 由 `reviewAt` 派生，不改写真实状态字段。
- `reviewed` 必须关联至少一条 `ReviewRecord`。

## 6. 页面信息架构

### 6.1 一级入口

| 入口 | 路由建议 | 主对象 | 说明 |
|---|---|---|---|
| 今日变化 | `#/changes` | Event + DecisionPacket | 默认首页 |
| 关注 | `#/watchlists` | WatchlistItem | 替代雷达与标签入口 |
| 事件 | `#/events/:id` | Event + Claim + Evidence | 替代文章详情主导航 |
| 决策 | `#/decisions` | DecisionPacket | 合并预测契约、行动备忘录 |
| 复盘 | `#/reviews` | ReviewRecord | 到期与历史复盘 |

现有 `情报中心`、`地区情报`、`专题` 保留在“探索”二级入口。

### 6.2 今日变化页状态

```ts
type ChangeBriefViewState =
  | { status: 'loading' }
  | { status: 'empty'; reason: 'no_watchlist' | 'no_corpus' }
  | { status: 'no_changes'; lastCheckedAt: string }
  | { status: 'has_changes'; groups: ChangeBriefGroup[] }
  | { status: 'error'; message: string };

interface ChangeBriefGroup {
  watchlist: WatchlistItem;
  items: Array<{
    event: EventRecord;
    headlineChange: string;
    evidenceState: ClaimVerdict;
    primaryAction: 'inspect_evidence' | 'review_decision';
  }>;
}
```

规则：

- 每个关注列表最多展示 3 个变化，更多放到“全部”。
- 空关注列表引导创建第一个关注对象，不展示通用新闻流。
- 无变化时展示最近确认结论、下次观察点和下一次事件日期。
- 不用无限滚动；首页以“变化分组”为单位。

### 6.3 事件画布状态

```ts
interface EventCanvasState {
  eventId: string;
  selectedClaimId?: string;
  evidenceFilter: 'all' | 'supports' | 'contradicts' | 'missing';
  assistantMode: 'closed' | 'explain' | 'challenge' | 'compare';
  gateOpen: boolean;
  dirtyDecisionDraft: boolean;
}
```

布局：

- 左：事件时间轴和来源差异。
- 中：结论与假设。
- 右：证据矩阵，明确显示支持、相反、背景、缺失。
- 底部固定动作：`解释`、`质疑`、`比较`、`形成决策`。
- Chat 打开后仍保留证据栏，不进入全屏聊天。

### 6.4 假设门

触发条件：

- 创建 Decision Packet；
- 分享或导出 Decision Packet；
- 创建即时提醒。

字段：

- `keyAssumptions: string[]`
- `alternatives: string[]`
- `invalidationSignals: string[]`

交互：

- AI 最多预填 3 个假设、2 个替代解释、3 个失效信号。
- 用户必须点击“确认假设”才能继续。
- 允许直接确认，不强制改写。
- 离开页面时保留草稿，并将 `gate_viewed` 与 `assumption_edited` 分开打点。

## 7. API 契约

### 7.1 响应包络

新接口统一使用：

```ts
interface ApiOk<T> {
  ok: true;
  data: T;
  meta?: Record<string, unknown>;
}

interface ApiError {
  ok: false;
  error: string;
  message: string;
  details?: unknown;
}
```

### 7.2 Watchlist

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/watchlists` | 当前用户关注列表 |
| `POST` | `/api/watchlists` | 创建关注对象 |
| `PATCH` | `/api/watchlists/:id` | 修改判断、假设、失效条件、提醒级别 |
| `DELETE` | `/api/watchlists/:id` | 归档，不物理删除 |

`POST /api/watchlists`

```json
{
  "kind": "company",
  "title": "宁德时代",
  "aliases": ["CATL", "300750"],
  "thesis": "欧洲本地化产能决定下一阶段利润率",
  "keyAssumptions": ["欧洲工厂按期爬坡"],
  "invalidationSignals": ["欧洲基地再次延期"],
  "alertLevel": "daily"
}
```

### 7.3 Change Brief

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/change-brief` | 返回自上次访问后的变化 |

参数：

- `since?: string`
- `watchlistIds?: string[]`
- `limit?: number`

响应：

```json
{
  "ok": true,
  "data": {
    "since": "2026-10-17T08:00:00.000Z",
    "groups": [
      {
        "watchlistId": "wl_...",
        "events": [
          {
            "eventId": "evt_...",
            "headlineChange": "新增欧洲工厂延期报道",
            "evidenceState": "contested",
            "newEvidenceCount": 3,
            "contradictionCount": 1,
            "missingEvidenceCount": 2
          }
        ]
      }
    ]
  }
}
```

### 7.4 Event + Evidence

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/events/:id` | 事件主数据、时间轴和 claim |
| `GET` | `/api/events/:id/evidence` | 证据矩阵 |
| `POST` | `/api/events/:id/challenge` | 生成假设、替代解释和缺失证据 |
| `POST` | `/api/evidence/:id/verify` | 复用来源核验；返回逐字命中和指纹 |

`POST /api/events/:id/challenge` 只返回候选内容，不直接写入决策包：

```json
{
  "ok": true,
  "data": {
    "assumptions": ["..."],
    "alternatives": ["..."],
    "missingEvidence": ["..."],
    "invalidationSignals": ["..."]
  }
}
```

### 7.5 Decision Packet

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/decision-packets` | 列表，支持 status/due |
| `POST` | `/api/decision-packets` | 创建草稿 |
| `PATCH` | `/api/decision-packets/:id` | 更新草稿 |
| `POST` | `/api/decision-packets/:id/commit` | 冻结快照、生成哈希 |
| `POST` | `/api/decision-packets/:id/review` | 写入复盘 |

`POST /api/decision-packets/:id/commit`

```json
{
  "confirmedAssumptions": ["欧洲工厂按期爬坡"],
  "confirmedAlternatives": ["需求放缓抵消产能释放"],
  "confirmedInvalidationSignals": ["欧洲基地再次延期"]
}
```

提交后返回：

```json
{
  "ok": true,
  "data": {
    "packet": { "id": "dp_...", "status": "tracking" },
    "integrityHash": "sha256:..."
  }
}
```

### 7.6 Alerts + Delivery

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/alerts/policies` | 当前提醒预算和渠道 |
| `PUT` | `/api/alerts/policies` | 更新预算和渠道 |
| `POST` | `/api/alerts/preview` | 预览下一条提醒 |
| `POST` | `/api/delivery/test` | 测试真实渠道，不伪装成功 |
| `GET` | `/api/delivery/log` | 投递与响应日志 |

MVP 先支持一个真实渠道：

- `email` 或企业 webhook 二选一；
- 未配置发送器时，`/api/delivery/test` 返回 `channel_not_configured`；
- 不允许前端将本地保存显示为“已激活推送”。

### 7.7 Review + Case Trail

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/reviews/due` | 到期决策包 |
| `GET` | `/api/reviews/:id` | 原始决策快照与当前证据 |
| `POST` | `/api/reviews/:id` | 提交复盘 |
| `GET` | `/api/case-trail` | 按 event/decision 获取探索轨迹 |

## 8. 存储设计

MVP 新增 SQLite 表：

```sql
CREATE TABLE IF NOT EXISTS watchlists (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  status TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_packets (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  watchlist_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL,
  review_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  integrity_hash TEXT,
  created_at TEXT NOT NULL,
  committed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_reviews (
  id TEXT PRIMARY KEY,
  decision_packet_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_policies (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_events (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

Event 数据在 MVP 阶段可以按请求派生，但必须将用于提醒的 event ID 和 lastChangedAt 快照写入服务端缓存，避免每次聚类结果变化导致重复提醒。

## 9. 埋点与指标

### 9.1 事件

- `change_brief_viewed`
- `watchlist_created`
- `event_opened`
- `claim_expanded`
- `evidence_expanded`
- `evidence_verified`
- `assistant_used`
- `gate_viewed`
- `assumption_edited`
- `decision_draft_created`
- `decision_committed`
- `alert_sent`
- `alert_opened`
- `alert_dismissed`
- `review_completed`
- `review_note_added`

### 9.2 核心指标

| 指标 | 定义 |
|---|---|
| 北极星 | 每周每活跃用户完成并复盘的 Decision Packet 数 |
| 首次核验时间 | 打开变化简报 -> 首次展开证据的时间 |
| 证据核验率 | 有证据核验动作的 committed packet / committed packet |
| 假设修改率 | `assumption_edited` / `gate_viewed` |
| 提醒接受率 | `alert_opened` / `alert_sent` |
| 提醒忽略率 | `alert_dismissed` / `alert_sent` |
| 复盘完成率 | `review_completed` / 到期 packet |
| 重复错误率 | 同类失效条件在后续决策中再次出现的比例 |

## 10. 三阶段里程碑

### M1：核心闭环

交付：

1. `WatchlistItem`、`EventRecord`、`ClaimRecord`、`EvidenceRecord` 类型。
2. 关注列表 CRUD 与本地迁移。
3. 今日变化页，接入现有 topic cluster。
4. 事件画布，支持证据筛选和来源核验。
5. 从事件创建 Decision Packet 草稿。

验收：

- 用户可创建关注列表并在今日变化中看到其关联事件；
- 同一事件不会因来源不同出现多个首页卡片；
- 证据矩阵能区分支持、相反、背景和缺失；
- 旧雷达关键词不会丢失。

### M2：决策与投递

交付：

1. 假设门。
2. Decision Packet commit 和完整性哈希。
3. 单一真实投递渠道。
4. 提醒预算、接受/忽略日志和自动降级。
5. 未配置渠道时明确返回不可用，不显示“已激活”。

验收：

- 任何分享、导出或即时提醒前必须经过假设门；
- commit 后快照不可静默改写；
- 提醒可按关注列表独立设置；
- 服务端能证明某次提醒已发送、失败或被忽略。

### M3：复盘与团队

交付：

1. Review 到期队列。
2. 平衡反馈：AI 漏掉什么、用户漏掉什么、下次观察什么。
3. Case Trail 自动轨迹。
4. Decision Packet 共享与批注。
5. 文档上传与跨文档证据映射。

验收：

- 每个到期 packet 都能进入复盘；
- 复盘结果能更新关注列表假设或失效条件；
- 共享包不会泄露原始私有文档；
- 团队批注与个人笔记分离。

## 11. 明确不做

- 不再新增独立 AI 技能页签。
- 不以聊天替代证据画布。
- 不提供没有发送器的“已订阅”状态。
- 不在 MVP 阶段做全量多渠通知、复杂 ACH 向导或自动交易建议。
- 不把点击行为直接当作长期兴趣；关注关系必须由用户明确创建。

## 12. 推荐实现顺序

1. 先做只读事件画布和变化简报，验证聚类与证据结构。
2. 再接入关注列表和 Decision Packet 草稿。
3. 最后接入 commit、提醒和复盘，避免过早建设消息基础设施。
4. 所有新接口先通过 `ApiOk/ApiError` 包络，再接前端状态。
5. 每次提交保持 `pnpm lint`、`pnpm test:unit`、`pnpm smoke` 和 `pnpm test:func` 可回归。
