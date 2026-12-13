> 本文只回答一件事：**这些功能凭什么算一个系统**。
> 分层骨架、每层的唯一职责与禁令、功能归位、闭环状态、框架不变量。
> 全部数字是 2026-12-12 从代码与生产库实测出来的，不是设计愿景。
>
> 其它文档各管一段，不要混着看：
> · `DESIGN_ARCHITECTURE.md` 设计理念与技术选型 · `ARCHITECTURE_RELATIONS.md` 导航信息与功能互相触发
> · `docs/ia-feature-map.zh.md` 有哪些界面 · `docs/usage-path.zh.md` 每天怎么用 · 本文 系统骨架与契约

# 见微 Genway · 系统框架（SYSTEM FRAMEWORK）

## 1. 系统的定义与边界

一句话：**把外部新闻流，加工成可被追问、可被证伪、可被复盘的个人判断材料。**

这条定义把系统切成两半，也就是框架的主轴：

```
  加工侧（活着的）                          判断侧（有骨架、零数据）
  摄入 → 装配 → 判据 → 呈现      ⟶⟶      判断 → 回流 → 学习
  1249 篇语料 / 547 个事件 / 123 端点       0 条契约 / 0 条结局 / 0 条反馈
```

边界之外的事系统明确不做：不判真假（只给可核对依据）、不给可信度百分比、不用模型分替代证据、不做推荐流。

## 2. 分层骨架（实测 112k 行代码 / 51 张表 / 123 个端点）

| 层 | 位置 | 文件 | 行数 | 唯一职责 | 允许依赖 | 明令禁止 |
|---|---|---|---|---|---|---|
| L0 契约 | `src/types.ts` | 1 | 1,324 | 双端共享的数据形状与字面量枚举 | L0' | 出现任何行为逻辑 |
| L0' 共享判据 | `src/shared/` | 7 | 712 | 跨端唯一口径：证据轴、生成方式、质量阈值、语料闸门、账本合并、共振 | L0 | 依赖任何上层（实测 0 处，除 L0 一处） |
| L1 存储 | `src/server/database/` | 28 | 8,122 | SQLite 读写、表结构台账、完整性哈希、归档 | L0/L0'/L2 | 自行定义口径（实测只引用 4 个共享模块：闸门、质量、档位归一、口令规则） |
| L2 加工 | `src/utils/` | 122 | 21,770 | 纯函数：聚类、判据、排序、摘要、口径常量 | L0/L0' | 触碰 server（实测 0 处）、触碰组件（0 处） |
| L3 装配 | `src/server/`（顶层 29 文件） | 29 | 8,143 | 语料内存态、摄入调度、核验、AI 通道、闸门续写 | L1/L2 | 直接对浏览器暴露（必须经 L4） |
| L4 接口 | `src/server/routes/` | 24 | 4,938 | 123 个端点：鉴权、限流、审计、脱敏 | L1/L2/L3 | import 组件（实测 0 处） |
| L5 呈现 | `src/components/` + hooks/state | 169 | 62,650 | 11 个功能区、渲染与交互 | L0/L0'/L2 | import server（实测 0 处） |
| 静态料 | `src/data/` | 5 | 3,539 | 演示与词典数据 | L0 | 当真实语料用 |
| 配置 | `src/config/` | 3 | 172 | 导航、地区视图、领域画像 | L0 | 写判据 |

实测依赖矩阵（箭头次数）：

```
（只列跨层箭头；同层内部与后端层之间的调用省略）

              L0    L0'   L2    L5
components    102    14   321     —      ← 呈现层几乎只吃 L2 纯函数
server.routes   0     0    16     0      ← 接口层不碰前端，也不碰共享判据
server.core     5     2    30     0
server.db       1     7    16     0
utils          59    12     —     0
shared          1     —     —     0      ← 最内层，只有 1 处指向 types
```

**唯一的越层**：`src/hooks/useCorpusStore.ts:7` 从 `components/home/HomeView` import 了一个类型（`NewsSkill`）。方向是外→内，属可整改的倒挂，不影响运行时。

结论：这套分层**在代码里是真的成立的**，不是文档里的画法。框架可以继续往上加功能而不塌，前提是守住第 5 节的唯一真源。

## 3. 六个能力（功能归位，不按界面按职责）

界面会增删，能力不会。123 个端点与 11 个功能区归类后只有六个能力：

| 能力 | 干什么 | 落在哪 | 当前实测 |
|---|---|---|---|
| **C1 摄入** | 拉流、清洗、判重、配额、移入归档 | `server/feeds*`、`scheduler`、`processingPipeline`、`sourceCatalog` | 29 个信源、1,249 篇在库、近 14 天窗口最大来源 27.3% |
| **C2 装配** | 文章→事件→主张→证据→时间线；内存语料 + 闸门 | `server/corpus.ts`、`utils/decisionWorkflow`、`eventCandidates`、`database/events` | 活跃事件 547、主张 549、证据 549、时间线 51,425 |
| **C3 判据** | 证据轴、生成方式轴、核验、冲突、质量口径 | `shared/judgmentVocabulary`、`judgmentProvenance`、`quoteMatch`、`corpusQuality`、`utils/evidenceGrade`、`server/quoteVerification` | 生产库逐字命中 **0/815**（沙箱副本已跑出 71/549）、冲突 1 条、模型生成主张 **0/549** |
| **C4 呈现** | 今日全景、态势大屏、情报中心、文章档案 | `components/home`、`intelligence`、`detail`、`topics`、`region` | 60,140 行；17 个模块直接 import `serverCorpus`，13 个组件文件引用语料 |
| **C5 判断** | 关注、契约、影子、决策包、复盘、AAR | `components/workflow`、`research`、`predictionRoutes`、`shadowRoutes`、`aarRoutes` | 6 张表**全部 0 行**（契约 / 结算 / 账本快照 / 结局裁决 / 影子 / AAR） |
| **C6 回流** | 反馈、评分权重、金标准标注、微信触达、错误归因 | `feedbackRoutes`、`adminRoutes(ranking-weights)`、`evaluationRoutes`、`wechatReminderRoutes` | 9 张表**全部 0 行**（含 `user_feedback`、`source_checks`、三张 evaluation 表） |

一条链上 C1→C2→C3→C4 是通的；C5→C6→C1 这条**回程链一行数据都没有**。这是本系统当前最重要的结构事实。

## 4. 主链与闭环状态

```
 RSS/搜索 ──C1──▶ articles(1249) ──C2──▶ events(547) ─┬─▶ claims(549) ─▶ evidence(549)
                                                      └─▶ event_timeline(51425)
                                                          │
                     L4 端点 ◀── L5 呈现（今日全景 / 态势大屏 / 情报中心）
                          │
                          ├─▶ 关注 followed(0) ─▶ 契约(0) ─▶ 结局裁决(0) ─┐
                          └─▶ 反馈 user_feedback(0) ─▶ ranking_weights ──┴─▶ smartBrief ─▶ 首页
                                                    ↑ 唯一真的闭合的环：管理端改权重 → 简报排序 → 首页
```

| 环 | 路径 | 状态 |
|---|---|---|
| 环 1 排序环 | 管理端权重 → `smartBrief` → 首页 | **闭**（不依赖用户数据，所以它是唯一活环） |
| 环 2 证据环 | 原文抓取 → 引文核验 → `source_checks` → 档位升为已逐字核验 | **已接通（生产待回填）**：选择器原先漏掉唯一存在的 `paraphrase` 状态，核验也不留内容级凭证；2026-12-12 修复后在沙箱副本实测 71/549 逐字命中、188 份快照落 `source_checks`，界面档位从全 D 变成 C×74 / D×424 |
| 环 3 判断环 | 阅读 → 关注 → 契约 → 结局 → 校准 → 下次判断 | **未启动**（三张表 0 行） |
| 环 4 反馈环 | 点击/反馈 → `user_feedback` → 权重 → 排序 | **断**（0 行；且 `rankingWeights` 是纯函数，不读反馈） |
| 环 5 事件环 | 新文章 → 聚类 → 事件更新 → 退役 | **空转（根因已定位并修，2026-12-14）**：不是聚类阈值在漂，是退役判据错了——派生每轮只吃窗口内最新 3,000 篇（线上 14 天内有 8,857 篇，截断深度约 5 天），掉出截断的事件一律被写成 `retire reason=not_in_snapshot`。生产实测 13,115 个退役事件里 **13,085 个（99.8%）成员文章一篇都没删**，真因删除退役的只有 30 个。现在改成分三档：成员还在 → 标 `dormant` 不退役；成员被删 → `articles_gone`；静默超 45 天 → `aged_out` |

## 5. 框架的不变量（每个概念只许有一个真源）

框架不是层数，是**同一件事只允许一处定义**。当前清单：

| 概念 | 唯一真源 | 曾有的重复 |
|---|---|---|
| 证据档位与措辞 | `shared/judgmentVocabulary` + `utils/evidenceGrade` | 事件级 3 套（A/B/C/D、强/中/弱、official-single/…）+ 主张级 1 套四态，共 5 处内联重算逐字命中 → 今日合一，主张级那套只保留了谓词共用 |
| 生成方式（谁为这句话负责） | `shared/judgmentProvenance` | 无（新增，2026-12-12） |
| 质量指标与达标线 | `shared/corpusQuality`（含 14 天窗口） | 面板与脚本各算一套，同一库差 7 倍 |
| 语料写入权 | `server/database/corpusFence`（修订号闸门） | 无 → 今天补（此前一个 11 月起的旧进程盖写回 6,626 篇） |
| 排序权重 | `utils/rankingWeights` | 各面板自排 |
| 导航与阶段命名 | `config/workflowNavigation` | 界面上 12 个状态词描述 4 件事 |
| 数据库路径 | `database/connection.databaseFile()` | 依赖模块加载顺序读 env，单测直接写生产库 |
| 核验态字面量 | `shared/judgmentVocabulary.VERBATIM_VERIFICATION_VALUES`（摄入侧已接） | **仍未收口**：`server/database/events.ts:229-243` 的 upsert 里手写了 5 个「已判定核验态」的 IN 列表，属同一族概念，应作为 `VERIFICATION_DECIDED_VALUES` 移进 L0' |

**加功能的唯一规矩**：新概念先进 L0'（`shared/`），再让各层引用；不允许在 L2/L5 就地定义第二个口径。今天收敛三套判据走的就是这条规矩。

## 6. 框架级断口与修法（按代价排序）

1. **判断侧零数据**（C5/C6 全是空表）：界面、端点、表、口径、e2e 都建好了，缺的是"有人在用"。修法不是再加功能，而是把 C4 的每个事件卡接一个 C5 入口——今天加的 `查来源 →` 是这个动作的第一步（徽标已带缺口动作，缺的是点击后真的落到档案里的核验按钮上）。
2. **证据环**已接通并已发布（2026-12-13 release `20261213-2241`）：链路（候选 → 抓取 → 判定 → 写 `evidence.verification` + 归档 `source_checks` → 指纹与已核验原句一起下发 → 界面档位）全程有单测。本库侧已完成一轮 `verify-quotes.ts --all`；线上发布当天读到 `meta.verifiedQuotes = 912`、`evidence.quote_verified` 916/3,024。剩两步没做：把每轮正文补抓打开（发布时用 `FEED_BODY_FETCH_PER_PASS=0` 压住了，因为线上磁盘只剩 672MB），以及 `source_checks` 快照（约 7.6KB/条）的过期节奏——它必须和语料清理同一节奏，否则先撑爆的是磁盘。
3. **事件归并空转**（27,962 次编辑 / 547 个活跃事件）：原判"聚类阈值在漂"已排除。真因是 `persistEventSnapshots` 把"本轮没派生出这个事件"当成"事件消失"，而派生只吃窗口内最新 3,000 篇——线上截断深度约 5 天，所以事件库不可能有超过 5 天的生命周期。2026-12-14 修法：退役分 `dormant` / `articles_gone` / `aged_out` 三档，`first_seen_at` 只向前、`last_changed_at` 只向后（否则最新成员掉出窗口会把"最后进展"往回拽），并把截断量作为 `windowTruncated` 报出来；历史误退役用 `scripts/reactivate-lapsed-events.ts` 回填（默认 dry，线上测算会把 13,085 个事件从退役改回静默跟踪）。**没修的**：一篇文章一事件（活跃 2,945 个里 2,895 个只有一篇报道，98.3%），那是缺第二来源的信息供给问题，不是聚类参数问题。
4. **反馈不回排序**：`rankingWeights` 是纯函数、不读 `user_feedback`。环 4 需要一处接线，不需要新表。

## 7. 怎么验证这份框架没有过期

```bash
# 层间依赖矩阵与越层检查（本文件第 2 节的数字来源）
node /tmp/jw-fw/graph.cjs        # 或按 §2 的口径重写一份
# 表行数与闭环状态（第 3、4 节）
sqlite3 -readonly data/corpus.db "SELECT name FROM sqlite_master WHERE type='table'" \
  | while read t; do printf "%-28s %s\n" "$t" "$(sqlite3 -readonly data/corpus.db "SELECT COUNT(*) FROM \"$t\"")"; done
# 唯一真源是否被绕过
grep -rn "verification === 'quote_verified'" src        # 应为 0
grep -rn "official-single\|buildEvidenceGrade" src       # 应为 0
```
