# 见微 Genway 3.0 验收（第七轮 · 摘要忠实度抽样）

- Run ID：`run-20261124`（第七轮）
- 执行时间：2026-11-24 22:55–23:45（Asia/Shanghai）
- 对象：`new.velolabs.top` 生产库 `/opt/jianwei/data/corpus.db`（只读抽取 + 本轮清洗写入），release `20261124-2340`（后端）
- 方法：分层随机抽样 32 条 `paraphrase`（摘要转述）证据 → 从服务器按原 URL 取回原文 → 逐条比对（先做“摘要是否原文逐字片段”的确定性检查，再人工判读语义）

**结论：没有发现把原文说反、编造数字或错置归因的案例（30 条可比对样本，0 条歪曲）。** 但抽样暴露了另一类真实问题：信源自带的模板垃圾和未解码的 HTML 数字实体被原样入库、当成摘要展示给用户。本轮已修复并在生产库完成清洗：1,301 篇文章标题/摘要、194 条来源条目标题、226 条转述引句。

## 1. 抽样设计

- 总体：`evidence.verification='paraphrase' and active=1` 共 2,649 条（第三轮把“引句实为摘要”的证据如实标注为摘要转述）。
- 样本：按信源分层，每个信源随机 2 条，共 16 个信源 × 2 = 32 条，覆盖中文快讯（36kr、IT之家、钛媒体、雷峰网、量子位、爱范儿、芥末堆、Solidot）与英文媒体（TechCrunch、Cloudflare、CNBC、OpenAI、Inside Higher Ed、SemiEngineering、IEEE Spectrum、MIT Tech Review）。
- 原文：从生产服务器直接抓取 32 个原 URL，全部返回 200；其中 36kr 的两篇被“火山引擎安全检测”拦截页挡住，正文不可得。

## 2. 判读结果

| 类别 | 条数 | 说明 |
| --- | --- | --- |
| 摘要为原文逐字片段 | 12 | 在页面正文中逐字匹配 |
| 摘要等于站点自己的 meta description / 摘要句 | 11 | 与页面 `description` 完全一致（如 CNBC、TechCrunch、OpenAI、Cloudflare） |
| 摘要含模板垃圾或重复署名 | 4 | Cloudflare CMS 占位文字、WordPress 尾注、Inside Higher Ed “标题+作者+日期+Byline” 重复 |
| 摘要被截断且实体未解码 | 3 | 如 “and&#8230;”“help for the peop” |
| 原文无法取回（反爬），未能核对 | 2 | 36kr 两篇 |
| **歪曲原文（说反/编造数字/错置归因）** | **0** | 30 条可比对样本中无 |

一并发现两处非摘要问题：
- Technology Review 的标题在入库后被站点改过（入库 “AI is everywhere”，现页 “AI loves cheating”）——属标题漂移，不是我们改写。
- TechCrunch/Technology Review 的标题带未解码实体（`Meta&#8217;s`）。

## 3. 影响面（清洗前全库统计）

| 问题 | 影响文章数 |
| --- | --- |
| 含未解码数字实体（`&#8217;` 等） | 250 |
| WordPress 尾注 “The post … appeared first on …” | 129 |
| “Byline(s)” 重复标题署名 | 276 |
| 爱范儿公众号推广尾注 | 227 |
| Cloudflare CMS 占位提示 | 1 |
| 摘要 500 字截断或句中断开 | 1,148 / 2,649 条转述证据（43%） |

## 4. 修复

| 文件 | 改动 |
| --- | --- |
| `src/utils/feedText.ts`（新增） | `decodeHtmlEntities`（补十进制/十六进制数字实体）；`cleanFeedSummary`（去 Cloudflare 占位、WordPress 尾注含截断半句、爱范儿尾注、Byline 段、句中“作者+星期+日期”片段；去重复标题；无实质内容返回空串） |
| `src/server/feeds.ts` | `decodeEntities` 改用新函数；RSS 与 Atom 解析都对摘要调用 `cleanFeedSummary` |
| `scripts/unit.test.ts` | 新增 2 项（数字实体解码；模板垃圾剔除与重复标题清空） |
| `scripts/clean-feed-text.ts`（新增，打包 `dist/clean-feed-text.cjs`） | 历史数据清洗：标题/摘要/副标题/来源条目标题，实体深度解码其余字段；同步更新 `payload_hash`；`paraphrase` 引句等于旧摘要的一并更新 |

生产执行（清洗前备份 `/opt/jianwei/data/backups/corpus-before-cleanfeed-20261124.db`）：

| 轮次 | 结果 |
| --- | --- |
| 第 1 次 | 12,431 篇中 1,301 篇改动：标题 194、摘要 1,121（清空 125，均为“标题+署名”或纯标题）、同步转述引句 226 |
| 第 2 次 | 来源条目标题补解码 194 篇 |
| 第 3、4 次 | AI 派生摘要字段补解码 1 篇；副标题尾注 1 篇 |
| 终态 | 全库含 `&#…`、`appeared first on`、`Byline(s)`、Cloudflare 占位、爱范儿尾注的文章数均为 0 |

## 5. 残余风险

1. **500 字硬截断**仍在（1,148 条证据的摘要句中断开）。截断是忠实截取、不是改写，但读起来不完整；建议后续按句子边界截断。
2. **标题漂移**：站点入库后修改标题，我们保存的是入库时刻的标题，不做追改（符合“保留当时事实”的纪律，但读者可能对不上）。
3. **125 篇文章摘要被清空**（原本只有“标题+署名”）：界面回退为只显示标题；新入库在同样情形下会用标题兜底。
4. 抽样 32 条不能外推为“全库 100% 忠实”；但全库已完成两次确定性核验（逐字引文核验 + 本轮实体/模板检查），语义层面本轮为抽样结论。

## 6. 发布与验证

- 后端 release `20261124-2340`：`/opt/jianwei/dist/server.cjs` md5 `a6cbb148dc41b716a815d6cfc5f7c73f`；上一版保留为 `dist.previous-20261124-2340`（md5 `bf60d0e7…`），再上一版 `dist.previous-20261124-220825`（md5 `43c37378…`）。
- 前端未变（`index.html` md5 `9d88c02d0e5d9ca1bb5ad3fdc0f77d31`）。
- 线上 `/api/health` 本地与公网 200；抽样中问题条目复验：Cloudflare 摘要已从“Add your teaser here…”变为正文摘要，TechCrunch 标题已显示 `Meta’s`。
- 单测 186 项 / 184 通过（新增 2 项；仍为两条既有 UI 文案断言）。
