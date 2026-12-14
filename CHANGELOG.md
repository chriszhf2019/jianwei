# 变更记录 · 见微 Genway（new.velolabs.top）

只记事实：时间、改了什么、动到哪些文件、发布版本号。新的记在最上面。

## 2026-12-14 · 09:00 · 本周数据质量报告（第 4 份）· 未发布
- 用 `scripts/quality-report.py` 只读跑生产库 `/opt/jianwei/data/corpus.db`，13 项指标全部取到，另做 6 组只读核查解释变化。
- 动到的文件：新增 `docs/quality/2026-12-14-quality-report.md`；本文件加这一条。没有改代码、没动数据库。
- 关键读数：正文覆盖率 8.6%→11.5%（2,892/25,147）；证据逐字定位 606→916 条（20.0%→30.3%），blocked 1→47；多篇事件 37→50、双独立来源 19→32；用户判断仍为 0；DeepSeek 自 12-13 晚起 402 余额不足，AI 链路与补正文已停。
- 发布：无。

## 2026-12-14 · 00:20 · 事件生命周期修好：掉出截断窗口不再被当成"事件消失" · 未发布
- 起因：核对一份外部评审时顺手量了活跃事件的年龄，发现**最早的一条 first_seen 是 2026-12-08**——2,945 个活跃事件全部 ≤6 天，而设计上的持久化窗口是 14 天。
- 根因（读代码 + 线上只读复算，不是猜）：`persistEventSnapshots` 对所有"本轮没派生出来"的活跃事件一律 `retire reason=not_in_snapshot`，而派生每轮只吃窗口内最新 `EVENT_PERSIST_MAX_ARTICLES=3000` 篇。线上 14 天内有 **8,857 篇**，截断深度只有约 5 天。按此复算 13,115 个退役事件：**13,085 个（99.8%）成员文章一篇都没删**，真正因文章删除退役的只有 **30 个**。旧 `docs/system-framework.zh.md` 把这事记成"聚类阈值在漂"，已按实测改掉。
- 改法（`src/server/database/events.ts`）：退役判据分三档——成员仍在库只标 `state='dormant'`（可被后续进展唤醒，不换 id）；成员被删 → `articles_gone`；静默超过 `JIANWEI_EVENT_RETIRE_DAYS`（默认取 `FEED_CLEANUP_MAX_AGE_DAYS`=45）→ `aged_out`。人工标过 `resolved` 的机器不改口。
- 顺带修掉两个时间轴造假：`first_seen_at` 只向前、`last_changed_at` 只向后（取单调值写回）——最新成员掉出窗口时派生值会比库里旧，"最后进展"会被往回拽；最早成员掉出时又会把"首次出现"推到今天。另修一个死角：`bundles.length === 0` 原本直接 return，导致语料全部超窗或摄取停摆时事件库**冻在活跃态**不再走生命周期；现在空批次仍跑生命周期，但"窗口内有文章却一个事件都没派生出来"当异常跳过，不把一次故障伪装成几千个事件同时静默。
- 口径外溢（必须跟着改，否则界面会把"还挂着"说成"还在动"）：`PersistStats` 新增 `dormant / articlesGone / agedOut / windowTruncated`；`eventPersistStats()`、`CorpusQuality.eventsDormant` 同步；事件中心卡片改为「活跃事件 N（其中 M 个暂无新进展）」、已退役提示改成「成员已删或静默超 45 天」；`aiChatRoutes` 进提示的事件状态词翻成中文，避免模型把 `dormant` 读成"已结束"。`EventState` 加 `dormant`，`ChangeBriefView` 标签「暂无新进展」。
- 回填脚本 `scripts/reactivate-lapsed-events.ts`：默认 dry 只报数，`--apply` 才写；分批事务（每批 ≤1.5s 持锁）以免把在线请求挡在锁外。本地副本实测 3,576 个退役 → 重新标静默 265、成员已删保持退役 3,311，二次运行报 0（幂等）。线上按同一判据测算会把 **13,085 个**事件从退役改回静默跟踪（活跃集 2,945 → 约 16,030），未执行。
- 验证：`tsc --noEmit` 通过；单测 **311/311**（新增 2 条：截断→dormant→重新进窗唤醒→60 天后 aged_out；成员被删→`articles_gone` 且时间轴不回退）；`scripts/release-check.sh` 冒烟 + 功能 **30 项全过**。
- 边界与后续：**没有部署，没有跑线上回填，未提交**。一篇一事件没修（活跃 2,945 里 2,895 个只有一篇报道，98.3%）——那是缺第二来源的信息供给问题，不是聚类参数问题；关系页与预测复盘都还压在这条后面。磁盘仍是硬约束（672MB），回填会让活跃事件行数放大 5 倍（约 +7MB，可承受，但 `source_checks` 快照没有过期节奏）。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-13 · 22:35 · 发布：证据环 + 入库闸门 + 揭开阶梯上线（静态 `20261213-2241` + 后端新 `server.cjs`）
- 静态发了两次：`20261213-2235` 打的是 22:15 的旧构建（`index-ChA1z8Sy.js`），里面**没有**本次的界面侧修复；重新构建后发 `20261213-2241`（入口 `index-DBdkIxXM.js`，含 `verifiedQuotes` 读取；`ChangeBriefView-BKztebo0.js` 含「已揭开到第」阶梯文案），已删掉旧的那份 release 目录。教训：前端也要按当前源码重打，不能拿上一次预检的产物。
- 发布内容：12-12～12-13 这一整批未提交改动，共 **76 个文件**（62 改 / 14 新）——证据环接通、入库闸门、案卷揭开阶梯、第二来源判据、上游（正文队列与幽灵行）修复、列表页瘦身、收口核验，以及本次新增的「已核验原句随列表下发」。
- 预演发现的回归（发布前修掉）：拿生产备份副本（24,960 篇 / 24,432 个事件簇）按界面同一套代码现算，**列表把正文截到 1200 字会把证据环再弄断**——C 档 810 → 616（−24%），阶梯「连到第 3 层」46 → 29。原因是界面靠 `extractVerbatimQuote(正文)` 再撞一次指纹，命中句落在截断窗口外就撞不到。修法：`mapVerifiedQuotesByArticle()`（`src/server/database/verifiedQuotes.ts`）把**已被来源页逐字证明的那几句**随列表下发（每篇最多 2 条、每条 240 字），`decisionWorkflow` 优先用它。预演结果 C 截断+带原句 = **C814 / D23370 / B226 / A22**，与全量正文一致；载荷只多 0.8MB（41.76 → 41.84MB），而整表正文是 48.35MB。
- 新增两条行为测（`scripts/unit.test.ts`，共 **309 条全过**）：一条锁「同样截断的正文，带 `verifiedQuotes` 才升 C」，一条锁「每篇最多 2 条 / 短于 12 字不发」。
- 预演其余读数：新构建启动 120s vs 线上旧构建 **115s**（启动成本没变，`loadCorpus` 那几个 canonical 归一轮没动）；`/api/corpus?limit=500` = **1.94MB / 0.27s**，`meta.verifiedQuotes` 912 条，500 条里 **321 条带已核验原句**；`GET /api/article/:id/body` 新构建 200（1592 字全文，74ms），旧构建 404 —— 所以静态与后端必须同批发布。
- 线上验收：重启窗口 **140 秒**（22:35:08 停 → 22:37:28 监听，`docs/audit-3.0.zh.md` 记的「约 20 秒」在 2.5 万篇规模下已经不成立，待改文档）；重启后 journal **0 条错误**；新代码立刻干活——`Repaired 140 evidence quote cache entries from stored page snapshots`、`[feedText] normalized HTML entity residue in 1 corpus articles`；对外 `/api/health` 200 且 `bundleMtimeMs` 为新产物，首页入口 `index-ChA1z8Sy.js` 200，`/api/corpus` 返回 `meta.verifiedQuotes = 912`（发布前同一个 guest 请求是 4.8s，现在 0.97s）。
- 发布姿态：新增 systemd drop-in `jianwei.service.d/body-fetch.conf` 设 **`FEED_BODY_FETCH_PER_PASS=0`**（先不上存量正文补抓）。理由是线上磁盘 **99% 满、只剩 672MB**：`data/backups` 的 10 份轮转占 3.1GB，库每天涨约 16MB ⇒ 轮转每天净增约 150MB，照此 **4～5 天写满**；而入库闸门本身按本地实测约 7.6KB/条 × 线上日均 1000 篇 ≈ **11MB/天**。存量 2.5 万篇补正文会让库体积再上一个量级，必须先定保留策略。
- 回滚资产：后端 `/opt/jianwei/dist/server.cjs.bak-20261213-2235`（11-29 的 3.3.5，md5 `773d671896fb76a316abe6defdac159d`）；静态可回 `releases/20261202-0754`；drop-in 删掉后 `daemon-reload && restart` 即恢复。本次**没有**新建库备份（磁盘放不下，`cp` 一份 386MB 会只剩 300MB），代码改动是纯增量的（不动表结构、不删数据）。
- 验证：`tsc --noEmit` 通过；单测 309/309；`scripts/release-check.sh` 冒烟 + 功能 **全部通过**（含本次补的 `meta 带已核验引文指纹` 一项——之前 `NO_PERSIST` 内存分支没下发该字段）。
- 待办：线上保留策略（备份份数 / `source_checks` TTL / `corpus.json` 压缩）→ 腾出空间后再开正文补抓与存量回填；这批改动仍未提交（无 git remote，76 个文件挂在 `main` 工作区）；小程序端只用 `summary || content` 传给 `/api/enrich`，不受截断影响，但未做真机复测。

## 2026-12-13 · 00:55 · 收口核验：重建不再冲掉结论，527/548 证据已逐字核验 · 未发布
- 顺序：备份 `prod-pre-verify-214635.db` → `rebuild-events` → `verify-quotes --all` → 再重建一次验证幂等。
- 重建暴露的真缺陷（已修）：正文到位后派生引文从摘要句换成正文逐字句，而**服务端从来没 hydrate 过已核验索引**（`setVerifiedQuoteFingerprints` 只在浏览器端 useCorpusStore 调过）。入库保护只在「引文文本没变」时生效，于是首次重建把 549 条里 **322 条已核验记录直接打回未核验**（`quote_verified` 355 → 33）。修法：`persistCorpusEvents` 在 `buildEventBundles` 之前先 `setVerifiedQuoteFingerprints(listVerifiedQuoteFingerprints())`，与前端同一个动作、同一份数据源。
- 核验结果：`verify-quotes --all` 处理 503 条，**逐字命中 485 / 未命中 16 / 受阻 2，命中率 96.8%**（正文抽取句几乎必然命中，因为它就是从页面里摘出来的）。快照 `source_checks` 1905 → **2399 份**。
- 幂等验证：修完再跑一次 `rebuild-events`，统计为 **created=0 / updated=0 / unchanged=546 / retired=0** —— 重建不再抖动，结论跟着内容走而不是跟着文本变更丢。
- 最终状态（生产库）：证据 548 条活跃 = **quote_verified 527（96.2%）/ blocked 14 / paraphrase 6 / quote_not_found 1**；界面下发指纹 355 → **2211 条**；按界面同一套代码现算 994 个事件包：档位 **C×570 / A×1 / D×423**（补正文前 C×353 / D×641），阶梯 depth 到第 3 层的事件 **570 个**（收口前 422）。
- 列表页瘦身复测：修完全链路 `/api/corpus?limit=500` = **1.72MB**（未截断会是 3.4MB+），有正文的篇数与档位不变。
- 验证：`tsc --noEmit` 通过；单测 **307/307**（新增 1 条行为测：服务端两轮派生 + 闸门凭证 → 换引文后仍为 quote_verified，且索引在服务端确实落位）；`npm run build` 通过。`audit_events` 2187、`users` 5、`articles` 1249 未变；库体积 156MB → **169MB**（快照），`data/corpus.json` 12MB。
- 待办：`source_checks` 与 `corpus.json` 的保留/压缩节奏（正文进快照后体积翻了一个量级，483MB 的 /tmp 备份要清理）；entityMentions / evidenceChain 仍待深度解读（成本决策）；未提交、未部署。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-13 · 00:20 · 生产库补完全量正文（1152/1249），并给列表页瘦身 3.4MB→1.7MB · 未发布
- 执行：备份到 `/tmp/jianwei-backup-20261212/prod-pre-bodies-230442.db` 后，`npx tsx scripts/backfill-bodies.ts --all` 分两段跑完（第一段撞自己设的 2400 秒墙钟安全中断，第二段接着跑到队列空）。确认过本库没有进程占用（3000 是 Dox-Duxing、3001 是另一个 checkout，均未触碰 `data/corpus.db`）。
- 结果：**attempted 1249 / ok 1152 / 正文过短 97 / 抓取失败 0 / not_found 0**。`contentBasis=full_article` 0 → **1152 篇（92.2%）**；`article_content_stats` 4705 → **1249 行，幽灵 0**；`source_checks` 533 → **1905 份快照**，其中 **1724 份是入库闸门当场留的**（checkedBy=ingest）。
- 证据环效果（在库副本上按界面同一套代码现算）：下发指纹 355 → **1727 条**；档位分布 C×353/A×1/D×641 → **C×537 / A×1 / D×456**，即**新增 184 个事件达到"已逐字核验"**；阶梯 depth 到第 3 层的事件 422 → **537**。`evidence.quote_verified` 仍是 355 —— 闸门新增的凭证多数对应正文抽取句/标题句，映射回已有证据行要等下一轮在线核验（现在会先复用快照，不再重复抓同一 URL），不影响界面档位。
- 跑完暴露的新问题（必须一起修）：正文一进库，`/api/corpus?limit=500` 从 1.8MB 涨到 **3.37MB、单页含 203 万字正文**，浏览器 IndexedDB 缓存与小程序端都要白扛整份全文。修在数据出口而不是退回正文：`articles.ts` 新增 `LIST_CONTENT_CHARS = 1200` 与 `slimArticleForList()`，列表只下发前 1200 字并附真实长度 `contentChars`（`NewsArticle` 加该字段）；新增 `GET /api/article/:articleId/body` 按需取全文（库里没有则回落内存语料）。截断上限刻意不低于客户端 `content.length >= 400` 这类"有正文"判定，避免把有正文说成仅摘要。实测同一页降到 **1.71MB**，档位与阶梯分布与截断前一致（C×537 不变）。
- 验证：`tsc --noEmit` 通过；单测 **306/306**（新增 1 条锁截断上限、contentChars 真实性、无正文不加字段、400 字阈值不被破坏、全文接口已注册）；`vite build` + esbuild 通过；`/api/processing/queue` 待补正文 **0**。
- 待办：跑一次在线核验把新增凭证映射回 evidence 行（让漏斗数字也好看）；给 `source_checks` 定过期节奏；`corpus.json` 快照从 1.8MB 涨到 12MB（含正文），启动加载与备份体积要复测；entityMentions/evidenceChain 那半截仍是成本决策。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 23:55 · 修上游：调度器开始自动补正文，并清掉塞满队列的 3843 条幽灵行 · 未发布
- 上游缺口（实测）：生产库 1249 篇里 `contentBasis=full_article` **0 篇**、有 `entityMentions` 136 篇（10.9%）、有 `evidenceChain` 0 篇。逐字抽取分支要求 full_article，所以正文这条线一直是死的，入库闸门也只能等人工点按钮才触发。
- 原因一（调度器缺步骤）：`runScheduledIngest` 只做 采集 → 事件快照 → 证据核验 → 英文注释，**从不调正文补全**；`backfillArticleBodies` / `retryArticleExtraction` 只有管理端按钮会调。已在 `src/server/scheduler.ts` 补上：每轮 `FEED_BODY_FETCH_PER_PASS`（默认 8，上限 10）篇、`FEED_BODY_FETCH_BUDGET_MS`（默认 40 秒，硬上限 45 秒，nginx proxy_read_timeout 60 秒）；**位置在 persistCorpusEvents 之前** —— 聚类缓存按数组长度记，先算事件再抓正文，这批正文要等下一次有新增文章才生效。结果写进审计与返回值 `bodies:{attempted,succeeded,failed,stoppedByBudget}`。
- 原因二（真正的拦路虎）：`article_content_stats` 以该表为驱动表算队列，但删稿时不会跟着删快照 —— 生产副本实测表里 5092 行、articles 只有 1249 篇，**3843 行（75%）指向早已不存在的文章**。于是「待补正文」显示 5087 篇、队列前排全是幽灵，`retryArticleExtraction` 只会回 not_found，把每轮 45 秒额度烧光。这就是上游长期零进展的直接原因：就算有人去点按钮，也是在对着不存在的文章排队。
- 修复：`ensureContentStats()`（现导出）在补齐缺失快照之前先删幽灵行，只取 `articles.id`（TEXT 主键有 autoindex，不会把 payload 页读进来）；`retryArticleExtraction` 遇到 not_found 顺手删掉那条快照，队列自愈。清理实测生效：待补正文从 **5087 → 1249**（等于文章总数，之前多出来的全是幽灵）。
- 新增 `scripts/backfill-bodies.ts`：一次性补存量，`--dry / --max / --all / --delay / --deadline`，每篇走与调度器同一条 `retryArticleExtraction`（同一套抓取、同一个失败冷却台账、同一个入库闸门），可安全重复运行。
- 沙箱实跑（副本库，未碰生产）：120 篇 **116 秒完成，119 成功 / 1 正文过短 / 0 抓取失败**，闸门当场对齐 **229 条引文**；副本 `有正文` 从 0 篇涨到 154 篇，指纹索引从 355 涨到 **507 条**，`/api/processing/summary` 显示 stageCounts `body: 12→` 逐级推进。按此速度全库 1249 篇约 20 分钟可补齐。
- 验证：`tsc --noEmit` 通过；单测 **305/305**（新增 3 条：幽灵行必须清掉且真实快照不误删、调度器补正文排在事件快照之前、not_found 文章立刻退出队列）；`vite build` 通过。过程中修掉两处自己的错：清理块里误 `db.close()`（会让后续统计用已关闭连接）、测试里 articles 插入用了不存在的 created_at 列。
- 未做（是成本决策不是代码问题）：`entityMentions` / `evidenceChain` / 七要素要靠深度解读（模型调用），当前 0 篇跑过；补源与实体门的上游效果有一半卡在这里。
- 生产待办：跑 `npx tsx scripts/backfill-bodies.ts --all` 补存量正文（约 20 分钟、约 1200 次外部抓取）。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 23:20 · 第二来源：实测证明不是阈值问题，第 2 层改判"当事方 vs 转述者" · 未发布
- 起因：阶梯分布显示 99.9% 的事件卡在"有几家独立来源"这一层（993/994）。先量清是"没订到"还是"订到了没合上"。
- **不是聚类阈值**：现有闸门（跨源 titleSim ≥ 0.46，实体辅助 0.30）之下，未合并的跨源相似对里 **0.46 以上 0 对、0.38–0.46 也 0 对**，0.30–0.38 只有 13 对且逐条看全是不同事件（白宫批文 vs 美联储规则、IEEE《人类有权利机器没有》vs OpenAI 人权帖）。把闸门降到 0.30 只会把多源簇从 1 涨到 8 —— 8 个全是误并。降到 0.34 加正文重合兜底也只多认出 2 对。结论：不放宽合并闸门，实测已定。
- **也不是多加订阅源**：现抓现量候选源（目录里已关着的）与现有 17 集团的重合 —— 钛媒体 18 条重合 0、Techmeme 15 条重合 0、Solidot 20 条重合 1（0.39 的「旅行者 1 号」与 IT之家是同一条真事件，说明 0.46 对跨语言/改写标题略紧，但量级就是每二十条一条）；36氪返回 HTML、FT中文网抓取失败、极客公园超时。加源的天花板是每天几条，不是结构性补齐。
- **真正的结构性原因**：13 个活跃来源里 12 个是当事方或原始文件的自发布渠道（arXiv 220 篇、OpenAI 171、半导体工程 146、IEEE Spectrum 58、Cloudflare 57、GitHub 28、SEC 27、美联储 22、MIT News 21、欧委会 10、欧洲央行 10、白宫 9），**一手文章占 48.9%**。这类内容本来就没有"第二家在说"——SEC 公告的第二个来源不存在。
- 判据修正：第 2 层原来一律问"几家独立"，现在先问**说话的是当事方还是转述者**。`src/data/sourceCatalog.ts` 新增 `catalogItemForDomain()` 与 `primaryPublisherOf()`（按目录 `authority` 判定 official/company/primary_research/institution 为当事方），`revealLadder` 第 2 层据此分流：当事方 → `done`，措辞「发布方就是当事方或原始出处（官方一手/公司一手/主研究 · 预印本…），中间没有转述者」，并强制附一句「它完全可能粉饰自己——真实性看第 3 层能否逐字核对原文，而不是看有没有第二家转载」；转述媒体 → 仍 `actionable`「查来源」。
- 刻意不用 `SOURCE_REGISTRY_META.sourceType`：那是权威**层级**分类（半导体工程、IEEE Spectrum 在登记表里标 research），拿来判"是不是当事方"会把行业专业媒体当一手来源；单测已锁住这四个域名必须是 actionable。
- 效果（生产语料副本实测）：第 2 层 done 从 **1 个事件 → 488 个**；`level`（连续口径）分布从「L1=993 / L4=1」变成 **L1=506 / L2=429 / L3=58 / L4=1**；`depth` 分布 **到第 1 层 210 / 第 2 层 429 / 第 3 层 354 / 第 4 层 1**。阶梯不再是一个恒等于 1 的读数。
- 验证：`tsc --noEmit` 通过；单测 302/302（新增 1 条覆盖一手分流 + 四个专业媒体域名反证）；`vite build` 通过。生产库未写入（verified 355 / checks 533 / articles 1249 不变），沙箱副本与临时实例已清理。
- 仍待做：跨语言/改写标题的同事件识别（0.39 的旅行者 1 号那类）需要靠正文重合与实体而不是标题阈值；深度解读管线基本没跑（1249 篇里 `contentBasis=full_article` 0 篇、entityMentions 136 篇/10.9%、evidenceChain 0 篇），这是第 3 层与实体门共同的上游瓶颈。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 22:35 · 案卷加「一层层揭开」阶梯：五级证据进度，查不到不许画成进度 · 未发布
- 需求：把阅读做成"一步步揭开真相"。选型时否掉了两个更炫的形状——首页侦探模式（把首屏变成关卡，与这站一直在做的首屏效率相反）与认知迷宫地图（新界面层，小程序端必然退化）；采用**案卷式逐层解锁**，因为它只消费已经算好的判据，不新增抓取、不新增数据源。
- 新增 `src/utils/revealLadder.ts`（纯函数，跨端可用）：五级 = 表象 → 谁在说 → 原文有没有这句 → 有没有人反着说 → 你要怎么处理它；每级只有 `done / actionable / empty` 三态，全部由已有字段判定（`independentSourceCount`、`isVerbatimQuote` 命中数、可核对的原文链接、`delta.contradictions`、用户是否已下判断）。返回 `level`（从第 1 层起**连续**已揭开，排序与"不许跳层"用它）与 `depth` + `holes`（最高揭开层与中间缺的层，界面主数字用它并必须同时说出缺口）。
- 新增 `src/components/workflow/RevealLadderStrip.tsx` 并接进 `FollowCaseFile`（案卷顶部，时间线之前）。配色：done 绿、actionable 琥珀、empty 石灰；**empty 刻意不用琥珀色也不给按钮** —— 琥珀的含义是"差一步就能推进"，把"还不知道"涂成琥珀就是拿未知刷进度。动作词沿用缺口词表（查来源 / 核对原文 / 记下判断），落点与事件卡上的缺口提示一致。
- 实测分布（生产语料 994 个事件，本地沙箱副本，未碰生产）：**993 个（99.9%）独立来源 ≤ 1**。于是 `level` 口径下 993 个事件全显示"1/5 层"，只有 1 个到第 4 层 —— 一个恒等于 1 的进度条没有信息量，这是改用 `depth` 做界面主数字的直接原因。`depth` 分布：**到第 1 层 639 / 到第 3 层 354 / 到第 4 层 1**，与回填后的档位（D×639、C×353、A×1）对得上；首页规则诊断同一窗口也写着「86 个有新进展事件：0 个有两家独立来源，86 个仍只有单一来源」。
- 结论性判断：阶梯暴露的不是界面问题而是语料问题 —— 卡的层几乎全是第 2 层（第二家独立来源），逐字核验（第 3 层）反而有 355 条能过。补第二来源要从采集面下手（多源订阅 / 同事件跨源合并），不是从这个组件下手。
- 验证：`tsc --noEmit` 通过；单测 301/301（新增 7 条：单源未核对停在第 1 层、多源+命中到第 4 层且"未见反方"标明边界、有相反说法算已揭开但不说成已证实、**无原文链接时第 3 层是 empty 且没有 action**、后面查到不许顶掉没查到的层、judged 才算第 5 层、depth/level/holes 三者关系）；`vite build` 通过；组件用 `renderToStaticMarkup` + 站内编译后的 CSS 实渲截图确认（第 3 层命中显示绿"已揭开"、第 4 层显示灰"查不到"且无按钮、第 2 层琥珀"差一步 → 查来源"）。
- 已知未接：`judged` 需要调用方告知（`FollowCaseFile` 现有 props 不带判断/契约状态，暂时恒为未记 → 第 5 层一直 actionable）；首页与事件库尚未使用 `level` 排序。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 21:40 · 引文对齐做成入库闸门：正文一到手就判定，不再默认落 paraphrase · 未发布
- 动因（实测）：证据环接通后，逐字命中的唯一来源仍是「采集之后另跑一轮在线核验」。抓取正文的那一刻页面文本已经在内存里，却什么也没判定——新文章一律先落 `paraphrase`，等下一次调度（6 小时）才升档，升档时还把同一个 URL 重抓一遍。
- 新增 `src/server/evidenceGate.ts`：`candidateQuotes`（摘要 / 标题 / 证据链 quote+sourceFact，按归一化去重，短于 12 字的计入 skippedShort 而不是静默丢弃）、`gateArticleEvidence`（**复用在线核验同一套判定** `verificationFor`，命中才留证，未命中一律不改状态）、`applyEvidenceGate`（判定 + 写 source_checks + 回写 evidence 档位，任何失败都不抛出，不阻塞入库）。
- 三个正文写入点全部接上闸门：`processingPipeline.retryArticleExtraction`（也是 `backfillArticleBodies` 批量补正文的唯一路径）、`deepEndpoints.runSingleSkill`（技能首次抓到正文）、`corpus.backfillArticleContent`（核验中继与 /api/source/* 回灌）。返回值新增 `gate:{aligned,deferred,rowsUpdated}`，重试提示语直接说「入库对齐：N 条引文逐字命中（升档 M 行证据）」。
- 凭证不再只靠 evidence 表：`listVerifiedQuoteFingerprints()` 改为 evidence 已核验行 ∪ source_checks 已判定凭证（payload 带 quote 的），按「行数+最新时间」缓存避免每次 /api/corpus 重解析；`verificationFunnel()` 增加 `ingestAligned`。`repairEvidenceQuoteChecks` 的 payload 补上 quote/checkedBy，使重算结果也能进指纹索引。
- 省掉重复抓取：`verifyEvidenceRows` 先查 `reusableSnapshot(url, quotes)` —— 整组引文都能靠已存快照逐字证明命中才免抓，**有一条对不上就整组联网重取**（拿旧快照证明"没命中"会把页面改版误判成错引）。复用窗口 `QUOTE_SNAPSHOT_REUSE_TTL_MS` 默认 7 天。
- 语义修正（实跑才暴露）：派生引文原本固定优先「正文抽取句」，而闸门对齐的是摘要/标题句，于是闸门升的档位在界面上读不出来（实跑 `feed-1797039006103-1`：命中 2 条却仍是 D 档）。改为**已逐字命中的摘要句优先于未核验的抽取句**——展示哪句引文，就展示真正证明过的那句。
- 沙箱实跑（生产库副本，未碰生产）：`POST /api/processing/retry` 一篇文章 → 返回 `gate:{aligned:2,deferred:0,rowsUpdated:0}`，`source_checks` 出现两条 `status=quote_verified / checkedBy=ingest` 且带 2186 字正文快照；`meta.verifiedQuotes` 从 355 涨到 356（该文章当时还没有 evidence 行，凭证单独就能下发）；按同一份语料现算，这篇文章档位变为 **verified/C、quoteVerified=1**，全库 verified 353→363。
- 验证：`tsc --noEmit` 通过；单测 294/294（新增 5 条：候选去重与过短计入、命中才留证且未命中不写、闸门直连数据库（升档 + checkedBy=ingest 凭证 + 立即进指纹索引 + 界面同口径命中）、快照整组复用条件、闸门升档在界面可读）；`vite build` + esbuild 通过；smoke 与 HEAD 基线在**同一份库副本 + 同一份 .env** 下逐项对比：HEAD 17 项失败、本次 16 项，唯一差异是 HEAD 缺 `meta.verifiedQuotes` 这条新断言——无回归。（此前一次 16 vs 9 的差额是基线 worktree 没带 `.env`，导致「无 Key」类断言在两边结果不同，补上 .env 后差集归零。）
- 待办：新入库文章仍会先有几分钟的 `paraphrase` 窗口（正文抓取本身是异步的）；`source_checks` 仍无过期节奏；首屏默认「主路径模式」隐藏态势板与全景，闸门效果要展开才看得见。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 20:55 · 生产库证据环回填完成：355/549 逐字命中，首屏出现 C 档 · 未发布
- 回填前先把生产库整体快照到 `/tmp/jianwei-backup-20261212/prod-pre-backfill-202928.db`（156MB），确认无进程占用 `data/corpus.db`，并显式 `env -u JIANWEI_DB_FILE -u JIANWEI_UNIT_TEST` 保证落到默认库。
- 命令：`npx tsx scripts/verify-quotes.ts --all --concurrency=6 --batch=50`。实际耗时 **206 秒**（此前按串行估的 20 分钟偏保守），549 条全部处理、全部落库。
- 结果：`evidence`（活跃 549）= **quote_verified 355 / paraphrase 178 / blocked 16**，逐字命中率 **66.6%**；`quote_not_found` 落库 **0** 条——语义修正生效，没有凭空造出"错引"。`source_checks` **533 行全带正文快照**（payload 7.3MB + page_text 3.0MB），库文件体积没涨（156,311,552 字节不变，写进了原有空闲页）。除 `evidence.verification` 外没有任何表变化：articles 1249、audit_events 2187、users 5 全部原样。
- 界面确认（用回填后库的副本起服务，生产库只读）：`GET /api/corpus` 的 `meta.verifiedQuotes` = 355 条指纹，`GET /api/source/verified-quotes`（需授权）报「已逐字命中 355 条，快照 533 份」；按同一份语料现算 993 个事件包，档位分布 **verified 354 / single-source 639**，字母档 **C×353 / D×639 / A×1**。浏览器实跑首屏：「前五件事」五条全是琥珀色「已逐字核验 C」，态势板证据结构条 C×12/D×2、均分 1.9/4——排序按证据档位优先，回填后置顶的确实是核验过的条目。
- 未闭环：首屏默认是「主路径模式」，`WorldSituationBoard` 与 `TodayPanorama` 要按「展开完整工作台」才渲染；游客态 `/api/corpus` 只下发 4 篇，档位对未登录用户仍不可见。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 19:05 · 接通证据环：核验候选补 paraphrase + 快照归档 + 结论回灌界面 · 未发布
- 定位（实测）：调度器日志一直打 `[evidence] verify: requested=0`，链路代码是完整的，断在两处。① `selectEvidenceForVerification` 与 `scripts/verify-quotes.ts` 的候选状态都写死 `('linked','unverified')`，而库里 549 条活跃证据**全**是 `paraphrase`（且 549 条都有引文，平均 306 字，都有 http 原文链接）——选择器把唯一存在的状态漏掉了；② 即便跑起来，核验只改 `evidence.verification`，不留任何内容级凭证（`source_checks` 0 行），而网页端事件树是按语料现算的（`buildEventBundles`），两边靠事件 id 接不上（id 由聚类决定，27,962 次事件编辑对 547 个活跃事件）。
- 修复：候选状态改为共享常量 `VERIFIABLE_STATUSES = [linked, unverified, paraphrase]`（脚本同用一个常量，不再各写一遍）；核验后按「原文 URL + 归一化引文」把结论与正文快照写进 `source_checks`（blocked 不归档，不把失败页当证据）；新增 `listVerifiedQuoteFingerprints()` 与 `GET /api/source/verified-quotes`（漏斗 + 指纹），`/api/corpus` 的 meta 附带指纹下发；`useCorpusStore` 在 setArticles 之前 hydrate 索引，`decisionWorkflow` 与 `evidenceProfile` 查 `isQuoteVerified(url, quote)` 命中即定档 `quote_verified`。
- 归一化下沉：新增 `src/shared/quoteMatch.ts`（decodeHtmlEntities / normalizeQuoteForMatch / quoteFingerprint / quoteAppearsVerbatim / canonicalQuoteUrl），服务端 `normalizeComparable` 改为转发。指纹用 FNV-1a 双轨（浏览器同步可算，sha256 不行），仅作匹配用途不作安全用途。
- 语义修正（重要）：转述句在来源页没找到时**退回 `paraphrase`，不记 `quote_not_found`**。`quote_not_found` 在产品里是被证伪的标记（管理端按它扣质量分），而 paraphrase 本来就没声称原文有此句——否则接通核验会凭空造出几百条"错引"。落库写 `storedStatus`，界面与统计都按它。
- 沙箱实测（`/tmp/jw-loop`，生产库副本，未碰生产）：跑 `verify-quotes --limit=12` 与调度器自发一轮后，`evidence` 分布变为 **quote_verified 71→119 / paraphrase 465 / blocked 13**，`source_checks` 188 行全带正文快照；按同一份语料现算 500 篇文章的事件树，接入指纹索引前档位全为 `single-source`（498 个），接入后 **verified 74 个（字母档 C）/ single-source 424 个**——档位真的被抬上来了。快照体积约 22KB/条，549 条全量回填约 12MB。
- 验证：`tsc --noEmit` 通过；单测 289/289（新增 4 条：`storedStatusFor` 的转述退回、候选必须含 paraphrase、指纹两端同口径与标点无关、核验结论接进 `buildEventBundles` 抬升档位）；`vite build` 通过；`smoke` 在全新实例上回到与基线相同的 4 项预存失败（空语料类断言），并新增 2 项通过（漏斗端点形状/门控、`meta.verifiedQuotes` 为数组）。中途一次 22 项失败是我反复跑同一个实例把**游客 IP 配额**打满导致的 `guest_deep_read_ip_limit`，换新实例即回到 4 项，与本次改动无关。
- 生产待办：把引文对齐做成入库硬闸门（新证据不再默认落 `paraphrase`）；给 `source_checks` 定过期节奏（与语料清理同频）。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 18:25 · 系统框架文档（从代码实测，非设计愿景）· 无代码改动、未发布
- 新增 `docs/system-framework.zh.md`：回答"这些功能凭什么算一个系统"。内容与现有四份文档分工明确（设计理念 / 导航触发 / 界面清单 / 使用路径 各管一段，本文管骨架与契约），README 加了指针。
- 实测口径：七层（L0 契约 1,324 行、L0' 共享判据 7 文件 712 行、L1 存储 28/8,122、L2 加工 122/21,770、L3 装配 29/8,143、L4 接口 24/4,938 共 123 端点、L5 呈现 169/62,650），全量约 112k 行、51 张表、50 个索引、0 个视图。
- 依赖矩阵由脚本解析全部相对 import 得出：`shared` 零反向依赖（只有 1 处指向 types）、`components` 零越层进 server、`utils` 零反向进 components/server、`routes` 零 import 组件。唯一倒挂：`hooks/useCorpusStore.ts:7` 从 `components/home/HomeView` import 了一个类型。分层在代码里是真的成立，不是画法。
- 框架事实：库内 24 张表有数据、20 张空表——空的那 20 张正好是判断侧与回流侧（6 张判断表 + 9 张回流表 + 5 张辅助）。所以系统结构是"加工侧活着、判断侧只有骨架"。五条环里只有排序环真闭合；证据环（source_checks 0 行）、判断环、反馈环、事件环（27,962 次编辑 / 547 活跃事件）四处断口。
- 记下一处未收口的重复：`server/database/events.ts:229-243` 的 upsert 里手写了 5 个「已判定核验态」IN 列表，属共享判据概念，应移进 `shared/judgmentVocabulary`；本轮只记录不改（核心入库路径，需单独测）。
- 发布：无（文档 + README 索引）。

## 2026-12-12 · 18:10 · 档位接进界面：统一徽标、首屏按证据排序、缺口驱动「查来源」· 未发布
- 新增 `src/components/common/EvidenceChip.tsx`：档位的外观（三族色 × 深浅两面）、悬浮句、计数写法、缺口提示语集中一处。配色按字母档（A 绿 / B 蓝 / C 琥珀 / D 灰），与地图「证据层级」图层、图例、平均证据分着色同色族；文字取共享词表。此前首页全景写「证 D」、态势板写「D」、资讯流写「单一信源」、方法页写「证据中」，四种外观一句话。
- 接入点：`TodayPanorama` 前五件事、`WorldSituationBoard` 头条卡与事件行、`EvidenceBadge`（文章级改为把 profile 的独立来源数/逐字命中数交给唯一引擎 `assessEvidence` 定档，不再自带配色）。顺手删掉态势板事件行里并列的第二个来源计数（来源名去重 vs 独立来源集团，口径不同）与 `headlineWhy` 里"单一来源，先当线索"那句——同一张卡两种说法正是收敛前最常见的观感。
- 排序：`topEvents` 改为先按 `compareByEvidence`（证据档位 + 无责任主体一律靠后），同档内再按今日变化/报道量/相反说法；原来的 `independentSourceCount * 3` 手调权重删除，那是第四份自造的证据强度算法。排序口径写进口径表新增一行「首屏排序」。
- 修正一处实测出来的设计缺陷：库里 549 条活跃主张 `generated_by` **全是 deterministic**、模型生成 0 条，所以 `judgmentGapOf` 的主行动永远是"看生成依据"，"查来源/核对原文"在事件卡上一次都出不来。为此把两轴分开暴露：`evidenceGapOf(tier)` 只管证据轴缺口（徽标、行内提示用它），`judgmentGapOf` 保留主行动（案卷升级句用它），`EvidenceAssessment` 同时带 `gap` 与 `evidenceGap`。新增单测锁住这一点。
- 验证：`tsc --noEmit` 通过；单测 285/285（新增首屏排序、徽标去内联配色、两轴缺口分离共 3 条）；`vite build` 通过。生产模式沙箱实测（拷贝库、NODE_ENV=production、端口 3147）：前五件事每行为「未定位 · 1 源 · 12-12 [单源 D] 查来源 →」，态势板深色卡与浅色卡同一档位同一色，三处 tooltip 首句完全一致；`证 D`/`单一信源`/`待多源核验`/`已登记媒体档案` 扫描 0 命中。生产库仍为文章 1249 / 审计 2187 / 模型生成主张 0，未被写入。
- 已知边界：库里所有内容目前都是单源，所以首屏只会看到「单源」一色——徽标接好了，颜色要等逐字核验与多源印证真正产出才有分布。`TodayPanorama` 仍自带一个局部 `Chip`（四个列表用它传原始 class 字符串，绕开 `common/Chip.tsx` 的语气系统），本轮未动，属另一处待收口。空数据关注区的"空态诊断模板"也没做。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-12 · 17:39 · 证据判据三合一（口径 v2 / 研究协议 v7）· 未发布
- 背景：站内并行三套证据分级判据——`utils/evidenceGrade.ts` 的 A/B/C/D、`utils/eventCase.ts` 的 强/中/弱、`utils/evidenceProfile.ts` 的 corroborated/official-single/single-source/unverified。先实测：真实语料 1243 个事件里 1242 个落在最低档，看不出分歧；改用 6 组合成证据形态复测，**5 组互相打脸**。最难看的一组：3 家独立源 + 官方文件但引文未逐字核对 → 首页说「B 多源未逐字核对」，案卷说「强 · 已是本系统最高档」。根因是输入字段不重合：只有首页那套把逐字核验算进去，案卷与徽标两套完全不看 `verification`；徽标还另设"媒体档案 A/B 档即升档"，把来源名气混进证据强度。
- 合并到首页判据（用户选定）：`shared/judgmentVocabulary.ts` 新增唯一谓词 `isVerbatimQuote`（此前 5 份拷贝、两种宽严）与字母档映射 `gradeLetterOf`；`eventEvidenceGrade` 成为唯一引擎，返回 tier + 字母 + 缺口动作；案卷 `buildEvidenceGrade` 删除，改为 `buildCaseEvidence`（档位取自唯一引擎，官方文件数/矛盾数降级为清单，升级句改由 `judgmentGapOf` 生成）；徽标 `buildEvidenceProfile` 的 `official-single`/`unverified` 两个状态删除，媒体档案改为只展示不定档（`mediaTier` 字段）。`EvidenceGrade` 这个重名类型（两个模块各有一份）消除，字母侧改名 `GradeLetter`。顺带清掉 5 处 `verification === 'quote_verified'` 的重复内联重算。
- 持久化侧：`EvidenceSnapshot` / `EventOutcomeRecord` / shadow_judgments / event_outcome_reviews 的档位字段由 `strong|medium|weak` 改为共享证据轴；读侧保留 `tierFromLegacyGrade` 归一历史值，归一不了的脏值为 null 而不是默认落某一档。分组统计 `buildOutcomeStats` 改按 tier 分组，`CALIBER_VERSION` v1→v2、`RESEARCH_PROTOCOL` v6→v7 并留修订说明（改版时这三张表均 0 行，没有既有样本被追溯改档）。H2 的两个极端组改为 已逐字核验 vs 单源。
- 文档：`docs/methodology.zh.md` 定义 7 重写为新判据（含"高端空仓"注），H2 与函数表同步；`src/utils/methodRegistry.ts` 的 `evidence_profile` 条目不再声称综合媒体档案定档。
- 验证：`tsc --noEmit` 通过；`vite build` + esbuild 通过；单测 282/282（新增 5 条收敛锁：6 组合成形态三处出口同档、案卷不得再导出第二套判据、A 档官方媒体单源仍为单源、谓词与旧档位词归一、结局分组按共享轴）；`check:miniprogram` OK。沙箱实测（拷贝库，端口 3147）首页 chip「证据分级 D：单源仅线索（独立来源 1，逐字引文 0）」、资讯流徽标「单源」tooltip 首句即共享缺口文案、方法页显示口径 v2 / 协议 v7 的新规则行，全站可见文案里 证据强/中/弱、待多源核验、已登记媒体档案、单一信源 均已为 0 命中。
- 对照基线：`scripts/smoke.mjs` 改动后 4 项失败，HEAD 同样 6 项失败且失败集相同（多出的 2 项是本地未提交的语料闸门接口，改动后转通过）；`feature-test` 14/24 与 HEAD 完全一致；`ledger-e2e` 1 项失败与 HEAD 一致。均为环境性预存问题，非本次引入。生产库 `data/corpus.db` 未被本轮任何测试写入（文章 1249 / 审计 2187 / 用户 5 不变，测试库落在临时目录）。
- 边界与后续：本地 `data/corpus.db` 的 815 条证据全是 paraphrase、逐字命中 0 条，所以本地跑只会出现后两档；而 2026-12-07 线上周报记有 606 条逐字定位成功——**线上库合并后会立刻出现 A/C 档**，发布前应在预发环境复算一次档位分布，确认首页与案卷不再各说各话。`utils/verificationStatus.ts` 的 已证实/部分证实/存在争议/尚未证实 是主张级的另一层语义（小程序 API 在用），本次只统一了它的逐字核验谓词，未并入事件档位。第一屏排序与 Chip 档位配色尚未接这套词表（下一步）。
- 发布：无（本地改动，未提交、未部署）。

## 2026-12-07 · 09:30 · 每周数据质量报告（2026-12-07）· 无代码改动、无发布
- 把 `scripts/quality-report.py` 上传到服务器 `/tmp/quality-report.py`，以 `sudo python3` 只读跑生产库，取 13 项指标真实数字。
- 与 2026-11-30 报告对比：正文覆盖率 6.5% → 8.6%（1,001 → 1,777 篇，文章总数 15,512 → 20,584，+32.7%）；证据逐字定位成功 17.6% → 20.0%（533 → 606 条，增速放缓）；AI 生成主张 1 → 0；多篇事件 41 → 37、双独立来源 25 → 19（变差）；重复组 / 一文章多事件 / 同标题多事件仍为 0，时间线完整率 100%，启用信源 27 个全部成功过，用户判断仍 0 条。
- 附加只读核查：近一周每天入库 750–1,200 篇；`processing.backfill_batch` 近 10 天仅 7 天有记录（11-30、12-02、12-06、12-07 缺）；17,584/20,584（85.4%）文章不在任何活跃事件，近 7 天新建事件 5,037、退役 5,035，活跃 2,960 中 2,923 个仅 1 篇文章；`zh_annotation.translate` 近 7 天错误 40 次。报告把「事件归并空转」列为本月最优先待查项。
- 新增 `docs/quality/2026-12-07-quality-report.md`；本文件加此条。
- 发布：无（只读统计 + 文档）。

## 2026-12-02 · 07:54 · 3.4.0 手机端语音对话模式（网页版先行）· release `20261202-0754`（纯静态）
- 背景：手机端（小程序）是 `web-view` 壳，网页里的语音简报已有「播报 / 对话」两模式，但默认播报、弹窗式布局，手机上不像语音对话；微信 web-view 不提供网页语音识别，需要明确提示。
- `src/components/AudioBriefingModal.tsx`：新增移动断点检测（≤767px）——手机默认进入「语音对话」标签，桌面仍默认播报；手机端弹窗改为全屏（`h-[100dvh]`，无圆角边框），页面高度不再截断。对话页顶部加一行使用提示（点麦克风说话、回答自动朗读、可改用文字）；底部麦克风改为 48px 圆形主按钮；标签栏在手机上只显示中文短标签。微信内点麦克风时给专门提示：点右上角「…」在浏览器打开，或先用文字输入，不再显示笼统的“不支持”。
- 语音链路未改：识别仍是浏览器 Web Speech（`webkitSpeechRecognition`），回答仍由 `speechSynthesis` 自动朗读，文字输入与推荐问题保留为兜底；不改后端、不新增接口。
- `scripts/unit.test.ts`：新增移动端默认对话、全屏、微信提示结构断言；单测 260/260，`tsc` 通过。
- 验证：线上首页 200（`index-Zh50zhc_.js`），`AudioBriefingModal-DQfZ8jHm.js` 200 且含微信提示文案，`/api/health` 200。浏览器/微信内的实际麦克风与朗读未做真机实测。
- 边界：微信小程序内仍无法调用网页语音识别，需要下一步做小程序原生语音页（`wx.getRecorderManager` + 微信同声传译插件），插件需在小程序后台授权；Safari/Chrome 打开网页可用。语音识别依赖浏览器厂商服务，离线不可用。
- 发布：静态 `20261202-0754`（可回 `20261129-1514`）；后端未改（仍为 3.3.5 的 `server.cjs`）。

## 2026-12-01 · 09:15 · 7 天观察期满复算 6.2 与 G7 结项报告（Run `run-20261201`）· 无代码改动、无发布
- 只读复算生产库（`mode=ro`）：窗口 11-24T05:48Z–12-01T01:00Z 新入库 4,353 篇 / 22 语料来源；同 URL+标题重复组 0（全库与窗口内）、跨源同题 0；新增占比 13.91%（6,619/47,571）；启用 27 源、启用但从未成功 0；`articles` 与 `article_urls` 均 16,505；事件 7,473 / 主张 7,685（活跃 3,000）/ 证据 7,719（活跃 3,024）；`claim_conflicts` 0 行。
- 发现 6.2 成功率口径失效：`source_checks` 现记录引文核验（窗口 140 行全为 quote_*），采集逐源成败未落库；批次级代理值 171 源级 errors / 1,728 源次（27 源 × 64 批，估）≈ 90.1%，低于 95%。时效性无 ≤1h 源，扩展口径 26/27 在 3× 内（hnrss 3.95× 不达标）。重复率：同 URL+标题重复组 0，但每日新增占比 11-27～11-29 三日为 3.9%/1.9%/2.7%，低于 5% 阈值（7 天整体 13.91% 达标）。
- 案例四复核：41 个多主张事件、58 个主张对，按 `claimConflicts.ts` 门槛扫描 0 候选，生产仍无真实冲突；是否按第八轮副本演练认定列为待用户拍板。
- 服务健康：`jianwei` active，`/api/health` 本机与公网 ok；磁盘 94%（剩 3.1G）。
- 新增 `docs/acceptance/3.0/final-20261201.md`；`docs/acceptance/3.0/report.md` 顶部轮次摘要列表追加第十轮一行；本文件加此条。
- 发布：无代码发布。

## 2026-11-30 · 09:05 · 每周数据质量报告（2026-11-30）· 无代码改动、无发布
- 把 `scripts/quality-report.py` 上传到服务器 `/tmp/quality-report.py`，以 `sudo python3` 只读跑生产库，取 13 项指标真实数字。
- 与 2026-11-26 报告对比：正文覆盖率 2.7% → 6.5%（383 → 1,001 篇）；证据逐字定位成功 3.4% → 17.6%（102 → 533 条）；时间线完整率 96.5% → 100.0%（已复核：全部 2,954 个活跃事件均 ≥3 种时间线类型）；AI 生成主张 3 → 1（2 条旧主张已停用，复核无误）；重复组 / 一文章多事件 / 同标题多事件均为 0，启用信源 27 个全部成功过；用户判断仍为 0 条。
- 新增 `docs/quality/2026-11-30-quality-report.md`；本文件加此条。
- 发布：无（只读统计 + 文档）。

## 2026-11-29 · 15:14 · 3.3.6 服务器清理与重新发布（磁盘 96% → 93%）· release `20261129-1514`（纯静态重发，后端未变）
- 背景：磁盘连续发版后只剩 2.2G（96%），其中库备份 1.4G、旧静态发布目录 50 余个约 550M。
- 删除旧全库备份 4 份：`corpus-p1-20261129-1204.db`、`corpus-p1b-20261129-1207.db`、`corpus-p2-20261129-1230.db`、`corpus-2026-11-27T12-37-56-scheduled.db`（共 949M）。保留 `corpus-2026-11-28T12-54-56-scheduled.db`（202M，最近定时备份）与 `corpus-p2b-20261129-1414.db`（251M，P2 改前备份）。
- 删除旧静态发布目录 49 个（约 552M），保留当前与两个回滚点：`20261129-1507`、`20261129-1443`、`20261129-1450`。此前 CHANGELOG 里更早的静态回滚路径（1204/1230 等）随目录删除不再可用，如需旧版只能从 `www/backups` 的 dist 包或源码重建。
- 清理前先做当前库的快照：`data/backups/corpus-20261129-1516-post-cleanup.db`（251M，`PRAGMA quick_check` = ok），因为今天 14:14 之后的实体回填没有对应的改后备份。
- 结果：磁盘可用 2.2G → 3.4G（96% → 93%）；`/var/www/news.velolabs.top/current` 重新发布到 `20261129-1514`（内容与 3.3.5 相同，只是新目录便于统一回滚），首页 200、`index-DMEnz_OQ.js`、`/api/health` 200。
- 发布：静态 `20261129-1514`（可回 `20261129-1507`）；后端未改（仍为 3.3.5 的 `server.cjs`，回滚副本 `server.cjs.prev-20261129-1507`）。
- 边界：只删了备份与旧发布目录，没动数据库内容、配置与日志；保留的库备份仍是清理前状态，不含本次清理操作本身。

## 2026-11-29 · 15:07 · 3.3.5 审计 P3 第二版：表述口径进入事件库列表（后端聚合 + 列表徽章 + 详情结论行）· release `20261129-1507`（静态 + 后端）
- 背景：3.3.4 的表达引擎只在文章页的事件研究面板里可见；事件库是用户浏览事件的主入口，列表上看不到“这件事该怎么表述”，表达层仍缺一半。
- `src/utils/expressionWording.ts`：把规则拆出 `summarizeModalityCounts(counts)`，`summarizeEventModality(claims)` 改为委托它，逐条主张与已聚合计数共用同一套结论规则（避免两处实现漂移）。
- `src/server/database/events.ts`：新增 `eventWordingMap`——对当前页事件一次分组查询（`claims WHERE active=1 AND event_id IN (...) GROUP BY event_id, claim_status`）得到口径计数，复用 `summarizeModalityCounts` 生成 `wording`（key / label / phrase / caution / counts），挂在 `PersistedEventRow.wording`，无实质口径时不返回。全部事件列表共用，无 N+1 查询。
- `src/components/events/EventLibraryView.tsx`：左侧列表每条事件在指标行下新增「表述：已宣布」徽章（冲突口径玫红、其余琥珀，悬停显示“不能怎么说”）；右侧事件详情标题下新增与文章页一致的「表述口径：X + 一句话 + 口径计数」结论行（由 `detail.claims` 前端计算）。
- `scripts/unit.test.ts`：新增列表聚合结构断言与 `summarizeModalityCounts` 用例；单测 259/259，`tsc` 通过。
- 验证（线上实查）：`/api/events?limit=100` 中 22 条带实质口径——已宣布 15、计划 4、进行中 2、否认 1，其余 78 条无主张或全为未判定，不显示徽章；`evt_sklbck`、`evt_tek4fh` 返回「已宣布，尚未确认落地」。静态产物 `EventLibraryView-CXLYzThG.js` 含「表述：」，首页 `index-DMEnz_OQ.js`；后端健康检查 200（15:08 启动）。
- 边界：只有已落库主张的事件才有口径徽章（当前约两成），没有主张就不猜；徽章只给结论标签，完整口径计数与不能怎么说在详情行和悬停提示；未改原文标题、摘要与事件状态。
- 发布：静态 `20261129-1507`（可回 `20261129-1443`）；后端 `/opt/jianwei/dist/server.cjs`（回滚副本 `server.cjs.prev-20261129-1507`，内容为 3.3.3 后端）；重启后健康检查 200。

## 2026-11-29 · 14:43 · 3.3.4 审计 P3：表达引擎第一版（按主张口径给出「可怎么表述」）· release `20261129-1443`（纯静态）
- 背景：审计 P3——表达层不应自己造结论，而应受模型（主张口径）约束。第一版只做“这件事可以怎么说”，不改原文标题、不改摘要、不改事件状态。
- 新增 `src/utils/expressionWording.ts`：`countClaimModalities` 按 claimStatus 统计（缺失/非法按未判定）；`summarizeEventModality` 给结论口径——否认与肯定口径并存、或更正与其它口径并存 → 「口径不一」；只有否认 → 否认/澄清；只有更正 → 已更正；肯定口径取最靠后阶段（已发生 > 进行中 > 计划中 > 已宣布）；没有实质口径返回 null，不替原文下结论。每条结论自带 `phrase`（可怎么表述）与 `caution`（不能怎么说），如「已宣布，尚未确认落地」「只能说宣布了这件事，不能说已经落地/上线」。`modalityCountsText` 输出非零口径计数。
- `src/components/detail/EventResearchPanel.tsx`：「主张与证据」标题下新增一行「表述口径：X」（冲突口径用玫红色），附一句可表述的话和口径计数；悬停显示不能怎么说的提示。只读接口已返回的 claimStatus，无新接口、无后端改动。
- `scripts/unit.test.ts`：新增 5 组用例（只宣布不落地、阶段取最靠后、否认与宣布并存=口径不一、更正单独/混合、无实质口径返回 null）；单测 258/258，`tsc` 通过。
- 验证（线上实查）：`evt_mfjlqj`（2 条宣布）→「已宣布，尚未确认落地（宣布 2）」；`evt_srvd25`（进行中 1 + 未判定 3）→「进行中，尚未完成（进行中 1 · 未判定 3）」。当前落库数据里没有否认与肯定并存的活跃事件，「口径不一」分支暂只有单测覆盖。静态产物 `NewsDetailView-uMhKZLnN.js` 含「表述口径」，首页 `index-CnGGfG8b.js`。
- 边界：口径来自规则分类器（rule.v4），只判断“语气/状态”，不判断事实真假；计数只覆盖已落库主张；「口径不一」按整事件汇总，不消解具体哪条互相矛盾（逐条口径徽章仍在每条主张上）；未改原文标题与摘要。
- 发布：静态 `20261129-1443`（可回 `20261129-1450`）；后端未改（仍为 3.3.3 的 `server.cjs`，回滚副本 `server.cjs.prev-20261129-1414`）。

## 2026-11-29 · 14:52 · 3.3.3 审计 P2-3：关系证据回链（共现关系可看到支撑事件并点回事件库）· release `20261129-1450`（静态 + 后端）
- 背景：P2 验收点「未确认关系不显示为事实」只做到一半——共现关系能列出，但看不到支撑它的事件原文，无法核对。
- `src/server/database/entities.ts`：实体详情的关系项新增 `evidence`（最近 3 条同事件共现的事件：id、标题、时间、来源数）；`evidenceEventIds` 改为由证据回填，保持旧字段兼容；关系说明补「证据事件可点开核对原文」。
- `src/components/detail/EntityDossierModal.tsx`：共现关系下方新增「共现证据」列表（最多 4 组关系 × 3 条事件），每条显示日期、标题、来源数，点标题经 `onOpenEvent` 回到事件库；仍带「未确认关系」标记。
- `scripts/unit.test.ts`：新增结构断言（后端证据查询、面板证据列表与事件跳转）；单测 253/253，`tsc` 通过。
- 验证：线上 `org-huawei` 关系「华为乾崑 ×29」返回 3 条证据事件（如「华为乾崑智驾生活圈官宣将支持全国 40 万个停车场…」，2026-11-29，1 源）；静态产物 `NewsDetailView-BydnJQFp.js` 含「共现证据」，首页 `index-CNy-v1Yp.js`。
- 边界：证据只列最近 3 条，不是全部 29 次共现；共现仍不等于业务关系，界面与接口都标注；浏览器未做本轮点击实测（组件仅叠加列表，接口与结构已验）。
- 发布：静态 `20261129-1450`（可回 `20261129-1230`）；后端 `/opt/jianwei/dist/server.cjs`（回滚副本 `server.cjs.prev-20261129-1414` 为 3.3.1）；重启后健康检查 200。

## 2026-11-29 · 14:45 · 3.3.2 审计 P2-2：实体覆盖率（确定性词典 + 标题主体，事件实体 6.4% → 34.1%）· release `20261129-1438`（仅后端）
- 背景：P2 第一阶段实体索引可查了，但只有 188/2,959 个活跃事件带实体（6.4%），因为多数事件快照的 entities 为空、文章只有 15.7% 带实体标注。本阶段不调模型、不新造实体，只用确定性规则把覆盖补起来。
- 新增 `src/utils/entityLexicon.ts`：① 从已有实体标注（entityMentions 非「核心主体」、coreEntity、who）提炼词表，清洗规则剔除媒体名、句子、中英混排产品名与信源域名；② 人工维护 160 余个写法固定、不歧义的知名机构名录（含别名，如 BMW/宝马、B站/哔哩哔哩、央行/中国人民银行）；③ 标题「主体：…」前缀抽取：先剥「财报/业绩/IPO/Q3」后缀，再要求带公司类后缀（集团/控股/科技/银行/联合会…）、是英文缩写，或在语料中出现≥2 次；④ 主体只认“出现在标题里”的实体，只在摘要出现的记「提及」。
- `src/server/database/events.ts`：事件落库时用「静态常见主体 + 实体词典 + 标题前缀」生成提及；词典按文章数缓存 15 分钟、用 json_extract 只读少量字段，不把 15k 篇 payload 读进内存（2G VPS）；payload 的 subject 改为 `pickTitleSubject`，不再默认取 entities[0]。
- 新增 `scripts/backfill-event-entities.ts`（打包为 `dist/backfill-entities.cjs`，服务器 node 22 直接跑）：按同一规则重算存量事件的 subject/entities/sources，并全量重建 `entities`/`entity_mentions`；支持 `BACKFILL_DRY_RUN=1` 与改前导出旧 payload。
- 结果（线上实查）：文章带实体 2,409 → 8,377（54.4%）；活跃事件带实体 188 → 1,009（34.1%）；实体表 13 → 353 个，提及 641 → 4,002 条。主体前五：华为 71、小米 38、英伟达 28、苹果 27、微软 25。
- 精度取舍：宁缺毋滥。「一箭四星：…」「2026中美创投：…」这类主题标签、论文标题缩写（arxiv）、组合前缀（小米卢伟冰）都会被拒绝；无后缀且只出现一次的人名/公司名不收，代价是约 60 个事件（如「张朝阳：…」）失去实体。
- `scripts/unit.test.ts`：词典清洗、英文词边界（metadata 不命中 Meta）、标题前缀四类拒绝、主体必须在标题里等 8 组用例；单测 252/252，`tsc` 通过；构建产物 `index-Cttatvyx.js`（前端未变）。
- 验证：上线后实查 `evt_1u5nf93`（OpenAI 反诉苹果）主体 OpenAI；`org-apple` 48 条有效提及、`ent-469l0` 蔚来 30 条；「微信输入法更新」事件只在摘要提到苹果，主体为空、苹果记提及；新增事件按新规则直接落库。
- 边界：仍有 1,948/2,957 个活跃事件无实体——多为小市值公司、政策文件、论文与地方新闻，词表里没有对应名字；词典是人工维护的封闭集合，不做语义合并；提及只是“名字出现在标题/摘要里”，不代表关系。
- 发布过程：后端重发四次（首版 → 主体改标题口径 → 主题标签闸门 → 补组织后缀），每次重启后健康检查 200（约 45 秒）；前端未改，静态仍为 `20261129-1204`。
- 备份与回滚：迁移前库备份 `data/backups/corpus-p2b-20261129-1414.db`；payload 备份 `events-payload-backup-20261129-1427.jsonl`、`-1433`、`-1438`；后端回滚副本 `/opt/jianwei/dist/server.cjs.prev-20261129-1414`（3.3.1）。
- 注意：磁盘已用 96%（剩 2.2G），data/backups 里今天的 262MB 全库副本有 3 份，后续发布前建议先清理旧副本。

## 2026-11-29 · 12:36 · 3.3.1 审计 P2-1：实体索引（表 + 回填 + 只读接口 + 实体档案面板）· release `20261129-1230`（静态 + 后端）
- 背景：审计 P2 第一阶段。实体只躺在事件快照的 subject/entities 里，不能按实体反查。本阶段不调模型、不新造实体，只把已有数据建成可查询索引；关系只记「同事件共现」并标为未确认。
- 新增 `src/server/database/entities.ts`：`entities` / `entity_mentions` 两表；名称归并只走 `entityGraph` 既有明确别名表（英伟达/NVIDIA、苹果/Apple 等）与大小写归一，不做语义合并；区分事件主体与普通提及。
- `src/server/database/connection.ts`：幂等建表，只补没有实体提及的事件（6,354 个事件中 591 个带实体）；事务失败回滚、不阻断启动。
- `src/server/database/events.ts`：事件快照落库时同步实体提及，新事件不用再回填。
- 新增 `src/server/routes/entityRoutes.ts`：`GET /api/entities`（按名称检索、按有效事件数排序）、`GET /api/entities/:id`（全部有效事件提及 + 共现候选关系 + 口径说明）；`src/server/authMiddleware.ts` 允许游客读 `/entities/`。
- UI：新增 `src/components/detail/EntityDossierModal.tsx`，事件研究面板的「事件主体」与实体标签可点开实体档案：提及事件（日期、主体/提及、来源数，可点回事件库）、同事件共现（标注「未确认关系」）可切换到相邻实体。`EventResearchPanel.tsx` 接入，`NewsDetailView.tsx` 传入事件跳转。
- `scripts/unit.test.ts`：别名归并与去重用例、迁移/落库/接口/面板结构断言；单测 245/245；`tsc` 通过；构建产物 `index-Cttatvyx.js`。
- 迁移前备份：`/opt/jianwei/data/backups/corpus-p2-20261129-1230.db`（251MB）。
- 验证：线上 13 个实体、641 条提及（有效事件 196 条）；「苹果」45 条提及，共现候选 OpenAI×4、微软×3。接口实测正常；浏览器实测（1280px）：文章页点「事件主体：苹果」→ 弹出「实体档案 · 苹果」，列表与「未确认关系」均正确渲染，页面无报错。
- 边界：实体覆盖只有 591/6,354 个事件（9.3%），多数事件快照的 entities 为空，属上游抽取现状，本阶段不补造；别名只到明确映射表，未做语义合并；关系仅为共现候选，未经确认、不显示为事实；提及只统计仍有效的事件，退役事件不计。
- 发布过程：后端发了三次（建索引 → 开放游客读详情 → 列表统一只算有效事件），回滚副本 `server.cjs.prev-1230`、`prev-1230b`、`prev-1230c`；静态在同一 release 内更新一次（补主体可点开）。每次重启后健康检查 200（约 2 分钟，含首次回填）。
- 回滚：静态回 `20261129-1204`；后端回 `/opt/jianwei/dist/server.cjs.prev-1230` 后 `sudo systemctl restart jianwei`；数据库新表旧代码不读，可不回库（如需彻底回退用 `corpus-p2-20261129-1230.db`）。

## 2026-11-29 · 12:06 · 3.3.0 审计 P1：主张口径与证据独立性（加列、规则回填、口径展示）· release `20261129-1204`（静态 + 后端；后端因分类器精度收敛重发三次，最终 rule.v4）
- 背景：审计报告 P1——“Claim 不能区分宣布/计划/已发生，是可信度体系最大的结构缺口”。本阶段只做加列、确定性规则回填和口径展示，不重跑 AI、不改页面结构、不迁移表。
- 新增 `src/utils/claimModality.ts`：规则分类器（规则版本 rule.v4），把主张分成 宣布 / 计划 / 进行中 / 已发生 / 否认 / 更正 / 未知；另有预测（forecast）只标类型、状态保持未知。顺序上否认/更正优先，明确完成先于计划，“计划投产”不会被“投产”误判成已发生；没有线索一律未知，不猜。同时给出证据独立性映射（官方声明/一手文件→一手；媒体报道→二手；其他→未知）。
- 规则迭代：上线后用线上主张抽样复核精度，修了三类误判——英文论文标题里的 Retraction 被当成“否认”、统计口径的“数据修正”被当成“更正”、“拟再买”被当成“进行中”；先后把版本从 rule.v1 提到 rule.v2、rule.v3、rule.v4，每次启动只重判 `modality_method` 不等于当前版本的行。验收抽样（2 类共 22 条）又发现两类漏判：产品稿的「发售/上架/开卖」没进宣布词表，「已经和索尼达成合作」因「已经」与「达成」不相邻没命中已发生；补规则后提到 rule.v4。
- `src/server/database/connection.ts`：幂等迁移，给 claims 增加 `claim_type`、`claim_status`、`modality_method`、`modality_confidence`、`asserted_at`、`confirmed_at`、`valid_from`、`valid_to`；给 evidence 增加 `independence`、`extraction`。旧数据一次性回填：逐条按规则写入口径（保留原 payload，新增 modality 字段与 `modalityBackfilled` 标记），证据独立性按 source_type 回填，事务失败回滚、不阻断启动。
- `src/server/database/events.ts`：事件快照落库时同步写入主张口径与证据独立性；`listEventClaims` 增加上述字段输出；新主张的 asserted_at 取主张创建时间，confirmed_at / valid_from / valid_to 没有可靠来源时保持 null，不推断。
- `src/components/events/EventLibraryView.tsx`：主张旁新增「口径：宣布/计划/…」小徽章（悬停解释含义，未判定为灰色），证据旁新增「一手来源/二手报道」。`src/components/detail/EventResearchPanel.tsx`：文章页事件研究面板同样显示口径徽章。
- `scripts/unit.test.ts`：新增分类器用例（宣布、计划、进行中、已发生、否认、更正、预测、未知；计划投产 vs 已投产；无线索零置信度）与结构断言（落库、迁移、API、页面）。单测 243/243。
- 迁移前备份：`/opt/jianwei/data/backups/corpus-p1-20261129-1204.db`（251MB，迁移前完整副本）。
- 验证：`tsc` 通过；单测 243/243；本地用旧 schema 样本库验证迁移（加列、回填、payload 保留）与一次真实 `persistEventSnapshots` 落库（claim 写入 fact/completed，evidence 写入 secondary/derived）。线上健康检查 200，首页返回 `index-Ii11xbcj.js`；线上回填结果（rule.v4 最终口径）：活跃主张 3,000 条中 未判定 2,595、宣布 258、计划 108、进行中 24、否认 8、已发生 7、更正 0；未判定里已无「发售/上架」漏判；全部 6,539 条主张均为 rule.v4 口径（预测类只记 claim_type，状态仍为未判定）；证据 3,024 条全部为二手报道（线上证据源类型目前只有 reported_media）。`GET /api/events/evt_1gczzn` 已返回 claimType/claimStatus/modalityConfidence/independence 等字段。浏览器实测（1280px）：事件库选中一条「Anthropic denies that Claude is 'trained to sabotage work'」，主张旁显示「口径：否认」，证据旁显示「二手报道」，与「推断（无直接证据）」并列，页面无报错。
- 边界：口径是规则分类，不是事实判定——86.5% 的活跃主张没有命中任何线索，如实显示「未判定」；规则只读标题/结论文本，不读全文，可能漏判；`asserted_at` 沿用来源时间字符串（有的不是 ISO 格式），`confirmed_at`、`valid_from/to` 目前为空；来源独立性只到“一手/二手”，转载关系仍看 independence_group；没有重跑 AI 抽取，也没有新增实体/关系表。P1 验收已补做人工核对：抽了 14 条非未判定 + 8 条未判定，14 条判定均能自圆其说（产品发布类按“宣布”记，属已知取舍），8 条未判定里有 3 条可修，已进 rule.v4；另有 86.5% 仍是未判定，这是保守策略的结果。
- 发布过程：静态只发一次（`20261129-1204`）；后端从 rule.v1 起先后重发三次（rule.v2、rule.v3、rule.v4），重发为 rule.v2 前另存 `server.cjs.prev-1204b`，重发为 rule.v3 时直接覆盖（v2 仍可从 `prev-1204b` 恢复），重发为 rule.v4 前另存 `server.cjs.prev-1204c`；每次重发后健康检查均为 200，最后一次 40 秒恢复。数据库另有重判前的 `corpus-p1b-20261129-1207.db` 副本。
- 回滚：静态回 `20261129-1203`；后端回 `/opt/jianwei/dist/server.cjs.prev-1204`（rule.v1）、`server.cjs.prev-1204b`（rule.v2）或 `server.cjs.prev-1204c`（rule.v3）后 `sudo systemctl restart jianwei`；数据库回 `corpus-p1-20261129-1204.db`（新增列对旧代码无影响，可不回库）。

## 2026-11-29 · 12:05 · 3.2.3 审计 P0 接线：专题搜索、研究案同步、知识库恢复 · release `20261129-1203`（纯静态）
- 背景：模型架构审计（`docs/MODEL_ARCHITECTURE_AUDIT_2026-11-29.md`）列出的三处「有数据但没接上」问题，用户确认后开始 P0。不改页面结构、不重做视觉、不迁移数据。
- 新增 `src/data/topicDossiers.ts`：把「深度专题」里 7 个编辑母题（`dossier_*`）抽成共享种子 `TOPIC_DOSSIER_SEEDS`，并导出搜索用轻量索引 `TOPIC_SEARCH_ENTRIES`（id 与专题档案完全一致）。
- `src/components/topics/TopicsView.tsx`：改为引用共享种子，专题页自身行为不变。
- `src/App.tsx`：搜索弹窗的 `topics` 从空数组 `TOPIC_CLUSTERS` 换成 `TOPIC_SEARCH_ENTRIES`，全局搜索的「专题档案」现在能搜到 7 个专题，点击走原有 `onSelectTopic` 落到同一个档案；`TOPIC_CLUSTERS` 仍为空，只被新闻详情页作为相关专题来源（本次未动）。
- `src/types.ts`：`TopicCluster` 增加可选 `keywords` 字段，供搜索命中实体词（如「英伟达」「硫化锂」）。`src/components/SearchModal.tsx`：专题过滤同时匹配 keywords。
- `src/utils/researchCase.ts`：新增 `mergeResearchCasesFromServer`——登录后把服务器研究案并回本机，同 id 以 `updatedAt` 新者为准；新增删除墓碑 `jianwei:research-cases-deleted-v1`（90 天有效），本机删掉的案不会在下次恢复时复活；若服务器版本晚于删除（另一台设备重建）则照常恢复。`saveResearchCase` 会清掉同 id 墓碑。
- `src/hooks/useUserPrefsStore.ts`：研究案以 `researchCases` 字段随 `/api/preferences` 保存；登录后恢复时走上面的合并；监听研究案变更事件触发保存，跨标签页只认研究案相关的两个存储键，别的偏好变化不会顺带触发保存。补齐 `knowledgeItems` 的服务端恢复（此前只保存不恢复）。游客仍只存本机。
- `scripts/unit.test.ts`：新增三组用例——专题索引与档案同 id 且关键词可命中、App 不再传空 `TOPIC_CLUSTERS`；研究案合并（服务器新版本优先、新增案并入、坏数据丢弃、删除墓碑阻止复活、另一台设备重建可恢复）；账号同步结构断言（knowledgeItems 恢复、researchCases 进 payload、游客分支仍在）。单测 240/240。
- 验证：`tsc` 通过；单测 240/240；构建产物 `index-C2HCveUP.js`。线上 `20261129-1203`，健康检查 200，首页实际返回该 bundle。浏览器实测（390px）：搜索「英伟达」（只出现在专题关键词里）→「专题档案 (1)」「深度专题档案 (1)」并出现「全球 AI 算力军备竞赛与物理功耗硬阻尼」，点击后进入 `#/topics` 并展开该档案（截图确认标题、态势一句话、证伪条件、时间线），页面无横向溢出；另注入一条本机研究案后重载，搜索「磁材」仍显示「研究案 (1)」「本机研究案 (1)」，点击回到 `#/my_focus` 的研究空间，说明新增的同步监听没有影响本机研究案。
- 边界：研究案同步只在登录状态生效；服务器端按整个 payload 版本号保存（冲突时本次保存被跳过，沿用既有机制，没有逐字段合并）；知识库恢复采用「服务器为准」，与其他偏好字段一致，首次登录时若服务器已有旧列表会覆盖本机列表；专题搜索索引只带标题/副题/标签/关键词，不含实时挂载文章数，结果里不显示篇数。
- 发布过程：先发 `20261129-1156`，随后补了跨标签页存储事件过滤（避免无关偏好变化触发研究案保存），重发为 `20261129-1203` 并取代 1156；两版都可回滚。
- 回滚：上一版 `20261129-1145`（3.2.2）保留，可直接切回；`20261129-1156` 也保留。

## 2026-11-29 · 11:45 · 3.2.2 手机账户菜单收敛、研究案进全局搜索、滑动条修复 · release `20261129-1145`（纯静态）
- 背景：「继续」轮次的收尾。手机顶部账户菜单与底部「更多」重复列出搜索、按需新闻、结构分析、设置、管理端；本机研究案只能在「做判断」里找到，全局搜索搜不到。
- `src/components/Header.tsx`：手机账户菜单只保留账户信息（已登录用户名 / 访客提示）、认知透镜、登录或退出；删除与底部「更多」重复的晨间简报、搜索、按需新闻、结构分析、设置、管理端入口，并提示这些入口在底部「更多」。按钮说明改为「账户与认知透镜」。移除不再使用的 `onOpenAudioBriefing` 属性。
- `src/App.tsx`：不再向 Header 传 `onOpenAudioBriefing`；给搜索弹窗传入 `onOpenResearchSpace`，命中研究案后跳到 `#/my_focus` 并滚动到研究空间。
- 新增 `src/utils/researchSearch.ts`：研究案检索（标题、研究问题、实体、信源、为什么/还缺什么/下一步、证据标题与摘要、未知项、笔记），按得分与更新时间排序，空查询返回空。
- `src/components/SearchModal.tsx`：新增「研究案」分类页与结果区（进行中/已归档、证据数、命中理由、高亮），纳入键盘上下选择与回车打开、总数统计；六个分类按钮改为 `shrink-0 whitespace-nowrap`，手机端改为横向滚动，不再把文字压成竖排。
- `src/index.css`：补上一直被引用但未定义的 `.no-scrollbar`（隐藏横向滚动条），搜索分类栏不再露出灰色滚动条。
- `src/components/research/ResearchCasesPanel.tsx`：研究空间加 `id="research-space"` 与 `scroll-mt-20`，供搜索跳转定位。
- `scripts/unit.test.ts`：新增研究案检索用例（标题/问题/下一步/证据/笔记命中、排序、空查询）；新增结构断言（账户菜单不含重复入口、搜索含研究案页、分类按钮不压缩、研究空间锚点）；晨间简报断言改为在手机底部导航中检查。单测 237/237。
- 验证：`tsc` 通过；单测 237/237；构建产物 `index-BdZgmmX0.js`。线上 `20261129-1145`，健康检查 200，首页返回该 bundle。浏览器实测（390px）：账户菜单仅显示「账户 / 访客提示 / 认知透镜 / 登录注册 / 入口说明」，无横向溢出；注入一条本机研究案后，搜索「磁材」出现「研究案 (1)」，结果显示标题与「本机研究案 (1)」，点击后进入 `#/my_focus` 并出现「研究空间」与案名；分类栏横向滚动、文字不再竖排、无可见滚动条。
- 边界：研究案仍只保存在本机浏览器，未进入账号同步（审计报告 P0 项）；搜索「专题档案」仍为空，因为 App 传给搜索的是空 `TOPIC_CLUSTERS`（审计报告 P0 项）；中间发布 `20261129-1141`、`20261129-1144` 分别因分类栏挤压与滚动条问题被 `20261129-1145` 取代，均可回滚。
- 回滚：上一稳定版 `20261129-1136`（3.2.1）保留；本次中间版 `20261129-1141`、`20261129-1144` 也在。
- 另：新增 `docs/MODEL_ARCHITECTURE_AUDIT_2026-11-29.md`（模型驱动架构审计，只读审计与设计，不改业务代码、不迁移数据，不随静态包发布）。

## 2026-11-29 · 11:36 · 3.2.1 导航角标：变化看关注事件新进展，判断看近期到期 · release `20261129-1136`（纯静态）
- 背景：一级导航只有文字，用户不知道「看变化」里有没有待核对的新进展、「做判断」里有没有临近到期的契约，需要逐页点开找。
- 新增 `src/hooks/useNavigationBadges.ts`：`countPendingChanges` 与「看变化」关注事件区使用同一套 `followedEventHasUpdate` 和已核对/不相关记录；`countDueJudgments` 与「做判断」使用同一套 `predictionDueInfo`，只算逾期、今日到期、7 天内到期。全库所有变化不算待办，避免数字大而无效。
- `src/hooks/useLocalState.ts`：localStorage state 变更时广播 `jianwei:local-state-changed`；角标在用户核对变化后立即减少，不必刷新页面。原有跨标签页 `storage` 监听保留。
- `src/components/Header.tsx`：桌面导航在「看变化」「做判断」图标右上显示红色数字角标（超过 99 显示 99+），悬停说明具体含义；同时修正做判断页上「看变化」也被高亮的问题，现在只高亮当前一级页。
- `src/components/common/MobileTabBar.tsx`：手机底部导航显示同样的角标。
- `src/App.tsx`：接入 `useNavigationBadges`，把角标传给桌面导航和手机底部导航。
- `scripts/unit.test.ts`：新增角标用例——关注事件新增一篇报道计 1，核对或标记不相关后计 0；判断只算逾期/今日/7 天内，未来、已结算和无效日期不计。另补 Header 结构与高亮修正断言。单测 235/235。
- 验证：`tsc` 通过；单测 235/235；构建产物 `index-DuOUnB8c.js`。线上 `20261129-1136`，健康检查 200。浏览器实测：注入 2 条近期到期、1 条远期判断契约后，390px 手机底部「判断」图标出现红色 2，1280px 桌面「03 做判断」出现红色 2；页面无横向溢出，未到期的远期契约不计入。
- 边界：角标只统计关注事件的新进展，不含关注对象（watchlist）匹配到的全部变化，因此可能小于「看变化」页里的全部条目；日期按本地自然日计算，页面长时间不刷新跨过午夜时到期角标不会自动跳变；角标数字不上传服务器。
- 回滚：上一版静态 `20261129-1132` 保留可回滚；再上一版 `20261129-1124` 也在。

## 2026-11-29 · 11:32 · 3.2.0 手机底部导航、子页写入网址、回访接着研究 · release `20261129-1132`（纯静态）
- 背景（用户 2026-11-29 11:16「继续」后的 P0 清单）：手机端一级入口在顶部，单手难触达；做判断 / 结构分析的子页刷新后回到默认屏；回访时找不到上次保存的研究案；语料未载入时页面把「正在加载」显示成「没有数据」。
- 新增 `src/components/common/MobileTabBar.tsx`：手机端固定底部导航「情报 / 变化 / 判断 / 更多」，更多用底部抽屉收纳结构分析、事件库、深度专题、地区情报、研究方法、按需新闻、晨间简报、搜索、设置与管理端；`z-[45]`，低于弹窗，弹窗打开时不会盖住确认按钮。
- `src/components/Header.tsx`：顶部一级导航只在 `sm` 以上显示，手机端避免与底部导航重复；桌面端导航不变。
- `src/hooks/useAppRouter.ts`：`parseLocationHash` 增加 `section`，支持 `#/my_focus/contracts`、`#/intelligence/sources`；`goTab` 可带子页，默认子页（overview / signals）不写进网址；浏览器前进后退会同步子页。
- `src/App.tsx`：做判断 / 结构分析子页改由网址驱动，程序内跳转（看变化、首页大屏、案卷）统一写回 URL；接入底部导航与「继续研究」入口。
- 新增 `src/components/research/ResumeResearchStrip.tsx`：首页在今日焦点上方显示最近更新的进行中研究案，含研究问题、证据数、信源数、更新时间，可打开关联事件或进入研究空间；没有研究案时不占位置。
- `src/components/home/HomeView.tsx`：新增 `corpusReady`、`isGuest`、`onOpenResearchSpace`；语料未载入时显示「正在载入今日语料…」而不是直接说没有数据；访客只补一条「研究案、判断草稿和信号反馈只保存在当前浏览器」，登录与限额提示仍由全局访客条负责，不重复。
- `scripts/unit.test.ts`：哈希路由用例补 `section` 解析与 `#/my_focus/contracts`、`#/intelligence/sources` 生成；App 结构断言更新为 `onSectionChange={(section) => setTabSection(section)}`，并检查底部导航与继续研究入口。
- 验证：`tsc` 通过；单测 234/234；构建产物 `index-ColzcXdV.js`。线上 `20261129-1132`，健康检查 200，首页实际返回该 bundle。浏览器实测：390px 手机视口 `clientWidth=scrollWidth=390` 无横向溢出，底部导航显示、顶部一级导航隐藏；1280px 桌面视口底部导航隐藏、顶部导航显示；直接打开 `#/my_focus/contracts` 后网址保持且渲染「人机前瞻预测契约与验证档案」，浏览器后退回到 `#/home`；注入一条本机研究案后，首页实际出现「继续上次研究 / 接着研究」，点击「接着研究」进入 `#/my_focus` 并出现「研究空间」与案名。
- 边界：底部导航只在手机显示，不改桌面布局；「更多」抽屉与顶部账户菜单仍有部分重复入口，后续可合并；研究案仍只存在本机浏览器，不跨设备；子页网址覆盖做判断与结构分析，其他页面内部状态（如专题选中项）尚未全部写入 URL；游客仍限 4 篇，本轮只改提示口径，不放宽权限。
- 回滚：上一版静态 `20261129-1130` 保留；再上一版 `20261129-1124` 也在。

## 2026-11-29 · 11:50 · 3.1.2 今日变化在手机端也默认展开 · release `20261129-1150`（纯静态）
- 背景：今日变化已提到首屏第一位，但原逻辑在手机端默认折叠，移动端第一屏只能看到「今日焦点 · N 条」的收起条，与「变化优先」不一致。
- `src/components/home/DailyFocusSection.tsx`：`focusOpen` 初始值改为 `true`，手机端默认展开，仍可手动收起。
- 验证：`tsc` 通过；单测 234/234；构建产物 `index-DNQmdip4.js`。
- 发布：静态 `20261129-1150`，上版 `20261129-1140` 保留可回滚。

## 2026-11-29 · 11:40 · 3.1.1 首条变化卡补上「关键证据」与证据链入口 · release `20261129-1140`（纯静态）
- 背景：3.1.0 验收时对照用户要求，首条变化卡已有可信度、待核验和下一步，但没有把「关键证据」直接铺在卡上，需要点事件档案才能看到。
- `src/components/home/DailyFocusSection.tsx`：新增「关键证据」块，按发布时间倒序列出事件内最近 2 篇报道（来源 + 时间 + 可点开原文），并给出「看完整证据链 →」；同时把待核验项再列一次，避免只藏在徽章里。
- 验证：`tsc` 通过；单测 234/234；构建产物 `index-tgaym5ia.js`。
- 发布：静态 `20261129-1140`，上版 `20261129-1125` 保留可回滚。

## 2026-11-29 · 11:25 · 3.1.0 情报中心改为「变化优先」并可一键进入研究空间 · release `20261129-1125`（纯静态）
- 需求（用户 2026-11-29 10:52 的长评估）：情报中心要以问题为核心——先回答「今天有什么值得研究的变化」，信号能带完整上下文进入持续研究，而不是数据看板。按约定先审计、再增量修改，不重写、不删原有模块。
- `src/components/home/HomeView.tsx`：把 `DailyFocusSection`（今日值得关注）从第四屏提到首屏第一位，世界态势、全景、关注进展、数据与结构全部保留在后；「全部 · N」加口径说明「已载入 N 条（单次最多 500，不自动翻页），不是全库」。
- `src/components/home/DailyFocusSection.tsx`：首条变化卡新增「开始研究」；其余条目新增「研究」；新增「暂不关注」并记入本机信号反馈；新增信号反馈条（有价值/不相关/重复/证据不足/误判关联）。
- 新增 `src/utils/researchCase.ts`：研究案（问题、事件 id、文章 id、信源、按发布时间的范围、最多 12 条证据、为什么出现/还缺什么/下一步、未知项、研究记录），本机 localStorage 保存；`buildBundleResearchDraft` 与 `buildPairResearchDraft` 只取真实字段，共现草稿明确写「加权共现，不是因果」。
- 新增 `src/components/research/ResearchCaseModal.tsx`：确认研究问题后保存，展示事件/文章/信源/时间范围和证据；「去研究空间继续」。
- 新增 `src/components/research/ResearchCasesPanel.tsx`：做判断页顶部的研究空间，可打开事件档案、查看证据、记笔记、复制问题、归档/恢复/删除、去写判断。
- 新增 `src/utils/signalFeedback.ts` + `src/components/common/SignalFeedbackBar.tsx`：信号反馈只保存在本机，再点一次撤回，文案如实说明不冒充模型训练。
- `src/components/intelligence/CrossEventNexusPanel.tsx`：标题「多事件跨篇因果交叉对比」改为「跨主题共现与关联候选」；新增「为什么出现 / 还缺什么 / 下一步」三栏和「开始研究这对候选」。
- `src/components/intelligence/IntelligenceHubView.tsx`：明确 7/14/30 只控制「找信号」「看地区」，「查来源」固定全库；到达热力固定 24h 口径、密度固定近 30 天；单次最多载入 500 篇与全库快照的区别写进页面。
- `src/components/intelligence/SentimentHeatmap24h.tsx`、`IntelligenceDensityCurve.tsx`：「内容到达热力」改为「发布时段热力（按发布时间）」，「情报密度」改为「发布密度曲线」，正文明确不是采集/入库时间，样本范围不随切窗变化。
- `src/App.tsx`：接入研究案弹窗与首页、结构分析两个入口。
- `src/components/focus/MyFocusView.tsx`：接入研究空间面板。
- `scripts/unit.test.ts`：新增 3 个 researchCase 用例（事件上下文、共现不冒充因果、坏数据丢弃），单测 234/234。
- 验证：`tsc` 通过；单测 234/234；SSR 结构检查确认「开始研究 / 暂不关注 / 为什么出现 / 保存并开始研究」均渲染。线上 `index-cuopfAdP.js`、`IntelligenceHubView-GQYt8CZ7.js`、`MyFocusView-CQeEwAHI.js` 生效，健康检查 200；线上 chunk 实际包含「跨主题共现与关联候选 / 开始研究这对候选 / 研究空间 / 去写判断 / 切窗（7/14/30 日）只影响本页 / 不是采集时间」。`/api/corpus` 实测 `meta.corpusSize=15296`，确认「全库」与单次加载不是同一个数。
- 边界：研究案存在本机浏览器，不上传服务器、不参与多设备同步；反馈暂未回流服务端排序，只供本人回看；首页资讯流仍是单次 500 条窗口；采集时间 `first_ingested_at` 仍未进语料 payload，因此所有时间口径统一标注为发布时间。游客态首页无真实语料，浏览器端到端点击未能在游客会话中完成，「开始研究」的交互以 SSR 渲染与单测为准，登录态还需人工点一次确认。
- 发布：静态 `20261129-1125`，上版 `20261129-1100` 保留可回滚。

## 2026-11-29 · 11:00 · 3.0.38 修正研究日志的过度表述：对不上语料的判断单独计数 · release `20261129-1100`（纯静态）
- 背景（用户 2026-11-29 10:43 问逻辑是否合理）：核对发现，判断对应事件已滑出当前加载语料窗口时，研究日志会显示「还没有收到新报道」，把「无法判断」说成了「没有证据」，属于过度表述。
- `src/utils/researchJournal.ts`：`JournalInputs` 新增 `unmatchedContracts`——按 eventId 或 articleId 都对不上当前 bundles 的判断数。
- `src/components/focus/ResearchJournalPanel.tsx`：空态文案改为「当前加载的语料里，还没有……」；后续证据块底部新增提示「另有 N 条判断对应的事件不在当前加载的语料窗口里，无法判断有没有新证据，未计入统计」。
- `scripts/unit.test.ts`：研究输入用例加入一条对不上语料的事件，校验单独计数。单测 231/231（原用例扩充）。
- 验证：`tsc` 通过；单测 231/231。线上 `index-DWphFxg0.js`、`MyFocusView-CZFBOg9c.js` 生效、健康 200。
- 边界：这只改善表述与计数，不扩大语料；对不上的判断仍需要用户打开事件档案或等待语料补齐。
- 发布：静态 `20261129-1100`，上版 `20261129-1045` 保留可回滚。

## 2026-11-29 · 10:45 · 3.0.37 做判断恢复一级入口；新增面板字号整体调大 · release `20261129-1045`（纯静态）
- 需求（用户 2026-11-29 10:36）：做判断入口找不到；界面文字太小，需要美化。
- `src/components/Header.tsx`：一级导航恢复「做判断」（步骤 03，盾牌图标），指向既有 MyFocusView 判断工作台；看变化案卷里的「进入做判断」保留。
- 字号统一调大（只改字号类，不动布局结构）：`TodayPanorama`、`EventEvidenceTimeline`、`JudgmentChecklist`、`EventRelationMap`、`ResearchJournalPanel`、`WorldSituationBoard`、`FocusProgressSection`、`FollowCaseFile`、`ChangeBriefView`、`HomeView`——9px→10.5px、10px→12px、11px→12.5px、12px→13px；正文与说明文字不再低于 10.5px。
- `EventRelationMap`：SVG 字号同步调大（类型 9、节点 11.5、详情 8.5、中心标题 12.5），节点框加宽到 150，避免文字截断。
- 验证：`tsc` 通过；单测 231/231。线上 `index-C42h6x2X.js`、`MyFocusView-mxRyHIsI.js` 生效、健康 200。
- 边界：只调这十处最近改动的界面；其他历史页面字号未动，若某页仍嫌小可单独指出。导航恢复后移动端仍是三个一级项，宽度足够。
- 发布：静态 `20261129-1045`，上版 `20261129-1105` 保留可回滚。

## 2026-11-29 · 11:05 · 3.0.36 首页三件事标出「与你关注的关系」 · release `20261129-1105`（纯静态）
- 需求（用户 2026-11-29 09:12）：首页要能分清今天的热点里哪些与自己有关。
- `src/components/home/WorldSituationBoard.tsx`：新增可选 `followedEventIds`；头条卡地点行尾标出关系——已关注事件显示「你已关注」（天蓝），未关注但与关注词/兴趣相关显示「与关注词相关」（琥珀），无关不加标。
- `src/components/home/HomeView.tsx`：把已有的 `followedEventIds` 传进大屏。
- `scripts/unit.test.ts`：首页结构用例补断言（`followedEventIds`、「你已关注」、「与关注词相关」）。单测仍 231/231（原用例内扩充）。
- 验证：`tsc` 通过；单测 231/231。线上 `index-RbSSH25E.js` 生效、健康 200。
- 边界：只标两种正向关系；未加「无关」标以免三张卡都挂否定词；关注词相关性沿用既有兴趣匹配（标签/分类包含判断）。
- 发布：静态 `20261129-1105`，上版 `20261129-1050` 保留可回滚。

## 2026-11-29 · 10:50 · 3.0.35 待研究问题一键建关注词：从问题到跟踪闭环 · release `20261129-1050`（纯静态）
- 需求（用户 2026-11-29 09:12）：认知成长要能带着问题继续研究；上一版问题只能复制，还要手动去建关注词。
- `src/utils/researchJournal.ts`：`ResearchJournal` 新增 `questionHints`（与 `questions` 一一对应），能对上预测契约的问题附 `keyword`——由签约文章标题的显著词（复用 `significantTerms`）取最长两个、空格连接，与监控雷达「短语 + 具体词」匹配口径一致；`keywordFor` 不造词，词全部来自标题原文。
- `src/components/focus/ResearchJournalPanel.tsx`：每条问题在有建议词时显示「建关注词」按钮，点击把建议词带到新建监控词弹窗；复制按钮保留。
- `src/components/AddRadarModal.tsx`：新增可选 `initialKeyword`，打开时预填输入框（仍可改词和级别后再提交）。
- `src/components/focus/MyFocusView.tsx`、`src/App.tsx`：新增 `onTrackKeyword` 透传；App 记录待预填词并打开雷达弹窗，关闭时清空。
- `scripts/unit.test.ts`：研究输入用例补断言——问题与建议一一对应、顺序一致、建议词能对上判断、每个词都是标题原文的子串。单测仍 231/231（在原用例内扩充）。
- 验证：`tsc` 通过；单测 231/231；服务端渲染核对：「还有 3 天到期」的问题旁出现「建关注词」。线上 `index-Dpam4aOj.js` 生效、健康 200。
- 边界：只给能对上判断的问题建议关注词；建议词是标题显著词的拼合，可能偏宽或偏窄，用户可在弹窗里改；不含 AI 改写。
- 发布：静态 `20261129-1050`，上版 `20261129-1035` 保留可回滚。

## 2026-11-29 · 10:35 · 3.0.34 研究日志接上输入侧：关注了什么、判断签下后又来了什么证据 · release `20261129-1035`（纯静态）
- 需求（用户 2026-11-29 09:12）：认知成长的输入是用户关注、研究过程、历史判断、后续证据；上一版只接了判断记录。
- `src/utils/researchJournal.ts`：
  - 新增 `buildFollowUpEvidence(contracts, bundles)`——按 `eventId`（其次 `articleId`）把判断对到事件，只统计发布时间晚于签约时间的报道；给出新增篇数、最新时间与标题、事件现有证据条数；对不上事件就跳过。
  - 新增 `buildJournalInputs({contracts, followedEvents, followedTags, bundles})`——关注事件数、本周更新数（按 `lastChangedAt` 滚动 7 天）、关注词数、挂在关注事件上的判断数、签约后新报道总数与涉及判断数。
  - `buildResearchJournal` 增加可选 `followUps`：待结算判断签约后 ≥2 篇新报道时，优先生成「哪一篇最可能改变你的判断」的研究问题。
- `src/components/focus/ResearchJournalPanel.tsx`：顶部新增「输入」条；网格下方新增「后续证据 · 签下判断后的新报道」块，逐条给 +篇数、最新日期与标题、证据条数，可点「看事件」；无后续证据时如实说明。
- `src/components/focus/MyFocusView.tsx`：事件聚合改为一处 memo（`focusBundles`），早预警与研究日志共用；计算 `journalInputs` 并传入面板，事件跳转复用 `onOpenFollowedEvent`。
- `scripts/unit.test.ts`：新增 1 项单测——签约时间先后决定新报道计入（2 篇 / 1 篇）、20 天前的关注更新不算本周、无事件不算后续证据、≥2 篇才生成研究问题。单测 230→231。
- 验证：`tsc` 通过；单测 231/231；服务端渲染核对：输入条「关注 1 事件（本周更新 1）· 1 个关注词 · 挂在关注事件上的判断 2 条 · 签约后新报道 2 篇」，后续证据两条各 +1 并显示最新标题。线上 `index-BlO4ZFKH.js` 与 `MyFocusView-DUD0BigZ.js` 生效、健康 200。
- 边界：后续证据只来自站内语料；报道发布时间与签约时间比较，口径偏差会有；只认能对上事件或文章的判断，对不上不猜。
- 发布：静态 `20261129-1035`，上版 `20261129-1020` 保留可回滚。

## 2026-11-29 · 10:20 · 3.0.33 案卷补事件关联图：机制 / 地点 / 影响 / 来源 / 词面相关事件 · release `20261129-1020`（纯静态）
- 需求（用户 2026-11-29 09:12）：看关注事件进展时要看这个事件涉及到的各个领域、要有全局观点；涉及到各方面的用关联图展示。
- 新增 `src/utils/eventRelations.ts`：`buildEventRelations(bundle, history)` 生成以事件为中心的关系节点——涉及机制（复用关系标签词典，最多 3 个）、地点（`locatePlace` 按词典定位，最多 1 个）、影响范围（文章 `impactScope`，最多 2 个）、报道来源（最多 2 个）、词面重合的过去事件（复用 `relatedPriorEvents`，1–30 天，最多 2 个，带对方事件 id）；去重；只连站内确有的字段，不推断因果。
- 新增 `src/components/workflow/EventRelationMap.tsx`：SVG 放射图，中心是当前事件，四周按类型分色排布节点并列出图例；相关事件节点可点击，直接进入对方事件档案；卡头写明「只连站内确有的字段……不代表因果」。
- `src/components/workflow/FollowCaseFile.tsx`：在证据与时间线之后插入关联图；新增可选属性 `history`（全库事件）与 `onOpenRelatedEvent`。
- `src/components/workflow/ChangeBriefView.tsx`：两处案卷调用透传 `history={bundles}` 与事件档案跳转。
- `docs/ia-feature-map.zh.md`：看变化与关注链路补上事件关联图。
- `scripts/unit.test.ts`：新增 1 项单测——机制「监管」、地点「中国」、影响「影响：全国」、两家不同来源、只有词面重合事件 e2 连线且带 eventId、无历史时不自造关联。单测 229→230。
- 验证：`tsc` 通过；单测 230/230；服务端渲染核对：1 个机制、1 个地点、1 个影响、2 个来源、1 个相关事件（共同词「新能源」），HTML 4.4 KB。构建主包 448 KB（gzip 158 KB）。线上 `index-k3jca_v7.js` 生效、健康 200。
- 边界：机制来自关系标签词典、地点来自地点词典、相关事件只按词面重合（1–30 天）判定，都可能漏或误配；图和「因果」无关，只回答「这个事件牵到哪些已登记的面」。
- 发布：静态 `20261129-1020`，上版 `20261129-1010` 保留可回滚。

## 2026-11-29 · 10:10 · 3.0.32 研究日志加本周复盘条与问题复制 · release `20261129-1010`（纯静态）
- 需求（用户 2026-11-29 09:47 继续）：把研究日志按周收口，待研究问题要能带走。
- `src/utils/researchJournal.ts`：新增 `buildWeeklyReview(contracts, nowMs)`——最近 7 天内新写的判断数、结算数（命中/未命中）、7 天内到期的待结算数、本周命中率；超窗契约不计入。
- `src/components/focus/ResearchJournalPanel.tsx`：顶部新增「本周复盘」一行（日期区间 · 新写判断 · 结算（命中/未命中）· 7 天内到期 · 本周命中率）；每条待研究问题后加「复制」按钮，一键带到笔记或下一次研究。
- `scripts/unit.test.ts`：新增 1 项单测——3 条本周记录参与统计（新写 3、结算 1 命中、到期 1、命中率 100%），30 天前的旧记录不计入。单测 228→229。
- 验证：`tsc` 通过；单测 229/229。构建主包 448 KB（gzip 158 KB）。线上 `index-hLLLS5rI.js` 生效、健康 200。
- 边界：本周按滚动 7 天算，不按自然周；到期数只统计 API 已给出 daysUntilDue 的契约。
- 发布：静态 `20261129-1010`，上版 `20261129-1000` 保留可回滚。

## 2026-11-29 · 10:00 · 3.0.31 认知成长闭环：研究日志把判断记录、变化、与结果差异、待研究问题串到一起 · release `20261129-1000`（纯静态）
- 需求（用户 2026-11-29 09:12）：认知成长输入关注、研究过程、历史判断、后续证据，输出判断记录、判断变化、与实际结果差异、认知偏差、待继续研究的问题；目标是帮用户建立自己的分析框架，不依赖 AI 给答案。
- 新增 `src/utils/researchJournal.ts`：`buildResearchJournal(contracts)` 汇总——① 判断记录（总数 / 待结算 / 已结算 / 有复评或异议）；② 与实际差异（命中率、命中与未命中数、平均信度、平均 Brier、信度减命中率）；③ 判断变化（结算与复核记录按时间倒序）；④ 待研究问题（未命中、7 天内到期或已逾期、缺可证伪指标、结算有异议四类真实缺口生成，最多 5 条）。
- 新增 `src/components/focus/ResearchJournalPanel.tsx`：深色研究日志卡，四格分别呈现判断记录、与实际结果差异、判断变化、待研究问题，底部偏差线索条把信度与命中率的差可视化；文案明确「只汇总你自己的判断记录，不评分、不排名」「样本少时只看方向」。
- `src/components/focus/MyFocusView.tsx`：研究日志放在赛季天梯、偏差雷达、预测校准三块之前，作为总览；三块原有面板保留不动（整合不删除）。
- `scripts/unit.test.ts`：新增 1 项单测——1 命中 1 未命中 1 待到期契约，校验 50% 命中率、均信度 80%、Brier 0.80、三类待研究问题生成。单测 227→228。
- 验证：`tsc` 通过；单测 228/228；服务端渲染核对：3 条判断、50%（1/2）、均信度 80%、信度－命中 +30pt、判断变化两条、三类问题均正确。构建主包 448 KB（gzip 158 KB）。线上 `index-DTGm7qL2.js` 生效、健康 200。
- 边界：命中率与 Brier 只基于用户自己的契约，样本少时波动大；「偏自信」是信度与命中率的刻度差，不是人格判断；系统不自动填写结果、不改契约状态。
- 发布：静态 `20261129-1000`，上版 `20261129-0950` 保留可回滚。

## 2026-11-29 · 09:50 · 3.0.30 判断六项检查清单接入案卷，并给出事件档案关联图入口 · release `20261129-0950`（纯静态）
- 需求（用户 2026-11-29 09:12）：判断要先多维分析——事实与证据对应、正面和反面证据、来源独立性、因果假设、竞争性解释、置信程度；涉及各方面用关联图展示；已有好功能整合不删。
- 新增 `src/utils/judgmentChecklist.ts`：`judgmentChecklist(bundle)` 把六项拆成可检查状态（已做 / 部分 / 缺）——① 挂了证据的主张占比；② supports 与 contradicts（含 verdict=contested）计数；③ sourceCount 与 independentSourceCount；④ 含因果表达（因为/导致/推动/一旦…）的主张及其是否挂证据；⑤ 相反说法与争议主张；⑥ 证据分级 A–D 映射。每项附「下一步」提示；`checklistSummary` 汇总。只查步骤做没做，不评价结论对错。
- 新增 `src/components/workflow/JudgmentChecklist.tsx`：两列紧凑清单，逐项显示状态徽章、事实性 detail、缺项下一步；明确写「缺的项就是下一步要研究的问题」。
- `src/components/workflow/FollowCaseFile.tsx`：清单插入「③ 凭什么下注」顶部，原有主张卡与证伪条件不动；新增可选 `onOpenEvent`，在清单下方给出「看关联与影响（事件档案）」入口，指向既有的蝴蝶效应关联图与完整证据画布（整合而非新建关联图）。
- `src/components/workflow/ChangeBriefView.tsx`：两处案卷调用透传事件档案入口。
- `scripts/unit.test.ts`：新增 1 项单测——六项在有证据时全为已做、空事件时全为缺。单测 226→227。
- 验证：`tsc` 通过；单测 227/227；服务端渲染核对：2/2 主张有证据、支持 1 相反 2、3 源其中 2 独立、1 条因果判断、1 条相反说法、分级 A → 六项全「已做」。构建主包 448 KB（gzip 158 KB）。线上 `index-skV17Q6m.js` 生效、健康 200。
- 边界：清单只检查研究步骤是否发生，不判断结论真假；因果表达是词面识别，不代表因果成立；置信度沿用证据分级，不是概率。
- 发布：静态 `20261129-0950`，上版 `20261129-0940` 保留可回滚。

## 2026-11-29 · 09:40 · 3.0.29 看变化补「证据与时间线」：首次披露 / 多源确认 / 逐字核对 / 相反说法逐条可追 · release `20261129-0940`（纯静态）
- 需求（用户 2026-11-29 09:12）：第二个菜单看关注事情的进展，用时间线呈现；展示原始来源、事实依据、首次发生、披露、确认、修正的完整过程。
- 新增 `src/utils/eventTimeline.ts`：`buildEvidenceTimeline(bundle)` 按报道发布时间排出每个来源的节点，并标出四个关键阶段——首次披露、多源确认（出现第二家独立来源，只标一次）、逐字核对（该篇有 quote_verified 引文）、出现相反说法（该篇有 contradicts 证据，或事件级矛盾挂到最后一条）；同源跟进保持「跟进报道」，不冒充确认。时间缺失时用事件首次入库时间兜底并标「时间未知」。阶段优先级：相反说法 > 多源确认 > 逐字核对 > 首次披露 > 跟进。
- 新增 `src/components/workflow/EventEvidenceTimeline.tsx`：紧凑纵向时间线——每节点给时间、阶段徽章（带口径提示）、来源名、原文链接、标题、证据条数（逐字已核 / 相反说法），可展开看引文原文与核验状态（逐字已核 / 待核验 / 转述 / 未核验）；顶部汇总「起于 · N 篇 · M 条证据 · X 条逐字已核 · Y 步相反说法」，底部写明时间口径。
- `src/components/workflow/FollowCaseFile.tsx`：在案卷摘要与「① 我们知道什么」之间插入这条时间线，跟着关注事件与关注词的事变一起出现；原有事实台账、按天变化、判断区不动。
- `scripts/unit.test.ts`：新增 1 项单测——首次披露、同源跟进、第二源多源确认、相反说法修正与逐字计数。单测 225→226。
- 验证：`tsc` 通过；单测 226/226；服务端渲染真实组件核对：3 篇报道渲染为「首次披露 → 逐字核对 → 出现相反说法」，引文与核验状态正确，时间缺失兜底逻辑有测试覆盖。构建主包 448 KB（gzip 158 KB）。
- 边界：「多源确认」只代表第二家独立来源，「逐字核对」只代表引文与原文一致，都不代表官方确认或事实为真；时间取报道发布时间，常有偏差；只覆盖站内语料。
- 发布：静态 `20261129-0940`，上版 `20261129-0925` 保留可回滚。

## 2026-11-29 · 09:25 · 3.0.28 首页补「今日全景」：领域 / 关键词 / 影响范围 / 前五件事 / 与过去 30 天的关联 · release `20261129-0925`（纯静态）
- 需求（用户 2026-11-29 09:12）：全面了解今天世界上哪些地方、哪些领域在发生什么，热点前三、关键词、与之前事件的关联、影响到了什么，再来 top 5 新闻；关注进展要用时间线与证据链呈现；判断要有事实-证据对应、正反证据、来源独立性、因果假设、竞争性解释、置信度；最后是认知成长闭环。明确要求：已有做得好的功能整合起来，不要删除。
- 新增 `src/utils/todayPanorama.ts`（纯函数）：`topKeywords`（编辑标签优先，不足时用标题里跨事件重复出现的词补齐）、`significantTerms`（2–4 字片段，去通用词与被长词包含的碎片）、`domainDistribution`（规范分类按事件计数）、`relationDistribution`（政策/监管/供应链/地缘/财报/公司事件）、`impactDistribution`（全球/区域/特定行业/本地）、`topEvents`（独立来源×3 + 报道量 + 今日变化）、`relatedPriorEvents`（过去 1–30 天，共同词 ≥3 或 ≥2 个长度 ≥3 的词才算关联）。
- 新增 `src/components/home/TodayPanorama.tsx`：首页大屏下方的「今日全景」卡——左栏领域与影响（分类、涉及机制、影响范围），中栏今日关键词（带出现事件数），右栏前五件事（地点、来源数、日期、证据角标，可进事件档案），底部「与过去 30 天的关联」逐条给出前序事件与共同词，均可点击。卡头明确写：词频是提示不是选题，关联只代表词面重合不代表因果。
- `src/components/home/HomeView.tsx`：大屏与「我关注的事情」之间插入今日全景，复用同一份 `situationEvents` 与 `allEventBundles`，不新增聚类与请求。
- `scripts/unit.test.ts`：新增 1 项单测，校验标签优先的关键词、领域计数、跨事件关联命中与不误报（无共同词的事件不关联）。单测 224→225。
- 验证：`tsc` 通过；单测 225/225。本地真实数据核对：领域（科技 2 / IT 1 / AI 1）、机制（财报、公司事件）、影响范围（特定行业）、关键词（gta、玩家）、前五件事与证据角标均正常。构建主包 436→448 KB（gzip 154→158 KB）。
- 边界：关键词与关联都是启发式；只有标签与词面，不做语义向量；前五件事是规则排序，不是编辑选题。
- 发布：静态 `20261129-0925`，上版 `20261129-0910` 保留可回滚。

## 2026-11-29 · 09:10 · 3.0.27 大屏先讲「世界发生了什么」：今日三件事取代数据仪表四格 · release `20261129-0910`（纯静态）
- 需求（用户 2026-11-29 08:58）：这部分到底应该呈现什么信息。判断：原四格（整体情况 / 最值得关注 / 风险与缺口 / 我在关注）大半在讲「数据有多可信」，是仪表盘不是情报；情报中心第一屏应先回答「今天发生了什么、为什么值得看、接下来盯什么」。
- `src/components/home/WorldSituationBoard.tsx`：
  - 删除四格仪表，新增「今天最该知道的 3 件事」：按独立来源 ×3、文章数、今日状态变化 +2、兴趣相关 +2、有相反说法 +1、所在地区偏离基线 +2 打分排序，并优先覆盖不同地点；每张卡给标题、一句「为什么值得看」（多源印证 / 相反说法 / 单一来源先当线索 / 今日活跃度为基线倍数 / 今天有新进展）、证据分级小角标、地点与时间，点击进事件档案。新增纯函数 `headlineWhy`。
  - 体量、活跃度、相反说法、单源、待补正文、关注事件改为三件事下方的一行状态条，来源健康入口保留；删除重复的窗口标签，标题徽章改「近 24 小时 · 滚动窗口」。
  - 副标题改为「先看今天最该知道的事，再看地图分布」。
- `scripts/unit.test.ts`：大屏断言改为校验「今天最该知道」出现在地图之前、存在 `headlineWhy`、状态条含关注事件数、旧的「最值得关注」不再出现。
- `docs/ia-feature-map.zh.md`：首页大屏第 1 层描述同步改为三件事 + 状态条。
- 验证：`tsc` 通过；单测 224/224。本地真实数据截屏核对：三张头条卡（GTA6 道德机制、欧盟插混排放延期、冯骥谈 AI）正常渲染，状态条与地图下移合理。构建主包 437→436 KB（gzip 154 KB）。线上静态 `index-E7DjWMr7.js` 与本地一致；健康 200。
- 边界：三件事的排序是规则分不是编辑判断，仍不外呼因果与预测；证据分级只作角标。
- 发布：静态 `20261129-0910`，上版 `20261129-0855` 保留可回滚。

## 2026-11-29 · 08:55 · 3.0.26 态势大屏加科学口径：基线偏离、证据分级、图层切换、边界说明 · release `20261129-0855`（纯静态）
- 需求（用户 2026-11-29 08:45）：今日世界态势怎么做得更有科学价值和更专业的呈现方式。
- 新增 `src/utils/evidenceGrade.ts`：① `eventEvidenceGrade` 按站内可核对字段把事件分为 A（多源+逐字引文）/ B（多源）/ C（单源+逐字引文）/ D（单源仅线索），出现相反说法单独标 contested，不降级也不当作已证实；② `deviationStats` 用「今日 vs 前 6 日日均」的倍数与泊松近似 σ 表达偏离，基线为 0 时标「新出现」而不编造倍数；③ 颜色与均分辅助函数。
- `src/components/home/WorldSituationBoard.tsx`：
  - 新增 `baselineEvents` 入参，用同一套事件聚类与地点词典算「前 6 日每地日均」，基线只在近 24 小时窗口生效，切近 3 日 / 全库时偏离图层禁用并说明原因。
  - 地图新增三个图层：**体量**（原有：大小=事件数、颜色=领域）、**偏离基线**（颜色 = ≥2× 显著高 / 1.3–2× 偏高 / 0.7–1.3× 接近 / <0.7× 偏低）、**证据层级**（颜色 = 该地事件平均证据分级），图例随图层切换。
  - 「整体情况」格新增活跃度行：倍数 + σ + 定性标签；地点面板显示「今日 N 件 · 前 6 日均 M 件」与偏离，以及该地的证据结构（A×n…）与均分 /4；事件卡片加「证 A/B/C/D」徽章；初步分析的「证据成色」追加证据分级。
  - 页脚改为可展开的「口径与边界」：事件合并规则、地点启发式、基线口径与 σ 含义、四级证据定义、图层说明，并常显多源占比、未定位率、单源占比、地点词典规模。
- `src/components/home/HomeView.tsx`：把全库事件聚类 `allEventBundles` 传给大屏作为基线数据，不新增一次聚类。
- `scripts/unit.test.ts`：新增 2 项单测——基线偏离（接近 / 显著高 / 偏低 / 新出现，σ 为 null）与证据分级（A/B/C/D 与相反说法标注）。
- 验证：`tsc` 通过；单测 224/224。本地截屏核对三个图层切换、图例、地点面板偏离与证据结构、页脚口径展开均正常。构建主包 429→437 KB（gzip 152→154 KB）。线上静态 `index-Bz7qxZqJ.js` 与本地一致；健康 200。
- 边界：基线是「同样口径的历史计数」，不控制媒体发稿节奏、不构成因果；σ 是泊松近似，日均很小时只作提示；证据分级是阅读辅助，不是真伪裁决。
- 发布：静态 `20261129-0855`，上版 `20261129-0905` 保留可回滚。

## 2026-11-29 · 08:40 · 3.0.25 首页即情报中心：整体态势 → 世界发生什么 → 我关注的进展 → 图表 → 详情 · release `20261129-0905`（纯静态）
- 需求（用户 2026-11-29 08:30）：把情报中心的功能放在首页，先了解整体情况、世界上今天发生了什么、我关注的事情进展，再选感兴趣的点击看详情。用户随后明确：不是把情报中心降级成深入页，而是把它的内容用图表或大屏铺在同一页，同时包含关注的事件进展。
- `src/components/home/WorldSituationBoard.tsx`：大屏顶部新增四格「整体情况」——① 事件数/焦点地点/地点·信源·多源数，② 最值得关注（独立来源最多的多源事件，点击直达事件档案）+ 结构信号入口，③ 风险与缺口（相反说法数、单一来源数、待补正文数）+ 来源健康入口，④ 我在关注（关注事件数、与兴趣相关数、「看我的关注进展」锚点）。原来只有事件数/地点/信源的总数徽章，现在先给判断，再给地图。
- 新增 `src/components/home/FocusProgressSection.tsx`：「我关注的事情」——关注事件按「今天有无新报道」排序，显示今天 N 篇新报道 / 今天无新进展、来源数与最新时间，点击进事件档案；右侧列关注的标签今日命中数、监控词今日命中、我的领域今日相关条数与示例标题；没有关注时给出引导。数据来自同一份 `buildEventBundles` 聚类。
- `src/components/home/HomeView.tsx`：把全库事件聚类提到一处（`allEventBundles`），关注筛选与进展区共用；页面顺序改为 **今日世界态势 → 我关注的事情 → 今日重点（Daily Focus）→ 数据与结构 → 资讯流**；删除 3.0.24 的「情绪、赛道、词频已收进情报中心」入口条。新增 `onOpenHubSection`、`onOpenArticleReference` 两个透传。
- 新增 `src/components/home/HomeIntelligencePanels.tsx`：把情报中心的主干图表直接铺在首页——`StrategicMetricsBar`（今日重点预警/爆发趋势/赛道集中/活跃信源）、`StrategicThreeTierCenter` 与 `FrequentPatternPanel`（默认折叠的深读结构）。趋势图用 `DynamicHeatTrendChart` + `DynamicSentimentTrendChart`，近 7 日口径，图上可点进文章。整块用 `React.lazy` 按需加载，避免 recharts 拖慢首屏。
- `src/components/intelligence/IntelligenceHubView.tsx`：删除「看态势」Tab、近窗三问摘要条与两段总览章节（内容已移到首页），默认落点改为「找信号」；Hub 只剩 找信号 / 查来源 / 看地区 / 做推演 四个深入工具，避免与首页重复。
- `src/components/Header.tsx`：一级导航去掉单独的情报中心，首页标签改为「情报中心」；在桌面与手机「更多」菜单里新增「结构分析（信号 / 来源 / 地区 / 推演）」；位于 intelligence/region 页时首页标签保持高亮。`src/config/workflowNavigation.ts` 首页标签同步改为「情报中心 / 情报」，`src/hooks/useAppRouter.ts` 详情页返回文案改为「返回情报中心」。
- `src/App.tsx`：首页透传 `onOpenHubSection`（跳到结构分析对应 Tab）与 `onOpenArticleReference`（图表点文章按 id/标题解析）；进入结构分析默认 Section 改为 signals。
- 验证：`tsc` 通过；单测 222/222（信任测试改为校验首页含态势大屏/关注进展/数据面板、Hub 不再含总览与三问；导航测试改为校验首页即情报中心、结构分析在更多菜单）。本地生产包截屏核对：大屏四格、地图、关注空态、Daily Focus、11 张图表、资讯流均正常。构建产物主包 417→429 KB（gzip 149→152 KB），图表另拆 68 KB 按需加载。线上静态 `index-DGJKFQye.js` 与本地一致；健康 200。
- 边界：地图地点仍是标题/摘要关键词代理；「我关注的事情」只读关注与监控词，不改数据结构；查来源/推演等专业工具仍在结构分析页，从大屏与图表入口进入。
- 发布：静态 `20261129-0905`，上版 `20261129-0117` 保留可回滚。

## 2026-11-29 · 01:17 · 3.0.24 功能梳理：首页收敛为三层，重复看板合并进情报中心 · release `20261129-0117`（纯静态）
- 需求（用户 2026-11-29 01:11）：功能都梳理一遍，不要重复，逻辑要清晰。
- 盘点结论：一级导航为今日新闻 / 看变化 / 情报中心 / 更多，本身不重复；重复集中在三处——①首页同时摆了「市场热点搜索 + 情绪/赛道/词频数据速览」；②情报中心「看态势」页顶又放了一份「今日世界」面板；③情报中心「近窗三问 · 先抓重点」下面又有一个同名「先抓重点」章节。
- `src/components/home/HomeView.tsx`：删除市场热点搜索框与「数据速览」（情绪结论、赛道热词、词频对照），换为一行入口条「情绪、赛道、词频和结构信号已统一收进情报中心」+ 按钮跳情报中心；首页固定为 **世界态势 → 今日重点 → 资讯流** 三层。同时删掉首页重复计算的赛道热度与语气聚合，首屏计算更轻。
- `src/components/intelligence/IntelligenceHubView.tsx`：移除页顶重复的 `WorldTodayPanel`（今日世界只在首页出现一次）；总览章节「先抓重点」更名为「指标与口径」，目录同步改，避免与「近窗三问·先抓重点」同名。
- 新增 `docs/ia-feature-map.zh.md`：完整功能地图——四个一级入口、首页三层、情报中心五个 Tab、事件库/事件档案/专题/地区深潜/按需新闻各自职责，以及「看起来像重复但职责不同」的边界说明和本次合并清单。
- 验证：`tsc` 通过；单测 222/222（信任测试同步改为校验新架构：首页含世界态势、含统一入口文案、不再含「数据速览」）。本地截屏核对首页与情报中心排版；构建产物由 461 KB 降到 417 KB（gzip 162→149 KB）。线上静态 `index-CrKrfV6D.js` 与本地一致。
- 发布：静态 `20261129-0117`，上版 `20261129-0112` 保留可回滚。

## 2026-11-29 · 01:12 · 3.0.23 字号再上调一档，并同步放宽行高 · release `20261129-0112`（纯静态）
- 需求（用户 2026-11-29 01:09）：字号还是小。3.0.22 只在桌面端小幅上调，体感仍偏小。
- `src/index.css` 桌面端：9/10/11/12px 小字统一提到 12/13/14/14px；13px→16px、15px→17px；`text-xs` 12→15px、`text-sm` 14→17px、`text-base` 16→18px；`text-lg`→21px、`text-xl`→24px、`text-2xl`→28px、`text-3xl`→34px，并为每一档补了 1.25–1.65 的行高，避免字变大后行距挤在一起。
- 手机端（≤640px）同步上调：9/10/11/12px → 11/12/13/13px，`text-xs`→14px、`text-sm`→16px，小字不再低于 11px。
- 验证：`tsc` 通过；单测 222/222；本地与线上截屏检查排版无溢出。生产实测：大屏标题 24px、事件标题 17px、元信息 14px。静态 `index-BNKDtQdd.js` 与本地一致。
- 发布：静态 `20261129-0112`，上版 `20261129-0107` 保留可回滚。

## 2026-11-29 · 01:07 · 3.0.22 字体改为开源思源系列，字号整体调大一档 · release `20261129-0107`（纯静态）
- 需求（用户 2026-11-29 01:03）：文字采用免费字体，字号有点小。
- 字体：原字体栈是苹方 / 微软雅黑 / 宋体等系统商用字体。改为自托管的开源字体（OFL 许可）——正文与界面用 **思源黑体 Noto Sans SC Variable**，标题用 **思源宋体 Noto Serif SC Variable**，等宽用 **JetBrains Mono Variable**；`PingFang SC` / `Songti SC` 只保留在字体栈末尾作兜底，不再优先使用。
- 依赖：`package.json` / `pnpm-lock.yaml` 新增 `@fontsource-variable/noto-sans-sc`、`@fontsource-variable/noto-serif-sc`、`@fontsource-variable/jetbrains-mono`（随构建打进 `dist/assets`，不依赖 Google Fonts 等外部 CDN）。`src/index.css` 顶部引入三家字体 CSS，并重写 `--font-sans` / `--font-serif` / `--font-mono` 与 `.font-serif-sc` / `.font-sans-ui` / `.font-mono-code`。
- 字号：桌面端整体再上调一档——9→11px、10→12px、11→13px、13→14.5px、15→16px；`text-xs` 12→14px、`text-sm` 14→16px，`text-base` 维持 17px。首页态势大屏单独再调：标题 `text-xl→text-2xl`，事件标题 `text-xs→text-sm`，元信息 9/10/11px 全部上调一级。
- 验证：`tsc` 通过；单测 222/222。生产实测 `body` 计算字体为 `"Noto Sans SC Variable"`、大屏标题为 `"Noto Serif SC Variable"`；字体文件 `assets/noto-sans-sc-*.woff2` 返回 200；静态 `index-C3VcRlli.js` 与本地一致；首页截屏确认排版无溢出。
- 边界：思源字体按 unicode-range 分片，浏览器只下载页面用到的子集；`dist` 体积由约 5MB 增至 17MB（字体文件），首屏实际下载约 1–2MB。字体均为 OFL 开源许可，可商用、可自托管。
- 发布：静态 `20261129-0107`，上版 `20261129-0055` 保留可回滚。

## 2026-11-29 · 00:55 · 3.0.21 首页改为「世界态势」情报大屏：地图 → 初步分析 → 深度分析 · release `20261129-0055`（纯静态）
- 需求（用户 2026-11-29 00:35）：整体调整首页，首页就是情报中心，用大屏幕展示今天世界哪些地方发生了什么事；按兴趣点开先看初步分析，再进深度分析。
- 新增 `src/components/home/WorldSituationBoard.tsx`：第一屏换成深色世界地图大屏。地图用 Natural Earth 110m 国界（`world-atlas` + `topojson-client` + `d3-geo`，构建时打进静态包，不依赖外部瓦片）。每个有事件的国家/地区画一个圆点，圆点大小=事件数，颜色=该地主要领域；黄色虚线圈=与设置里的兴趣领域相关；点圆点（或「未定位」）在右侧看该地事件。
- 初步分析（就在大屏右侧，不跳页）：每个事件可展开四条——「发生了什么 / 谁在说 / 证据成色 / 接下来看什么」。证据成色按真实字段算：独立来源数、主张数、逐字引文核验数；单源会明说「先当线索」。展开后按钮「深度分析」进入既有事件档案（证据画布、事件演化、认知成长就是深度层）。
- 新增 `src/utils/worldGeo.ts`：27 个国家/地区的地点词典，取标题/摘要中**最早出现**的国家或城市名作为「主要涉事地点」；同位置取更长关键词。匹配不到归入「未定位」，不硬猜。
- `src/components/home/HomeView.tsx`：替换原文字版 `WorldPanoramicScreen`（文件保留未删）；大屏按事件聚合（`buildEventBundles`），同一事件多篇报道只记一次；「今日」窗口改为**滚动 24 小时**而不是自然日，凌晨打开不会空屏；透传兴趣领域与 `onOpenEvent`。
- 依赖：`package.json` / `pnpm-lock.yaml` 新增 `world-atlas@2`、`topojson-client@3`、`d3-geo@3`，开发依赖 `@types/topojson-client`；`tsconfig.json` 打开 `resolveJsonModule`。
- 验证：`tsc` 通过；单测 222/222（新增 1 项地点词典：美国白宫→us、上海→cn、德国柏林→de、美+德取最早、无地点不猜）。本地生产包截屏确认地图、圆点、右侧初步分析和「深度分析 →」跳转 `#/event/evt_…` 事件档案均正常。生产静态 `index-C8jwPTqp.js` 与本地一致；健康 200；首页接口正常。
- 边界：地图地点是标题/摘要关键词代理，不是地理编码；一个事件可能涉及多国，只标最早提到的；`WorldPanoramicScreen.tsx` 已不在首页使用，但文件保留作为回滚参考；本轮没有改后端，也没有新增统计图表。
- 发布：静态 `20261129-0055`（首个大屏版 `20261129-0051` 保留），上版 `20261128-2143` 保留可回滚。

## 2026-11-28 · 21:43 · 3.0.20 事件聚合：同源同一篇长文的多条摘编并入同一事件 · release `20261128-2143` + 后端修订
- 需求（用户 2026-11-28 晚 8.4 分评价第六项）：同一事件被多家媒体报道、同一件事的后续进展，必须归到同一事件，而不是造出多个相似事件。
- 实测（生产库真实三篇 IT之家 稿）：冯骥 8000 字长文《后 AI 时代最重要的问题》被拆成 3 个单篇事件（`evt_13pqnlz`、`evt_1m5pwxj`、`evt_srvd25`，各 1 篇）。两两标题相似度只有 0.175 / 0.139 / 0.164，远低于同源 0.5 的合并阈值；RSS 文章 `entityMentions` 为空，实体辅助的 0.3 阈值从未生效。全站 2,966 个活跃事件里 2,947 个是单一来源——聚合召回确实偏低，评价这一条成立。
- `src/utils/topicCluster.ts`：新增同源「同一篇长文」判定 `sharesStoryThread`——同时满足 ①同一媒体 ②24 小时内 ③标题/摘要出现同一位署名人物（创始人 / 联合创始人 / 制作人 / 董事长 / CEO / 负责人 / 导演 / 作者 / 发言人 / 教授 / 研究员 / 首席…，并去掉「发 / 说 / 称 / 发布」等尾词）④共享同一份《作品/文件》（书名号内 ≥4 字）。只共享人物、或只共享作品名都不合并，避免把同一人的不同事件硬并。命中后绕过标题相似度门槛与模板标题守卫，直接并簇。
- `scripts/unit.test.ts`：新增 2 项——三篇真实冯骥标题+摘要应并为 1 簇；马斯克 FSD 与星舰两条同源稿不合并。共 217 项通过。
- 验证：`tsc` 通过；生产事件重建 12.4s，**2,966 → 2,964**：仅冯骥三条并为 `evt_srvd25`（`article_count=3`，独立来源仍为 1），被吸收的 2 个事件转 inactive 保留可追溯；`article_count` 分布 2,930 / 32 / 2，独立来源分布不变（2,945 单源 / 19 双源），没有扩散误并。后端 md5 `e431bdc09377fe7b8eb17432633e60c6`；静态 `index-iOUCjO56.js` 与线上逐字节一致；健康 200；`/api/events/summary?days=7` 返回 `totalEvents:2964`。
- 边界：本轮只解决「同源同文的连续摘编」这一类；跨媒体弱标题仍按原阈值不并（宁可漏并，不可错并）；同一事件后续进展仍由时间线与事件关联表达，不做强行合并。
- 发布：后端 `server.cjs`（回滚副本 `server.cjs.bak-20261128-2143`）+ 静态 `20261128-2143`；数据库备份 `corpus.db.bak-20261128-2143`（251M）；上版 `20261128-2117` 保留。

## 2026-11-28 · 21:17 · 3.0.19 分类纠偏：行文用词不再抢 AI，媒体署名 IT之家 不再判成 IT，产品「上市」不再算财经 · release `20261128-2117` + 后端修订
- 需求（用户 2026-11-28 晚 8.4 分评价第三项）：冯骥谈 AI 被归入「教育」、本田 Momenta 智驾被归入「IT」。
- 真实原因（用生产三篇原文的摘要复现）：
  - 教育关键词表把「教育」「论文」当强信号，冯骥摘要里「受过教育的劳动者」「写过一篇论文」先命中教育，AI 判定根本没轮到；
  - IT 判定里的英文 `\bit\b` 会命中「IT之家」的署名，也误伤英文正文里的 it；本田稿的摘要以「IT之家 …消息」开头，于是整篇被判 IT。
  - 另外财经词表含单独的「上市」，本田「车型明年上市」被算成资本市场事件（自查中新发现）。
- `src/utils/categoryClassifier.ts`：
  - 教育拆成强信号（高校/招生/课堂/师资/学位论文/教育部等）与弱信号（教育/论文/学习/人才/科研/learning）；强信号仍优先，弱信号挪到 AI/财经/IT/科技都不命中时兜底。
  - 分类前去掉「IT之家 / ithome.com」媒体署名；英文 IT 关键词去掉单独的 it。
  - 财经去掉单独的「上市」，改为「招股书」，IPO 仍由 ipo 命中。
- `src/utils/smartBrief.ts`：规则诊断的主要分类改用与徽标相同的 `getArticleCanonicalCategory`，不再直接读入库时的旧 category。
- 验证：`tsc` 通过；单测 215/215（新增 1 项，用三篇真实摘要复现：冯骥→AI、本田→科技、英文 it 不判 IT、高校 AI 课程仍→教育、教育部招生→教育）。线上静态 `index-djTm3DX9.js` 与本地 md5 一致；后端 `e4e4dee94c488712d01e9f7ab1c2e627`；健康 200。
- 边界：入库时写入的 `payload.category` 不批量重写（避免大规模改库）；首页徽标与诊断分类即时按新规则显示，新入库文章按新规则落库，存量个别展示位若直接读旧字段会滞后。
- 发布：后端 `server.cjs`（回滚副本 `server.cjs.bak-20261128-2117`）+ 静态 `20261128-2117`，上版 `20261128-2049` 保留。

## 2026-11-28 · 20:49 · 3.0.18 首页统计口径与状态文案：事件库覆盖起点、三项定义、缺口可点进处理队列、语气倾向改名 · release `20261128-2049` + 后端修订
- 需求（用户 2026-11-28 晚贴的 8.4 分评价）：①「独立事件 2,966（累计）」与「近 7 天新增 2,966」看似重复；②规则诊断的缺口数字只能看不能点；③「仅根据 RSS 摘要」的条目下面却有长正文；④情绪一词容易被当成市场情绪。
- 口径（真数据核对）：生产 `events` 共 6,078 行，活跃 2,966；活跃事件最早的 `first_seen_at` 是 2026-11-24T05:00Z（北京 11-24 13:00），语料库 `articles.first_ingested_at` 也从 11-23T22:53Z 开始——**事件库只有 11-24 起的完整记录**，所以「总数 = 窗口新增」是数据事实，不是重复计数。接口新增 `coverageStart: "2026-11-24"`（`src/server/database/events.ts`），首页据此说明。
- `src/components/home/DailyFocusSection.tsx`：徽标改为「事件库 2,966 个 · 近7天首次出现 2,966 · 有变化 30」，悬浮说明补覆盖起点；新增「统计口径」折叠，写明新事件 / 新进展 / 新报道三者定义与互不替代；「单一来源」「仅摘要」两个缺口数字变为可点按钮（带 ↗），点进情报中心「来源与处理」的待补正文队列。
- `src/components/home/HomeView.tsx`、`src/App.tsx`：透传 `onOpenProcessing` → `setIntelligenceInitialSection('sources')` + 切到情报中心。
- `src/components/home/HomeHeroStatus.tsx`：「站内新闻文本情绪」改为「站内报道语气倾向」，结论词改为明显偏积极 / 略偏积极 / 正负相当 / 略偏谨慎 / 明显偏消极，并显示「≠ 市场情绪，不代表行业或股价走势」。
- `src/components/home/StandardModeFeed.tsx`、`TongsuModeFeed.tsx`、`DehydratedModeFeed.tsx`：「仅摘要」「仅根据 RSS 摘要」统一为「仅摘要 · 未抓全文」，悬浮说明页面文字可能较长但仍属 RSS 摘要，不代表已拿到全文或事实已核验——把「内容获取」与「证据核验」分开说。
- 验证：`tsc` 通过；单测 214/214（新增断言：本地概览返回当天为 `coverageStart`）。线上 `GET /api/events/summary?days=7` 返回 `coverageStart:"2026-11-24"`；静态 `index-3nsGtF22.js` 与本地 md5 一致；后端 md5 `a6f8fa45b6b78c4ebe98d39117aa34d1`；健康 200。
- 发布：后端 `server.cjs`（回滚副本 `server.cjs.bak-20261128-2049`）+ 静态 `20261128-2049`，上版 `20261128-1355` 保留。
- 未做（评价中属于大改或需样本）：多维分类体系、事件聚合召回验证、连续追问与历史溯源；留待 3.0.2 阶段，不在这轮动。

## 2026-11-28 · 13:55 · 3.0.17 时间线补「公开澄清/更正」节点，并如实标注「官方确认暂未记录」 · release `20261128-1355` + 后端修订
- 需求（用户 2026-11-28「继续」，按审计剩余问题第 2 项）：规范要求时间线包含「官方确认」「修正」，此前只有发生/披露/发现/入库四类；没有可靠官方来源时既不能编，也不该让读者以为这类节点不存在。
- `src/utils/eventPersistence.ts`：新增 `isCorrectionHeadline`——仅当标题**开头 24 字内**出现「澄清 / 更正 / 辟谣 / 撤回 / 致歉」时登记 `correction` 节点，并排除「早报 / 晚报 / 日报 / 周报 / 快讯 / 要闻 / 今日 / 一周」开头的合集稿。节点标签为「公开澄清/更正：<标题>」，保留来源名与原文链接，**不写成「官方确认」**——它只证明媒体公开报道了某方澄清和更正的动作。
- `src/components/detail/EventResearchPanel.tsx`：事件档案时间线下方，若没有任何 `correction` 节点，明确显示「官方确认 / 修正：暂未记录。只登记有出处的公开澄清或更正报道，没有来源时不推测。」
- 验证：`tsc` 通过；单测 214/214（新增 1 项：澄清标题生成节点并保留链接、普通标题不生成、早报合集不误判）。生产重建 2,969 个事件：首轮按宽规则生成 4 条，实测发现「早报｜黄仁勋…致歉/…」属于合集误判，收紧规则后重建为 **3 条**（福布斯中国辟谣「8 万元包上榜」、千问辟谣周昊离职 ×2），误判条目转为 inactive 保留可追溯。
- 发布：后端 `server.cjs` md5 `0b306cbdec3daf9a8f077fd9b70804df`，回滚副本 `server.cjs.bak-20261128-1346`（首版宽规则）与 `server.cjs.bak-20261128-1355`（收紧版）；静态 `20261128-1355`（`index-DwI3uFZi.js`，与线上逐字节一致），上版 `20261128-1005` 保留。

## 2026-11-28 · 10:05 · 3.0.16 知识库可检索「我的判断」：事件判断与预测契约跨会话可搜 · release `20261128-1005`（纯静态）
- 需求（用户 2026-11-28「继续」，按审计剩余问题 / 3.0.1 规范第 9 条）：在事件档案里写下的判断，退出页面后应能在知识库检索到；原搜索只覆盖情报正文、专题、关注词，判断与预测契约搜不到。
- 新增 `src/utils/judgmentSearch.ts`：`searchJudgments(query,{decisionPackets,predictionContracts})` 纯函数——判断按标题/论点/变化/行动条件匹配，契约按问题/契约编号/原文标题/你的方向/实际结果匹配；返回带状态中文标签、日期、事件 id 与原文 id 的结果，按日期新→旧排序。
- `src/components/SearchModal.tsx`：新增「我的判断」标签（全部/情报/专题/雷达同排），结果行标「节点判断 / 预测契约」、状态、契约编号与日期；点击优先回到对应事件档案，契约无事件时定位原文；↑↓/回车键盘导航同步支持。
- `src/App.tsx`：搜索框接入 `decisionPackets`、`predictionContracts` 与 `onOpenEvent`（走现有 `handleSelectEvent(...,'my_focus')`）。判断数据本就走用户偏好同步（登录后跨会话加载），无需改存储。
- 验证：`tsc --noEmit` 通过；单测 213/213（新增 1 项：论点命中、契约编号命中并带回原文回退、空查询与无匹配为空、状态标签映射）。构建后 `index-Cg_79LsO.js` 与线上逐字节一致（md5 `717d7cb279ccbaff8e0bdc772ddf6bf1`），首页 200、`/api/health` ok；后端本次无改动、未重启。
- 发布：静态 `20261128-1005`（`current` 已指向），上版 `20261128-0900` 保留作回滚；后端仍为 3.0.15 `server.cjs`。

## 2026-11-28 · 11:35 · 3.0.15 证据引句取自正文逐字句，接入自动核验 · 后端修订（无静态发布）
- 需求（用户 2026-11-28「继续」，按审计剩余问题第 1 项）：逐字核验覆盖率仅 6.1%，根因是没有 AI 证据链时引句直接用入库摘要/标题，只能标 `paraphrase`，而自动核验只处理 `linked`/`unverified`——转述永远进不了核验队列。
- 新增 `src/utils/quoteExtraction.ts`：`extractVerbatimQuote(content, claimText)` 从**已保存全文**里挑与主张最贴近的一整句原文（双字片段重合 ≥5、覆盖率 ≥15%），跳过页脚模板句；只取单句、不改写不拼接。新增上限：与主张重合 >85% 的句子视为循环论证（通常是标题本身）直接排除。
- `src/utils/decisionWorkflow.ts`：`contentBasis='full_article'` 时优先用逐字句做引句并标 `linked`（等待在线核验）；取不到才退回摘要转述 `paraphrase`，说明文案同步区分。
- 验证：`tsc` 通过；单测 212/212（新增 1 项：取原句、跳过模板句、标题式循环句排除、无交集返回 null）。生产后端 md5 `5f8df05b4fe193f2d668b2812f3980c3`；重建 2966 个事件后 evidence 分布由 `paraphrase 2999 / quote_verified 23` 变为 `paraphrase 2779 / linked 220 / quote_verified 23`——220 条正文逐字句进入核验队列，下一次采集（≤6 小时）起按每轮 120 条自动核验。
- 自查修正：首版上线后抽样发现取到的是标题行（主张也来自标题，属循环论证），已加 85% 重合上限并重新发布（`server.cjs.bak-20261128-1120` 为有缺陷的首版，可对比）。
- 发布：仅后端 `server.cjs`，回滚副本 `server.cjs.bak-20261128-1120`/`1135`；静态仍为 `20261128-0900`。

## 2026-11-28 · 10:35 · 3.0.14 转载/引用不再重复计独立来源 + 3.0.1 增量任务现状审计 · 后端修订（无静态发布）
- 需求（用户 2026-11-28 重发《见微 Genway 3.0.1 增量升级任务》）：先审计再最小修改。审计见 `docs/audit-3.0.1-increment.zh.md`，用生产库只读查询逐项核对，不凭页面判断。
- 审计发现的真问题：`describeSourceChain` 已声明「引用方不计为独立报道来源」，但事件计数仍用 `sourceGroupKey`（媒体域名），「据路透社报道」的转述方会与被转述方各算一个独立来源。
- `src/utils/sourceAttribution.ts`：新增 `ATTRIBUTION_MEDIA_DOMAINS`（23 家媒体注册域名）与 `attributionMediaDomain`；只登记能确认的对应，未登记不猜。
- `src/utils/sourceGrouping.ts`：新增 `independentSourceKeys(articles)`——标题明确引用媒体且能解析域名时并入被引用媒体组；无登记域名时仅在本事件内有该媒体直接报道时合并；其余保持原分组。
- `src/utils/decisionWorkflow.ts`、`src/utils/eventPersistence.ts`：事件构建、人工合并/拆分重算的 `independentSourceCount` 统一改用该函数。
- 验证：`tsc` 通过；单测 211/211（新增引用合并三用例）。生产后端 md5 `6991288a0d70413f4e44c12aa6b1a845`，重启后健康 200；`POST /api/admin/events/rebuild` 重建 2966 个事件，改动前后独立来源分布一致——实测当前 34 个多报道事件没有任何「据 X 报道」标题，规则先就位、今日不影响任何数字。
- 审计另列出剩余问题：逐字核验覆盖率仅 6.1%（quote_verified 381/6289）、官方确认/修正时间线缺来源、AI 分析持久化仅 6 条、转载规则待真实样本验证。
- 发布：仅后端 `server.cjs`，回滚副本 `server.cjs.bak-20261128-1005`/`1030`；静态仍为 `20261128-0900`。

## 2026-11-28 · 09:25 · 3.0.13 补正文锁卡死修复：DNS/断连超时、单篇硬超时、锁超时自愈 · release `20261128-0900`（静态）+ 后端修订
- 事故（定时任务 03:05 实际发生）：夜间补正文第 29 轮的一批请求在 nginx 侧 504，之后 `processing/backfill` 一直返回 `backfill_busy`，当晚止步 145 篇（0 失败）。查出根因：抓取的超时只覆盖「连接建立后的空闲」，`dns.lookup` 永不返回、或对端中途断开（响应既不 end 也不 error）时，`await` 永不结束；路由里的 `backfilling` 内存锁因此永远为 true，只有重启才能清。
- `src/server/sourceVerification.ts`：
  - 新增 `DNS_TIMEOUT_MS`（默认 5 秒，环境变量 `SOURCE_DNS_TIMEOUT_MS`）与 `withDeadline`：`dns.lookup` 与地址解析都限时，超时按 `dns_timeout` 失败返回，不再挂住。
  - `requestOnce` 增加响应 `aborted` / `close` 处理（未 end 就关闭 → `connection_closed`），并加 `REQUEST_TIMEOUT_MS + 5s` 的兜底硬超时定时器，请求关闭时清除。
- `src/server/processingPipeline.ts`：`backfillArticleBodies` 每篇用 `Promise.race` 加硬超时（上限 12 秒、且不超过剩余预算；剩余 <4 秒即停），任何未知挂死路径都不会把整批拖过 nginx 60 秒。
- `src/server/routes/processingRoutes.ts`：`retrying` / `backfilling` 两把锁记录持有时间，超过 3 分钟视为僵死自动释放并写审计事件 `processing.lock_stale_released`（含 heldMs），下一个请求可接管；正常结束仍即时释放。
- 验证：`tsc --noEmit` 通过；单测 210/210。生产重启后连续两批 `5/5` 成功、各约 7 秒，批间无 busy；修复前首批实测 2 篇耗时 65 秒（20 秒单篇上限所致），收紧后不再超预算。当天新增正文 17 篇（2+5+5+5）。
- 发布：后端 `server.cjs` md5 `08a1700ec24abde0758d2a0dc927f0a5`，回滚副本 `server.cjs.bak-20261128-0900`（首版修复）与 `server.cjs.bak-20261128-0925`（收紧超时版）；静态 `20261128-0900`（与 00:05 版资产相同，`index-DP2X0aWi.js`）。定时任务不变（200 篇/晚），锁已自愈，无需再靠人工重启。

## 2026-11-28 · 00:05 · 3.0.12 补正文吞吐：快讯「不适用」不再排队、48 小时新稿优先、夜间额度 200 篇、旧版本清理 · release `20261128-0005`
- 需求（用户 2026-11-27「全部优化后更新到网站」）：把上一轮诊断出的正文覆盖瓶颈一次性处理——快讯类永远补不出正文却每晚占队列、旧稿和新稿同权导致当天 Brief 多是摘要、夜间额度太小、旧发布目录占磁盘。
- `src/server/processingPipeline.ts`：
  - `SHORT_BODY_COOLDOWN_MS` 由 30 天改为 365 天：36kr newsflash 等快讯页面按「正文不适用」归档，一年内不再进补正文队列（人工单篇重试不受限）；台账里已有的 19 条 too_short 立即按新口径生效。
  - 新增 `FRESH_BODY_WINDOW_MS`（48 小时）与 `QueueCandidate.fresh`；`ranksBefore` 改为「近 48 小时新稿整体优先，同层内事件报道多、独立来源多的优先，再次按时间新」——今晚补到的正文直接改善今天的 Daily Brief，而不是先去补 30 天前的旧稿。
  - 队列说明文案同步：「N 篇快讯正文过短，按「不适用」归档，一年内不再重试；近 48 小时新稿优先…」。
- `src/components/intelligence/ProcessingPipelinePanel.tsx`：待补正文队列标题旁的提示改为「按「不适用」归档，不再排队」。
- 定时任务（无代码）：夜间补正文从 20 轮 ×5（100 篇）提到 40 轮 ×5（200 篇），仍每轮 `budgetMs` 40000、轮间 sleep 3、每 4 轮查内存（可用 <200MB 停、开始前 <250MB 当天不跑）；名称改为「每晚 03:00 补正文 200 篇（内存不足自动停）」。G7 结项（12-01）与每周质量报告两条任务未动。
- 发布目录清理：`/var/www/news.velolabs.top/releases` 从 32 个减到 9 个（保留最近 8 个 + `20261124-220825` 基线；含两个 root 属主目录用 sudo 删），137M → 48M；后端回滚副本保留最近 3 份（`server.cjs.bak-20261127-2105/2140`、`20261128-0005`）。磁盘可用 4.2G（92%）。
- 验证：`tsc --noEmit` 通过；单测 210/210；生产 `/api/health` 200（重启后首轮 502，第 5 次探测恢复）；首页入口 `index-DP2X0aWi.js` 与资源 200；`/api/processing/queue` 实测 `shortBody=19`、新文案生效，队首为当晚 ithome 新稿（48 小时优先已生效），`coolingDown=0`。
- 发布：后端 `server.cjs`（md5 `de5764816a6928417eee12d06ac3be30`）重启 `jianwei`，回滚副本 `server.cjs.bak-20261128-0005`；静态 `20261128-0005`（`current` 已指向）。

## 2026-11-27 · 22:15 · 3.0.11 认知成长接入预测契约 · release `20261127-2215`
- 需求（用户 2026-11-27「继续」）：续接三引擎——认知成长原先只读决策包，而用户最常用的判断载体是预测契约，两块数据分开后「成长」看不到预测战绩。
- `src/utils/eventEngines.ts`：`buildCognitiveGrowth(bundle, packets, contracts)` 增加第三参数；预测契约按 `eventId` 归属（旧契约无 eventId 时按成员文章反查），转换成判断轨迹条目（问题、用户信心、状态：待结算 / 用户命中 / AI 命中 / 双方命中 / 双方落空、到期日、结算结果、Brier 分）；新增 `forecasts` 战绩汇总（命中 / 落空 / 待结算 / 平均 Brier）。轨迹按时间合并决策包与预测并排序。
- `src/components/workflow/EventEnginePanels.tsx`：认知成长卡显示预测战绩一行与每条预测的结算摘要；`EventCanvasView.tsx`、`App.tsx` 传入现有 `predictionContracts`，不新增接口请求。
- 验证：`tsc --noEmit` 通过；单测 210/210（三引擎测试补预测契约用例：归属、命中、Brier 汇总）。生产游客事件页三块正常渲染、无报错；游客无预测，走空状态文案（有数据路径由单测覆盖）。
- 发布：静态 `20261127-2215`（`EventCanvasView-Cer3Vbsg.js`，入口 `index-BPZag0gJ.js`），后端无改动；磁盘可用约 750MB。

## 2026-11-27 · 21:55 · 3.0.10 事件三引擎（事件演化 / 证据推理 / 认知成长）· releases `20261127-2140` / `20261127-2155`
- 需求（用户 2026-11-27「继续」）：继续做综合评价里剩下的一项——AI 三引擎。按省 token 的原则实现为「规则优先、现有 AI 字段只在存在时引用」，三块都不调用模型。
- 新增 `src/utils/eventEngines.ts`：
  - `buildEvolutionPhases(bundle)`：按成员文章时间排出首次出现 → 报道扩散 → 出现相反证据 → 最近更新四个阶段（无相反证据就不造），给出跨天天数、独立来源数与最多 3 条「下一步观察点」（未决主张含模型推断、缺失证据）。
  - `buildEvidenceReasoning(bundle)`：每条主张按证据分「事实层（有逐字可核验证据）/ 推断层（模型生成或标为推断）/ 假设层（无可核验证据）」，统计支持、相反、缺失、背景（context）与逐字核验数，并给出「要确认/要推翻需要什么」。
  - `buildCognitiveGrowth(bundle, packets)`：读用户自己的决策包（按 primaryEventId 过滤），列出判断轨迹与最近复盘结论；比对最近一次判断之后新增的证据与相反证据，必要时提示重新审视；没有判断时明确提示从未形成判断。
- 新增 `src/components/workflow/EventEnginePanels.tsx`：事件档案页三栏卡片，挂在指标行下方；`EventCanvasView.tsx` 增加 `decisionPackets` 入参，`App.tsx` 传入现有决策包，不新增接口请求。
- 修（`20261127-2155`）：首次上线后发现两处规则口径问题——模型推断的主张未被算作「尚未确认」，导致误显示「当前主张都有证据支撑」；背景证据（relation=context）被漏计。已修正并重新发布静态资源。
- 验证：`tsc --noEmit` 通过；单测 210/210（新增 1 项覆盖三引擎）。生产浏览器实测事件页 `#/event/evt_1ce01yl`：「事件演化 1 篇 · 1 源 / 新出现的事件 / 首次出现 · 11/27 / 尚未确认：…」，「证据推理」显示「推断层 · 模型推断 · 0 条支持 · 1 条背景 → 模型推断」，「认知成长 0 次判断」与引导文案；无页面报错。
- 发布：后端无改动（server.cjs 与上一版一致，留 `server.cjs.bak-20261127-2140`），静态 `20261127-2140`（`EventCanvasView-R5NITPzw.js`）→ 修正版 `20261127-2155`（`EventCanvasView-C_mFxeqb.js`）；`/api/health` 200。

## 2026-11-27 · 21:00 · 3.0.9 Daily Brief 证据闸门 + 无重点时的规则诊断 + 事件档案入口下沉 · release `20261127-2105`
- 需求（用户 2026-11-27「继续」）：继续处理综合评价 P0 第 4、5 项——「新鲜度（36 分）能把弱证据推成重点」与「事件档案在首页不突出」。
- 问题：3.0.1 只按分数分级，单一来源 + 高信号标签 + 6 小时内更新就能到 64 分被标「值得关注」；「仅摘要」封顶只对单一来源生效，两源纯摘要事件仍可成「重要变化」。首页在没有重点时整块空白，不说明为什么。
- `src/utils/rankingWeights.ts`：
  - `classifyEventImportance(score, weights, gate?)` 增加证据闸门：可信度低 → 一律「待核验」，中 → 最高「值得关注」，高（≥3 独立来源且有正文深加工）才可能「重要变化」；全部只有 RSS 摘要的事件最高「值得关注」。返回新增 `gatedBy`（`credibility` / `summaryOnly` / null）。不传 gate 时保持旧口径，后台权重回归不受影响。
  - 新增 `describeEvidenceTier`：仅摘要 / 单一来源 / N 源交叉，附一句说明，供界面徽标直接使用。
- `src/utils/smartBrief.ts`：
  - `RankedDailyEvent` 增加 `evidenceTier`、`evidenceTierLabel`、`evidenceTierNote`、`gatedBy`；分级改为带闸门调用；`recommendable` 收紧为「未被闸门降级且达到值得关注」。
  - 新增 `summarizeBriefGaps(articles, windowHours=24)`：纯规则统计近 24 小时新文章、事件数、多源/单一来源/仅摘要事件数、主要分类，生成一句结论和最多 3 条「缺什么证据」补强建议；不调用任何模型。
- `src/components/home/DailyFocusSection.tsx`：没有事件达到推荐门槛时展示「规则诊断 · 不调用模型」区块（结论 + 计数 + 补强建议）；焦点与列表统一显示证据层级徽标，列表每行增加「事件 N 篇 · 首见 M/D」与独立「事件档案」按钮；排序口径说明补上闸门规则。
- 验证：`tsc --noEmit` 通过；单测 209/209（新增 2 项：闸门分级、缺口诊断；修改 1 项：运行时权重测试补「单源即使阈值放宽也只能待核验」）。生产游客首页实测：标题「今天暂无跨源重点」，规则诊断「近 24 小时有 4 个事件有新进展：0 个已有至少两家独立来源……」；4 个「事件档案」按钮、3 行「事件 N 篇 · 首见」；无条目再被标「值得关注」。
- 发布：release `20261127-2105`（index `index-DnBHhIpu.js`），后端 bundle 未变（本次全为前端模块，server.cjs md5 与上一版一致 `df4d8d14…`，仍留 `server.cjs.bak-20261127-2105`）；`/api/health` 200。

## 2026-11-27 · 20:33 · 3.0.8 快讯类正文不再每天重试 + 批量预算对齐网关超时 · release `20261127-2045`
- 需求（用户 2026-11-27 晚「继续」）：继续推正文覆盖率，先解决队列在无望页面上空转的问题。
- 观察：补正文 6 轮里第 4–6 轮连续失败 10 篇，全部是 `too_short`；查台账发现都是 36kr newsflash 快讯（原文只有一两百字），每天照单再试一次，白白占掉补正文额度。
- `src/server/processingPipeline.ts`：
  - 新增 `SHORT_BODY_COOLDOWN_MS`（30 天）：`too_short` 的文章冷却 30 天，其他失败仍按 24 小时；汇总时两类分开计数（`coolingDown` / `shortBody`），队列说明如实写出两类篇数。
  - `backfillArticleBodies` 的 `budgetMs` 上限由 90 秒降到 45 秒——nginx 对本站的 `proxy_read_timeout` 是 60 秒，实测按 60 秒预算跑会拿到 504，前端报错而后台仍在抓。
- `src/components/intelligence/ProcessingPipelinePanel.tsx`：队列标题旁同时显示「N 篇快讯正文过短，30 天内不重试」。
- 验证：`tsc --noEmit` 通过，单测 207/207；生产队列返回 `shortBody=13`，说明文字「13 篇正文过短（快讯类），30 天内不再重试」；部署后用 60 秒预算请求，实际按 45 秒截断，5 篇全部成功（首篇 2,612 字）。
- 数据侧：今晚补正文共成功 19 篇（5+5+5+1+3，另有 10 篇 `too_short` 进入 30 天冷却）；文章总数 15,025，`content_basis='full_article'` 438 篇。删除今天较早的一份 251MB 数据库备份（`corpus-20261127-0822-prestats.db`），磁盘可用从 746MB 回到约 982MB。
- 新增自动化「每晚 03:00 补正文 100 篇（内存不足自动停）」（id `edb15b63-5bbf-43f0-a0e3-0825913247cc`）：每天中国时间 03:00，最多 20 轮 ×5 篇，available 低于 250MB 不启动、低于 200MB 中途停止；首次运行 2026-11-28 03:00。
- 发布：release `20261127-2045`（后端 md5 `df4d8d14…`，静态 `cb7c185f…`），旧后端留存 `server.cjs.bak-20261127-2045`；同日随后被取代的中间版本为 `20261127-2035`（同一版本第一版）。`/api/health` 200。

## 2026-11-27 · 08:28 · 3.0.7 处理状态统计提速：正文快照表 + 一次扫描共用 + 队列只缓存前 100 · release `20261127-0845`
- 需求（用户 2026-11-27「继续」）：五个模块端到端检查时发现，情报中心「查来源」的处理流水线面板挂载后 5 秒才出数，且等待期间显示成「没有卡在已采集的文章」，容易误导。
- 根因：`/api/processing/summary` 和 `/api/processing/queue` 各做一遍全表推导，每次都逐行 `json_extract(a.payload)`；SQLite 按行存储，扫 `articles`（哪怕只取 title）就要把 251MB 的 payload 页读进来。今天机器 swap 打满（1987/1987）后同样的查询从 4.8 秒涨到 53 秒。
- `src/server/database/connection.ts`：新增表 `article_content_stats`（article_id 主键、payload_hash、正文字数、正文来源、是否有七要素、sort_time、source_name、published_at）；旧版缺 `sort_time` 时在建表阶段直接 DROP 重建（派生数据，可重算）。
- `src/server/database/articles.ts`：`persistArticlesToDatabase` 在 payload 真正变更（`upsertResult.changes > 0`）时同步写快照行，其余情况不做额外写入。
- `src/server/processingPipeline.ts`：
  - `flagRows` 改为以 `article_content_stats` 为驱动表，整条查询不再碰 `articles`；`ensureContentStats()` 兜底补齐外部脚本直接写库留下的空缺（只补缺行）。
  - `survey()` 一次扫描同时产出汇总与队列前 100 条，5 分钟复用，补正文 / 重试写入时 `invalidateProcessingCache()` 立即失效；不再缓存全部 1.4 万篇文章对象（2G 机器上省几十兆）。
  - 标题、原文链接只为入队的 ≤100 条补一次（`articleMetaForIds`），不再进主扫描。
  - 新增 `scripts/backfill-content-stats.py`：一次性回填快照表，只写 `article_content_stats`，重复执行结果一致。
- `src/components/intelligence/ProcessingPipelinePanel.tsx`：加载中显示「正在读取处理状态（全库推导需要几秒）…」，不再用空队列文案冒充结果。
- 验证：`tsc --noEmit` 通过，单测 207/207；生产冷请求 60 秒→1.3 秒、缓存命中 0.06–0.09 秒；浏览器 1.0 秒内出数（14,779 篇 / 仅 RSS 14,333 / 至少两个独立来源 32）；重试一篇 1,947 字后状态推进到「已提取正文」，快照同步更新、汇总数字随即由 14,333 变 14,332。
- 运维顺带清理：发现 11-24 遗留的孤儿进程（`/tmp/jw-rollback` 已删除目录里的旧 server.cjs，PPID=1、未监听端口）仍在跑，已 `kill -TERM`；未持有 corpus.db。
- 发布：release `20261127-0845`（后端 md5 `1c2b4a7e…`，静态 `efd758e5…`），旧后端留存 `server.cjs.bak-20261127-0845`（`cd8a39ad…`）；发布前备份 `data/backups/corpus-20261127-0822-prestats.db`、`corpus-20261127-0828-prestats2.db`；`/api/health` 200。过程中先后发布过 0815 / 0825 / 0830 / 0835 四个中间版本，均被 0845 取代。
- 遗留风险（未改代码）：机器 swap 已 100% 占满（多为同机其他应用），磁盘 98%；本项目进程常驻约 260MB，是这台 2G 机器上最大的单个进程。

## 2026-11-27 · 00:25 · 3.0.6 补正文队列治理：失败冷却 + 重要事件优先 · release `20261127-0025`
- 需求（用户 2026-11-27「继续」，对应评估问题2的队列要求）：失败任务要有记录、不重复打同一死链、优先处理重要事件。
- `src/server/database/connection.ts` 新增表 `processing_retries`（article_id 主键、attempts、last_reason、last_ok、last_attempt_at），随建表脚本自动创建。
- `src/server/processingPipeline.ts`：
  - `retryLedger()` 读台账；`recordRetryOutcome()` 在每篇成功 / 无原文链接 / 抓取失败 / 正文过短时落一条结果。
  - `getProcessingQueue` 跳过「24 小时内失败过」的文章并返回 `coolingDown` 计数；队列排序改为「事件内报道数 ×10 + 独立来源 ×20」降序，再按时间，重要事件的报道先补。
- `src/components/intelligence/ProcessingPipelinePanel.tsx`：队列标题旁显示冷却篇数，说明 24 小时内不重试。
- 验证：`tsc --noEmit` 通过，单测 207/207；生产队列首条由「最新文章」变为多篇事件报道（`feed-1795664921836-45` 等）；跑 3 篇全部成功，台账记录 3 行均为成功。
- 发布：release `20261127-0025`（后端 md5 `b1a5ea91…`，静态 `bcc58b0f…`），旧后端留存 `server.cjs.previous-20261127-0025`（`05d3e93a…`）；`/api/health` 200。

## 2026-11-26 · 23:15 · 数据质量报告脚本（只读，无发布）
- 需求（用户 2026-11-26「继续」，对应评估第五节"质量监控体系"）：首页数字可信，需要先能自己盯住数据质量，而不是再加页面模块。
- 新增 `scripts/quality-report.py`：只读打开 `corpus.db`（默认 `/opt/jianwei/data/corpus.db`，可传路径），输出 13 项指标的 Markdown 表，每项写明口径；不做任何写入。
- 新增 `docs/quality/2026-11-26-quality-report.md`：首次生产实测结果。
- 关键实测：重复组 0、一篇文章挂多个活跃事件 0、同标题散在多个事件 0、启用信源 27 个全部成功过；正文覆盖率 383/14,385（2.7%）；证据 3,018 条全部带原文链接，但逐字定位成功仅 102 条（3.4%）；AI 生成主张 3 条、文章分析 6 篇；用户判断 0 条。
- 结论：首页统计口径问题已不在数据层；当前唯一杠杆是继续补正文（3.0.3 的批量接口），核验与 AI 都卡在这上面。
- 本轮无代码发布，线上仍为 release `20261126-2235`。

## 2026-11-26 · 22:30 · 3.0.5 词频与独立事件口径对齐 · release `20261126-2235`
- 需求（用户 2026-11-26「继续」）：评估里最后一项展示层口径问题——词频按文章篇数算，和事件趋势的"独立事件"不是一套数，首页两块读起来对不上。
- `src/server/database/events.ts` 新增 `articleEventMap()`：文章 id → 活跃事件 id，直接读 `event_articles` + `events`，与首页/事件库同一份归档。
- `src/server/routes/analysisRoutes.ts` `/api/trend-comparison`：每条赛道同时给出 `todayEvents` / `prev3dEvents`（不同事件数）与原有篇数；insight 改为「近 24 小时 N 个独立事件、M 篇报道」；`countBasis` 改为 `article_mentions_with_event_counts`。
- `src/components/home/TrendComparisonCard.tsx`：明细行改为「今日 125 个事件 / 441 篇 · 近3日 280 个事件 / …」，悬停说明事件数与篇数各自口径（同一事件多篇报道只计 1 个事件）。
- 验证：`tsc --noEmit` 通过，单测 207/207；生产实测 `/api/trend-comparison` 返回 countBasis 正确，前沿科技与硬件今日 125 个事件 / 441 篇、IT与软件工程 352 个事件 / 735 篇等，数字来自事件归档而非前端估算。
- 发布：release `20261126-2235`（后端 md5 `05d3e93a…`，静态 `64f72774…`），旧后端留存 `server.cjs.previous-20261126-2235`（`f353d696…`）。本次重启后服务约 22 秒才开始监听（启动时修复了 140 条证据引文缓存），期间 nginx 502，属预期。

## 2026-11-26 · 21:40 · 3.0.4 事件归档窗口说明（老文章不再显示为"未关联"）· release `20261126-2230`
- 需求（用户 2026-11-26「继续」）：查清 8,981 篇没有事件的老文章，确认是漏挂还是设计如此，并在界面上讲明白。
- 排查结论：事件落库按 `EVENT_PERSIST_WINDOW_DAYS = 14` 天、最多 3,000 篇的窗口重建（`src/utils/eventPersistence.ts`、`src/server/database/events.ts` 的 `persistCorpusEvents`），窗口外的文章按设计不参与聚类；实测未挂事件的 8,981 篇发布日期全部早于 2026-11-14，且全部 `is_external=1`。不是抓取或聚类故障，也不应为了"补齐"而扩大窗口（会把窗口外旧事件误判为消失，且 2G 机器扛不住全量重算）。
- `src/utils/processingPipeline.ts`：`ArticleProcessingFacts` 新增 `outsideEventWindow`；窗口外文章卡在「已关联来源」时，理由改为「这篇早于事件归档窗口（近 14 天），按设计不参与事件聚类」，下一步改为「仅作历史资料保留；事件档案只覆盖近 14 天内的报道」，且不提供补正文重试。
- `src/server/processingPipeline.ts`：`flagRows` 增加 `outside_window`（`a.sort_time < now - 14 天`），随状态一起返回。
- `src/components/detail/NewsDetailView.tsx`：状态条由 compact 改为完整显示，卡点原因与下一步直接可见。
- `scripts/unit.test.ts`：处理状态用例补 5 条断言（窗口外停在「已提取事实」、不可重试、理由含"事件归档窗口"、下一步含"14 天"）。
- 验证：`tsc --noEmit` 通过，单测 207/207；生产实测 `feed-1792427515585-9` 返回 stage=facts、blockedAt=sources、理由「这篇早于事件归档窗口（近 14 天），按设计不参与事件聚类」。
- 发布：release `20261126-2230`（后端 md5 `f353d696…`，静态 `5d4ea0c7…`），旧后端留存 `server.cjs.previous-20261126-2230`（`240eacad…`）；`/api/health` 200。

## 2026-11-26 · 21:25 · 3.0.3 批量补正文 · release `20261126-2220`
- 需求（用户 2026-11-26「继续」）：3.0.2 之后只有单篇重试，13,943 篇仅摘要无法批量推进；评估 P0-2 的落点是让正文真的进来。
- `src/server/processingPipeline.ts` 新增 `backfillArticleBodies({limit, budgetMs})`：按队列顺序串行抓取，每批最多 10 篇、默认 45 秒预算，篇间间隔 500ms，超预算即停；只写各篇 `content`/`contentBasis`，不触发 AI、不改事件。
- `src/server/routes/processingRoutes.ts` 新增 `POST /api/processing/backfill`（需编辑及以上角色）：与单篇重试共用忙碌标记（429 backfill_busy），每批写审计日志 `processing.backfill_batch`。
- `src/components/intelligence/ProcessingPipelinePanel.tsx`：队列上方新增「批量补正文」按钮，前端按 5 篇一小批循环（最多 20 批 / 100 篇），显示进度与成功/失败数，可随时「停止」。
- 本地实测：`limit=2` 两篇均成功（1,768 / 1,767 字），耗时 0.95s。`tsc --noEmit` 通过，单测 207/207。
- 生产实测（release `20261126-2220`，后端 md5 `240eacad…`，静态 `1c378fb8…`）：`limit=5` 5 篇全部成功（1,749–2,882 字），耗时 36.5 秒（约 7 秒/篇）；抓取前后内存 1,638→1,685 MB、负载 0.92，无异常。队列剩余 13,961 篇，按此速度全量约需 27 小时连续抓取，需分批执行。
- 发布会话：旧后端留存 `server.cjs.previous-20261126-2220`（`4adf5909…`）；`/api/health` 200。

## 2026-11-26 · 21:15 · 3.0.2 处理状态流水线（七级状态 + 正文补抓队列）· release `20261126-2150`
- 需求（用户 2026-11-26「继续」）：继续 3.0.1 未完成项，对应评估 P0-2 的完整版——处理状态要真实可查，RSS 摘要不能伪装成已完成。
- 新增 `src/utils/processingPipeline.ts`：七级状态定义（已采集 → 已提取正文 → 已提取事实 → 已关联来源 → 已交叉核验 → 已完成 AI 分析 → 已形成事件档案）与 `deriveArticleProcessingState`，每级给出达成依据；取「从已采集开始连续达成」的最高一级，不允许跳级宣称完成。独立来源不足 2 个时停在「已关联来源」，不标「已交叉核验」。
- 新增 `src/server/processingPipeline.ts`：从 articles / event_articles / events / claims / evidence / event_timeline / article_analyses 只读推导状态；`getProcessingSummary`（各级停留数 / 累计达成数 / 仅摘要数 / 双独立来源数）、`getProcessingQueue`（卡在「已采集」的文章）、`retryArticleExtraction`（重新抓原文正文，只写该文章的 content / contentBasis，不触发 AI）。
- 新增 `src/server/routes/processingRoutes.ts`：`GET /api/processing/summary`、`GET /api/processing/queue`、`GET /api/processing/article/:id`、`POST /api/processing/retry`（需编辑及以上角色，并发保护 + 审计日志 `processing.retry_body.*`）。`server.ts` 注册路由；`src/server/authMiddleware.ts` 允许游客读取 summary/queue/article。
- 新增 `src/components/intelligence/ProcessingPipelinePanel.tsx`（情报中心「查来源」）：七级漏斗（停留数 + 累计数）、仅摘要 / 双独立来源计数、待补正文队列与「重试抓取正文」按钮；挂在 `IntelligenceHubView` 来源小节、`DataSourceHealthPanel` 之前。
- 新增 `src/components/detail/ProcessingStateStrip.tsx`：文章详情页头部的七级状态条，标出卡在哪一级、为什么、下一步；可重试时直接「补正文」。挂在 `NewsDetailView` 头部、事件档案按钮之后。
- 单测（`scripts/unit.test.ts`）新增 1 条 4 组断言：仅摘要停在第一级且可重试、无事实停在第二级、字段齐全到第七级、单独立来源不得宣称已核验。207/207 通过；`tsc --noEmit` 通过；`vite build` 通过。
- 本地端到端（本地 corpus.db 副本 + headless Chrome）：处理状态统计 3,294 篇文章中 3,292 篇仅 RSS 摘要、2 篇有正文、0 篇到「已关联来源」（真实反映现状）；对 `feed-1795697615073-44` 与队列首条各重试一次，分别抓到正文 1,788 / 1,830 字，状态推进到「已提取正文」，仅摘要计数 3,292 → 3,291，刷新后保持；详情页状态条与「补正文」按钮可用。
- 发布：`20261126-2150`（后端 `server.cjs` md5 `4adf5909…`，静态 `index.html` md5 `11ca94e6…`）；旧后端留存 `/opt/jianwei/dist/server.cjs.previous-20261126-2150`（`e78daa4a…`）；重启 `jianwei` 后 `/api/health` 200（startedAt 2026-11-26T13:14:01Z）。生产复检：summary 总计 14,350 篇 / 仅 RSS 摘要 13,943 篇 / 双独立来源 42 个事件；对队列首条 `feed-1795696522789-0` 真实重试抓到正文 1,749 字、状态推进到「已提取正文」，仅摘要 13,943 → 13,942；游客可读 summary/queue/article 三个接口；线上静态包 `index-wGqc9BxH.js` 与本地构建一致。
- 故障根因（2026-11-26 20:52–21:10）：不是磁盘写满（97%，剩 1.9G），而是**内存耗尽**——2G 内存 + 2G swap 全部用尽，同机 dockerd、mysqld、多个 next-server/gunicorn/python 服务争用，20:52 与 21:04 各有 gunicorn worker 被 OOM SIGKILL，sshd/nginx 随之卡死。恢复后负载 1.29（峰值 33）。未做任何清理：磁盘余量偏紧（1.9G），`/opt/jianwei/data/backups` 占 1.5G、`/tmp/accept-conflict-3377956.db` 262MB 为历史测试残留。

## 2026-11-26 · 21:40 · 3.0.1 P0：来源归属分层、统计口径、仅摘要降级、事件档案入口 · releases `20261126-2030` / `20261126-2105` / `20261126-2135`
- 需求（用户 2026-11-26）：对首页的重新评估——先修数据问题（统计口径、来源归属、评分逻辑、RSS 状态），再谈新功能。
- 来源归属分层（`src/utils/sourceAttribution.ts`）：保留并恢复原有 `extractAttributionSources`（正文引述溯源）与媒体清单；新增 `describeSourceChain`，把「报道媒体 / 标题引用 / 原始发布主体」分开，引用方标注「原始发布待核验、不计为独立报道来源」。真实样本核对：`feed-1795664921836-43`（标题「央视新闻：问界汽车…」，来源 ithome.com）输出「本条报道来自 IT之家，标题引用「央视新闻」；原始发布主体与原始链接待核验，引用方不计为独立报道来源」。首页头条新增「来源归属」行与报道原文链接；文章页头部新增「报道：X」与「引用：Y · 原始发布待核验」徽标。
- 统计口径（`src/server/database/events.ts`、`src/utils/smartBrief.ts`、`src/utils/rankingWeights.ts`、`src/components/home/{HomeView,DailyFocusSection,TrendComparisonCard}.tsx`）：`GET /api/events/summary` 改为 `totalEvents`（事件库累计）/ `newEvents`（窗口内首次出现，= 趋势柱之和）/ `changedEvents`（窗口内发生过首次出现之后的更新）/ `windowDays` / `todayNew`；前端所有数字标注口径与窗口，词频改为「今日收录 N 篇（多标签分别计入）· 较近3日日均」，并声明与独立事件不是同一口径（`src/server/routes/analysisRoutes.ts` 增加 `countBasis`）。实测 2,958 累计 / 2,958 近 7 天新增 / 37 有变化 / 341 今日新增，趋势柱之和与新增一致。
- 评分与 RSS 状态（`src/utils/rankingWeights.ts`、`src/utils/smartBrief.ts`）：新增 `rssSummaryCap=44`——只有 RSS 摘要且单一来源的事件不能越过「值得关注」阈值 50；新增 `describeRankingCaveats`（仅摘要 / 单一来源 / 相反证据待解释）；新增 `recommendable`，可信度低的事件只展示不进入推荐位；首页显示「待核验」反向提示。`StandardModeFeed` 卡片增加「仅摘要」徽标。
- 事件档案入口：首页头条新增「事件档案」按钮（`HomeView`/`DailyFocusSection`/`App.tsx`，`EventReturnTab` 增加 `home`）；文章页头部新增「事件档案 ↗」直通事件画布。实测浏览器点击可打开同一事件（同一事件 id、证据画布、时间线）。
- 验证：`tsc --noEmit` 通过；单测 206/206（新增来源分层、仅摘要上限 2 条；更新事件概览口径断言）。生产真实浏览器 12 项与补充检查：首页口径标注、来源归属、待核验、事件档案入口、事件页、文章页报道/引用徽标、看变化/情报中心/我的关注/事件库均正常；展开「数据速览」后事件趋势与词频分开、脚注口径齐全。API 交叉核对：多文章事件 `evt_1nmi3k1` 的每篇文章反查均指向同一事件；首页独立事件数 2,958 = 数据库活跃事件 2,958。
- 发布：`20261126-2030`（后端 `server.cjs` md5 `b73538de…`，静态 `de97a970…`）、`20261126-2105`（后端 `e78daa4a…`，静态 `6197698d…`）、`20261126-2135`（仅静态 `0061d1df…`，后端仍为 `e78daa4a…`）。旧后端留存 `/opt/jianwei/dist/server.cjs.previous-20261126-2030`（`7658090b…`）与 `…-2105`（`b73538de…`）；发布后 `/api/health` 200。
- 未做（下一阶段）：正文抽取队列与处理状态流水线、事件合并/拆分运维入口、首页三区重构、事件趋势与词频的独立事件口径对齐、AI 三引擎。

## 2026-11-25 · 23:50 · 3.0 增量：双时间线、事件主体回填、事件概览 API、语料缓存按身份区分 · releases `20261125-2310` / `20261125-2345` / `20261125-2355` / `20261125-2352`
- 需求（用户 2026-11-25）：见微 Genway 3.0 下一阶段增量升级（信源治理、事件中心、双时间线、首页升级、研究工作台、连续研究、严格验收），严禁推倒重写。
- `20261125-2310`（后端，`server.cjs` md5 `54173ab9…`）：修双时间线抽取。`src/utils/eventTime.ts`——中文日期正则容忍空格（「11 月 30 日」），仅当与参考时间偏差超半年（183 天）才按跨年调整（原来所有超前 24h 的日期都被回退一年）；`scripts/unit.test.ts` 补 2 项测试（204 项全过）。启动 ingest 后快照重写时间线，线上产出 64 条 `event_time`。
- `20261125-2345`（前后端，`server.cjs` md5 `5921d4fb…`，静态包 `releases/20261125-2345`，`index.html` md5 `dea23b65…`）：新增 `GET /api/events/summary`（活跃事件总数、new/changed、按北京时间 7 日新增趋势，缓存 60s）。`src/server/database/events.ts` 增 `eventOverviewFromDb`；`src/server/routes/eventPublicRoutes.ts` 挂路由；`src/components/home/{HomeView,DailyFocusSection,TrendComparisonCard}.tsx` 首页事件概览改读事件库（实测首页独立事件 2,949 = 事件库 2,949），事件趋势与词频分开。
- `20261125-2355`（后端，`server.cjs` md5 `0ccd13d2…`）：存量事件主体/实体/来源回填。`src/server/database/events.ts` 聚合实体时在 `entityMentions` 为空时回落 `inferDefaultEntityMentions`；新增 `scripts/backfill-event-subjects.ts`（`BACKFILL_DRY_RUN` / `BACKFILL_BACKUP`），线上更新 3,200 条 payload，改前备份 `/opt/jianwei/data/backups/events-payload-backup-20261125-2310.jsonl`（871 KB）。有主体事件 239 / 2,949。
- `20261125-2352`（后端，`server.cjs` md5 `7658090b…`）：`src/server/routes/corpusRoutes.ts` 的 `/api/corpus` 增加 `Vary: Cookie, Authorization`。原因：游客态 4 条语料被浏览器缓存 15s，刚登录的同一标签页在 15s 内打开深链文章会按游客语料判定「这篇文章无法打开」（验收中真实复现）。
- 发布：服务器 `/opt/jianwei/dist/server.cjs` 逐版留存 `server.cjs.previous-<RELEASE>`（2310/2345/2355/2352），静态包仅 2345 有新版；每次发布后 `/api/health` 200，线上 `Vary` 头已生效。
- 验收：真实浏览器（Chrome headless）跑生产站点 41 项全部通过；脚本、截图、`results.json` 与报告见 `docs/acceptance/3.0/run-20261125b/`（`accept.mjs`、`REPORT.md`）。验收账号（10 个 acc-ux-/dbg-）及其会话/偏好/影子判断已删除，备份 `/opt/jianwei/data/backups/test-artifacts-cleanup-20261125.jsonl`。

## 2026-11-25 · 08:50 · 运维：发布后复核与备份压缩 · 无代码发布
- 需求（用户 2026-11-25）："继续"——核实发布后状态，处理登记在册的磁盘残余。
- 发布后复核（release `20261125-0805` 运行 40 分钟）：文章 13,219、重复组 0、`article_urls` 13,219 行一致；冲突扫描 `scanned=51 withCandidates=0`，`claim_conflicts` 仍为空（案例四生产侧仍无真实冲突）；观察窗口内入库 1,067 篇 / 18 信源。
- 生产 `/opt/jianwei/data/backups` 内 11-16 至 11-22 的 7 份每日快照与 `corpus-before-cleanfeed-20261124.db`、`corpus-before-paraphrase-20261124.db` 就地 `gzip -1` 压缩，未删除任何文件；剩余空间 943 MB → 1.8 GB。`corpus-2026-11-24…scheduled.db` 与 `dedupe-20261125.db` 保持未压缩。
- 文件：仅服务器运维，仓库改动只有本行记录与 `docs/acceptance/3.0/round9-l2-prod-20261125.md` 第 5、6 节。

## 2026-11-25 · 08:05 · 重复入库根治（URL 幂等）与决策档案冷启动修复 · release `20261125-0805`
- 需求（用户 2026-11-25）："继续"——修上一轮登记的两项残余。
- 新增 `src/server/articleKeys.ts`：按「规范化 URL + 规范化标题」定义原文键（`canonicalArticleTitle`/`articleUrlKey`），`ensureArticleUrlIndex` 建 `article_urls(url_key, article_id)` 并在表为空时从 articles 回填（生产 13,207 行）。
- 修改 `src/server/database/articles.ts`：`persistArticlesToDatabase` 在写事务里对新 id 查一次归属；撞上已有行时放弃新 id、并入存活行（保留已有内容与深度分析），内存对象同步改写 id，归档 JSON 一并更新。发布重启不再产生重复行。
- 修改 `scripts/dedupe-by-url.ts`：改用共享键函数；清理后在同一事务内重建 `article_urls`，避免键指向已删除行。
- 修改 `src/utils/topicCluster.ts`、`src/utils/decisionWorkflow.ts`：两层事件/聚类缓存除数组身份外记录数组长度，采集原地 push 新文章后强制重算（此前会返回不含新文章的旧结果）。
- 修改 `src/server/scheduler.ts`：事件快照落库挪到采集与 45 天清理之后（不再滞后一轮采集）；采集收尾后台预热一次事件聚类缓存（延迟 1.5 秒），避免 `/api/decision-cases` 首次请求重算。
- 新增单测 2 项（`scripts/unit.test.ts`）：同一原文 URL 换新 id 写入并入已有行；同一数组原地追加后事件缓存失效。
- 单测 192 项 / 190 通过（仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：release `20261125-0805`，前后端。`server.cjs` md5 `a57f52ac52111f2e9dcd0c2898f6ed53`；前端 `index.html` md5 `96d653d93507d65f36a128018be0f8e5`；静态 `/var/www/news.velolabs.top/releases/20261125-0805`，后端上一版 `dist.previous-20261125-0805`。
- 生产验证：两次发布重启后 articles 13,207 → 13,219，重复组 0（08:05 本次启动采集日志 added=2 skipped=1396），`article_urls` 13,219 行与文章数一致；事件 2,947 活跃；首页与 `/api/health` 本地/公网 200。日志 `[events] warmed decision cache in 24065ms`。登录态 `GET /api/decision-cases` 首次 0.17 秒、第二次 0.25 秒（修复前 >20 秒）。验证用临时账号 `l2-latency` 已停用（登录 401）并删除偏好/会话行。
- 报告：`docs/acceptance/3.0/round9-l2-prod-20261125.md` 第 4.3、4.4 节。

## 2026-11-25 · 07:58 · 生产登录态 L2、个人数据隔离、订阅域过滤修复与库内去重 · release `20261125-0758`
- 需求（用户 2026-11-25）："继续"——继续 3.0 验收（G7 剩余项中可做的部分）。
- 生产登录态 L2 走查（此前只有游客态）：公开注册 `l2-acceptance`（待审批）→ 管理员令牌审批 → 无头 Chrome 走查 首页整页 / 看变化 / 事件页 `evt_1v9w0cj`（比亚迪唐 EV）/ arXiv 事件 `evt_tsj5z5` / 文章页（事件档案、时间线、主张与证据、冲突与修订空态）/ 移动端 393；7 张截图在 `docs/acceptance/3.0/run-20261125/l2/`。走查后吊销会话、停用账号并删除测试个人数据行，复核登录 401。
- 个人数据隔离 9.4：两个 editor 账号实测，A 的偏好标记与暗影判断在 B 侧不可见，B 的预测为空、决策档案全 0——按账号隔离成立。同轮观察：新账号首次 `/api/decision-cases` >20 秒（冷计算），第二次 0.58 秒，登记残余。
- 修复（S2）：`src/utils/sourceSelection.ts` 的 `filterArticlesByActiveFeeds` 只接受“文章域是订阅域或其子域”。订阅地址在子域（`rss.arxiv.org`、`rss.sciencedaily.com`）而文章发在主域的源被整批滤出内存语料：启动去重看不到 → 每次重启同批 773 篇 arXiv 以新 id 再入库（观测到 3 份 1,546 行），服务端事件从不包含这些文章。改为与 `isArticleUrlAllowedForFeed` 对齐的双向父子域匹配。修复后启动采集 `added=1 skipped=1389`，arXiv 进入服务端事件（773 篇成员，活跃事件 2,935→2,947）。
- 修复（G1-01 回归）：`/opt/jianwei/data/settings.json` 仍列 `https://dedicated.wallstreetcn.com/rss.xml`，每轮采集按配置重建信源并置启用。已从配置移除（备份 `settings.json.bak-20261125`）并置 `sources.enabled=0`，“启用但从未成功”回到 0。
- 新增 `scripts/dedupe-by-url.ts`：规范化 URL + 标题相同才折叠，保留最早入库行，连带删除地区、检索索引、事件成员链接，支持 `DEDUPE_DRY_RUN=1`。生产先备份 `/opt/jianwei/data/backups/dedupe-20261125.db`，两次共删 2,439 行，articles 14,752→13,207，复算重复组 0，随后重建事件。
- 新增单测 1 项（`scripts/unit.test.ts`：订阅域在子域时放行主域文章；伪装子域不放行）。
- 单测 190 项 / 188 通过（仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：前后端 release `20261125-0758`，`server.cjs` md5 `eddcc2a11fd7a2a87d5e55793e674261`，前端 `index.html` md5 `65a1f93aaca760720921a2d798d30276`（sourceSelection 打进客户端包，故前端同发）；上一版 `dist.previous-20261125-0758`。`/api/health` 本地与公网 200，首页 200。
- 观察期中间指标（11-24 13:48 起，18 小时）：新入库 1,055 篇 / 18 信源，重复 0（修复前 87%），跨源同题 0，启用信源 27/27 成功。
- 报告：`docs/acceptance/3.0/round9-l2-prod-20261125.md`。

## 2026-11-25 · 05:20 · 案例四演练：冲突能力验证、模板错并修复、句边界截断 · release `20261125-0520`
- 需求（用户 2026-11-25）："继续"——继续 3.0 验收（G7 剩余项中可做的部分）。
- 生产冲突核对：2,926 个活跃事件中 64 个有 ≥2 条主张，共 88 个主张对逐一比较；骨架相同 10 对均为同值/同源，**满足“文字相同、数值不同、来源不同”的 0 对**——`claim_conflicts` 为 0 是语料真实状态，不是检测器失效。
- 能力演练（数据库副本，生产零写入）：把 `evt_turlyw`（充电桩）一条主张改为同句不同数值（2539.1万 / 2639.1万），`detectEventConflicts` 产出 1 条候选 → `confirmConflict` 确认 → `GET /api/events/evt_turlyw` 返回 `conflicts`（左右主张 + 原文引句 + 来源）与 `contestedClaimIds`（双方 id），链路完整。
- 修复错并：36kr 等快讯模板相同、只有公司名不同的公告（沪光/金雷/联创/英诺特/永福回购、ST闻泰/移远/马矿/中信出版异常波动、新农/汉仪、工业富联/胜宏、宇树科技/青岛啤酒、天孚/精测等）被并成同一事件。`src/utils/topicCluster.ts` 新增“模板主体守卫”：两条标题主体不同，且（去掉数字后其余文字完全相同）或（双方主体均为公司名且其余相似度 ≥0.95）时判为不同事件。全量 A/B：38 篇文章 / 15 个旧簇受影响，均为真错并；首版规则曾误拆“工信部赛迪研究院 vs 报告”“Counterpoint vs 机构”等，收紧后消失。
- 修复截断：`src/utils/feedText.ts` 新增 `truncateAtSentence`，`src/server/feeds.ts` 不再 `slice(0, 500)`，改为在句末标点截断（无标点才硬截并补“…”）；只作用于新入库，已入库 1,148 条半句摘要不追溯。
- 新增 `scripts/cluster-drill.ts`（聚类 A/B 测量）、`scripts/conflict-drill.ts`（冲突链路演练）；`scripts/unit.test.ts` 新增 3 项（截断、模板主体不并、同一实体不同写法仍并）。
- 生产复核：`evt_fp2n3r` 等 4 个事件已从多篇降为 1 篇，金雷/英诺特/汉仪/胜宏各自独立；活跃事件 2,926 → 2,935；`claim_conflicts` 0；主张 3,000、证据 3,010 不变。
- 单测 189 项 / 187 通过（新增 3 项；仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：后端 release `20261125-0520`，`server.cjs` md5 `a42d5f6422582d925b5df5b8bf44f3af`，`/api/health` 本地与公网 200；上一版 `dist.previous-20261125-0520`（`a6cbb148…`）。前端未变（`index.html` md5 `9d88c02d…`）。演练副本与临时脚本已删除。
- 报告：`docs/acceptance/3.0/round8-conflict-20261125.md`。

## 2026-11-24 · 23:45 · 摘要忠实度抽样：清洗信源模板垃圾与 HTML 实体 · release `20261124-2340`
- 需求（用户 2026-11-24）："继续"——继续 3.0 验收，做摘要忠实度语义抽样。
- 抽样：`evidence.verification='paraphrase'`（2,649 条）按信源分层各 2 条，共 32 条；从生产服务器取回 32 个原 URL（30 个可读，36kr 两篇被火山引擎反爬拦截）。
- 判读：12 条摘要为原文逐字片段、11 条与站点自身 meta description 完全一致、7 条有质量问题、2 条无法核对；**30 条可比对样本中 0 条歪曲原文**（无编造数字、无错置归因、无关键否定）。另发现 Technology Review 标题在入库后被站点改动（标题漂移，非我方改写）。
- 问题：Cloudflare CMS 占位文字（"Add your teaser here…"）、WordPress 尾注（"The post … appeared first on …"）、Inside Higher Ed “标题+作者+日期+Byline” 重复段、爱范儿公众号推广尾注被当成摘要展示；`&#8217;`/`&#8230;` 等数字实体未解码。全库影响：实体 250 篇、WP 尾注 129 篇、Byline 276 篇、爱范儿 227 篇。
- 修复：新增 `src/utils/feedText.ts`（`decodeHtmlEntities` 支持数字实体；`cleanFeedSummary` 去上述模板、去重复标题、无实质内容返回空串）；`src/server/feeds.ts` 的 RSS/Atom 解析接入；新增 `scripts/clean-feed-text.ts`（打包 `dist/clean-feed-text.cjs`）清洗存量。
- 生产清洗（备份 `/opt/jianwei/data/backups/corpus-before-cleanfeed-20261124.db`）：1,301 篇文章（标题 194、摘要 1,121、清空 125、同步转述引句 226），另补解码来源条目标题 194 篇、AI 派生摘要字段 1 篇、副标题尾注 1 篇；终态实体/尾注/占位文字均为 0。
- 残余：500 字硬截断仍在（1,148 条转述摘要句中断开，忠实截取但读感不完整）；标题漂移不追改；125 篇摘要清空后界面只显示标题。
- 单测 186 项 / 184 通过（新增 2 项；仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：后端 release `20261124-2340`，`server.cjs` md5 `a6cbb148dc41b716a815d6cfc5f7c73f`，重启后 `/api/health` 本地与公网 200；上一版 `dist.previous-20261124-2340`（`bf60d0e7…`）。前端未变（`index.html` md5 `9d88c02d…`）。
- 报告：`docs/acceptance/3.0/round7-paraphrase-20261124.md`。

## 2026-11-24 · 22:35 · 运维：清理旧 release 与旧后端包（非代码变更）
- 需求（用户 2026-11-24）："确认"——同意只保留最近几份 release 以释放磁盘。
- 删除 `/var/www/news.velolabs.top/releases/` 下 116 个旧目录：124 → 8 份，507 MB → 39 MB。保留 `20261124-220825`（current）、`20261124-214315`、`20261124-213640`、`20261124-212500`、`20261124-141500`，以及被旧备份软链引用的 `20261027-215928`、`20261018-003127`、`20261018-011330`。
- 删除 `/opt/jianwei/dist.*` 旧包 47 个（约 280 MB），保留 `dist`、`dist.previous-20261124-220825`、`dist.previous-20261124-213640`、`dist.previous-20261124-212500`。
- 结果：根分区可用 757 MB → 1.5 GB（99% → 97%）；线上首页 200、`/api/health` 200，`index.html` md5 `9d88c02d…`、`server.cjs` md5 `34604807…` 与删除前一致。
- 未动：`/var/www/news.velolabs.top/backups/` 下两条软链（`current-20261018-011330`、`current-20261018-034105`）指向 `backups/releases/…` 这一不存在的相对路径，删除前即已失效，与本次清理无关。

## 2026-11-24 · 22:10 · 安全专项：反向代理 IP、游客额度绕过、静态安全头 · release `20261124-220825`
- 需求（用户 2026-11-24）："继续"——继续 3.0 验收，做安全专项。
- 排查：全库无 `dangerouslySetInnerHTML`/`eval`/`child_process`；生产探针 9 类 SSRF 地址（127.0.0.1、169.254.169.254、100.100.100.200、file://、[::1]、localhost、0.0.0.0、localtest.me、127.0.0.1.nip.io）全部被拦截；`/api/fetch-article` 内网地址 403；未授权写接口 401；Cookie 写请求同源校验与 `SameSite=Strict` 生效；React 19 实测拦截 `javascript:` 链接并转义属性注入；恶意 mock 模型返回的 `javascript:` 证据链接被丢弃。
- 修复 S-01：`server.ts` 监听回环（nginx 反代）时 `app.set("trust proxy", 1)`（`JIANWEI_TRUST_PROXY=0/1` 可覆盖）。此前 `req.ip` 恒为 `127.0.0.1`，300 次/分钟限流与登录失败计数被全站共用；本机实测同一 XFF 达上限即拦、换 IP 放行、伪造前段 XFF 被忽略。
- 修复 S-02：新增 `src/utils/guestQuota.ts`（按真实 IP 记游客深度解读，默认 24 小时 20 次，`GUEST_DEEP_READ_IP_LIMIT` 可调），`src/server/authMiddleware.ts` 接入；`src/utils/apiClient.ts`、`src/utils/aiClientErrors.ts`、`src/hooks/useAuthSession.ts` 识别 `guest_deep_read_ip_limit` 并弹注册门。此前换 `x-jianwei-guest-id` 即可重置游客额度。生产实测 21 个不同 guest id 第 21 次被限。
- 修复 S-03：nginx `new.velolabs.top` 增加 `/etc/nginx/snippets/jianwei-security-headers.conf`（HSTS / nosniff / X-Frame-Options / Referrer-Policy），server 与三个带 `add_header` 的 location 均 include；`nginx -t` 通过后 reload，原配置备份 `/root/new.velolabs.top.bak-20261124-220926`。实测 `/`、`/index.html`、`/assets/*` 均带四类头。
- 残余风险（未修，见报告）：无 CSP；prompt 无“正文中的指令不得执行”边界（隐藏块已清洗，可见注入原样入模）；AI 证据 URL 只校验协议、可含内网地址；AI 路由限流仍为 300 次/分钟；按 IP 配额为进程内计数，重启清零。
- 单测 184 项 / 182 通过（新增“游客深度解读按 IP 记账”1 项；仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：release `20261124-220825`，`server.cjs` md5 `34604807ab504ce43cd90e20a32afa5f`，重启服务后 `/api/health` 200、首页 200，`index.html` md5 `9d88c02d0e5d9ca1bb5ad3fdc0f77d31`；上一个后端包保留为 `dist.previous-20261124-220825`。
- 报告：`docs/acceptance/3.0/round6-security-20261124.md`。

## 2026-11-24 · 21:55 · 迁移/回滚演练：修复“启动即整批删文章” · releases `20261124-213640`、`20261124-214315`
- 需求（用户 2026-11-24）："继续"——继续 3.0 验收，做迁移/回滚演练。
- 演练：在服务器 `/tmp` 复制生产库（12,324 篇文章 / 2,934 个活跃事件 / 3,010 条活跃证据），用线上同一份 `dist/server.cjs` 以空信源、无 `data/settings.json` 的环境启动。修复前：一次启动 articles 12,324 → 7,231，事件 `created=900 updated=175 retired=1316`，evidence 活跃 3,010 → 2,687。
- 根因：`filterArticlesByActiveFeeds`（`src/utils/sourceSelection.ts`）把不在启用信源下的外部文章从内存剔除；`persistArticlesToDatabase`（`src/server/database/articles.ts`）每次写库按“本次列表”`DELETE` 缺行，于是 5,093 篇文章被硬删除，事件重建跟着退役。
- 修复 1（`20261124-213640`）：`src/utils/sourceSelection.ts` 新增 `filterArticlesForConfiguredFeeds`，信源列表为空时不过滤并告警；`src/server/corpus.ts` 两处装载改用它。
- 修复 2（`20261124-214315`）：`src/server/database/articles.ts` 的 `persistArticlesToDatabase` 改为只增不删（保留归档行，界面仍只显示当前视图）。
- 复演：同样环境再启动，articles 12,324 → 12,398（只增），`integrity_check` ok；事件仍按过滤后语料退役 1,302 个（事件行保留，id 不保证恢复），列为已知残余风险。
- 回滚演练：静态 `current` 在 `20261124-212500` 与 `20261124-214315` 间切换正常（前端相同，`index.html` md5 `1a10fc92552400ac1dd0162809abc17e`）；上一个后端包 `dist.previous-20261124-213640/server.cjs` 在数据库副本上启动成功、health 200。
- 单测 183 项 / 181 通过（新增 1 项：信源为空不过滤；仍为两条既有 UI 文案断言）；`tsc`、构建通过。
- 发布：`20261124-213640`（server.cjs md5 `e455eef3f243a7d635bd1c30b6417476`）与 `20261124-214315`（md5 `43c37378da4a2df5361fb9026a5bc7d9`），均重启服务、health 200；生产数据演练前后无变化（12,399 篇 / 2,926 个活跃事件 / 3,010 条活跃证据）。
- 报告：`docs/acceptance/3.0/round5-drill-20261124.md`。

## 2026-11-24 · 20:50 · 磁盘清理：删除两份旧备份 · 无 release
- 用户确认后删除生产 `/opt/jianwei/data/backups/corpus-predeploy-20261105-214040.db`、`corpus-predeploy-20261110-223442.db`（各 224 MB），释放 448 MB，`/` 剩余约 823 MB（仍 99%）。今日 `corpus-before-paraphrase-20261124.db` 与按日调度备份保留。
- 备份保留机制本就有：`src/server/corpus.ts` 的 `BACKUP_KEEP=10`，每次备份只留最新 10 个库文件，未改代码。

## 2026-11-24 · 21:25 · L2 浏览器走查与核验徽标字号修复 · release `20261124-212500`
- 需求（用户 2026-11-24）："继续"——继续 3.0 验收，做 G7 的 L2 浏览器走查。
- 环境：生产站游客态事件页返回「这个事件暂时不可用」、内容接口 `registration_required`，无账号无法走查登录态；改在本机 `tsx server.ts`（`127.0.0.1:3107`，不联网、不调模型）用本地 `data/corpus.json` 重建 511 个事件 / 515 条证据（全部 `paraphrase`），以 1280 桌面与 393 移动设备档进行走查。
- 走查结论：页面层级、摘要转述徽标位置、冲突两列并列、移动端单列堆叠均通过；生产游客态首页「当前没有真实语料」属登录门槛。
- 发现并修复可读性问题：`src/components/detail/EventResearchPanel.tsx` 核验徽标 9px → 10px、加 `px-1.5`、`whitespace-nowrap`；`src/components/events/EventLibraryView.tsx`「核验：」行 9px/stone-400 → 10px/stone-500。
- 冲突展示验证用本机人工登记冲突（`evt_px3or1`），未写入生产库。
- 单测 182 项 / 180 通过（仍为两条既有 UI 文案断言）；`tsc` 通过。
- 发布：release `20261124-212500`（仅前端，`server.cjs` md5 仍 `7dfa7217480c8cce24dcb4b36e794334`，未重启）；`current` 已切换、`/opt/jianwei/dist` 已同步；线上 `index.html` md5 `1a10fc92552400ac1dd0162809abc17e` 与本地一致，`/api/health` ok。
- 报告：`docs/acceptance/3.0/round4-l2-20261124.md`，截图在 `docs/acceptance/3.0/run-20261124/l2/`。

## 2026-11-24 · 13:50 · 3.0 P7-3：全库引文核验 + 摘要转述标签 + 核验入链路 · release `20261124-141500`
- 需求（用户 2026-11-24）："继续"——把全库约 2,700 条 `linked` 证据逐条核验，或把逐字校验接进证据生成链路。
- 全库核验发现根因：2,710 条待核验证据中 2,620 条的“引句”与所属文章的入库摘要完全一致——摘要由分析流程生成，是转述不是原文语句，此前被当作 `linked` 引文登记。
- 生成链路：`src/types.ts` 新增证据状态 `paraphrase`；`src/utils/decisionWorkflow.ts` 无证据链时生成 `paraphrase` 并写明“转述，不是原文逐字句”；`src/server/database/events.ts` 重建保留列表加入 `paraphrase`；`src/components/detail/EventResearchPanel.tsx` 增加「摘要转述（非原文引句）」徽标。
- 存量更正：新增 `scripts/relabel-paraphrase.ts`，只把“引句=入库摘要”的行改为 `paraphrase`，不改 quote/主张/verdict。生产库 2,620 条 / 2,560 个事件（变更前备份 `backups/corpus-before-paraphrase-20261124.db`）。
- 剩余真引句 13 条逐字核验：10 条 `quote_verified`、2 条 `quote_not_found`、1 条过短；2 条 TechCrunch 改写句（加 “reportedly”、去 “roughly”）按页面原文更正（`scripts/repair-quotes-r2.ts`），旧行 `superseded_by` 保留并写 `evidence_revisions`。
- 核验入链路：新增 `src/server/quoteVerification.ts`（与脚本共用的判定规则）、`src/server/database/evidenceVerification.ts`；`src/server/scheduler.ts` 每次采集后自动核验最多 120 条待核验证据（并发 4，blocked 站点 7 天后重试）。`scripts/verify-quotes.ts` 重写为共用模块 + `--status=` + 分批落库（断点续跑）。
- 最终状态：`quote_verified` 387、`quote_too_short` 3、`paraphrase` 2,620、`quote_not_found`/`linked`/`blocked`/`unverified` 均为 0；逐字可判定证据 389 条 0 错引。
- 单测：182 项 / 180 通过（仍为两条既有 UI 文案断言）；新增 2 项（摘要式证据标 paraphrase、逐字核验规则）。
- 发布：先发 release `20261124-134800`（含后端调度与核验模块，`server.cjs` md5 `7dfa7217480c8cce24dcb4b36e794334`，服务已重启）；补上事件库页面的「摘要转述」中文标签后发 `releases/20261124-141500`（仅前端，`server.cjs` 未变，未再重启，旧包 `dist.previous-20261124-134800`）。`/api/health` ok、`/api/admin/events` 未登录 401；事件接口返回 `paraphrase` 与说明；`NewsDetailView`、`EventLibraryView` chunk 均含「摘要转述」。
- 报告：`docs/acceptance/3.0/round3-20261124.md`，证据在 `docs/acceptance/3.0/run-20261124/`。
- 运维注意：生产服务器磁盘曾只剩约 440 MB（`/opt/jianwei/data/backups` 有 2026-11-05、11-10 的旧库备份各 224 MB）。用户 2026-11-24 20:50 确认后已删除这两份旧备份，释放 448 MB，剩余约 823 MB；今日备份与 7 份按日调度备份保留。`backupCorpus` 本身只保留最新 10 个库备份（`BACKUP_KEEP=10`），磁盘仍紧（50 G 用了 47 G，其余为 /home/ubuntu 16 G、/www/wwwroot 7.5 G 等既有项目）。

## 2026-11-24 · 13:05 · P7-2 续：300 条引文复核与 16 条错引更正 · 无新 release（沿用 `20261124-124800`）
- 需求（用户 2026-11-24）："继续"——把逐字引文核验从 100 条样本扩大到 300 条，并处理发现的问题。
- 复核：300 条样本首轮 224 条命中、16 条找不到、5 条过短、55 条 blocked，可判定一致率 93.33%。
- 更正：16 条失败逐条对照来源页面原文更正；正文段落存在的取连续段落，只有元描述的取元描述。新增 `scripts/repair-quotes.ts`（6 条人工指定更正）、`scripts/repair-quotes-remaining.ts`（按域名/段落策略批量更正）、`scripts/repair-short-quotes.sql`（2 条短句）。
- 版本保留：每次更正新增 `evidence` 行，旧行 `superseded_by` + `active=0`，写 `evidence_revisions`；两条短句按 `quote_too_short` 记录，不冒充逐字核验。人工证据 `payload.manual=true`，事件快照重建时保留其 active 状态与 `claim_evidence` 链接。
- 复核结果：更正后 300 条样本 239 条逐字命中、0 条找不到、7 条过短、54 条 blocked，可判定一致率 100%；100 条复跑同样 0 错引。
- 持久化验证：在数据库副本上跑完整事件重建（2,936 事件 / 3,010 派生证据），16 条更正证据与链接仍 active，旧行仍 superseded；未在生产库做重建。
- 边界：全库约 2,700 条证据仍为 `linked`，未逐条核验；G7 仍未通过，L2 走查、7 天观察期、迁移/回滚与安全专项未执行。
- 报告与证据：`docs/acceptance/3.0/round2-20261124.md`；`quote-300-before-repair.json`、`quote-300-after-repair.json`、`quote-100-after-repair.json`。

## 2026-11-24 · 12:48 · P7-2：引文核验兜底与人工更正持久化 · release `20261124-124800`
- 引文核验增加原始 HTML 与 `<p>` 段落兜底（`sourceVerification` 返回 `rawText`/`paragraphText`），只在页面文本层逐字命中才算 `quote_verified`；反爬/壳页继续记 `blocked`，避免把正文提取漏段误判成错引。
- `evidence` 支持人工更正：`payload.manual=true` 的新证据不参与“未出现在快照就退役”的自动清理；旧行 `superseded_by` 后，快照重建也不会被重新激活；`claim_evidence` 的人工链接不被清空；`listEventClaims` 只返回 active 证据。
- 新增 `scripts/repair-quotes.ts`、`scripts/repair-quotes-remaining.ts`、`scripts/test-rebuild.ts`（重建持久化验证）与 `dist/repair-quotes*.cjs`。
- 验证：`tsc`、构建通过；数据库副本上完整重建 2,936 个事件，人工更正证据与链接保持 active；发布后 `/api/health` ok，`server.cjs` md5 `2bfb3746…` 本地/线上一致，index md5 `d707bb90…`。
- 未在生产库执行事件重建；未改动前端界面。

## 2026-11-24 · 12:36 · 3.0 P7-2：逐字引文核验 + 冲突并列/修订保留 · release `20261124-123619`
- 背景：首轮验收 G7 卡在 S2-01（冲突不可见）与 S2-02（引文未逐字核验）。
- 引文核验：新增 `scripts/verify-quotes.ts`（打包为 `dist/verify-quotes.cjs`），按来源页面正文/标题/元描述逐字比对；写 `evidence.verification`、`matched_offset`、`content_hash`。反爬挑战页与 JS 壳页记 `blocked`，不误判为错引；快照重建时保留未变引文的核验状态。`sourceRoutes` 重新提取证据链改为 `quote_verified`/`quote_not_found`，不再一律 `linked`。
- 冲突与修订：新增 `claim_conflicts`、`evidence_revisions` 表与 `evidence.superseded_by` 迁移；检测只比较“去数字后文字完全一致、来自不同独立来源”的主张，排除年份/日期/单位不相容；只登记候选，不判定谁对。管理接口支持检测、人工确认冲突、记录修订；事件详情接口返回 `conflicts`/`revisions`/`contestedClaimIds`。采集任务在事件快照落库后自动扫描 `article_count>=2` 的事件并登记候选（`detectCorpusConflicts`），不修改主张。
- 页面：文章详情页「事件档案」新增「冲突与修订」区块，确认冲突左右并列显示数值、主张、引文、来源、时间；修订显示旧值→新值，旧引文可回看；证据行显示“引文已核验/原文未找到该引文/来源不可达”等状态。
- 验收（100 条引文样本）：78 条逐字命中、6 条原文找不到该句、1 条过短、15 条 blocked；可判定 84 条，一致率 92.86%，达到 ≥90%，但 6 条真实错引使“错引=0”不成立，G7 仍不通过。
- 冲突验收：生产 54 个多文章事件按保守规则扫描得 0 条真实冲突，未写入虚构数据；隔离库构造 120 亿 vs 130 亿确认冲突、110 亿→120 亿修订，API 实测两说并列且旧值保留（`conflict-revision-test.json`）。
- 文件：`src/types.ts`、`src/utils/decisionWorkflow.ts`、`src/utils/claimConflicts.ts`、`src/server/database/connection.ts`、`src/server/database/events.ts`、`src/server/database/claimConflicts.ts`、`src/server/sourceVerification.ts`、`src/server/routes/sourceRoutes.ts`、`src/server/routes/eventPublicRoutes.ts`、`src/server/routes/eventCenterRoutes.ts`、`src/components/detail/EventResearchPanel.tsx`、`scripts/verify-quotes.ts`、`scripts/detect-conflicts.ts`、`scripts/unit.test.ts`、`src/server/scheduler.ts`。
- 单测：180 项 / 178 通过（仍为两条既有 UI 文案断言）；`tsc` 与构建通过。
- 发布：release `20261124-123619`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-123619`；`jianwei.service` 已重启，`/api/health` ok；线上 index md5 与本地一致，`NewsDetailView` chunk 含「冲突与修订」。管理接口未登录 401。
- 报告：`docs/acceptance/3.0/round2-20261124.md`；证据 `quote-100.json`、`conflict-scan.txt`、`conflict-revision-test.json`。

## 2026-11-24 · 12:19 · 3.0 P7 首轮验收执行（L0/L1 + 数据侧核验）· 无代码发布
- 需求（用户 2026-11-24）："继续"——P7：按 `docs/acceptance-3.0.zh.md` 执行分阶段验收。
- 新增 `docs/acceptance/3.0/report.md`：首轮验收报告（覆盖矩阵、缺陷登记、四案例数据侧结果）。结论：G7 不通过，登记 4 项 S2 能力缺口（冲突不可见、引文未逐字核验、来源类型单一、event_time 为 0）。
- 证据目录 `docs/acceptance/3.0/run-20261124/`：`l0-unit-tests.txt`（178 项 / 176 通过）、`l1-api-checks.txt`（12 条真实请求全部符合预期）、`db-snapshot.txt`（事件 2,935 活跃、主张 3,000、证据 3,010、时间线 8,389、event_time 0）、`perf-samples.txt`（p95 188ms，时间戳与库一致）、`anti-fake-scan.txt`（新增页面无 mock/硬编码计数/评分字段）、`cases-data.txt`（四案例数据侧统计）。
- 数据修正（G1-01）：信源 `dedicated.wallstreetcn.com`（`feed_942d3843f7`）启用但从未成功采集，违反验收方案 6.1；已置 `enabled=0`，复算「启用但从未成功」= 0。未删除该源，URL 保留，修复后可重新启用。
- 后端与前端均未改动：无新 release，未重启服务；数据库仅改这一行 `sources.enabled`（可逆）。
- 未执行（不是通过）：L2 浏览器走查、7 天观察期、L3 端到端、迁移/回滚演练、安全专项、四案例官方原文与人工判读。

## 2026-11-24 · 12:15 · 3.0 P6-2 个人判断档案（复评只追加，不覆盖旧判断）· release `20261124-121505`
- 需求（用户 2026-11-24）："继续"——P6-2：个人判断档案与关注清单再评估；写下的判断不被后续复评覆盖。
- `src/types.ts`：新增 `PersonalJudgment` / `JudgmentBaseline` / `JudgmentReview` / `JudgmentStatus`——判断固定当时的文章、主张、来源分组基线；复评带独立 id、触发方式、新增文章、主张状态变化、新来源分组与本次状态快照。
- `src/utils/judgmentReview.ts`（新增）：`createPersonalJudgment()` 固化基线；`diffAgainstBaseline()` / `appendJudgmentReview()`——复评以「上次复评看到的快照」为基准（第一次复评对比判断基线），只追加记录，判断正文与基线不改；没有变化就如实写「没有新增文章 / 主张状态无变化」；`judgmentHorizonPassed()` 只提示观察期已到，不自动裁决。全部为确定性计算，不调用 AI。
- `src/hooks/useUserPrefsStore.ts`：新增 `personalJudgments` 本地状态，随 `/api/preferences` 一起读写（登录用户存服务端，游客只存本机）。
- `src/components/events/EventJudgmentPanel.tsx`（新增）：事件库详情里的「我的判断」——写判断（问题/判断/依据/信心/观察期）、按事件列出判断、复评按钮（重新拉取事件详情后追加复评）、标记已验证/已推翻（作为结果复评追加，不改写正文）；显示基线与观察期状态。
- `src/components/events/EventLibraryView.tsx`：在主张-证据与成员文章之间接入判断面板。
- `scripts/unit.test.ts`：新增 1 项（基线固化、复评新增文章/主张状态变化/新来源分组、第二次复评以首次快照为基准、结果标注只改状态不改正文、原对象不被修改）；累计 178 项。
- 后端无改动：`server.cjs` md5 仍为 `cd5ebef5…`，未重启服务。
- 发布：`releases/20261124-121505`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-121505`。
- 验证：`tsc`、构建通过；单测 178 项 176 通过（仅剩两条既有 UI 文案断言失败，未触碰）；线上 `/` 200、`/api/health` 200；EventLibraryView chunk md5 `ba971d84…` 与服务端一致且包含「我的判断」。
- 说明：关注清单的既有再评估（`eventFollow` 版本快照）本来就是在 `markSeen` 时追加版本、不删除旧判断，本次未改动；判断目前只在事件库页面手动复评，还没有到观察期或事件更新时的自动提醒。

## 2026-11-24 · 12:07 · 3.0 P6-1 文章页接入事件档案 + 汇率换算口径统一 · release `20261124-120707`
- 需求（用户 2026-11-24 体验评估）：当前文章详情页「有研究工具的外形，还缺研究过程」；建议顺序第 1 步是把文章页改成事件研究页；同时指出同一金额出现两种人民币换算（233.8/1871 与 248.50/1988）。
- `src/server/database/events.ts`：新增 `findEventByArticle()`——按文章 id 查所属活跃事件，无归属返回 null。
- `src/server/routes/eventPublicRoutes.ts`：新增 `GET /api/events/by-article/:articleId`（归属事件 + 主张证据 + 时间线 + 独立性分组；无归属 404）；详情组装抽成 `eventDetailPayload()`，`/api/events/:id` 行为不变。
- `src/components/detail/EventResearchPanel.tsx`（新增）：文章详情页的「事件档案」面板——事件 id/文章数/来源数/独立来源、时间线（按明确来源分列，超 6 条可展开）、主张与证据（verdict + 首条证据引文 + 原文链接，超 3 条可展开）、来源独立性分组；文章不属于任何活跃事件时不渲染任何占位。
- `src/components/detail/NewsDetailView.tsx`：在标题/副标题之后、五分钟简报之前插入事件档案面板。
- `src/utils/currencyLocalize.ts`：新增 `hasSourceConversion()`——识别原文自带的美元→人民币换算；`CNY_RATE_NOTE` 改为「固定估算，非实时汇率；原文自带换算时以原文标注为准」。
- `src/components/common/KeyTermHighlight.tsx`：同一段文本里原文已给换算时，不再叠加系统 7.1 估算，避免同一金额两个数字。
- `src/server/deepEndpoints.ts`：深度解构润色提示词增加【金额规则】——保留原文币种与数值，原文没有换算不得自行换算，原文自带换算照录并注明「原文换算」。
- `scripts/unit.test.ts`：新增 1 项（原文自带换算的括号式/逗号式识别；无换算与纯人民币不误判）；累计 177 项。
- 后端有改动：`server.cjs` md5 `cd5ebef5…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-120707`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-120707`。
- 验证：`tsc`、构建通过；单测 177 项 175 通过（仅剩两条既有 UI 文案断言失败，未触碰）；线上实测柯达 Slide Tag 文章 `feed-1795408462641-30` → 所属事件 `evt_tgzh7x` 200（1 篇文章、1 个独立性分组 `domain:ithome.com`、1 条 supported 主张、3 条时间线：event_first_seen/published_at/snapshot_written），不存在文章 404，`GET /api/events?limit=1` 200，事件详情 200，`/api/admin/events` 未登录仍 401，`/api/health` 200；NewsDetailView chunk md5 `ebb1ecae…` 与服务端一致且包含「事件档案」。
- 说明：该文章没有 `first_ingested_at`（历史行，P4 前入库），因此时间线没有 ingested_at，未补造；汇率不一致的成因是原文（IT之家）自带 233.8/1871，而界面按固定 7.1 估算出 248.50/1988，本次改为「原文自带换算时不叠加系统估算」并在提示词层禁止模型自行换算；其余评估项（多源核验尝试记录、事件↔历史关联、因果六层、连续研究、个人判断）状态与计划见 `docs/audit-3.0.zh.md` §11。

## 2026-11-24 · 07:05 · 3.0 P5 用户侧事件库页面（公开只读接口 + 前端页面）· release `20261124-070540`
- 需求（用户 2026-11-24）："继续"——P5：用户侧事件页，能看到时间线、主张-证据与来源独立性。
- `src/server/database/events.ts`：新增 `searchPersistedEvents()`（仅活跃事件，标题 LIKE 过滤，通配符已转义）与 `isActiveEvent()`。
- `src/server/routes/eventPublicRoutes.ts`（新增）：公开只读 `GET /api/events`（limit/offset/q）与 `GET /api/events/:id`（活跃事件详情：成员文章、主张证据、时间线、独立性分组；退役事件 404；注释说明不推测事件时间）。
- `server.ts`：注册公开事件路由。
- `src/server/authMiddleware.ts`：游客可读白名单加入 `/events` 与 `/events/*`（与首页/情报中心同级，未登录可看；未改动别的接口）。首轮部署后发现公开接口被 401 拦下，按此修正后重新发布。
- `src/components/events/EventLibraryView.tsx`（新增）：事件库页面——搜索、事件列表、事件详情（来源独立性分组、时间线按来源标签、主张-证据含引文与原文链接、成员文章）；空态与加载态明确，不显示假数据。
- `src/types.ts`：`PrimaryNavTab` 增加 `events`；`src/components/Header.tsx`：「更多」菜单新增「事件库」入口；`src/App.tsx`：懒加载并渲染事件库页面。
- `scripts/unit.test.ts`：无新增（本阶段为接口与页面接线，逻辑已在 P1–P4 覆盖）；累计 176 项。
- 后端有改动：`server.cjs` md5 `b71faa76…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-070540`（同日前一个包 `20261124-070352` 因游客白名单未生效被替换），`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-070540`。
- 验证：`tsc`、构建通过；单测 176 项 174 通过（仅剩两条既有 UI 文案断言失败，未触碰）；临时库 HTTP 实测 `GET /api/events` 200（2 条真实事件）、详情 200（claims/timeline/groups 均返回）、不存在 id 404；线上实测 `GET /api/events?limit=3` 200（真实事件 NASA 月球核反应堆，1 篇文章）、详情 200（1 条主张 / 4 条时间线 / 1 篇成员文章 / 1 个独立性分组，时间线含 event_first_seen / ingested_at / published_at / snapshot_written）、不存在 id 404、`/api/admin/events` 未登录仍 401、`/api/health` 200；EventLibraryView 与 AdminConsoleView chunk 的 md5 与服务端一致。
- 说明：用户侧只展示活跃事件；退役事件仍只在管理台按 id 可查；页面所有数字直接来自库里真实行，不预置任何示例事件。

## 2026-11-24 · 06:56 · 3.0 P4 双时间轴落库（时间来源分列，不猜日期）· release `20261124-065614`
- 需求（用户 2026-11-24）："继续"——P4：event_time / published_at / updated_at / ingested_at 严格分开，缺什么就不写什么。
- `src/server/database/connection.ts`：新增表 `event_timeline`（id 稳定、kind、at、label、来源名/URL、文章 id、payload、active）；`articles` 增列 `first_ingested_at`（ALTER TABLE，历史行留空，不拿写入时间冒充首次入库）。
- `src/server/database/articles.ts`：入库时写入 `first_ingested_at`，重复入库保留首次值不被覆盖。
- `src/utils/eventPersistence.ts`：新增纯函数 `buildTimelineEntries()`——`published_at` 只取原文发布时间、`ingested_at` 只取真实首次入库时间、`event_first_seen` / `snapshot_written` 取事件快照自身；缺字段不生成条目；`event_time` 只留给原文明确给出的事件发生时间，本期完全不自动生成（不猜）。
- `src/server/database/events.ts`：`persistEventSnapshots()` 同一事务落时间线，重复重建幂等（同一天 `snapshot_written` 稳定，跨天旧条目退役）、离开快照只退役不删除；新增 `listEventTimeline()`（可按 kind 过滤）与 `timelineSummary()`。
- `src/server/routes/eventCenterRoutes.ts`：新增 `GET /api/admin/events/:id/timeline?kind=`；列表接口增加 `timelineStats`。
- `src/components/admin/tabs/EventsTab.tsx`：事件详情新增「时间线」区块（按真实时间升序、每条带时间来源标签与原文链接），统计卡新增时间线条目；页面注明"原文未给出事件发生时间时不做推测"。
- `scripts/unit.test.ts`：新增 2 项（只落真实时间字段、缺时间不编历史）；累计 176 项。
- 后端有改动：`server.cjs` md5 `2d5efafa…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-065614`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-065614`。
- 验证：`tsc`、构建通过；单测 176 项 174 通过（仅剩两条既有 UI 文案断言失败，未触碰）；临时库演练——8 条时间线（event_first_seen 2 / published_at 2 / ingested_at 2 / snapshot_written 2，无 event_time）、同一天重复重建计数不变、跨天旧 `snapshot_written` 退役只剩 1 条、没有发布时间/入库时间的文章不补造条目、kind 过滤正确；线上启动重建 `[events] persist: … in 1797ms`，`event_timeline` 活跃 8,383 条（event_first_seen 2,935 / published_at 2,513 / snapshot_written 2,935；其余事件没有原文发布时间，故无 published_at，不补造），`articles.first_ingested_at` 已有 351 条（本次新采集），`ingested_at` 条目会随下一次重建出现；`/api/health` 200、未登录 timeline 接口 401、管理台 chunk md5 一致（`fc87f04e…`）。
- 说明：历史文章没有留存首次入库时间，`ingested_at` 从本次起才有；`updated_at` 作为文章行最后写入时间仅存于 articles 表，事件时间线不把它伪装成事件发生时间。

## 2026-11-24 · 06:47 · 3.0 P3 Claim/Evidence 落库（主张-证据图 + 引文回溯 + 独立性分组）· release `20261124-064708`
- 需求（用户 2026-11-24）："继续"——P3：主张与证据落库，带原文引用可回溯与独立性分组。
- `src/server/database/connection.ts`：新增三张表——`claims`（主张：文本、verdict、confidence、生成方式、证据数、active、payload）、`evidence`（证据：关系、来源类型/名称/URL、发布时间、原文引文、核验状态、匹配偏移、内容哈希、独立性分组、备注、active）、`claim_evidence`（主张-证据链接）；只增不改。
- `src/server/database/events.ts`：`persistEventSnapshots()` 在同一事务里落库主张与证据——只写既有派生结果（`buildEventArtifacts` 产物），不生成新内容；证据独立性分组复用 `sourceGroupKey`；链接表按主张重建（重复重建幂等）；快照中消失的主张/证据只退役不删除。新增 `listEventClaims()`（按主张带出证据、引文、核验状态、分组键）与 `claimEvidenceStats()`（主张/证据/逐字核验/独立性分组/无证据主张计数）。`PersistStats` 增加 claims/evidence/claimsRetired/evidenceRetired。
- `src/utils/eventPersistence.ts`：新增纯函数 `evidenceIndependenceGroup()`（同一通讯社/同一来源地址归一组）。
- `src/server/routes/eventCenterRoutes.ts`：新增 `GET /api/admin/events/:id/claims`；列表接口增加 `claimStats`。
- `src/components/admin/tabs/EventsTab.tsx`：统计卡新增主张/证据/逐字核验；事件详情新增"主张与证据"区块（verdict、生成方式、逐步证据的关系/来源/原文链接/独立性分组/引文/核验备注）；重建结果行显示本次写入与退役的主张/证据数。
- `scripts/unit.test.ts`：新增 1 项（同社不同域名归一组、不同来源分开、无来源归 unknown-source）；累计 174 项。
- 后端有改动：`server.cjs` md5 `6e9efa05…`，已重启 `jianwei.service`（06:42:47，服务器本地时间）。
- 发布：`releases/20261124-064708`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-064708`。
- 验证：`tsc`、构建通过；单测 174 项 172 通过（仅剩两条既有 UI 文案断言失败，未触碰）；临时库演练——首写 2 主张/3 证据、二次重建计数稳定不重复、合并后主张归属主事件（2 条同挂 evt_7t47mv）、撤销后各回原事件（1/1）、事件退役时主张 1/证据 2 同步退役且不再出现在详情、引文与独立性分组（group-xinhua / domain:reuters.com）原样落库；线上启动采集 `[events] persist: … in 555ms`（含主张证据），`claims` 3,000（活跃 3,000，覆盖 2,935 个事件）、`evidence` 3,010、`claim_evidence` 3,010、独立性分组 22 个、`quote_verified` 0（上游派生目前只产出 linked/unverified，未伪造核验状态）；`/api/health` 200、未登录事件接口与 claims 接口均 401、管理台 chunk md5 一致（`877a2442…`）。
- 说明：核验状态按上游派生原值落库，不升级、不猜测；claim/evidence 尚未提供人工编辑（后续阶段）；合并/拆分对 claim 的处理沿用 P2-2 规则（合并并集、拆分不跟随）。

## 2026-11-24 · 06:35 · 3.0 P2-2 人工合并/拆分 + 重建尊重人工决定 · release `20261124-063512`
- 需求（用户 2026-11-24）："继续"——P2-2：人工合并/拆分写入后，重建必须尊重而不是覆盖。
- `src/server/database/connection.ts`：新增表 `event_overrides`（kind、payload、active、actor、created_at、deactivated_at）；只增不改。
- `src/utils/eventPersistence.ts`：新增 `EventOverrideRecord` 与 `applyEventOverrides()`（纯函数）——合并把来源事件文章并入目标并重算来源计数，来源事件退出快照；拆分把指定文章移入新事件（id 由文章集合 sha1 决定，标题可用人工给定或取首篇），claim/evidence 不复制（尚未落库，宁可为空不编造归属）；无效决定跳过并计数。
- `src/server/database/events.ts`：新增 `createMergeOverride()` / `createSplitOverride()`（校验目标与成员、拒绝整事件拆走）/ `deactivateOverride()`（软删除，不物理删）/ `listActiveOverrides()` / `listOverrides()`；`persistCorpusEvents()` 重建时先派生、再应用生效中的人工决定；修复：撤销后派生结果重新出现曾退役的事件 id 时按"重新激活"处理（原实现会撞 `UNIQUE constraint failed: events.id`，演练复现后修复，并在 `event_edits` 记 `update {reactivated:true}`）；`eventPersistStats().members` 改为只统计活跃事件的成员关系。
- `src/server/routes/eventCenterRoutes.ts`：新增 `GET /api/admin/events/overrides`、`POST /api/admin/events/:id/merge`、`POST /api/admin/events/:id/split`、`POST /api/admin/events/overrides/:id/undo`，均沿用管理员校验，成功后立即重建并回传真实统计；详情路由补限流。
- `src/components/admin/tabs/EventsTab.tsx`：事件列表勾选两条以上合并（第一条为主）；详情勾选文章拆分并填新标题；新增"人工决定"面板显示生效/已撤销并可一键撤销；提示文案更新为已支持合并/拆分。
- `scripts/unit.test.ts`：新增 4 项（合并并入并重算来源、目标缺失跳过、拆分生成新事件且 claim 留空、拒绝整事件拆走）；累计 173 项。
- 后端有改动：`server.cjs` md5 `e1eb55c4…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-063512`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-063512`。
- 验证：`tsc`、构建通过；单测 173 项 171 通过（仅剩两条既有 UI 文案断言失败，未触碰）；临时库全流程演练——合并后活跃 3→2、成员关系 4、二次重建 0 变更（幂等）、来源事件保留为历史；拆分后新增子事件、父事件留下其余文章；撤销合并后派生结果完整恢复（3 个派生 id 全部回到活跃、成员 4），`event_edits` 依次出现 create → membership → merge → split → update(reactivated) → membership；线上启动采集日志 `[events] persist: created=1 updated=0 retired=1 members+1 in 380ms`，`events` 2,936（活跃 2,935）、`event_articles` 3,001、`event_edits` 5,873、`event_overrides` 0；`/api/health` 200、未登录 `/api/admin/events` 与 `/overrides` 均 401、管理台 chunk 与服务端文件 md5 一致（`110394cf…`）。
- 说明：人工决定本身写库、撤销是软删除；重建窗口仍为 14 天/3,000 篇；事件派生规则未改。

## 2026-11-24 · 06:30 · 3.0 P2-1 事件落库（events / event_articles / event_edits）· release `20261124-062858`
- 需求（用户 2026-11-24）："继续"——进入 P2：事件中心落库。
- `src/server/database/connection.ts`：新增三张表——`events`（稳定 id、标题、状态、首次/最近变化、文章/来源/独立来源计数、active、派生载荷）、`event_articles`（事件成员关系）、`event_edits`（create/update/membership/retire 逐条留痕）；不改任何既有表。
- `src/utils/eventPersistence.ts`（新增）：纯函数——`diffMembership()`、`selectRecentArticles()`、窗口常量（14 天、3,000 篇）。
- `src/server/database/events.ts`（新增）：`persistEventSnapshots()`——复用既有聚类引擎（`buildEventBundles`）结果落库，成员/状态变化逐条写 `event_edits`，快照中不存在的事件标记退役（不删除）；`persistCorpusEvents()` 按固定窗口重建（口径固定，避免误退役）；列表/详情/统计查询。
- `src/server/routes/eventCenterRoutes.ts`（新增）+ `server.ts`：`GET /api/admin/events`、`GET /api/admin/events/:id`、`POST /api/admin/events/rebuild`，挂在 `/api/admin` 下沿用管理员校验。
- `src/server/scheduler.ts`、`src/server/routes/corpusRoutes.ts`：每次真实采集（定时/手动）后重建事件快照；手动 ingest 另记审计事件。
- `src/components/admin/tabs/EventsTab.tsx`（新增）+ `AdminConsoleView.tsx`、`adminTypes.ts`：管理台新增"事件中心（落库）"——统计卡、事件列表、成员与变更留痕详情、重建按钮；页面明确标注人工合并/拆分在 P2-2 提供。
- `scripts/unit.test.ts`：新增 2 项（成员差异、重建窗口）。
- 后端有改动：`server.cjs` md5 `84c47280…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-062858`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-062858`。
- 验证：`tsc`、构建通过；单测 169 项 167 通过（仅剩两条既有 UI 文案断言失败）；临时库生命周期演练（首建 2 / 幂等 0 变更 / 加成员+退役 1 且留痕顺序正确）；线上启动采集后 `events` 活跃 2,935（多篇事件 56）、`event_articles` 3,000、`event_edits` 5,870（create 2,935 + membership 2,935），持久化耗时 176ms；`/api/health` 200、未登录 `/api/admin/events` 401、管理台 chunk 与服务端文件 md5 一致且含新文案。
- 说明：事件派生规则未改，id 仍由聚类锚点文章决定；本增量只做"有稳定 id、有成员表、有变更留痕"的持久化，人工合并/拆分（会写入 event_edits 并被重建尊重）留到 P2-2。

## 2026-11-24 · 06:22 · 3.0 G1 信源接通矩阵（工具 + 基线，未发布）
- 需求（用户 2026-11-24）："继续"——进入 G1 验收：真实接通矩阵与失败/重试核查。
- `scripts/acceptance/source-matrix.mjs`（新增）：只读脚本——按注册表逐源探测启用来源（可 `--probe-all`），输出 JSON/Markdown 矩阵（每层注册/启用/探测/成功/失败、成功率、逾期、失败原因）；不写库、不改配置；从执行主机本机发出探测。
- `docs/g1-source-matrix.zh.md`（新增）：G1 基线报告——生产环境实测 28 条启用来源，成功 26（92.9%），失败 2（`cnbc.com` fetch failed、`hnrss.org` 搜索地址 502）；重试/幂等演练（首轮入库 1,041，重跑新增 0 跳过 1,042；故障源重试 2 次并如实记录）；7 天观察期从 2026-11-24 起算第 1 天。
- G1 判定：未通过（部分达成）——矩阵、重试、幂等通过；L6 启用 0 条、L3 仅 2 条启用、成功率待 7 天复算，需外部动作（启用新源、处理两条失效 feed）。
- 本次无前端/后端运行代码改动，未发布新 release；线上保持 `20261124-061013`。
- 验证：脚本在临时库与线上库均跑通（线上用服务同款 Node v22.23.3 + `--experimental-sqlite`）；JSON/MD 落盘于服务器 `/tmp/source-matrix.{json,md}`。

## 2026-11-24 · 06:12 · 3.0 P1-3 频次分档 + 单源依赖度 + 覆盖日快照 + 补第 3/6 层信源 · release `20261124-061013`
- 需求（用户 2026-11-24）："继续"——P1-3：补第 3/6 层真实信源、采集频次分档，并给覆盖观察期留下真实逐日数据。
- `src/data/sourceCatalog.ts`：新增 9 条目录源（默认停用，注册但不自动采集）——第 3 层：White House 总统行动、Federal Register 最终规则、GOV.UK 新闻公告、欧盟委员会新闻、欧洲央行新闻；第 6 层：Techmeme、Hacker News 首页、Lobsters、Product Hunt。每条元数据带国家/地区/语言/类型；`SourceRegistryMeta.sourceType` 增加 `aggregator`。`defaultEnabled:false` 不影响现有默认 feed 列表。
- 九条 URL 发布前逐个实测：均返回合法 RSS/Atom（200，含条目）。测试中放弃的三条不给注册表：BLS（403）、GOV.UK 旧路径（404）、Federal Register 旧查询（500），改用可用的正式地址。
- `src/utils/sourceRegistry.ts`：新增 `defaultCadenceMin()`（按类型/层级给采集间隔：官方 12h、研究 24h、企业 6h、社区/聚合 2h、通讯社 1h）、`cadenceLabel()`、`cadenceStatus()`（启用+已定档+有成功记录才判断，容忍 3 倍间隔）；新增 `buildSourceConcentration()`（头部份额、前五份额、HHI、≥40% 单源依赖，份额以全部文章为分母）。
- `src/server/database/connection.ts`：新增表 `source_coverage_daily`（每日一行：注册/启用/已检查/正常/失败/长期未成功/语料来源数/文章数/头部份额/HHI），只增不改。
- `src/server/database/sources.ts`：播种时写入频次（仅补 `update_frequency_min` 为空的旧行，不覆盖人工设定）；`corpusSourceStats` 默认取全量；新增 `writeCoverageSnapshot()`（按北京时间日期幂等 upsert）与 `listCoverageHistory()`；覆盖率载荷增加 `concentration` 与 `history`。
- `src/server/scheduler.ts`、`src/server/routes/corpusRoutes.ts`：每次真实采集后刷新当天快照（定时与手动都覆盖）。
- `src/server/routes/sourceRegistryRoutes.ts`：`/api/admin/sources/coverage` 返回依赖度与逐日历史。
- `src/components/admin/tabs/SourcesTab.tsx`：新增"单源依赖度"卡片（头部份额/前五/HHI/有名字来源数，单源依赖警示）、"覆盖逐日快照"表（最近 14 天）、注册表增加"频次"列与"逾期"标记；表格注明缺行表示当天没有数据、不补造。
- `scripts/unit.test.ts`：新增 4 项测试（频次分档与文案、逾期判断含停用不计、依赖度份额/HHI/单源阈值、空语料不编数字）。
- 后端有改动：`server.cjs` md5 `f1c238f5…`，已重启 `jianwei.service`。
- 发布：`releases/20261124-061013`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-061013`。
- 验证：`tsc`、构建通过；单测 167 项 165 通过，仅剩两条既有 UI 文案断言失败（未触碰 Header/HomeView）；临时库播种 29 条、二次播种 0 变更、频次无空值、同日快照两次写入仍只有一行、空语料依赖度为 0 不编数；线上重启后 `sources` 44 条（35 + 9 新）、启用 28、频次无空值、第 3 层 7 条 / 第 6 层 4 条，`source_coverage_daily` 已写入当天真实数据（注册 44 / 启用 28 / 已检查 28 / 正常 27 / 失败 1 / 文章 12,329）；`/api/health` 200、未登录管理接口 401、管理台 chunk 200 且含新文案。
- 说明：新增的 9 条信源当前为"注册·停用"，要在信源设置里启用后才会被采集并回填时间戳——这是有意的，先验证地址再开采集，不影响现有 28 条在线来源。

## 2026-11-24 · 05:24 · 3.0 P1-2 采集结果回填来源时间戳 · release `20261124-052056`
- 需求（用户 2026-11-24）："开始"——继续 P1：让信源健康状态从"未检查"变成真实数据。
- `src/server/database/sources.ts`：新增 `recordSourceRunResults()`——按 URL 精确匹配，成功写 `last_success_at`、失败写 `last_failure_at`；注册表没有的 URL 不凭空新增；`NO_PERSIST` 下不写。
- `src/server/scheduler.ts`：定时/启动采集完成后回填逐源结果。
- `src/server/routes/corpusRoutes.ts`：手动 `/api/feeds/ingest` 同样回填。
- 后端有改动：`server.cjs` md5 `d059367c…`，已重启 `jianwei.service`（启动采集已执行）。
- 发布：`releases/20261124-052056`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-052056`。
- 验证：临时库回填（成功/失败各 1 条写入对应时间，未知 URL 被忽略，健康计数 2 已检查 / 1 失败）；线上重启后 `sources` 35 条（20 条目录源 + 15 条设置内历史 feed），启用 28 条，27 条有成功时间戳，1 条失败（`dedicated.wallstreetcn.com`，`last_failure_at` 已记录）；15 条历史 feed 无国家/语言，页面如实显示"未标注"；`/api/health` 200。

## 2026-11-24 · 05:22 · 3.0 Phase 0 审计 + P1-1 信源注册表与覆盖矩阵 · release `20261124-051931`
- 需求（用户 2026-11-24）："开始"——按 3.0 提示词从 Phase 0 审计做起，审计后直接进入第一阶段开发。
- `docs/audit-3.0.zh.md`（新增）：Phase 0 现状审计——架构/27 张表/102 个接口/数据流实况、A–F 功能地图（逐项代码证据）、与 3.0 目标差距映射、R1–R8 风险、只增不改的迁移计划、P1–P7 实施计划。核心结论：事件/事实/证据目前是"每次请求即时派生"、不落库；信源只有 21 条 RSS、5 个领域；研究装置（契约/校准/复盘/AAR）是最完整的部分，应复用。
- `src/server/database/connection.ts`：新增表 `sources`（层/国家/地区/语言/类型/独立来源组/接入方式/许可/启用/成功与失败时间戳）与索引；不改既有表。
- `src/data/sourceCatalog.ts`：新增 `SOURCE_REGISTRY_META`（20 条目录源的六层位置、国家/地区、语言、内容类型）与 `fallbackRegistryMeta`。
- `src/utils/sourceRegistry.ts`（新增）：纯函数——健康状态（只认真实时间戳，无记录=未检查）、覆盖率汇总（六层/国家/语言/类型/领域，全部由行数据算出）、覆盖空缺提示；`SOURCE_STALE_DAYS = 7`。
- `src/server/database/sources.ts`（新增）：幂等播种（目录源 + 设置里不在目录的 feed URL）、注册表列表、语料实际来源名计数（articles 表）、覆盖率载荷；`NO_PERSIST` 下跳过写入。
- `src/server/routes/sourceRegistryRoutes.ts`（新增）：`GET /api/admin/sources`、`GET /api/admin/sources/coverage`；挂在 `/api/admin` 下沿用既有管理员校验。
- `server.ts`、`src/server/database/index.ts`：挂载与导出。
- `src/components/admin/tabs/SourcesTab.tsx`（新增）：管理台"信源中心与覆盖矩阵"——注册/启用/已检查/未检查计数、六层覆盖条、按国家/语言/类型/领域分布、空缺提示、注册表（含健康徽标）、语料实际来源前 30（绿点=已登记、灰点=未登记）。
- `AdminConsoleView.tsx`、`adminTypes.ts`：新增 `sources` 标签页。
- `scripts/unit.test.ts`：新增健康状态与覆盖率单测 3 项（六层/国家/语言/类型、空表不编数字、未检查语义）。
- 后端有改动：`server.cjs` md5 `03dbd90b…`，已重启 `jianwei.service`；线上库已建 `sources` 表。
- 发布：`releases/20261124-051931`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261124-051931`。
- 验证：`tsc` 通过、构建通过；单测 163 项 161 通过（2 项失败为既有 UI 文案断言：`导航降噪` 与 `信任余项`，涉及 Header/HomeView 的旧文案，与本次无关，未改动）；临时库播种幂等（首次插入 20、后续 0 变更，20 条：L1=3/L2=5/L3=2/L4=7/L5=3/L6=0）；本地实例 `GET /api/admin/sources` 200 且返回 20 条、coverage 正确；线上 `https://new.velolabs.top/api/health` 200（重启于 05:19 +08），未登录访问 `/api/admin/sources` 401（路由已挂载），`index.html` md5 `6c87321f…` 与本地一致，`AdminConsoleView-yMSm992t.js` 200 且含"信源中心与覆盖矩阵"与 `sources/coverage`，线上库 `sources` 表存在。
- 注：健康状态当前全部显示"未检查"——采集任务尚未回填 last_success_at/last_failure_at，这是如实状态，P1-2 接入采集日志后填充。

## 2026-11-24 · 00:07 · 见微 Genway 3.0 验收方案（文档，未发布）
- 需求（用户 2026-11-24）：为 3.0（全球事件情报系统）制定开发完成后的全面验收方案。
- `docs/acceptance-3.0.zh.md`（新增，347 行）：五级状态定义与证据要求、L0–L4 验收层次（复用现有 `unit.test.ts`/`smoke`/`functional-test`/`feature-test`/`production-e2e`/`release-check.sh`）、G0–G7 阶段闸门、四大核心模型验收（事件聚类精确率 ≥95% 召回率 ≥80%、低置信零自动合并；事实可追溯 ≥98%、错引为零；双时间线四时间不混用；无证据因果边为零）、信源六层接通矩阵与 7 天观察期指标、AI 幻觉审计与引用覆盖率、四个真实案例验收卡（NVIDIA/美联储/中国新能源/争议国际事件）、非功能项（性能/成本/安全/迁移/幂等/回滚演练）、反虚假验收六查、S0–S3 缺陷分级与上线闸门、验收报告模板与外部受限项清单。
- 程序代码无改动（仅文档），不需构建与部署，无 release 号。

## 2026-11-23 · 12:33 · AAR 复盘卡与立约检查单（跨学科第五批：军队行动后复盘 + 航空起飞前检查单）· release `20261123-123317`
- 需求（用户 2026-11-23）："继续"——落地排队中的最后一条：AAR 复盘卡与立约检查单。
- `src/server/database/connection.ts`：新增表 `after_action_reviews`（契约 id、用户、落差类型、为什么/保持/改进、payload 与完整性哈希；同一契约同一用户唯一）。
- `src/server/database/aars.ts`（新增）：对已结算且有结果的契约开放；三问文字各 ≥2 字；落差必须是"与预期一致/比预期好/比预期差"；一条契约写一次不可改，重复返回 `already_recorded`；列表带完整性校验。
- `src/server/routes/aarRoutes.ts`（新增）：`GET /api/aars`、`POST /api/aars`（400/409/201），登记写审计事件。
- `server.ts`、`src/server/database/index.ts`：挂载与导出新路由/模块。
- `src/utils/aar.ts`（新增）：AAR 落差清单、可复盘判定（非 pending 且有结果）、默认落差建议（按签约方向与概率翻转后与实际比对）、统计（可复盘/已复盘/覆盖率/落差计数，**10 条门槛**）。
- `src/utils/aarClient.ts`（新增）：列表与提交的前端封装。
- `src/components/focus/AarCardBlock.tsx`（新增）：已结算契约卡内的 AAR 块——自动带出当时预期与实际结果，选落差，写"为什么/保持/改进"，已复盘展示；文案说明与判错复盘的分工。
- `src/components/focus/MyFocusView.tsx`：契约卡引入 AAR 块（在判错复盘之前）。
- `src/utils/contractChecklist.ts`（新增）：起飞前检查单——5 项硬性（命题可证伪、证伪线 ≥8 字、判定口径 ≥10 字、窗口 0–365 天、数据截止不晚于签发）+ 2 项建议（前提 ≥2 条、概率留在 5%–95%）。
- `src/components/detail/ContractChecklistCard.tsx`（新增）：签订区检查单卡片，硬性项红、建议项黄，显示通过数与"可以起飞/硬性项未过"。
- `src/components/detail/ForecastArenaTab.tsx`：签订区渲染检查单；硬性项未过时按钮禁用，`handleSignContract` 内再校验一次并给出未过项名称。
- `src/utils/researchLedger.ts`：研究方案升到 **v6**（新增检查单与 AAR，主分析纳入条件不变）；协议偏差补"AAR 是自评"一条。
- `docs/methodology.zh.md`：版本 v1.3 → v1.4；新增 3.9 立约检查单与 AAR 复盘卡、评估协议条目、局限第 12 条、附录实现对照两行。
- 后端有改动：`server.cjs` md5 `7a397720…`，已重启 `jianwei.service`；线上库确认新表 `after_action_reviews` 已建。
- 发布：`releases/20261123-123317`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-123317`。
- 验证：`tsc` 通过、构建通过；临时库单测（待结算/无结果/不存在契约不可复盘、非法落差与短文案拒绝、有效登记、重复登记拒绝、列表完整性、按用户隔离、10 条门槛前不报占比与达到后 60% 占比）；落差建议单测（高/低概率命中、高概率落空、负向方向翻转）；检查单单测（合格全过、模糊命题/超一年窗口/截止晚于签发被硬拦、极端概率与单条前提只作建议）；线上 `https://new.velolabs.top/api/health` 200，`/api/aars` 未登录 401（路由已挂载），`index.html` md5 `2862c48e…` 与本地一致，新资源 `ForecastArenaTab-RoKJGoOM.js`、`MyFocusView-cRz-IJy4.js`、`MethodologyView-DECN9kK8.js` 均 200 且含"起飞前检查单""AAR 复盘"文案。

## 2026-11-23 · 12:19 · 判断赛季积分榜（跨学科第四批：体育联赛的赛季制与出场门槛）· release `20261123-121930`
- 需求（用户 2026-11-23）："继续"——落地排队中的下一条：体育赛季积分榜（把判断做成赛季与排名）。
- `src/utils/seasonStandings.ts`（新增）：赛季积分引擎——契约按结算日归入自然季度（Q1–Q4），每季重新计分；胜 3 平 1 负 0，双方都判对记平局（1 分），双方都判错记双负（各 0 分）；满 `SEASON_MIN_MATCHES = 10` 场才进榜（类比最佳射手最低出场数）；输出场次/胜平负/积分/场均积分/Brier/近五场状态/连胜连负；只收与校准同口径的契约（服务端存证 + 完整性通过 + 双人复核确认 + 有结果证据），未进场的单列计数（待复核/缺证据/缺结算日期）。
- `src/components/focus/SeasonStandingsPanel.tsx`（新增）：关注页积分榜面板——赛季范围、赛制一行说明、前 10 场"差几场进榜"提示、我与模型对照表（名次/场次/胜平负/积分/场均/Brier/近五场 W-D-L 状态条）、上赛季对照、历届赛季表、未进场计数与边界说明（积分是过程激励，不进入主分析）。
- `src/components/focus/MyFocusView.tsx`：契约区引入赛季积分榜（排在认知偏差雷达与校准面板之前）。
- `src/utils/researchLedger.ts`：研究方案升到 **v5**（新增赛季积分榜，主分析纳入条件不变）；协议偏差补"积分奖励参与而非准确"一条。
- `docs/methodology.zh.md`：版本 v1.2 → v1.3；新增 3.8 赛季积分榜（赛季/记分/进榜门槛/榜单内容/边界）、评估协议条目、局限第 11 条、附录实现对照一行。
- 后端无改动：`server.cjs` md5 `fe39c97baf879b3a5970a253d435e60d` 与上一版一致，未重启服务。
- 发布：`releases/20261123-121930`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-121930`。
- 验证：`tsc` 通过、构建通过；积分引擎单测（季度归属与季末日期、胜平负记分、双负计数、门槛前不排名、10 场后按积分领跑、状态条顺序与连胜、待复核/缺证据/缺日期分别计数、本地台账不进榜）；线上 `https://new.velolabs.top` health 200，`index.html` md5 `126aea85…` 与本地一致，新资源 `MyFocusView-sd2i6W_O.js`、`MethodologyView-z4fYUl_E.js` 均 200 且含"判断赛季积分榜""赛季积分榜"文案。

## 2026-11-23 · 08:29 · 判错复盘（跨学科第三批：航空事故调查的故障树与无责复盘）· release `20261123-082923`
- 需求（用户 2026-11-23）："继续"——落地排队中的下一条：故障树无责复盘（判错归因到环节）。
- `src/server/database/connection.ts`：新增表 `error_attributions`（契约 id、用户、环节 JSON、备注、payload 与完整性哈希；同一契约同一用户唯一）。
- `src/server/database/postmortems.ts`（新增）：只对已结算、双人复核确认、且用户这一侧判错（`verified_hit_ai` / `verified_both_miss`）的契约开放；环节必须在八项清单内；"运气"只能单独选；归到流程环节必须写一句备注（≥2 字）；一条契约写一次不可改，重复返回 `already_recorded`；列表带完整性校验。
- `src/server/routes/postmortemRoutes.ts`（新增）：`GET /api/postmortems`、`POST /api/postmortems`（400/409/201），登记写审计事件。
- `server.ts`、`src/server/database/index.ts`：挂载与导出新路由/模块。
- `src/utils/postmortem.ts`（新增）：八环节清单（取数/取证/框架/赋值/口径/时点/结算/运气）、可复盘判定、统计（可复盘/已复盘/覆盖率/可避免/纯运气、环节次数与占比，**10 条门槛**）。
- `src/utils/postmortemClient.ts`（新增）：列表与提交的前端封装。
- `src/components/focus/PostmortemBlock.tsx`（新增）：已结算契约卡内的复盘块——环节多选、"运气"互斥、备注输入、已复盘展示；文案只问"哪一环"，不问"谁的错"。
- `src/components/focus/MyFocusView.tsx`：契约卡引入复盘块。
- `src/utils/researchLedger.ts`：研究方案升到 **v4**（新增判错复盘，主分析纳入条件不变）；新增假设 **H6**（错误集中在取证与框架而非概率赋值，复盘 ≥10 条可检验）；导出快照新增 `postmortem`；已知偏差补"归因是本人自评"一条。
- `src/components/research/MethodologyView.tsx`：新增"判错复盘 · 故障树"一节（覆盖率、可避免/纯运气、环节次数条、10 条门槛说明、自评边界）；假设列表接入 H6；导出快照带上复盘统计。
- `docs/methodology.zh.md`：版本 v1.1 → v1.2；新增 3.7 判错复盘、H6、评估协议复盘条目、局限第 10 条、附录实现对照一行。
- 后端有改动：`server.cjs` md5 `fe39c97b…`，已重启 `jianwei.service`；线上库确认新表 `error_attributions` 已建。
- 发布：`releases/20261123-082923`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-082923`。
- 验证：`tsc` 通过、构建通过；临时库单测（判对/未双人确认/不存在契约不可复盘、空环节与未知环节拒绝、运气+环节混选拒绝、流程环节无备注拒绝、纯运气无备注可提交、重复登记拒绝、列表完整性校验、按用户隔离）；统计断言（门槛前不报占比、10 条后占比 60%、可避免/纯运气计数、非本项目契约与损坏记录被过滤）；线上 `https://new.velolabs.top/api/health` 200，`/api/postmortems` 未登录 401（路由已挂载），`index.html` md5 `fea08c02…` 与本地一致，新资源 `MyFocusView-aK8jAoi4.js`、`MethodologyView-DDe-gack.js` 均 200 且含新文案。

## 2026-11-23 · 08:14 · 影子组合 + 决断点（跨学科第二批：反事实登记与航空"决断高度"）· release `20261123-081410`
- 需求（用户 2026-11-23）："按照你思路继续"——落地上一轮建议里优先级最高的两条：影子组合（补样本自选择的方法论硬伤）与决断点（补执行纪律）。
- `src/server/database/connection.ts`：新增表 `shadow_judgments`（事件 id、用户、kind=shadow/abandon、概率、理由、标题、证据强度、决断点时间、payload 与完整性哈希；同一事件同一用户唯一）。
- `src/server/database/shadowJudgments.ts`（新增）：登记影子判断（概率 0–100 必填）或放弃（理由 ≥2 字必填），写一次不可改，重复登记返回 `already_recorded`；列表按事件结局聚合——只有两人一致裁决后才下发 confirmed/refuted/undetermined，未裁决/争议保持盲态。
- `src/server/routes/shadowRoutes.ts`（新增）：`GET /api/shadow-judgments`、`POST /api/shadow-judgments`（400/409/201），登记写审计事件。
- `server.ts`、`src/server/database/index.ts`：挂载与导出新路由/模块。
- `src/utils/shadowPool.ts`（新增）：影子样本统计（登记/已裁决/确定结局/平均概率/证实率/Brier，20 条门槛）与决断点统计（72 小时窗口、已决断/未决断、遵守率）。
- `src/utils/shadowClient.ts`（新增）：列表与提交的前端封装。
- `src/components/workflow/ShadowJudgmentBlock.tsx`（新增）：案卷 ③ 内的影子登记块——未登记时可选"我会怎么判"（概率 + 可选理由）或"放弃判断"（理由必填）；已登记则显示概率/理由/结局状态，登记后不可修改。
- `src/components/workflow/FollowCaseFile.tsx`：案卷 ③ 引入影子登记块。
- `src/utils/researchLedger.ts`：研究方案升到 **v3**（新增影子组合与决断点，主分析纳入条件不变）；新增假设 **H5**（挑题带来选择偏差，影子样本 ≥20 条确定结局可检验）；导出快照新增 `shadowPool` 与 `decisionPoint`；局限补影子样本接触面与登记前信息不可审计两条。
- `src/components/research/MethodologyView.tsx`：新增"影子组合 · 决断点"一节（登记/已裁决/遵守率计数、样本不足说明、过了决断点未决断清单、影子判断列表与边界说明）；假设列表接入 H5 实时状态；导出快照带上影子数据。
- `docs/methodology.zh.md`：版本 v1.0 → v1.1；新增 3.4.2 影子组合与决断点、H5、评估协议影子条目、局限第 9 条、附录实现对照两行。
- 后端有改动：`server.cjs` md5 `4e670a23…`，已重启 `jianwei.service`；线上库确认新表 `shadow_judgments` 已建。
- 发布：`releases/20261123-081410`（08:12 的 `20261123-081258` 是同一改动的中间包，验证前已由本次覆盖），`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-081410`。
- 验证：`tsc` 通过、构建通过；临时库单测（影子登记成功、重复登记拒绝、放弃无理由拒绝、仅一条判定时不泄露结局、两人一致后可结算、放弃记录不参与结算）；统计函数断言（Brier 0.2、证实率 50%、遵守率 66.7%）；线上 `https://new.velolabs.top/api/health` 200，`/api/shadow-judgments` 未登录 401（路由已挂载），`index.html` md5 `b6bac6b9…` 与本地一致，新资源 `ChangeBriefView-Bj-OlQXD.js`、`MethodologyView-CkEXpSHI.js` 均 200 且含"影子登记""决断点"文案。

## 2026-11-23 · 07:26 · 事件结局改为双人盲评 + 全登记覆盖度（研究方案 v2）· release `20261123-072638`
- 需求（用户 2026-11-23）：对"下一步只剩双人盲评结局登记"回"继续"。
- `src/server/database/connection.ts`：新增表 `event_outcome_reviews`（事件 id、复核人、判定、依据、出处、证据强度、快照时点、口径版本、payload 与完整性哈希；同一事件同一复核人唯一）。
- `src/server/database/eventOutcomes.ts`（新增）：登记一条独立判定；按事件聚合——满两条前只返回"已有判定"与时间，**不下发任何 verdict/basis**（盲态由接口保证）；满两条后按多数裁决（≥2 且严格多于其他判定才算一致），否则记 disputed。
- `src/server/routes/eventOutcomeRoutes.ts`（新增）：`GET /api/event-outcomes`（列表，盲态）、`POST /api/event-outcomes/:eventId/reviews`（登记，重复复核人 409）；登记写审计事件。
- `server.ts`：挂载 `registerEventOutcomeRoutes`。
- `src/utils/eventOutcomeClient.ts`（新增）：列表与提交的前端封装。
- `src/utils/researchLedger.ts`：研究方案升到 **v2**（结局需两位复核人独立盲登记且一致/多数；分歧单列；关注满 30 天全登记）；新增 `RESEARCH_PROTOCOL_REVISIONS` 修订记录、`OutcomeCoverage` 覆盖度并进导出快照；H2 门槛与说明改为只计一致裁决样本。
- `src/components/research/MethodologyView.tsx`：结局登记改为盲评流程（登记/第二判定/第三裁决表单、复核人姓名持久化、待第二判定/争议/逾期未登记计数、争议列表、已裁决列表）；统计表只用一致裁决且关注时快照样本；v1 单人旧记录单列展示、不进入主分析。
- `src/App.tsx`：移除已不用的 `onRecordOutcome` 接线（本地 `event-outcomes` 仅保留历史展示与撤销）。
- `docs/methodology.zh.md`：H2 口径改为"两人一致判定"；评估协议补事件结局盲评与全登记规则；附录补实现对照。
- 后端有改动：`server.cjs` 变更（md5 `9b426c97…`），已重启 `jianwei.service`；新表在建库时自动创建，线上 `data/corpus.db` 已确认存在 `event_outcome_reviews`。
- 发布：`releases/20261123-072638`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-072638`。
- 验证：`tsc` 通过、构建通过；临时库单测（首条不下发结论、重复复核人拒绝、两人一致→agreed、2:1 多数→agreed、1:1→disputed）全部符合预期；线上 index md5 `63bfb65a…` 与本地一致，`/api/event-outcomes` 未登录返回 401（路由已挂载），`/api/health` ok。重启后约 10 秒内曾有 502（服务启动中），随后恢复，属启动窗口。

## 2026-11-23 · 07:04 · 案卷新增竞争假说矩阵（ACH）· release `20261123-070436`
- 需求（用户 2026-11-23）：对上条"下一步先做 ACH"的建议回"继续"。
- `src/utils/ach.ts`（新增）：ACH 核心。假说并列三条（主张 A / 相反说法 B / 不选边的第三种可能 C，B 无来源时按主张逆推并标注）；证据逐条三态判定（相容/矛盾/无关），自动判定按主张-证据关系优先、其余按文字相似度 ≥0.5（与事实判等同一阈值），不满足的如实标"无关"；结论取"被排除最少"的假说，且只在实际被证据触及过的假说之间比较，未被触及的单列提示；与所有假说都矛盾的行单独标出待复核；人工改判通过 `applyAchOverrides` 重算全部统计。
- `src/components/workflow/AchMatrix.tsx`（新增）：案卷 ③ 内的矩阵表（横轴假说、纵轴证据），格子可点击循环改判（相容→矛盾→无关），改判以 `ach-judgments` 存本机（按事件 id 分组），可一键恢复自动；显示各假说被排除条数、区分力行数、待补证据与反欺骗提示。
- `src/components/workflow/FollowCaseFile.tsx`：案卷 ③ 引入 ACH 矩阵；"两种说法哪个准"改为由矩阵回答，不再重复列在待回答问题里；口径脚注补充 ACH 一行。
- `src/utils/researchLedger.ts`：口径表新增"竞争假说（ACH）"行（研究方法页自动同步）。
- `docs/methodology.zh.md`：新增 3.4.1 竞争假说矩阵小节与附录实现对照行。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`），未重启服务。
- 发布：`releases/20261123-070436`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-070436`。
- 验证：`tsc` 通过、构建通过；合成事件跑矩阵校验（矛盾行判 A 矛盾/B 相容、支持行反向、未触及假说单列提示、人工改判后重算）；线上 index md5 `26337f54…` 与本地一致，`assets/ChangeBriefView-BZ5cj7d4.js` 200 且含"竞争假说矩阵"文案，`/api/health` ok。

## 2026-11-23 · 05:34 · 校准新增"随时可看"时间一致区间（序贯分析）· release `20261123-053443`
- 需求（用户 2026-11-23）：按跨学科研究清单，先补序贯分析（用户对上一条建议回"ok"）。
- `src/utils/calibrationReport.ts`：新增 `sequentialBrierInterval`（时间一致 Hoeffding 界，[0,1] 有界观测，α=0.05），报告新增 `user.brierSequentialCI` / `ai.brierSequentialCI`。
- `src/utils/researchLedger.ts`：新增 `sequentialRateInterval`；结局分组统计新增 `confirmRateCI`（达门槛后随证实率一并报告）；口径表"置信区间"行改为同时说明固定样本自助法与时间一致区间；预注册方案主分析补充"比例附时间一致 95% 区间"。
- `src/components/focus/PredictionCalibrationPanel.tsx`：指标卡新增"Brier 随时可看"区间一行；方法与局限新增时间一致区间说明。
- `src/components/research/MethodologyView.tsx`：证实率达门槛后显示时间一致区间（如 42%（32–52%））。
- 基准率：经查已由 `forecastReference.categoryBaseRate` 实现（20 条确认样本门槛、诚实说明），本次未改。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`），未重启服务。
- 发布：`releases/20261123-053443`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-053443`。
- 验证：`tsc` 通过、构建通过；线上 index md5 `e9d2779d…` 与本地一致，`assets/MethodologyView-BBWHSg2V.js` 200，`MyFocusView` 包含"随时可看"文案，`/api/health` ok。

## 2026-11-23 · 05:29 · 研究方案预注册 + 事件结局登记（H2 数据采集）+ 跨学科映射 · release `20261123-052910`
- 需求（用户 2026-11-23）："这套思维体系的科学研究，再加上跨学科的运用"——把思维体系本身变成研究对象，并写明跨领域移植方式。
- `src/types.ts`：新增 `EventOutcomeRecord`（结局登记，含证据强度快照、快照时点 follow/label、口径版本）与 `FollowedEvent.evidenceSnapshot`（关注时证据快照）。
- `src/utils/eventFollow.ts`：`createFollowedEvent` 在关注时写入证据强度快照，保证"当时的证据强度"与"后来的结局"可配对。
- `src/hooks/useUserPrefsStore.ts`：新增持久化状态 `event-outcomes`（本地 + 服务端偏好同步 payload）。
- `src/utils/researchLedger.ts`：新增结局分组统计 `buildOutcomeStats`（每组 ≥5 条确定结局才报证实率）、主分析只取关注时快照 `prospectiveOutcomes`、预注册研究方案 `RESEARCH_PROTOCOL` v1、H2 状态改为由真实登记数计算；导出快照加入结局数据与研究方案。
- `src/components/research/MethodologyView.tsx`：新增「研究方案 v1 · 预注册」「事件结局登记（被证实/被推翻/未有定论、撤销）」「跨学科应用」三块；导出改为"导出研究快照"。
- `src/config/domainProfiles.ts`（新增）：跨学科不变量 4 条 + 5 个领域画像（时事地缘已实现；金融、公共政策、科研前沿、法律合规标"可移植"）。
- `src/App.tsx`：接线 `eventOutcomes` 与登记/撤销处理。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`），未重启服务。
- 发布：`releases/20261123-052910`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-052910`。
- 验证：`tsc` 通过、构建通过；线上 index md5 `7c213d0c…` 与本地一致，`assets/MethodologyView-DeJqoPWH.js` 200 且含「事件结局登记」，`/api/health` ok。

## 2026-11-23 · 05:17 · 新增"研究方法"页：口径、假设台账、纳入漏斗可查可导出 · release `20261123-051705`
- 需求（用户 2026-11-23）："就是使用科研的思维做这个产品，建立产品的护城河"——把方法论从文档变成产品里可查看、可核对、可导出的一层。
- 新增 `src/utils/researchLedger.ts`：口径 v1 常量表（取自代码常量）、假设台账 H1–H4（状态由真实数据计算：达不到门槛标"样本不足/未采数"，不给估计值）、方法快照导出（含口径、假设状态、纳入漏斗、局限、数据哈希）。
- 新增 `src/components/research/MethodologyView.tsx`："研究方法"页——四条要求（可复现/可证伪/可校准/可追溯）、口径表、假设台账、校准纳入漏斗、已知局限、"导出方法快照"。
- `src/utils/eventCase.ts`：导出 `FACT_MIN_LENGTH=6`、`FACT_SAME_THRESHOLD=0.5`，内部改用常量，方法页与案卷共用同一份数值。
- `src/types.ts`、`src/hooks/useAppRouter.ts`：新增 `method` 一级标签（含 hash 路由与返回标签）。
- `src/components/Header.tsx`：更多菜单新增"研究方法"入口。
- `src/App.tsx`：懒加载并渲染 `MethodologyView`，接线预测校准与看变化。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261123-051705`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261123-051705`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `a0188800…` 与本地一致，`assets/MethodologyView-Cv-wuIAo.js` 200，主包含「研究方法」，`/api/health` ok。

## 2026-11-22 · 23:14 · 案卷新增"拿去立约"，补齐预测闭环 · release `20261122-231034`
- 需求（用户 2026-11-22）："不是写论文，是按照这个思路完善产品"——把方法学的"可证伪→可校准"做进产品。
- `src/components/workflow/FollowCaseFile.tsx`：③ 判断区新增"拿去立约"按钮，打开该事件最新一篇报道的预测擂台（现有契约签订流程，含验证日期、判定口径、数据截止与完整性哈希）；案卷底部新增"口径 v1"一行，写明事实来源、判新阈值、多源定义与证据强度规则。
- `src/components/workflow/ChangeBriefView.tsx`：新增可选 `onOpenContract(articleId)`，两个案卷入口均透传。
- `src/App.tsx`：按 articleId 找到文章并 `handleSelectArticleWithTab(article, 'forecast_arena')`。
- 说明：立约打开的是文章级预测擂台，命题仍由用户在该流程中确认／签发，不由案卷自动代签。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-231034`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-231034`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `c5945d8f…` 与本地一致，`assets/ChangeBriefView-hMMMop-6.js` 200 且含「拿去立约」，`/api/health` ok。

## 2026-11-22 · 23:13 · 新增方法学文档（产品内口径依据，未发布）
- 用户提出"目标是一个科研成果／可以写进论文的方法论"，后明确改为按此思路完善产品；文档保留为口径依据。
- 新增 `docs/methodology.zh.md`：形式化定义 1–9、方法、可检验假设 H1–H4、评估协议、效度威胁、实现对照表（概念→代码→阈值）。所有阈值与实现一致。
- 未改代码与线上；无 release。

## 2026-11-22 · 23:07 · 预测校准升级为可复现评估快照 · release `20261122-230721`
- 新增 `src/utils/calibrationReport.ts`：按样本哈希固定种子的自助法 95% 置信区间（2000 次重抽样）；纳入流程漏斗（总数→已结算→服务端存证→完整性→双人复核→有结果证据）；可靠性分桶含预测均值；可导出的评估快照（数据哈希、指标与区间、分桶、月度、局限原文）。
- `src/components/focus/PredictionCalibrationPanel.tsx`：新增纳入流程行、Brier/Log Loss 置信区间、可靠性表增加"预测均值 → 命中"、方法与局限折叠块、"导出快照"按钮（JSON）。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-230721`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-230721`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `5afc9568…` 与本地一致，`assets/MyFocusView-CAt_4GlE.js` 200 且含「方法与局限」，`/api/health` ok。

## 2026-11-22 · 23:06 · 案卷新增证据强度分级 + 预测校准入口回到看变化 · release `20261122-230519`
- 需求（用户 2026-11-22）："如何让这个应用更有科学性"。
- `src/utils/eventCase.ts`：新增 `buildEvidenceGrade`——强：≥3 独立来源 + ≥1 官方/一手文件 + 0 相反证据；中：≥2 来源 + ≤1 相反证据；弱：其余；同时给出"升级条件"（差哪一个量）。
- `src/components/workflow/FollowCaseFile.tsx`：案卷摘要新增"证据强度：强/中/弱"与构成、升级条件。
- `src/components/workflow/ChangeBriefView.tsx` + `src/App.tsx`：看变化页头新增"预测校准"入口，直达做判断·预测（校准面板所在）；因做判断已撤销一级导航，此前的校准入口随之藏起，本次补回。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-230519`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-230519`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `7736d992…` 与本地一致，`assets/ChangeBriefView-CU-KP0Bg.js` 200 且含「证据强度」，`/api/health` ok。

## 2026-11-22 · 18:12 · 做判断撤销一级入口，并入看变化的进入路径 · release `20261122-181129`
- 需求（用户 2026-11-22）："做判断不是并入看变化中了吗"——合并后不该再单独占一级导航。
- `src/components/Header.tsx`：主导航过滤掉 `my_focus`（今日新闻 / 看变化 / 情报中心 三项）；处在做判断页时"看变化"保持高亮。
- 页面与路由保留：看变化页头原有的"管理关注""进入做判断"按钮、案卷底部"打开事件画布去做判断"均可进入；未改 MyFocusView 本身。
- 未改动后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-181129`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-181129`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `0e7efc61…` 与本地一致，入口 `assets/index-BWcbYfjD.js` 200，`/api/health` ok。未做真机走查。

## 2026-11-22 · 18:06 · 情报中心升为一级导航，移出「更多」 · release `20261122-180543`
- 需求（用户 2026-11-22）："看变化和做判断不是合并了吗？情报中心可以从更多中挪出来了。"
- `src/components/Header.tsx`：
  - 主导航在「今日新闻 / 看变化 / 做判断」之后新增一级入口「情报中心」（手机端短标"情报"，火焰图标），不再带步骤编号（01–03 仍属核心流程）。
  - 情报中心入口的活跃判定包含 `region` 路由，地区深潜时该入口高亮（原先高亮在「更多」上）。
  - 「更多」下拉移除「情报中心」项；`moreNavActive` 仅剩 `topics`、`admin`；下拉标题说明与 title 更新为"延伸研究入口（按需新闻、深度专题）"。
  - 步骤编号改为可选渲染，情报中心不带编号。
- 未改动路由、页面本身与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-180543`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-180543`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `c697d65e…` 与本地一致，入口 `assets/index-M4y8JxgH.js` 200 且含「情报中心」文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:56 · 案卷③：判断可带走（复制为预测）+ 未解问题清单 · release `20261122-175445`
- 需求（用户 2026-11-22："完成"）：把 17:41 版案卷预留的两个方向做完。
- `src/components/workflow/FollowCaseFile.tsx`：
  - 每条主张新增「复制为预测（YYYY-MM-DD 到期核对）」按钮：一键复制"预测 + 当前证据状态 + 推翻条件"三段文本（到期日为当天 +30 天，推翻条件取该主张的相反证据原句，缺省为"出现相反一手材料或官方说法"）；复制成功后按钮显示"已复制"1.8 秒。
  - 原「待补证据」升级为「这份案卷还回答不了的问题」：由三类规则生成的提问——证据缺口（`missingEvidence`）、两种说法冲突（主张 vs 相反证据原句）、只有单一来源的关键事实（追问第二家独立来源），最多 3 条。
- 未改动接口与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-175445`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-175445`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `353ad6eb…` 与本地一致，`assets/ChangeBriefView-CrylxNyh.js` 200 且含「回答不了的问题」文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:41 · 案卷从"摆资料"升级为"事实台账 / 方向 / 可证伪" · release `20261122-174013`
- 需求（用户 2026-11-22）："这部分内容可以如何创新"——指 17:29 版案卷（①相关信息 ②每日变化 ③判断与预测）仍只是把东西摆齐，读完要自己拼。
- 改法：三块各自回答一个问题，而不是各列一类条目——① 我们知道什么（事实台账）② 事情往哪走（按天方向 + 反转标记）③ 凭什么下注（主张 + 证伪条件）。
- `src/utils/eventCase.ts` 新增：
  - `buildFactLedger(bundle, maxFacts=10)`：把事件内结构化事实摊成台账，同一事实按标题相似度 0.5 合并为一条，累计独立来源数、首见日期、最新日期与新出现标记。
  - `buildCaseOverview(bundle)`：规则判定案卷阶段——此前无相反证据、某天起出现 → `出现反转`；最新一天仍有新事实 → `仍在发酵`；最新一天只有报道 → `暂无新事实`；并汇总事实数、多源事实数、相反证据数与来源数。
- `src/components/workflow/FollowCaseFile.tsx` 重写：
  - 顶部案卷摘要：阶段徽章 + 一句规则化说明（如"相反证据首次出现在 11-20，此前只有单向说法"）+ 事实/多源/相反证据/来源四项计数；收起状态也显示阶段。
  - ① 我们知道什么：多源一致的事实单独成组（标"N 个来源一致 · 起于 MM-DD"）并优先展示；单一来源折叠为"仅一个来源 · 先当线索，不当结论"；原始报道列表下沉为折叠层。
  - ② 事情往哪走：保留逐日新事实与相反证据，首次出现相反证据的日子标"反转"。
  - ③ 凭什么下注：每条主张除证据状态外，新增"什么会推翻它"——取该主张的 `contradicts` 证据原句/备注，无相反证据时如实写"推翻条件待补"。
- `src/components/workflow/ChangeBriefView.tsx`：页头案卷说明同步改为"先看哪些事实已被多个来源确认，再看事情往哪走，最后看什么会推翻当前判断"。
- 未改动接口与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-174013`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-174013`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `4a496d2f…` 与本地一致，入口 `assets/index-Dd7dVtaY.js`、`ChangeBriefView-CGfotDBd.js` 均 200 且含「凭什么下注」文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:29 · 看变化 × 做判断：按关注对象合并为"案卷" · release `20261122-172940`
- 需求（用户 2026-11-22）："看变化和做判断是否可以合并，对象是用户跟进的信息，每个选择跟进的信息：1 相关信息的收集；2 信息的每日变化、进展；3 判断、预测等。"
- 合并方式：不改顶栏两页的全局流程（做判断仍负责把判断写成可证伪预测、决策与复盘），在"看变化"的每一条关注项下加一份可展开的**案卷**，三块内容按用户给的三项一一对应。
- 新增 `src/utils/eventCase.ts`：`buildEventCaseDays(bundle, maxDays=5)` 按天还原事件变化——每天篇数、当天首次出现的结构化事实（`oneSentenceVerdict` 或 `sevenElements.what`，标题不计入，相似度 <0.5 判新）、相反证据条数。
- 新增 `src/components/workflow/FollowCaseFile.tsx`：案卷收起时显示"资料/每日变化/判断 · N 篇来源 · M 天记录"。
  - ① 相关信息：来源按时间倒序，前 5 篇直接列出（时间、标题、来源、原文链接），其余折叠"查看全部 N 篇"。
  - ② 每日变化：最近 5 天逐日展示新事实与相反证据；没有新事实的天如实写"只有报道，没有新事实"。
  - ③ 判断与预测：事件主张及证据状态（有支持证据/有相反证据/未被支持/推断/待验证）、待补证据、接下来看什么；底部"打开事件画布去做判断"沿用原有判断链路。
- `src/components/workflow/ChangeBriefView.tsx`：关注事件与关注对象（watchlist）的每条变化下都接入案卷；页头说明改为"每一项关注都可以展开案卷：相关资料、每日变化、判断与预测放在一起"。
- `src/config/workflowNavigation.ts`：看变化的目的描述改为"按关注对象看相关资料、每日变化与判断，变化和判断在同一份案卷里"。
- 未改动接口与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-172940`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-172940`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `e8e024c6…` 与本地一致，入口 `assets/index-CULxsfb8.js`、`ChangeBriefView-BExzGFNy.js` 均 200 且含案卷文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:25 · 变化追踪改为"事实增量"口径 · release `20261122-172513`
- 背景（用户反馈"那看变化就意义不大了吧"）：17:22 版的"地区温度"用报道量升降当变化，本质是媒体注意力，不是世界的变化；"有进展"也只是多了几篇同题报道。
- `src/utils/worldContinuity.ts` 重写：
  - 删除报道量统计（地区温度）与按篇数判"进展"的逻辑。
  - 事实只取结构化字段：AI 一句话结论（`oneSentenceVerdict`）或七要素「发生了什么」（`sevenElements.what`）；标题与摘要不计入事实，避免换个说法被当成新事实。
  - 新事实：同一事件今天出现结构化事实，且与此前所有事实的标题相似度均 < 0.5。
  - 相反证据：此前无矛盾证据、今天出现 `contradicts` 证据的事件。
  - 只多了报道：今天有新文章但无新事实的线索单独归为一类，附总数，不充数。
  - 新面孔保留（今天首次出现的核心主体，优先 AI 主体标注）。
- `src/components/intelligence/WorldTodayPanel.tsx`：追踪栏改为「新事实 / 相反证据 / 只多了报道 · 新面孔」三栏，标题写明"同一条新闻多几家转载，不算变化"，底部注明事实来源与不计入标题。
- 未改动接口与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-172513`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-172513`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `ee10660d…` 与本地一致，入口 `assets/index-C4K3tS_O.js` 200，`IntelligenceHubView-B7N_dVGt.js` 含新文案、已无「地区温度」，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:22 · 「今日世界」增加变化追踪（昨天→今天） · release `20261122-172221`
- 背景：上一版解决了"第一眼看到事"，但仍是当日快照，看不出事情和昨天比变成什么样。
- 新增 `src/utils/worldContinuity.ts`：以"最近 24 小时 vs 此前近窗"对照，纯前端、基于站内语料。
  - 地区温度：按地区统计两段报道量，`today ≥ 3 且此前为 0` 或 `today ≥ 此前+2 且 ≥1.2 倍` 判为升温，反之为降温，其余持平。
  - 线索进展：复用 `buildEventBundles` 事件聚类，此前与今天都有报道的事件记为"有进展"（显示新增篇数、独立来源数），此前 ≥2 篇而今天静默的记为"暂无新进展"。
  - 新面孔：今天首次出现在近窗语料中的核心主体（优先 AI 主体标注，缺失时规则抽取），最多 3 个。
- `src/components/intelligence/WorldTodayPanel.tsx`：在地区卡片下方新增「变化追踪 · 和之前比」三栏（地区温度 / 昨天的线索今天 / 新面孔）；"有进展"条目可点击打开对应文章。
- 未改动接口与后端；`server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-172221`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-172221`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `711f748e…` 与本地一致，入口 `assets/index-BCAMv8ai.js` 200，`IntelligenceHubView-DvGWUCa3.js` 含「变化追踪 / 地区温度 / 新面孔」文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:13 · 情报中心新增「今日世界」叙事层 · release `20261122-171317`
- 背景（用户反馈）：情报中心是为了让用户看懂世界发生了什么，但首屏从语料快照、覆盖指标、态势口径开始"罗列数据"，读完仍不知道今天出了什么事。
- 新增 `src/components/intelligence/WorldTodayPanel.tsx`：情报中心总览顶部先讲人话。
  - 口径：近 24 小时的语料（不足 6 条时退回近窗语料并如实标注），按报道主地区分组（优先 AI 地区标注，缺失时用规则化地域抽取兜底），每组取 `rankDailyEvents` 最高分事件。
  - 结构：一句话标题（"N 个地区有新变化，先看 A、B、C、D"）+ 最多 4 张地区卡片；每张含地区、条数、独立来源数、标题、发生了什么、为什么重要，以及"进入{地区}深潜"。
  - 卡片上的"进入{地区}深潜"会把该地区与主要赛道作为下钻目标传给地区页（`RegionViewContext.drill`），落地即定位到该地区×该赛道的矩阵下钻。
- `src/components/intelligence/IntelligenceHubView.tsx`：总览首屏插入「今日世界」；"先抓重点"章内的语料快照、近窗指标、态势解读收进折叠的「数据台账 · 快照 / 指标 / 态势口径」，默认收起；`onGoRegion` 支持传入 `{ region, sectorId }`。
- `src/App.tsx`：`onGoRegion(target)` 按传入目标构造 `RegionViewContext`（`section: 'matrix'` + `drill`），无目标时仍回到默认上下文。
- 未改动：地区深潜页本身、其余情报面板与接口；后端 `server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-171317`，`current` 已切换；`/opt/jianwei/dist` 已同步，旧包留存 `dist.previous-20261122-171317`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `5edd5f85…` 与本地一致，入口 `assets/index-aWz-I-vT.js` 200，`IntelligenceHubView-7R9yYkPX.js` 内含「今日世界」「数据台账」文案，`/api/health` ok。未做真机走查。

## 2026-11-22 · 17:07 · 合并"情报中心"与"地区情报"入口 · release `20261122-170746`
- 背景：情报中心的"看地区"已包含地区统计三件套（AI 涉事地区标注 / 依赖预警 / 覆盖·去重·近窗趋势），地区深潜页自身标题即"情报中心 · 地区深潜"，另有返回按钮"返回情报中心 · 看地区"，两处功能上早是一体，菜单却并列两个入口。
- `src/components/Header.tsx`：移除"更多"菜单里的"地区情报"单项（同时移除不再使用的 `Globe2` 引入）；"情报中心"副标题改为"看态势、找信号、查来源、看地区（含地区深潜）、做推演"；`region` 路由仍算作"更多"的活跃态，菜单高亮不受影响。
- `src/components/intelligence/IntelligenceHubView.tsx`：看地区"统计三件套"说明去掉"与地区情报页原重复面板合并于此"的旧表述，补一句"当日全球地区热点与按地区深潜也在这一层"，按钮文案改为"进入地区深潜 →"。
- `src/components/home/MarketHotspotCard.tsx`：空态引导文案改为"打开「情报中心 · 地区深潜」看今天全球哪里在热"。
- 未改动：`RegionIntelligencePage` 深潜工作台本身、`region` 路由与深链接、首页市场热点卡的"地区热点"入口（仍直达深潜页，页内有返回情报中心的按钮）。后端 `server.cjs` 未变（md5 `561e648c…`）。
- 发布：`releases/20261122-170746`，`current` 已切换；`/opt/jianwei/dist` 同步，旧包留存 `dist.previous-20261122-170746`；未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `87455add…` 与本地一致，入口 `assets/index-B0weDJsZ.js` 与 `RegionIntelligencePage-Xfw5-npK.js` 均 200；打包产物中已无"地区情报"菜单项文案，含新副标题；`/api/health` ok。

## 2026-11-22 · 16:52 · 桌面字号上调 + 修复"更多"菜单空白 · release `20261122-165235`
- 问题 1（web 端文字偏小）：`src/index.css` 新增桌面端（≥1024px）字号档位覆盖 `.text-xs/.text-sm/.text-base/...` 及 `text-[9px]~[15px]` 任意值类，整体上调 1~1.5px；手机端不变。覆盖规则为无层 CSS，优先于 Tailwind 工具类。
- 问题 2（"更多"菜单点开空白）：根因是 `src/components/Header.tsx` 导航条 `overflow-x-auto` 会把绝对定位的下拉菜单裁掉。移除该属性（导航仅 4 项，无横向溢出需求），菜单恢复可见。
- 发布：`releases/20261122-165235`，`current` 已切换；`/opt/jianwei/dist` 同步，旧包留存 `dist.previous-20261122-165235`；前端文件变更，`server.cjs` 未变，未重启服务。
- 验证：`tsc` 通过、构建通过；线上 index md5 `7a3f26d4…` 与本地一致，入口 `assets/index-DjV5Sux_.js`，样式 `assets/index-BIZ7CN5q.css` 含桌面字号规则，`/api/health` ok。

## 2026-11-22 · 16:22 · 移动端优化 · release `20261122-162249`
- 目标：手机端减少首屏内容密度、放大点按区域、去掉重复信息。仅前端改动，`server.cjs` 未变，未重启服务。
- `src/index.css`：新增移动端基础规则——输入框字号 16px（避免 iOS Safari 聚焦自动放大）、`-webkit-text-size-adjust`、按钮/链接/summary 的 `touch-action: manipulation`。
- `src/components/home/DailyFocusSection.tsx`：手机端"今日焦点"整块收成一行可折叠摘要（"今日焦点 · N 条 · 重要变化"），默认折叠；切到桌面宽度自动展开；手机端隐藏英文小标 "Daily Brief"、标题字号缩小。
- `src/components/home/HomeView.tsx`：原先两个折叠块（今日整体概览、词频对照）合并为一个"数据速览（情绪 · 赛道 · 词频）"；"资讯流"标题区手机端压成单行（隐藏英文小标与说明文案）；页面左右留白 16px→12px。
- `src/components/home/MarketHotspotCard.tsx`：手机端隐藏副标题、地区入口改短文案"地区热点"；输入框 16px 且更高；热词候选改为单行横向滑动（"换一批"固定可见）；结果标题最多两行；底部口径说明手机端只留一句。
- `src/components/home/StandardModeFeed.tsx`：手机端资讯条目隐藏情感对、证据徽标、离线徽标（桌面端保留）；操作按钮高度统一到 36px，收藏/箭头改方形触摸区；标题 15px。
- `src/components/Header.tsx`：手机端账户按钮触摸区 32px→40px。
- 发布：`releases/20261122-162249`，`current` 已切换；`/opt/jianwei/dist` 同步，旧包留存 `dist.previous-20261122-162249`；上一版静态包 `releases/20261122-155347` 仍在，可回滚。
- 验证：`tsc` 无报错，构建通过；线上 index md5 `2a310ab8…` 与本地一致，入口包 `assets/index-jo7I3P7P.js`（413 KB）可访问且含新文案；`/api/health` ok。未做真机视觉走查。

## 2026-11-22
- **补回线上 11-19 的源码改动**（用户选择"以线上 11-19 为基线"），逐项与线上产物核对一致：
  - `src/utils/smartBrief.ts`：影响/为什么重要/下一步的默认文案改为线上新文案，并加"涉及分类标签 + 当前信息来自 XX"前缀；"继续跟踪「标题」…"。
  - `src/components/home/HomeHeroStatus.tsx`：徽标"当日看板"改"市场热点"。
  - `src/components/home/HomeView.tsx`：市场热点区独立成 `<section aria-label="市场热点">` 并前置；"今日词典摘要与词频"改为"词频对照"折叠块；筛选按钮新增手机端"筛选/已筛选"文案。
  - `src/components/Header.tsx`：工具菜单新增"地区情报 · 按地区查看产业、政策与地缘变化"；"分析文章"按钮手机端显示"分析"。
  - `src/components/topics/TopicsView.tsx`：专题无严格命中时展示"近期可读 N 篇"兜底 + 琥珀色说明，不计入专题口径。
- **新功能：市场热点改为按需生成**（用户 2026-11-22 需求）：
  - 新增 `src/components/home/MarketHotspotCard.tsx`：默认不直接出统计；用户输入热点词或点选候选词后，展示最热 5 条。
  - 新增 `src/utils/marketHotspot.ts`：关键词匹配 + 热度打分（独立信源×3 + 同题篇数×2 + 标题/摘要命中 + 新鲜度），标题相似度 ≥0.72 合并同题。
  - `HomeView.tsx`：接入新卡片；原情绪/赛道看板收进"今日整体概览"折叠块（默认收起）；候选词由今日热词 + 赛道代表词派生。
  - `src/App.tsx`：向 HomeView 传入 `onOpenRegion`，卡片可跳"地区情报"。
  - 构建通过（tsc 无报错），热度排序脚本用样例数据验证通过。
- **已发布到线上**：release `20261122-155347`
  - 服务器 `ubuntu@118.25.141.173`，新 release 目录 `/var/www/news.velolabs.top/releases/20261122-155347`（`current` 软链接已切换）；`new.velolabs.top` 与 `news.velolabs.top` 共用该目录。
  - 服务目录 `/opt/jianwei/dist` 同步为新包，旧包留存为 `/opt/jianwei/dist.previous-20261122-155347`；上一版静态包保留在 `releases/20261119-064901`（回滚即把 `current` 指回它）。
  - `jianwei.service` 已重启，`/api/health` 返回 ok；线上 index.html md5 `7cab33de…` 与本地一致，入口包 `assets/index-QfZqrZOo.js`（403 kB）已可访问，新功能文案标记齐全。
  - 后端 `server.cjs` 未变（md5 `561e648c…`）。
- 构建产物：`dist/`（新），备份 `dist.local-20261118/`（11-18 旧包）、`dist-latest/`（线上 11-19 包）。
- 起点卡点（已解决）：11-18~11-19 的源码不在本机，通过打包产物对比补回并核对。

## 2026-11-19 · 线上发布 20261119-064901（源码未在本地，以下为构建产物对比还原）
- 首页："当日看板" 改为 "市场热点"；新增地区情报入口（按地区查看产业、政策与地缘变化）。
- 影响评估新增文案："这条报道目前尚不足以量化切身影响……"、"现有原文已给出事件变化，但影响方向仍需结合官方确认、量化数据和第二来源核对"。
- 专题页：新增"先读这几篇（3/N）"阅读顺序提示，新增"暂无可直接匹配 · 近期可读 N 篇"空态。
- 后端 `server.cjs` 与 11-18 版完全相同（md5 `561e648c…`），改动仅在前端。

## 2026-11-18 · 线上发布 20261118-000735
- 本地 `app002/jianwei-main` 构建产物与此次发布逐字节一致（`dist/` 停在 11-18 00:06）。
