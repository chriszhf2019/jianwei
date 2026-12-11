# 见微 Genway 3.0.2 · 处理状态流水线 · 本地验收

- 时间：2026-11-26 20:57（Asia/Shanghai）
- 范围：评估 P0-2 的完整版——七级处理状态、待补正文队列与一键补正文。
- 状态：**代码完成、本地验证通过、未发布**（生产服务器无响应，见第五节）。

## 一、做了什么

1. 七级状态由真实数据推导，不预留「已完成」占位（`src/utils/processingPipeline.ts`）：
   已采集 → 已提取正文（≥400 字）→ 已提取事实（七要素）→ 已关联来源（事件内 ≥2 篇）→ 已交叉核验（≥2 个独立来源 + ≥1 条逐字证据）→ 已完成 AI 分析 → 已形成事件档案（有主张与时间线）。
   每级给出达成依据（如「正文 1,788 字」「3 篇报道 / 2 个独立来源」）；连续达成才计级，不能跳级。
2. 服务端统计与队列（`src/server/processingPipeline.ts`、`src/server/routes/processingRoutes.ts`）：
   `GET /api/processing/summary` 各级停留数 / 累计达成数 / 仅摘要数 / 双独立来源数；
   `GET /api/processing/queue` 卡在「已采集」的文章；`GET /api/processing/article/:id` 单篇状态；
   `POST /api/processing/retry` 重新抓原文正文，只写该文章 `content`/`contentBasis`，不触发 AI，需编辑及以上角色，带并发保护与审计日志。
3. 界面：
   - 情报中心「查来源」新增「处理流水线 · 七级状态」面板（漏斗 + 队列 + 重试按钮），位于「数据源基础完整度」之前；
   - 文章详情页头部新增处理状态条，标出卡点与下一步，可直接「补正文」。

## 二、本地实测（本地库为 11-24 的生产副本）

| 指标 | 数值 |
| --- | --- |
| 文章总数 | 3,294 |
| 仅 RSS 摘要 | 3,292（99.9%） |
| 已提取正文 | 2 |
| 已关联来源 / 已核验 / 已建档 | 0 / 0 / 0 |

- 重试 `feed-1795697615073-44`：抓到正文 1,788 字，状态推进到「已提取正文」。
- 通过界面点击队列首条「重试抓取正文」：抓到 1,830 字，仅摘要计数 3,292 → 3,291，刷新后保持。
- 单测 207/207；`tsc --noEmit` 通过；`vite build` 通过；headless Chrome 截图 `p07-hub.png`、`p08-after.png`。
- 结论：这套统计第一次把「整个库几乎没有正文」这件事实摆在明面上；这正是评估里 P0-2 的根源，而不是展示层文案问题。

## 三、改动文件

新增：`src/utils/processingPipeline.ts`、`src/server/processingPipeline.ts`、`src/server/routes/processingRoutes.ts`、`src/components/intelligence/ProcessingPipelinePanel.tsx`、`src/components/detail/ProcessingStateStrip.tsx`。
修改：`server.ts`、`src/server/authMiddleware.ts`、`src/components/intelligence/IntelligenceHubView.tsx`、`src/components/detail/NewsDetailView.tsx`、`scripts/unit.test.ts`。

数据库：无 schema 变更。唯一写操作是重试成功后回写该文章的 `content`/`contentBasis`（与 `/api/fetch-article` 既有行为一致）。

## 四、待发布清单（服务器恢复后照此执行）

1. 备份线上 `server.cjs` 为 `server.cjs.previous-<REL>`；
2. 上传 `dist/server.cjs` 与 `dist/` 静态到 `releases/<REL>`，`ln -sfn` 切换 `current`；
3. `sudo systemctl restart jianwei`，等待 10–20 秒后 `/api/health` 复检；
4. 生产核对：summary 的 total/仅摘要数与 DB 一致；队列重试一篇真实文章；详情页状态条可读。
5. 发布后把 release 号与 md5 补进 CHANGELOG。

## 五、生产故障（阻断发布）

- 2026-11-26 20:52 起，`new.velolabs.top` 全部不可用：
  - 本机与外部五节点（西班牙、印度、美国、伊朗、乌克兰）TCP 443 均可连接，但 HTTPS 25 秒超时；
  - SSH 22 端口 TCP 可连接，但不返回 banner；
  - 主机 ping 正常（31–33 ms）。
- 判断：主机内核与网络栈正常，nginx / sshd 等用户态进程卡死，常见原因是磁盘写满或内存耗尽。远程无其他入口，需要云控制台（VNC）查看控制台输出并重启实例；重启后先看 `df -h`、`free -h`、`journalctl -u nginx -u jianwei --since "1 hour ago"` 与 `/var/log/syslog` 的 OOM 记录，再决定是否发布。
