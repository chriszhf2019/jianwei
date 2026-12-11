# 见微 Genway · News Cognitive OS 架构落地说明

> 目标：把「7 层认知 × 23 个功能」固化成一条与具体新闻无关的生产管线。  
> 任意一篇数码、文娱、科技、宏观新闻进入后，都走同一套：**领域路由 → 事实提纯 → 机制解构 → 时序博弈 → 预测存证 → 质量门禁 → 纯净渲染**。

---

## 0. 三道全局防火墙

| 原则 | 工程实现 |
|---|---|
| **No Redundancy** | `analysisFramework.ts` 九模块状态机；下游字段禁止复读上游事实；七要素/时间轴/利益方/博弈各自独立字段 |
| **Domain Router** | `analysisDomain.ts` 统一领域判定；`articleGrounding.ts` 行业指标库；Prompt 路由表由同一份指标库自动生成 |
| **Frictional Reality** | Prompt 硬约束：任何“突破/高预算/新战略”必须写清工程代价或商业代偿，落入 `counterIntuitive` 或 `bullBearDebate.bear` |

---

## 1. 五阶段生产管线

```text
[原始新闻]
  │
  ▼
阶段 1 清洗与分类
  textIntegrity.ts          ← 截断检测、半句清洗
  analysisDomain.ts         ← 影视/硬件/宏观等 11 类领域路由
  articleGrounding.ts       ← 挂载该行业指标库
  │
  ▼
阶段 2 事实与实体
  factTable                 ← 主体+动作+影响+原文引句
  roleEntities.ts           ← 导演/编剧/主演/原著/机构预扫描
  sourceAttribution.ts      ← 穿透转载站，抓取 WSJ/Variety/THR 等一手信源
  │
  ▼
阶段 3 深层机制
  coreLogic.essence         ← 第一性本质
  coreLogic.points          ← 三条因果链段落
  coreLogic.counterIntuitive← 最反直觉/隐秘转折
  coreLogic.watchMetrics    ← 行业专属盯盘指标
  │
  ▼
阶段 4 时序与博弈
  backstoryTimeline         ← t < t_event 的历史前情
  rippleEffect.stages       ← 1-3月 / 3-12月 / 1-3年
  causalGraph               ← 8-12 节点、必须分叉
  stakeholderImpact         ← 2×2 利益方矩阵
  bullBearDebate            ← 正反方 + verdict + 胜负手
  │
  ▼
阶段 5 立项预测
  predictionQuestions.ts    ← 零歧义可证伪命题
  computeForecastGap        ← 统一“正面兑现概率”坐标轴
  PredictionContract        ← Resolution Oracle + Brier Score + 时间戳/指纹
  │
  ▼
质量门禁 + 纯净渲染
  aiValidation.ts           ← 各模块 hard/soft 闸门 + 定向修复
  analysisFramework.ts      ← 九模块 ready/blocked/fallback/missing 状态
  React 组件                ← 去重、去机械染色、完整展示、诚实空态
```

---

## 2. 23 个功能的代码映射

### 模块一：认知定性层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 1 | 一句话定性 | `oneSentenceVerdict` + Prompt 约束（≤40字、禁止日期/参数、战略判词） | ✅ |
| 2 | 隐秘转折 | `coreLogic.counterIntuitive` + 首页「隐秘转折」卡 | ✅ |
| 3 | 事实背景摘要 | `factTable` + `summary` + `backstoryTimeline` 对照 | ✅ |
| 4 | 商业动机 | `sevenElements.why` + `coreLogic.points` | ✅ |
| 5 | 发展趋势 | `rippleEffect.stages` + `causalGraph` | ✅ |
| 6 | 潜在风险 | `bullBearDebate.bear` + `counterIntuitive` | ✅ |

### 模块二：交互精读层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 7 | 上下文感知高亮 | `keyTermTone.ts`：实体/数字/风险/突破四色；泛化词停用表；**密度熔断**（短文本≤3、长文本≤8） | ✅ |
| 8 | 悬停大白话卡片 | `KeyTermHighlight.tsx` + `jargonData`：生活化比喻/本文角色/风险机遇 | ✅ |
| 8b | 美元金额本地化 | `currencyLocalize.ts`：`2亿美元 ≈¥14.2亿元`，标注固定汇率估算 | ✅ |

### 模块三：情报解构层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 9 | 7W 结构化抽取 | `sevenElements`：what/who/when/where/why/how/soWhat；who 拆分发起方/合作方/执行方 | ✅ |
| 9b | 反重复渲染 | 七要素页只渲染七行表，删除中间拼接大段 | ✅ |

### 模块四：第一性原理层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 10 | 本质提炼 | `coreLogic.essence` | ✅ |
| 11 | 三条核心机制 | `coreLogic.points`（60-120字因果链） | ✅ |
| 12 | 最反直觉洞察 | `coreLogic.counterIntuitive` | ✅ |
| 13 | 行业盯盘指标 | `coreLogic.watchMetrics` + `articleGrounding` 领域库；金融指标仅金融行业 | ✅ |

### 模块五：时序与因果拓扑层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 14 | 级联认知拓扑 | `rippleEffect.causalGraph` + `ButterflyEffectGraph`：8-12 节点、分叉、证据引句 | ✅ |
| 15 | 三阶时序管道 | `rippleEffect.stages` + `RippleEffectTab`：1-3月/3-12月/1-3年，行业专属 KPI 与战术 | ✅ |

### 模块六：证据与博弈层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 16 | 多源证据与溯源 | `sourceAttribution` + `sourceConsensus`：媒体剔除、Tier 1 溯源、单源门禁 | ✅ |
| 17 | 全景时间轴 | `backstoryTimeline` + `timelineSanitize`：t<t_event、剔除本条、精确日期修正 | ✅ |
| 18 | 利益方矩阵 | `stakeholderImpact` + 2×2 矩阵 UI：承压/得益/双刃/观望 | ✅ |
| 19 | 正反方博弈 | `bullBearDebate` + UI：3v3 论据、verdict、keySwingFactor | ✅ |

### 模块七：科学量化层

| # | 功能 | 实现 | 状态 |
|---|---|---|---|
| 20 | 零歧义可证伪命题 | `predictionQuestions` + `assessPredictionQuestionQuality`：标准句式、嵌套书名号清洗、模糊命题拦截 | ✅ |
| 21 | 真实基线推演 | `/api/predict` + `localBaselinePrediction`：在线模型/本地引擎双轨，明确未校准 | ✅ |
| 22 | 认知鸿沟比对 | `computeForecastGap`：统一折算为“正面兑现概率”，统一坐标轴 + Δ 分歧度 | ✅ |
| 23 | 不可篡改对账契约 | `PredictionContract`：完整命题、Resolution Oracle、Brier Score、时间戳、SHA-256 指纹、人机签名 | ✅ |

---

## 3. 九模块状态机

`analysisFramework.ts` 对任意文章输出：

| 状态 | 含义 |
|---|---|
| `ready` | 内容存在且通过质量闸门 |
| `fallback` | 部分数据（如 1-2 条时间轴、1 家信源） |
| `missing` | AI 模块尚未生成 |
| `blocked` | 质量闸门拦截 |

前端在「事实与分析」顶部展示：

```text
分析框架 4/9 · 影视文娱 / IP
事实表 ✓ · 七要素 ✓ · 时间轴 ◐ · 底层逻辑 ✓ · 利益方 · · 博弈 · · 因果图 · · 多源 ◐ · 产业图谱 ✓
```

---

## 4. 确定性补全（不伪造 AI 结论）

`ensureAnalysisFramework(article)` 只补可确定的部分：

- `coreLogic` 缺行业指标 → 用 `articleGrounding` 领域库补齐
- `knowledgeGraph` → 剔除媒体/编译站，补齐导演/原著/IP 方，按三列归位
- `backstoryTimeline` → 时间边界过滤、精确日期修正
- 缺少的 AI 模块保持 `missing`，由前端自动静默触发

服务端 enrich 写回语料前执行一次，保证入库数据框架完整。

---

## 5. 扩展新行业 / 新模块

### 新增行业（3 步）

1. `analysisDomain.ts` 增加关键词与标签。
2. `articleGrounding.ts` 的 `DOMAIN_WATCH_SETS` 增加指标。
3. Prompt 路由表自动生成，无需手写第二份。

### 新增分析模块（3 步）

1. `analysisFramework.ts` 的 `MODULE_LABELS` 增加模块。
2. `assessArticleAnalysisStatus` 增加 ready/blocked/fallback/missing 判定。
3. 对应 UI 增加渲染与空态。

---

## 6. 当前外部依赖与缺口

| 项 | 状态 | 说明 |
|---|---|---|
| DeepSeek API 余额 | ❌ 不足 | 在线推演/生成需充值；本地确定性模块不受影响 |
| 实时联网搜索 | ❌ 未接入 | 需要 Bing/Google/Serper/Tavily 等搜索 API Key |
| 全文 ETL | ⚠️ 部分 | 目前主要基于 RSS 摘要；保存全文后可进一步提升引句核验率 |
| 汇率本地化 | ✅ 固定估算 | 按 1 USD≈7.1 CNY，界面标注“非实时” |

---

## 7. 验收标准

任何一篇新文章进入后，必须满足：

1. 领域判定正确，指标不跨行业；
2. 事实表有引句，七要素 who 点名关键人物；
3. 时间轴全部早于事件，且不包含本条新闻；
4. 因果图 8-12 节点、至少 3 个一阶分叉；
5. 利益方覆盖承压/得益/双刃/观望；
6. 正反方各有 3 条硬论据，有 verdict 与胜负手；
7. 多源验证单源时拒绝“方向一致”；
8. 预测命题可证伪，契约含 Oracle 与 Brier Score；
9. 前端无重复段落、无机械染色、无裸 Markdown/LaTeX、无调试字段。

---

## 8. 关键文件索引

| 能力 | 文件 |
|---|---|
| 领域路由 | `src/utils/analysisDomain.ts` |
| 九模块状态与确定性补全 | `src/utils/analysisFramework.ts` |
| 行业指标/三阶 KPI | `src/utils/articleGrounding.ts` |
| 预测命题/前提/证伪线/概率折算 | `src/utils/predictionQuestions.ts` |
| 产业图谱归一 | `src/utils/industryGraph.ts` |
| 时间轴边界 | `src/utils/timelineSanitize.ts` |
| 引述溯源/单源门禁 | `src/utils/sourceAttribution.ts` / `sourceConsensus.ts` |
| 高亮密度/色调 | `src/utils/keyTermTone.ts` |
| 金额本地化 | `src/utils/currencyLocalize.ts` |
| Prompt 与修复 | `src/server/deepEndpoints.ts` |
| 质量闸门 | `src/server/aiValidation.ts` |
| 详情页 UI | `src/components/detail/*` |
