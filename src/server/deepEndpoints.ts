import express from "express";
import { getOrCreateCached, enrichKey } from "./cache";
import { activeProvider, callAI, callAIWithReasoning, providerModel } from "./ai";
import { serverCorpus, persistCorpus, findCorpusArticle, backfillArticleContent } from "./corpus";
import { djb2 } from "./cache";
import { zhFullDate, isoToday, nowHHmm } from "./date";
import { inspectSource, inspectSourceDeduplicated } from "./sourceVerification";
import { applyEvidenceGate } from "./evidenceGate";
import { recordAuditEvent } from "./database";
import type { CausalFact, CausalGraph } from "../types";
import { formatRoleEntityHints } from "../utils/roleEntities";
import { buildDomainRoutingRules } from "../utils/articleGrounding";
import { ensureAnalysisFramework } from "../utils/analysisFramework";
import { sanitizeHtmlForAI } from "../utils/sanitizeHtmlForAI";
import { parseJsonLoose } from "../utils/parseJsonLoose";
import { sanitizeBackstoryTimeline } from "../utils/timelineSanitize";
import {
  PROMPT_VERSIONS,
  attachFieldMeta,
  createFieldMeta,
  assessCausalGraphQuality,
  assessSevenElementsQuality,
  assessBullBearDebateQuality,
  assessStakeholderImpactQuality,
  sanitizeBullBearDebate,
  sanitizeStakeholderImpact,
  sanitizeCausalGraph,
  sanitizeFactTable,
  sanitizeFrequencyAnalysis,
  sanitizeRegionImpact,
  sanitizeEnrichPayload,
  type CausalGraphQualityIssue,
  type SevenElementsQualityIssue,
  type BullBearQualityIssue,
  type StakeholderQualityIssue,
} from "./aiValidation";
export interface RateLimiter { (req: express.Request, res: express.Response, next: express.NextFunction): void; }

/**
 * 因果图谱修复提示：把确定性质量闸门发现的问题回传给模型，
 * 只重写 causalGraph，不重写其他认知字段，避免二次生成破坏已有结论。
 */
function buildCausalRepairPrompt(input: {
  graph: CausalGraph;
  issues: CausalGraphQualityIssue[];
  title: string;
  content: string;
  entities: string[];
  facts: CausalFact[];
}): string {
  const issueLines = input.issues
    .slice(0, 12)
    .map((issue) => `- [${issue.severity}] ${issue.message}`)
    .join("\n");
  const factLines = input.facts
    .map((fact) => `- [${fact.id}] ${fact.subject}｜${fact.action}｜${fact.impact}`)
    .join("\n");
  return `你是「见微 Genway」的因果图谱审稿人。下面这张因果图未通过质量检查，请只重写 causalGraph，并严格只输出 JSON。

【硬性规则】
1. 节点总数 8-12 个：1 个 root、1-2 个 cause、3-4 个 ripple1、2-3 个 ripple2、1-2 个 ripple3。
2. root 至少连出 3 个 ripple1；至少 2 个 ripple1 各自连出至少 1 个 ripple2；禁止单线串联。
3. label 必须是“具体主体 + 动作 + 具体影响”，不超过 24 字；严禁“供给侧变动”“成本传导”“竞争格局重构”“宏观格局演变”“产业周期调整”“结构性调整”等套话。
4. description 40-90 字，写清传导机制；尽量使用下方已知实体；无法核实就不写数字。
5. 每个 ripple 节点必须填写 factIds，引用 1-2 个下方事实条目；不得引用不存在的 id。
6. 只能使用原文与事实表中出现的信息，不得编造媒体名、数字、事件或人物。
7. 纯推测节点在 label 末尾加“（推测）”，confidence ≤60；没有把握时 confidence 写 0。

原文标题：${input.title}
原文材料：${input.content || "（未提供正文）"}
已知实体：${input.entities.join("、") || "（未提供）"}

事实表（factIds 只能引用这些 id）：
${factLines || "（无可用事实条目）"}

待修复问题：
${issueLines}

现有图谱：
${JSON.stringify(input.graph).slice(0, 6000)}

输出格式（不要输出任何其他文字）：
{ "causalGraph": { "nodes": [ { "id": "", "tier": "root|cause|ripple1|ripple2|ripple3", "label": "", "description": "", "parentIds": [], "factIds": ["f-1"], "timeWindow": "", "confidence": 0, "sectors": [] } ], "links": [ { "source": "", "target": "", "label": "" } ] } }`;
}

/**
 * 利益相关方修复提示：要求具体主体、核心筹码、筹码→动作→后果的利害推演。
 */
function buildStakeholderRepairPrompt(input: {
  stakeholders: any;
  issues: StakeholderQualityIssue[];
  title: string;
  content: string;
  industryDomain?: string;
}): string {
  const issueLines = input.issues
    .slice(0, 10)
    .map((issue) => `- [${issue.severity}] ${issue.message}`)
    .join("\n");
  return `你是「见微 Genway」的利益相关方审稿人。下面这份影响分析未通过质量检查，请只重写 stakeholderImpact，并严格只输出 JSON。

【硬性规则】
1. 列出 3-6 个具体主体，至少覆盖 3 种角色：极限承压方、最大得益方、双刃剑博弈方、观望对抗方。
2. name 必须是具体公司/机构/人群，禁止“投资者/消费者/观众/市场”这类泛称。
3. chips 写该方手里的核心筹码（掌握什么、怕失去什么）。
4. why 60-120 字，写清“筹码→动作→后果”，禁止“影响较大/值得关注/对观众有利/对公司有风险/双刃剑”等片汤话。
5. direction 只能是 benefit/pressure/neutral；strength 1-5。
6. 非宏观金融行业禁止使用 SOFR/CCS/VIX/外债利差等指标；不得编造原文不存在的数据。

原文标题：${input.title}
行业领域：${input.industryDomain || "未判定"}
原文材料：${input.content || "（未提供正文）"}

待修复问题：
${issueLines}

现有 stakeholderImpact：
${JSON.stringify(input.stakeholders).slice(0, 4000)}

输出格式（不要输出其他文字）：
{ "stakeholderImpact": [ { "role": "极限承压方|最大得益方|双刃剑博弈方|观望对抗方|中性观察方", "name": "", "type": "company|government|person|group|industry|market", "direction": "benefit|pressure|neutral", "strength": 1, "chips": "", "why": "" } ] }`;
}

/**
 * 正反方博弈修复提示：要求具体论点、完整推理链、结构化胜负判断与胜负手。
 */
function buildBullBearRepairPrompt(input: {
  debate: any;
  issues: BullBearQualityIssue[];
  title: string;
  content: string;
  industryDomain?: string;
}): string {
  const issueLines = input.issues
    .slice(0, 10)
    .map((issue) => `- [${issue.severity}] ${issue.message}`)
    .join("\n");
  return `你是「见微 Genway」的辩论建模审稿人。下面这份正反方博弈未通过质量检查，请只重写 bullBearDebate，并严格只输出 JSON。

【硬性规则】
1. bull 与 bear 各 3 条（至少 2 条），针锋相对。
2. point 必须是具体主体 + 动作/数字（≤30字），禁止“看好/看空/风险大/前景广阔/双刃剑”这类空泛口号。
3. basis 60-120 字，写清“依据→机制→结论”，尽量使用原文数字与行业指标。
4. coreDispute 点出双方真正的分歧焦点；read 解释哪方论据更硬、为什么（60-120字）。
5. verdict 只能是 bull/bear/balanced/conditional，必须基于论据强度判断，不得按论点数量推断。
6. keySwingFactor 给出决定胜负的唯一关键变量。
7. 若事件仍是传闻，verdict 用 conditional，并说明待核实条件。
8. 非宏观金融行业禁止使用 SOFR/CCS/VIX/外债利差等指标；不得编造原文不存在的数据。

原文标题：${input.title}
行业领域：${input.industryDomain || "未判定"}
原文材料：${input.content || "（未提供正文）"}

待修复问题：
${issueLines}

现有 bullBearDebate：
${JSON.stringify(input.debate).slice(0, 4000)}

输出格式（不要输出其他文字）：
{ "bullBearDebate": { "bull": [{ "point": "", "basis": "" }], "bear": [{ "point": "", "basis": "" }], "coreDispute": "", "verdict": "bull|bear|balanced|conditional", "read": "", "keySwingFactor": "" } }`;
}

/**
 * 七要素修复提示：只重写 sevenElements，重点修复实体漏检与“未披露”矛盾。
 */
function buildSevenElementsRepairPrompt(input: {
  sevenElements: any;
  issues: SevenElementsQualityIssue[];
  title: string;
  content: string;
  roleEntityHints: string;
}): string {
  const issueLines = input.issues
    .slice(0, 10)
    .map((issue) => `- [${issue.severity}] ${issue.message}`)
    .join("\n");
  return `你是「见微 Genway」的七要素审稿人。下面这份七要素未通过质量检查，请只重写 sevenElements，并严格只输出 JSON。

【硬性规则】
1. 原文出现的人物与机构必须写入 who / how，并标注角色（导演、编剧/原著、主演、制片等）；严禁在原文已出现姓名时输出“未披露/未提及/材料未说明”。
2. what 必须包含“具体主体 + 动作 + 时间节点”；who/when/where/why/how/soWhat 必须具体，不得空泛。
3. aiVerdict.confidenceScore 必须逐项判断 0-100，不得照抄示例；低于 60 会触发前端拦截。
4. 不得编造原文不存在的人名、数字或事件；无法核实就不写数字。
5. 只使用原文与下方角色实体中出现的信息。

原文标题：${input.title}
原文材料：${input.content || "（未提供正文）"}
原文角色实体（必须使用）：${input.roleEntityHints || "（未扫描到）"}

待修复问题：
${issueLines}

现有 sevenElements：
${JSON.stringify(input.sevenElements).slice(0, 4000)}

输出格式（不要输出其他文字）：
{ "sevenElements": { "what": "", "who": "", "when": "", "where": "", "why": "", "how": "", "soWhat": "", "aiVerdict": { "confidenceScore": 0, "volatility": "高|中|低", "actionLevel": "行动|关注|观望", "verdictSummary": "" } } }`;
}

/**
 * 第二阶段：只基于第一阶段事实表构建因果图。
 * 与“边总结边脑补”的单阶段相比，模型只需做结构编排，不需要同时发明事实。
 */
function buildCausalFromFactsPrompt(input: {
  facts: CausalFact[];
  title: string;
  content: string;
  entities: string[];
}): string {
  const factLines = input.facts
    .map((fact) => {
      const parts = [
        `[${fact.id}]`,
        `主体：${fact.subject}`,
        `动作：${fact.action}`,
        fact.object ? `对象：${fact.object}` : "",
        `影响：${fact.impact}`,
        fact.timeWindow ? `时间窗：${fact.timeWindow}` : "",
        fact.quoteVerified ? "引句：已在原文核验" : "引句：未核验",
      ].filter(Boolean);
      return `- ${parts.join("；")}`;
    })
    .join("\n");
  return `你是「见微 Genway」的因果图谱构建器。第一阶段已经从新闻中抽出事实表，你的任务**只做结构编排**，不得引入事实表之外的新事实。

【硬性规则】
1. 节点总数 8-12 个：1 个 root、1-2 个 cause、3-4 个 ripple1、2-3 个 ripple2、1-2 个 ripple3。
2. root 至少连出 3 个 ripple1；至少 2 个 ripple1 各自连出至少 1 个 ripple2；禁止单线串联。
3. label = 具体主体 + 动作 + 具体影响，不超过 24 字；严禁“供给侧变动”“成本传导”“竞争格局重构”“宏观格局演变”“产业周期调整”“结构性调整”等套话。
4. 每个 ripple1/ripple2/ripple3 节点必须填写 factIds，引用 1-2 个事实表条目；不得引用不存在的 id。
5. description 40-90 字，写清传导机制；只能使用事实表中的信息。
6. 事实表不足以支撑某条链路时，宁可少画节点（最低 6 个），也不得编造主体、数字或事件。
7. confidence 为模型自评 0-100，没有把握写 0；纯推测节点 label 末尾加“（推测）”且 confidence ≤60。

原文标题：${input.title}
原文材料：${input.content || "（未提供）"}
已知实体：${input.entities.join("、") || "（未提供）"}

事实表：
${factLines}

输出格式（只输出 JSON，不要其他文字）：
{ "causalGraph": { "nodes": [ { "id": "", "tier": "root|cause|ripple1|ripple2|ripple3", "label": "", "description": "", "parentIds": [], "factIds": ["f-1"], "timeWindow": "", "confidence": 0, "sectors": [] } ], "links": [ { "source": "", "target": "", "label": "" } ] } }`;
}

/**
 * 用服务端已核验的事实引句回填节点证据。
 * 模型只负责写 factIds，不能自报 evidenceQuote 或 verified。
 */
function attachFactEvidence(graph: CausalGraph, facts: CausalFact[]): CausalGraph {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      if (node.tier === "root" || node.tier === "cause") return node;
      const cited = (node.factIds || [])
        .map((id) => byId.get(id))
        .filter((fact): fact is CausalFact => Boolean(fact));
      if (cited.length === 0) return node;
      const verified = cited.find((fact) => fact.quoteVerified && fact.evidenceQuote);
      const fallback = cited.find((fact) => fact.evidenceQuote);
      const chosen = verified || fallback;
      if (!chosen) return node;
      return {
        ...node,
        evidenceQuote: chosen.evidenceQuote,
        evidenceVerified: Boolean(chosen.quoteVerified),
      };
    }),
  };
}

export function registerDeepEndpoints(app: express.Express, limit: RateLimiter): void {
  const applyRateLimit = limit;
app.post("/api/enrich", applyRateLimit, async (req, res) => {
  try {
    const { title, content, source, sourceUrl, publishedAt, category, articleId, force } = req.body || {};
    if (!title && !content) {
      return res.status(400).json({ error: "Title or content is required" });
    }

    const provider = activeProvider();
    if (!provider) {
      return res.json({ enriched: false, reason: "no_api_key" });
    }
    const model = providerModel(provider);
    const target = articleId ? serverCorpus.find((a: any) => String(a?.id) === String(articleId)) : undefined;

    // —— 全文补齐：content 为空且 sourceUrl 有效时，尝试抓一次全文并回填（失败静默回退到摘要）——
    if (
      target &&
      !String(target.content || "").trim() &&
      typeof target.sourceUrl === "string" &&
      target.sourceUrl.trim()
    ) {
      try {
        const inspection = await inspectSourceDeduplicated(target.sourceUrl, "");
        const fetched = String(inspection.pageText || "").trim();
        if (fetched.length >= 40) {
          backfillArticleContent({
            requestedUrl: target.sourceUrl,
            finalUrl: inspection.finalUrl,
            content: fetched,
          });
        }
      } catch {
        /* 抓取失败（站点拦截/超时/非 HTML）不阻塞 enrich，继续用摘要 */
      }
    }

    // —— Grounding：优先使用已存正文，并把文章已有的实体/标签/关联线索一并喂给模型 ——
    const storedContent = String(target?.content || "").trim();
    const bodyContent = String(content || "").trim();
    // 喂给模型前先做防注入清洗：去掉零宽/控制字符、隐藏元素与脚本噪声（纯文本无副作用）。
    const effectiveContent = sanitizeHtmlForAI(
      storedContent.length > bodyContent.length ? storedContent : bodyContent
    ).slice(0, 8000);
    const anchorEntities: string[] = Array.isArray(target?.entityMentions)
      ? target.entityMentions.map((item: any) => String(item?.name || "").trim()).filter(Boolean).slice(0, 12)
      : [];
    const anchorTags: string[] = Array.isArray(target?.tags)
      ? target.tags.map((tag: any) => String(tag || "").trim()).filter(Boolean).slice(0, 8)
      : [];
    const anchorRelated: string[] = Array.isArray(target?.relatedNews)
      ? target.relatedNews.map((item: any) => String(item?.title || "").trim()).filter(Boolean).slice(0, 4)
      : [];
    const roleEntityHints = formatRoleEntityHints(`${String(title || "")}\n${effectiveContent}`);
    const groundingLines = [
      anchorEntities.length ? `已知实体（因果节点必须优先点名这些具体主体）：${anchorEntities.join("、")}` : "",
      roleEntityHints
        ? `原文角色实体（服务端预扫描，必须写入 sevenElements.who/how，禁止写“未披露”）：${roleEntityHints}`
        : "",
      anchorTags.length ? `已知标签：${anchorTags.join("、")}` : "",
      anchorRelated.length ? `关联报道线索：${anchorRelated.join("；")}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const key = enrichKey({
      title,
      articleId,
      content: effectiveContent,
      provider,
      model,
      promptVersion: PROMPT_VERSIONS.enrich,
    });

    const prompt = `你是「见微 Genway」的首席深度解构分析师。请为一条外部信源浅层新闻生成《见微》深层认知字段，并严格只输出 JSON（不要任何额外文字）。
【核心语言规则】：无论输入的原始标题、正文或信源语言是英文还是中文，你必须一律且百分之百使用规范、专业、精辟的【简体中文】输出所有的分析字段（包括 subtitle、oneSentenceVerdict、summary、sevenElements、logicTree、tongsuSummary、dehydratedItems、bullBearDebate、coreLogic 等全量字段，不得残留英文长句或段落）。
【金额规则】：金额一律保留原文币种与数值；原文没有给出换算时，不得自行换算成人民币或其他币种；原文自带换算时照录，并注明“原文换算”。
JSON 结构如下：
{
  "subtitle": "精炼副标题",
  "oneSentenceVerdict": "一句话终局定性",
  "summary": "120 字以内速读摘要",
  "factTable": [
    { "id": "f-1", "subject": "具体主体（公司/机构/人物/产品）", "action": "具体动作", "object": "对象/标的", "impact": "具体影响", "timeWindow": "1-3个月|3-12个月|1-3年|未知", "evidenceQuote": "原文中逐字出现的短引句（不少于12字）；找不到就留空，不得改写" }
  ],
  "sevenElements": { "what": "", "who": "", "when": "", "where": "", "why": "", "how": "", "soWhat": "", "aiVerdict": { "confidenceScore": 0, "volatility": "高|中|低", "actionLevel": "行动|关注|观望", "verdictSummary": "" } },
  "logicTree": { "rootCause": "", "nodes": [{ "id": "n-1", "label": "", "category": "cause", "description": "" }, { "id": "n-2", "label": "", "category": "mid_effect", "description": "" }, { "id": "n-3", "label": "", "category": "mid_effect", "description": "" }, { "id": "n-4", "label": "", "category": "market_impact", "description": "" }], "variableWeights": [{ "name": "", "weight": 0, "impactDirection": "up|down|neutral", "description": "" }] },
  "personaImpacts": [{ "personaId": "investor|manager|founder|pm|dev|sales_mkt", "coreImpact": "", "opportunity": "", "threatRisk": "", "recommendedAction": "" }],
  "rippleEffect": {
    "stages": [
      { "stage": "一阶影响", "title": "", "timeframe": "1-3个月", "items": ["具体主体+动作+具体影响"], "severity": "高|中|低" },
      { "stage": "二阶影响", "title": "", "timeframe": "3-12个月", "items": ["具体主体+动作+具体影响"], "severity": "高|中|低" },
      { "stage": "三阶影响", "title": "", "timeframe": "1-3年", "items": ["具体主体+动作+具体影响"], "severity": "高|中|低" }
    ],
    "causalGraph": {
      "nodes": [
        { "id": "e0", "tier": "root", "label": "始发事件（≤24字）", "description": "发生了什么、为什么现在发生（40-90字）", "timeWindow": "T₀", "confidence": 0, "sectors": ["受影响赛道"] },
        { "id": "c1", "tier": "cause", "label": "上游驱动方+动作", "description": "驱动根因（40-90字）", "timeWindow": "前置因果", "confidence": 0 },
        { "id": "r1-1", "tier": "ripple1", "parentIds": ["e0"], "label": "主体+一阶动作+影响", "description": "直接传导机制（40-90字）", "timeWindow": "1-3个月", "confidence": 0, "sectors": ["…"] },
        { "id": "r2-1", "tier": "ripple2", "parentIds": ["r1-1"], "label": "主体+二阶动作+影响", "description": "连锁发酵机制（40-90字）", "timeWindow": "3-12个月", "confidence": 0, "sectors": ["…"] },
        { "id": "r3-1", "tier": "ripple3", "parentIds": ["r2-1"], "label": "主体+远期终局", "description": "远期格局变化（40-90字）", "timeWindow": "1-3年", "confidence": 0, "sectors": ["…"] }
      ],
      "links": [{ "source": "e0", "target": "r1-1", "label": "一阶波及" }]
    },
    "knowledgeGraph": [
      { "id": "kg-1", "name": "具体实体", "type": "company|person|tech|market", "role": "ip_owner|developer|author|director|producer|vfx|distributor|merchandise|platform|regulator|other", "relationType": "ownership|adaptation|supply|distribution|merchandise|finance|other", "relationToMain": "直接/间接关系（具体到持股、授权、发行、供应）", "parentId": "" }
    ],
    "multiSources": [{ "sourceName": "", "tier": "", "stance": "正面|中性|负面", "verified": false, "excerpt": "" }]
  },
  "spectrumLayers": [{ "layer": "micro_signal|interests|logic_chain|data_signal|deduction", "name": "", "color": "#RRGGBB", "headline": "", "content": "", "keyIndicators": [""] }],
  "evidenceChain": [{
    "id": "ev-1",
    "claim": "",
    "sourceFact": "",
    "quote": "输入材料中的原文短引句；没有则留空",
    "sourceName": "来源名称；输入材料未提供则留空",
    "sourceUrl": "真实可访问链接；输入材料未提供则填 null，不得编造",
    "publishedAt": "来源发布时间；未知则 null",
    "sourceType": "primary_document|official_statement|reported_media|unknown",
    "relation": "supports|contradicts|context",
    "reliability": "可靠性依据说明",
    "confidenceScore": 0
  }],
  "tongsuSummary": { "simpleSay": "用大白话把整件事讲一遍（像对完全不懂行业的朋友解释，不用任何术语，2-4 句）", "whyExplanation": "用一个生活化比喻解释为什么会这样", "whatItMeans": "对普通人/你来说，这件事直接意味着什么（1-2 句大白话）", "jargonTerms": ["文中出现的术语/黑话，用于点击释义", "…"] },
  "dehydratedItems": { "coreEntity": "核心主体（公司/机构/人名）", "keyAction": "一句话：它干了什么/发生了什么", "relatedCount": 3, "coreShifts": ["核心变化1（要点式）", "核心变化2", "核心变化3"], "impactHighlights": ["对谁有什么影响", "关键看点"] },
   "backstoryTimeline": [{ "date": "YYYY-MM-DD 或 YYYY-MM（公共事件必须精确；只能到年时写 YYYY年）", "thread": "标的史|主体史|行业史", "event": "此前发生的相关事件一句话", "relevance": "它与今天这篇的关系（铺垫/诱因/进展/背景，一句话）" }],
   "stakeholderImpact": [{ "role": "极限承压方|最大得益方|双刃剑博弈方|观望对抗方|中性观察方", "name": "具体主体（公司/机构/人群）", "type": "company|government|person|group|industry|market", "direction": "benefit|pressure|neutral", "strength": 1, "chips": "核心筹码（它掌握什么/怕失去什么）", "why": "60-120字利害推演：筹码→动作→后果" }],
   "coreLogic": {
     "essence": "事情的本质/底层逻辑一句话（跳出新闻本身的第一性概括）",
     "points": ["核心逻辑1（60-120字：机制→约束→利益结构，写成因果链段落）", "核心逻辑2", "核心逻辑3"],
     "counterIntuitive": "最反直觉/容易被误读的一点（或留空）",
     "industryDomain": "影视文娱/IP|消费电子/硬件|新能源/汽车|半导体|AI/软件|能源电力|教育|医疗|消费零售|互联网平台|宏观金融/债券|其他",
     "watchMetrics": [
       { "label": "该行业专属的验证指标名（禁止跨行业套用）", "note": "这个指标验证什么（20-40字）" }
     ]
   },
   "bullBearDebate": {
     "bull": [{ "point": "正方论点标题（具体主体+数字/机制，≤30字）", "basis": "60-120字推理：依据→机制→结论" }],
     "bear": [{ "point": "反方论点标题（具体主体+数字/机制，≤30字）", "basis": "60-120字推理：依据→机制→结论" }],
     "coreDispute": "双方真正的分歧焦点（一句话）",
     "verdict": "bull|bear|balanced|conditional",
     "read": "当前力量判断：哪方论据更硬、为什么（60-120字）",
     "keySwingFactor": "决定胜负的唯一关键变量（一句话）"
   }
}
标题：${title || "无标题"}
来源：${source || "外部信源"}
原文链接：${sourceUrl || "未提供"}
来源发布时间：${publishedAt || "未提供"}
分类：${category || "外部信源"}
正文/要点：${effectiveContent || "请基于标题给出克制、可复核的分析"}。请遵循“报刊为骨，数据为翼”，避免臆造硬数据；无法核实的数字用定性表述。
${groundingLines}
多源规则：multiSources 只能列出输入材料中明确出现、且能找到对应表述的来源。没有可核验来源线索时必须返回 []，不得根据常识补媒体名或把模型记忆当作“已核实”。
注意：tongsuSummary.simpleSay 必须是把本条新闻从头讲清楚的完整大白话（讲清楚“谁、干了什么、为什么、影响谁”），不要只写一句口号；whyExplanation 用类比让小白秒懂；jargonTerms 至少 2 个（若有术语）。
bullBearDebate：给这场正反方博弈建模——bull/bear 各 3 条（至少 2 条），每条 point 必须是具体主体+动作/数字（≤30字），basis 60-120 字写清“依据→机制→结论”，禁止“看好/看空/风险大”这类空泛套话；coreDispute 点出双方真正的分歧焦点；verdict 只能是 bull/bear/balanced/conditional，必须基于论据强度判断，不得根据论点数量推断；read 解释哪方论据更硬、为什么（60-120字）；keySwingFactor 给出决定胜负的唯一关键变量。若事件仍是传闻，verdict 应为 conditional，并在 read 中说明待核实条件。非宏观金融行业禁止使用 SOFR/CCS/VIX/外债利差等指标。
coreLogic：给出这件事的底层逻辑分析——essence 用一句话讲清本质（第一性视角，不用事件名复述）；points 列 2-4 条结构性核心逻辑，每条 60-120 字，必须写成“机制→约束→利益结构”的因果链段落，禁止口号式短句；counterIntuitive 点出最反直觉或最易误读处（没有就空字符串）。
coreLogic.industryDomain 必须先判断行业，再输出 3-4 条该行业专属的 watchMetrics（label + note）。路由规则：
${buildDomainRoutingRules()}
- 宏观金融/债券：才允许使用 SOFR、外债利差、CCS 货币互换、VIX 波动率。
- 其他行业：给出该行业可公开观察的 3-4 个经营/交付/监管指标。
严禁把宏观金融指标套到非金融行业；watchMetrics 的 label 必须带行业名词，note 必须写清验证口径。
stakeholderImpact：列出 3-6 个主要相关方，至少覆盖 3 种角色（极限承压方/最大得益方/双刃剑博弈方/观望对抗方）；name 必须是具体公司/机构/人群，不要写“投资者/消费者”这类泛称；chips 写该方手里的核心筹码（掌握什么、怕失去什么）；why 60-120 字写清“筹码→动作→后果”，禁止“影响较大/值得关注/对观众有利/对公司有风险/双刃剑”这类片汤话；strength 1-5 表示影响强度。非宏观金融行业禁止使用 SOFR/CCS/VIX/外债利差等指标。
backstoryTimeline：给出今天这篇之前的 4-6 个关键相关节点（时间正序，最久远在前），必须严格早于本条新闻，禁止把本条报道自身写入。至少覆盖两条线索：① 标的史——IP/产品/作品的关键节点（发售、销量里程碑、原作者/主创公开表态）；② 主体史——公司/厂牌/机构的预算、战略或能力跃迁节点；③ 行业史——同赛道标杆事件（可选）。date 使用 YYYY-MM-DD 或 YYYY-MM；对公开发售/上映/发布等可核实事件必须给出精确日期（如《艾尔登法环》发售为 2022-02-25），不得用“约XX年”搪塞；确实只能确定到年份时写“YYYY年”。每条必须填写 thread（标的史/主体史/行业史）。若确实没有值得写的前情，返回空数组 []。
蝴蝶效应因果图谱（rippleEffect.causalGraph）硬性要求：
1. 节点总数 8-12 个（不含 knowledgeGraph）：1 个 root、1-2 个 cause、3-4 个 ripple1、2-3 个 ripple2、1-2 个 ripple3。
2. 必须分叉：root 至少连出 3 个 ripple1；至少 2 个 ripple1 各自连出至少 1 个 ripple2；禁止一条直线串到底。
3. label 必须是“具体主体 + 动作 + 具体影响”，不超过 24 字。严禁使用“供给侧变动”“成本传导”“竞争格局重构”“宏观格局演变”“产业周期调整”“结构性调整”“核心供需变化”等放之四海皆准的套话；写不出具体主体就减少节点，不得用空话凑数。
4. description 40-90 字，写清传导机制；尽量带可复核的量级或时间窗；无法核实就不写数字。
5. parentIds 指向上游节点 id：cause 通过 cause→root 边驱动事件，root 的 parentIds 留空，ripple1 挂 root，ripple2 挂 ripple1，ripple3 挂 ripple2；允许同一节点有多个 parentIds 表达合流。
6. 所有节点必须能在标题、正文或用户输入中找到依据；纯推测节点在 label 末尾加“（推测）”，confidence 控制在 60 以下。不得编造媒体名、数字、事件或人物。
7. stages 必须同时给出一阶/二阶/三阶，每阶 2-4 条 items；每条必须是“具体主体（公司/机构/IP/平台）+ 动作 + 可观察影响”，尽量点名竞品、发行方或平台；严禁“更多游戏 IP 可能被高预算影视化”“IP 授权价格存在上行压力”这类无主体、无动作的泛泛表述；items 与 causalGraph 的 ripple 节点语义一致。
8. confidence 是模型对该节点传导链的自评（0-100），必须逐节点独立判断，不得照抄示例数值；没有把握时写 0（界面不会展示 0，绝不伪造精确度）。
9. factTable 必须先于因果图：抽取 8-15 条原子事实，每条必须有具体主体 + 动作 + 影响；evidenceQuote 必须从标题/正文中逐字复制（不少于 12 字），找不到就留空，严禁改写或编造。第二阶段会只基于这张事实表重建因果图，因此事实表要覆盖一阶/二阶/三阶所需的全部关键信息。
10. 填写 sevenElements.who / sevenElements.how 前，先逐字扫描原文中的人物与机构：导演、编剧/原著作者、主演、制片人、出品方、IP 方。原文出现姓名时必须点名并标注角色；严禁在原文已出现姓名时输出“未披露/未提及/材料未说明”。只有原文确实没有时，才可写“原文未披露”。
knowledgeGraph 产业图谱硬性要求：
1. 4-6 个实体，至少覆盖 3 类角色：IP 所有权/开发方、原著/世界观作者、导演、制片/资本方、发行/衍生方。
2. 严禁把新闻媒体、编译站或门户（IT之家、新浪、网易、36氪、钛媒体、虎嗅、财联社等）列为产业节点。
3. role 必须从给定枚举中选择；relationType 必须写清所有权/改编授权/供应/发行/衍生/融资。
4. relationToMain 必须具体；直接所有权或 IP 源头不得写“隐含关联”。
5. 原文没有明确出现的实体不得编造；缺失的类别宁可少列，不得用媒体或泛称凑数。
【认知阶梯与反冗余】
1. oneSentenceVerdict ≤40 字，禁止日期与参数罗列，必须是“主体通过何种动作、在什么战场、完成何种战略突围/防守”的战略判词。
2. 事实层 → 动机层 → 约束层 → 演变层：下游字段禁止复述上游事实，每个字段必须提供独有信息增量。
3. 任何“突破/高预算/新战略”必须同时给出工程代价或商业代偿，写入 counterIntuitive 或 bullBearDebate.bear。
4. sevenElements.who 拆分为发起方 / 合作方或原著方 / 工业执行方（原文有则写，无则省略）。`;

    const generated = await getOrCreateCached(key, async () => {
      const text = await callAI(prompt, { json: true, temperature: 0.3 });
      let cleaned: any;
      try {
        cleaned = sanitizeEnrichPayload(parseJsonLoose(text));
        if (!cleaned || Object.keys(cleaned).length === 0) {
          throw new Error("empty_enrich_payload");
        }
      } catch (error) {
        console.error("[enrich] parse failed:", String((error as any)?.message || error).slice(0, 200));
        throw error;
      }

      // —— 时间轴边界过滤：只保留严格早于本条事件的前情，禁止把本条新闻自己写进去 ——
      if (Array.isArray(cleaned?.backstoryTimeline)) {
        const timeline = sanitizeBackstoryTimeline(cleaned.backstoryTimeline, {
          eventDate: publishedAt || target?.publishedAt || new Date().toISOString(),
          articleTitle: String(title || ""),
        });
        cleaned.backstoryTimeline = timeline.nodes;
        if (timeline.removed > 0) {
          recordAuditEvent({
            actor: "system",
            action: "enrich.timeline_filter",
            status: "success",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: {
              removed: timeline.removed,
              approximateDates: timeline.approximateDates,
              kept: timeline.nodes.length,
            },
          });
        }
      }

      // —— 七要素质量闸门：实体漏检 / “未披露”矛盾 / 低置信度 → 一次定向修复 ——
      const sevenSourceText = `${String(title || "")}\n${effectiveContent}`;
      let sevenQuality = assessSevenElementsQuality(cleaned?.sevenElements, sevenSourceText);
      let sevenHard = sevenQuality.issues.filter((issue) => issue.severity === "hard");
      let sevenRepaired = false;
      const originalSevenHardCount = sevenHard.length;
      if (sevenHard.length > 0 && process.env.SEVEN_ELEMENTS_REPAIR !== "0") {
        try {
          const repairText = await callAI(
            buildSevenElementsRepairPrompt({
              sevenElements: cleaned?.sevenElements,
              issues: sevenQuality.issues,
              title: String(title || ""),
              content: effectiveContent,
              roleEntityHints,
            }),
            { json: true, temperature: 0.2 }
          );
          const repairParsed = parseJsonLoose(repairText);
          const repairedSeven = sanitizeEnrichPayload({
            sevenElements: repairParsed?.sevenElements || repairParsed,
          })?.sevenElements;
          if (repairedSeven) {
            const recheck = assessSevenElementsQuality(repairedSeven, sevenSourceText);
            const recheckHard = recheck.issues.filter((issue) => issue.severity === "hard");
            if (recheckHard.length === 0) {
              cleaned = { ...cleaned, sevenElements: repairedSeven };
              sevenQuality = recheck;
              sevenHard = [];
              sevenRepaired = true;
              recordAuditEvent({
                actor: "system",
                action: "enrich.seven_elements_repair",
                status: "success",
                entityType: "article",
                entityId: String(articleId || ""),
                metadata: {
                  promptVersion: PROMPT_VERSIONS.seven_elements_repair,
                  issues: originalSevenHardCount,
                },
              });
            } else {
              sevenQuality = recheck;
              sevenHard = recheckHard;
              recordAuditEvent({
                actor: "system",
                action: "enrich.seven_elements_repair",
                status: "error",
                entityType: "article",
                entityId: String(articleId || ""),
                metadata: {
                  promptVersion: PROMPT_VERSIONS.seven_elements_repair,
                  issues: originalSevenHardCount,
                  remaining: recheckHard.length,
                },
              });
            }
          }
        } catch (error: any) {
          recordAuditEvent({
            actor: "system",
            action: "enrich.seven_elements_repair",
            status: "error",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: {
              promptVersion: PROMPT_VERSIONS.seven_elements_repair,
              error: String(error?.message || error).slice(0, 200),
            },
          });
        }
      }
      cleaned = {
        ...cleaned,
        sevenElementsQuality: {
          passed: sevenHard.length === 0,
          issues: sevenQuality.issues.map((issue) => issue.message).slice(0, 8),
          repaired: sevenRepaired,
          roleEntities: sevenQuality.roleEntities.map((entity) => entity.name).slice(0, 8),
        },
      };

      // —— 正反方博弈质量闸门：空泛口号/缺依据/跨行业指标 → 一次定向修复 ——
      let debateQuality = assessBullBearDebateQuality(cleaned?.bullBearDebate, {
        industryDomain: cleaned?.coreLogic?.industryDomain,
      });
      let debateHard = debateQuality.filter((issue) => issue.severity === "hard");
      let debateRepaired = false;
      const originalDebateHardCount = debateHard.length;
      if (debateHard.length > 0 && process.env.BULL_BEAR_REPAIR !== "0") {
        try {
          const repairText = await callAI(
            buildBullBearRepairPrompt({
              debate: cleaned?.bullBearDebate,
              issues: debateQuality,
              title: String(title || ""),
              content: effectiveContent,
              industryDomain: cleaned?.coreLogic?.industryDomain,
            }),
            { json: true, temperature: 0.2 }
          );
          const repairParsed = parseJsonLoose(repairText);
          const repaired = sanitizeBullBearDebate(repairParsed?.bullBearDebate || repairParsed);
          const recheck = assessBullBearDebateQuality(repaired, {
            industryDomain: cleaned?.coreLogic?.industryDomain,
          });
          const recheckHard = recheck.filter((issue) => issue.severity === "hard");
          if (recheckHard.length === 0) {
            cleaned.bullBearDebate = repaired;
            debateQuality = recheck;
            debateHard = [];
            debateRepaired = true;
            recordAuditEvent({
              actor: "system",
              action: "enrich.bull_bear_repair",
              status: "success",
              entityType: "article",
              entityId: String(articleId || ""),
              metadata: {
                promptVersion: PROMPT_VERSIONS.bull_bear_repair,
                issues: originalDebateHardCount,
              },
            });
          } else {
            debateQuality = recheck;
            debateHard = recheckHard;
            recordAuditEvent({
              actor: "system",
              action: "enrich.bull_bear_repair",
              status: "error",
              entityType: "article",
              entityId: String(articleId || ""),
              metadata: {
                promptVersion: PROMPT_VERSIONS.bull_bear_repair,
                issues: originalDebateHardCount,
                remaining: recheckHard.length,
              },
            });
          }
        } catch (error: any) {
          recordAuditEvent({
            actor: "system",
            action: "enrich.bull_bear_repair",
            status: "error",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: {
              promptVersion: PROMPT_VERSIONS.bull_bear_repair,
              error: String(error?.message || error).slice(0, 200),
            },
          });
        }
      }
      cleaned.bullBearDebateQuality = {
        passed: debateHard.length === 0,
        issues: debateQuality.map((issue) => issue.message).slice(0, 8),
        repaired: debateRepaired,
      };

      // —— 利益相关方质量闸门：片汤话/泛称/跨行业指标 → 一次定向修复 ——
      let stakeQuality = assessStakeholderImpactQuality(cleaned?.stakeholderImpact, {
        industryDomain: cleaned?.coreLogic?.industryDomain,
      });
      let stakeHard = stakeQuality.filter((issue) => issue.severity === "hard");
      let stakeRepaired = false;
      const originalStakeHardCount = stakeHard.length;
      if (stakeHard.length > 0 && process.env.STAKEHOLDER_REPAIR !== "0") {
        try {
          const repairText = await callAI(
            buildStakeholderRepairPrompt({
              stakeholders: cleaned?.stakeholderImpact,
              issues: stakeQuality,
              title: String(title || ""),
              content: effectiveContent,
              industryDomain: cleaned?.coreLogic?.industryDomain,
            }),
            { json: true, temperature: 0.2 }
          );
          const repairParsed = parseJsonLoose(repairText);
          const repaired = sanitizeStakeholderImpact(
            repairParsed?.stakeholderImpact || repairParsed
          );
          const recheck = assessStakeholderImpactQuality(repaired, {
            industryDomain: cleaned?.coreLogic?.industryDomain,
          });
          const recheckHard = recheck.filter((issue) => issue.severity === "hard");
          if (recheckHard.length === 0) {
            cleaned.stakeholderImpact = repaired;
            stakeQuality = recheck;
            stakeHard = [];
            stakeRepaired = true;
            recordAuditEvent({
              actor: "system",
              action: "enrich.stakeholder_repair",
              status: "success",
              entityType: "article",
              entityId: String(articleId || ""),
              metadata: {
                promptVersion: PROMPT_VERSIONS.stakeholder_repair,
                issues: originalStakeHardCount,
              },
            });
          } else {
            stakeQuality = recheck;
            stakeHard = recheckHard;
            recordAuditEvent({
              actor: "system",
              action: "enrich.stakeholder_repair",
              status: "error",
              entityType: "article",
              entityId: String(articleId || ""),
              metadata: {
                promptVersion: PROMPT_VERSIONS.stakeholder_repair,
                issues: originalStakeHardCount,
                remaining: recheckHard.length,
              },
            });
          }
        } catch (error: any) {
          recordAuditEvent({
            actor: "system",
            action: "enrich.stakeholder_repair",
            status: "error",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: {
              promptVersion: PROMPT_VERSIONS.stakeholder_repair,
              error: String(error?.message || error).slice(0, 200),
            },
          });
        }
      }
      cleaned.stakeholderImpactQuality = {
        passed: stakeHard.length === 0,
        issues: stakeQuality.map((issue) => issue.message).slice(0, 8),
        repaired: stakeRepaired,
      };

      // —— 第一阶段：清洗事实表并做原文引句核验 ——
      const sourceText = `${String(title || "")}\n${effectiveContent}`;
      const rawFactTable = cleaned?.factTable ?? cleaned?.rippleEffect?.factTable;
      const facts = sanitizeFactTable(rawFactTable, sourceText);
      if (cleaned?.factTable) delete cleaned.factTable;
      if (facts.length > 0) {
        cleaned = {
          ...cleaned,
          rippleEffect: { ...(cleaned?.rippleEffect || {}), factTable: facts },
        };
      }

      // —— 第二阶段（默认开启）：只基于事实表重建因果图，再做质量闸门 ——
      let graph: CausalGraph | undefined = cleaned?.rippleEffect?.causalGraph;
      const twoStage = process.env.CAUSAL_TWO_STAGE !== "0";
      if (twoStage && facts.length >= 4) {
        try {
          const stage2Text = await callAI(
            buildCausalFromFactsPrompt({
              facts,
              title: String(title || ""),
              content: effectiveContent,
              entities: anchorEntities,
            }),
            { json: true, temperature: 0.2 }
          );
          const stage2Parsed = parseJsonLoose(stage2Text);
          const built = sanitizeCausalGraph(stage2Parsed?.causalGraph || stage2Parsed);
          if (built) {
            graph = attachFactEvidence(built, facts);
            cleaned = {
              ...cleaned,
              rippleEffect: { ...cleaned.rippleEffect, causalGraph: graph },
            };
            recordAuditEvent({
              actor: "system",
              action: "enrich.causal_stage2",
              status: "success",
              entityType: "article",
              entityId: String(articleId || ""),
              metadata: { facts: facts.length, nodes: graph.nodes.length },
            });
          }
        } catch (error: any) {
          recordAuditEvent({
            actor: "system",
            action: "enrich.causal_stage2",
            status: "error",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: { error: String(error?.message || error).slice(0, 200) },
          });
        }
      }

      // 质量闸门：节点数/分叉/套话/证据不合格时，带着问题清单让模型只重写因果图一次。
      if (!graph) return cleaned;
      const issues = assessCausalGraphQuality(graph, { entities: anchorEntities, facts });
      const hardIssues = issues.filter((issue) => issue.severity === "hard");
      const issueMessages = issues.map((issue) => issue.message).slice(0, 8);

      if (hardIssues.length === 0) {
        cleaned = {
          ...cleaned,
          rippleEffect: {
            ...cleaned.rippleEffect,
            causalGraph: graph,
            causalGraphQuality: { passed: true, issues: issueMessages, repaired: false },
          },
        };
        return cleaned;
      }

      if (process.env.CAUSAL_GRAPH_REPAIR === "0") {
        cleaned = {
          ...cleaned,
          rippleEffect: {
            ...cleaned.rippleEffect,
            causalGraphQuality: { passed: false, issues: issueMessages, repaired: false },
          },
        };
        return cleaned;
      }

      try {
        const repairText = await callAI(
          buildCausalRepairPrompt({
            graph,
            issues,
            title: String(title || ""),
            content: effectiveContent,
            entities: anchorEntities,
            facts,
          }),
          { json: true, temperature: 0.2 }
        );
        const repairedParsed = parseJsonLoose(repairText);
        const repairedRaw = sanitizeCausalGraph(repairedParsed?.causalGraph || repairedParsed);
        const repaired = repairedRaw ? attachFactEvidence(repairedRaw, facts) : undefined;
        const remaining = repaired
          ? assessCausalGraphQuality(repaired, { entities: anchorEntities, facts }).filter((issue) => issue.severity === "hard")
          : hardIssues;
        if (repaired && remaining.length === 0) {
          cleaned = {
            ...cleaned,
            rippleEffect: {
              ...cleaned.rippleEffect,
              causalGraph: repaired,
              causalGraphQuality: { passed: true, issues: issueMessages, repaired: true },
            },
          };
          recordAuditEvent({
            actor: "system",
            action: "enrich.causal_repair",
            status: "success",
            entityType: "article",
            entityId: String(articleId || ""),
            metadata: { promptVersion: PROMPT_VERSIONS.causal_repair, issues: hardIssues.length },
          });
          return cleaned;
        }
        cleaned = {
          ...cleaned,
          rippleEffect: {
            ...cleaned.rippleEffect,
            causalGraphQuality: {
              passed: false,
              issues: remaining.length ? remaining.map((issue) => issue.message).slice(0, 8) : issueMessages,
              repaired: Boolean(repaired),
            },
          },
        };
        recordAuditEvent({
          actor: "system",
          action: "enrich.causal_repair",
          status: "error",
          entityType: "article",
          entityId: String(articleId || ""),
          metadata: {
            promptVersion: PROMPT_VERSIONS.causal_repair,
            issues: hardIssues.length,
            remaining: remaining.length,
          },
        });
        return cleaned;
      } catch (error: any) {
        cleaned = {
          ...cleaned,
          rippleEffect: {
            ...cleaned.rippleEffect,
            causalGraphQuality: { passed: false, issues: issueMessages, repaired: false },
          },
        };
        recordAuditEvent({
          actor: "system",
          action: "enrich.causal_repair",
          status: "error",
          entityType: "article",
          entityId: String(articleId || ""),
          metadata: { promptVersion: PROMPT_VERSIONS.causal_repair, error: String(error?.message || error).slice(0, 200) },
        });
        return cleaned;
      }
    }, { force });
    const parsed = generated.data;
    const wasCached = generated.cached || generated.deduped;
    const fieldMeta = createFieldMeta(provider, model, PROMPT_VERSIONS.enrich);

    // 深度解析结果写回语料：刷新后仍算“已深度解读”（当日口径的“深度解读”计数因此持久）
    if (articleId) {
      if (target) {
        const deepKeys = [
          "sevenElements", "sevenElementsQuality", "logicTree", "personaImpacts", "rippleEffect", "spectrumLayers",
          "evidenceChain", "industrySignals", "oneSentenceVerdict", "subtitle", "summary",
          "coreQuote", "quoteAuthor", "tongsuSummary", "dehydratedItems", "backstoryTimeline", "stakeholderImpact", "stakeholderImpactQuality", "coreLogic", "bullBearDebate", "bullBearDebateQuality",
        ];
        for (const k of deepKeys) {
          if (parsed?.[k] !== undefined && parsed[k] !== null) target[k] = parsed[k];
        }
        attachFieldMeta(target, deepKeys.filter((k) => parsed?.[k] !== undefined && parsed[k] !== null), fieldMeta);
        // 确定性框架补全：行业指标、产业图谱归一、时间轴边界过滤
        const framed = ensureAnalysisFramework(target as any);
        Object.assign(target, framed.article);
        // 若仍为浅层默认，标记为已补全（避免首页卡片误判“待补全”）
        if (Array.isArray(target.spectrumLayers) && target.spectrumLayers.length > 0) {
          target.spectrumLayers = target.spectrumLayers;
        }
        persistCorpus();
      }
    }

    res.json({
      enriched: true,
      cached: wasCached,
      overrides: { ...parsed, ...(target?.aiFieldMeta ? { aiFieldMeta: target.aiFieldMeta } : {}) },
      fieldMeta,
    });
  } catch (err: any) {
    console.error("Enrich error:", err);
    res.status(502).json({
      enriched: false,
      reason: "invalid_model_payload",
      error: "invalid_model_payload",
      fallbackNote: "模型返回的分析不完整，本次未保存。请重试。",
    });
  }
});

// —— 地区影响解读：按用户点击的“地区 × 行业”组合，对相关真实文章做一次条件推演 ——
app.post("/api/region/interpret", applyRateLimit, async (req, res) => {
  const region = String(req.body?.region || "").trim().slice(0, 80);
  const sector = String(req.body?.sector || "").trim().slice(0, 120);
  const articles = Array.isArray(req.body?.articles)
    ? req.body.articles.slice(0, 12).map((item: any) => ({
        title: String(item?.title || "").trim().slice(0, 240),
        source: String(item?.source || "").trim().slice(0, 120),
        publishedAt: String(item?.publishedAt || "").trim().slice(0, 80),
        summary: String(item?.summary || "").trim().slice(0, 900),
      })).filter((item: any) => item.title || item.summary)
    : [];
  if (!region || !sector || articles.length === 0) {
    return res.status(400).json({ error: "region, sector and articles are required" });
  }

  const provider = activeProvider();
  if (!provider) return res.json({ ok: false, reason: "no_api_key" });
  const model = providerModel(provider);
  const cacheKey = `regioninterpret:${djb2([
    region,
    sector,
    JSON.stringify(articles),
    provider,
    model,
    PROMPT_VERSIONS.region_interpret,
  ].join("\n"))}`;
  const prompt = `你是「见微 Genway」的地区影响推演分析师。请仅依据输入的真实文章材料，解释一个“地区 × 行业”组合，严格只输出 JSON：
{
  "whyHere": "为什么会在这个地区、这个行业出现这批事件；区分材料明确事实与模型推断，1-3 句",
  "drivers": ["主要原因1", "主要原因2", "主要原因3"],
  "crossRegion": [
    {
      "target": "可能受到传导的地区、行业或主体",
      "direction": "benefit|pressure|mixed",
      "mechanism": "影响如何传导，一句话",
      "confidence": "高|中|低"
    }
  ],
  "watch": ["接下来可核验的观察指标1", "观察指标2", "观察指标3"],
  "guidance": "给决策者的下一步指引：观察、核验或行动，1-2 句",
  "limits": "判断边界：哪些内容材料没有说明，什么情况会让上述推演失效"
}
地区：${region}
行业：${sector}
真实文章材料：${JSON.stringify(articles)}
要求：drivers 2-4 条，crossRegion 2-5 条，watch 2-5 条；不得补造数字、政策、公司动作或来源；没有依据时写“现有材料未说明”；crossRegion 是条件传导假设，不是概率预测。`;

  try {
    const generated = await getOrCreateCached(cacheKey, async () => {
      const text = await callAI(prompt, { json: true, temperature: 0.25 });
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = JSON.parse(text.replace(/```json/g, "").replace(/```/g, "").trim());
      }
      return sanitizeRegionImpact(parsed);
    });
    res.json({ ok: true, cached: generated.cached || generated.deduped, data: generated.data });
  } catch (err) {
    console.error("Region interpret error:", err);
    res.json({ ok: false, reason: "error" });
  }
});

// —— 频发归因：按用户选择的赛道，基于真实文章生成“为什么近期集中发生”的条件解释 ——
app.post("/api/intelligence/frequency", applyRateLimit, async (req, res) => {
  const topic = String(req.body?.topic || "").trim().slice(0, 120);
  const windowDays = Math.max(1, Math.min(90, Number(req.body?.windowDays) || 30));
  const articles = Array.isArray(req.body?.articles)
    ? req.body.articles.slice(0, 16).map((item: any) => ({
        title: String(item?.title || "").trim().slice(0, 240),
        source: String(item?.source || "").trim().slice(0, 120),
        publishedAt: String(item?.publishedAt || "").trim().slice(0, 80),
        summary: String(item?.summary || "").trim().slice(0, 900),
      })).filter((item: any) => item.title || item.summary)
    : [];
  if (!topic || articles.length === 0) {
    return res.status(400).json({ error: "topic and articles are required" });
  }

  const provider = activeProvider();
  if (!provider) return res.json({ ok: false, reason: "no_api_key" });
  const model = providerModel(provider);
  const cacheKey = `frequencyanalysis:${djb2([
    topic,
    String(windowDays),
    JSON.stringify(articles),
    provider,
    model,
    PROMPT_VERSIONS.frequency_analysis,
  ].join("\n"))}`;
  const prompt = `你是「见微 Genway」的频发事件归因分析师。请仅依据输入的真实文章，解释为什么某个主题在近期集中出现，严格只输出 JSON：
{
  "observedPattern": "先描述观察到的频发模式：时间范围、主题、文章与来源覆盖；只写输入能够支持的内容",
  "possibleDrivers": [
    {
      "driver": "候选原因",
      "evidence": "输入中的支持证据，一句话；没有证据就写现有材料未说明",
      "mechanism": "这个原因如何可能导致事件集中出现，一句话",
      "confidence": "高|中|低"
    }
  ],
  "alternativeExplanation": "同样能够解释频发现象的替代原因，例如报道周期、热点炒作、来源集中或统计口径",
  "watch": ["可验证的频率原因观察信号1", "观察信号2", "观察信号3"],
  "limits": "哪些因果关系尚未被证明，以及材料缺少什么"
}
主题：${topic}
观察窗口：近 ${windowDays} 天
真实文章材料：${JSON.stringify(articles)}
要求：possibleDrivers 2-4 条，watch 2-5 条；因果只能是候选假设，不得写成已证实结论；不得补造政策、数字、公司动作或来源；要主动考虑“只是同一媒体连续报道”这种替代解释。`;

  try {
    const generated = await getOrCreateCached(cacheKey, async () => {
      const text = await callAI(prompt, { json: true, temperature: 0.25 });
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = JSON.parse(text.replace(/```json/g, "").replace(/```/g, "").trim());
      }
      return sanitizeFrequencyAnalysis(parsed);
    });
    res.json({ ok: true, cached: generated.cached || generated.deduped, data: generated.data });
  } catch (err) {
    console.error("Frequency analysis error:", err);
    res.json({ ok: false, reason: "error" });
  }
});

// —— 跨区供应链航线：从运行时语料筛供应链/地缘相关文章，由 AI 归纳候选航线并附证据文章 ——
interface RegionFlowRoute {
  name: string;
  industry: string;
  chainSummary: string;
  entities: string[];
  evidenceArticleIds: string[];
}

/** 模块级缓存：key = 语料命中文章 id 列表 hash（+ provider/model/prompt 版本），语料刷新后自然 miss。 */
const regionFlowCache = new Map<string, { routes: RegionFlowRoute[]; poolSize: number; generatedAt: string }>();

const REGION_FLOW_KEYWORDS = ["供应链", "关税", "出口管制", "建厂", "反补贴", "本土化", "近岸", "转口"];

app.post("/api/region/flows", applyRateLimit, async (_req, res) => {
  // 1) 服务端从自身运行时语料筛选供应链/地缘相关文章（标题+摘要关键词，或 relationTags 含 supply_chain/geopolitics）
  const pool = (Array.isArray(serverCorpus) ? serverCorpus : [])
    .map((article: any) => {
      const title = String(article?.title || "");
      const summary = String(article?.summary || "");
      const tags = Array.isArray(article?.relationTags) ? article.relationTags.map((t: any) => String(t)) : [];
      const haystack = `${title}\n${summary}`;
      const matched =
        tags.includes("supply_chain") ||
        tags.includes("geopolitics") ||
        REGION_FLOW_KEYWORDS.some((kw) => haystack.includes(kw));
      return matched ? article : null;
    })
    .filter(Boolean)
    .sort((a: any, b: any) => {
      const tsOf = (x: any) => {
        const t = Date.parse(String(x?.publishedAt || x?.sourceDate || x?.date || ""));
        return Number.isFinite(t) ? t : 0;
      };
      return tsOf(b) - tsOf(a);
    })
    .slice(0, 16);

  if (pool.length < 3) {
    return res.json({ ok: true, routes: [], note: "corpus_insufficient", poolSize: pool.length });
  }

  const provider = activeProvider();
  if (!provider) return res.json({ ok: false, reason: "no_api_key" });
  const model = providerModel(provider);

  // 2) 字段裁剪后的语料样本：既是 AI 输入，也作为证据文章 chips 的标题来源
  const articlesPayload = pool.map((article: any) => ({
    id: String(article?.id || ""),
    title: String(article?.title || "").slice(0, 240),
    source: String(article?.sourceName || "").slice(0, 120),
    publishedAt: String(article?.publishedAt || article?.sourceDate || article?.date || "").slice(0, 80),
    summary: String(article?.summary || "").slice(0, 600),
    regionMentions: (Array.isArray(article?.regionMentions) ? article.regionMentions : [])
      .slice(0, 6)
      .map((m: any) => ({ region: String(m?.region || "").slice(0, 60), scope: String(m?.scope || "") })),
  }));

  const cacheKey = `regionflows:${djb2([
    articlesPayload.map((a) => a.id).join("\n"),
    provider,
    model,
    PROMPT_VERSIONS.region_flow,
  ].join("\n"))}`;
  const cachedFlow = regionFlowCache.get(cacheKey);
  if (cachedFlow) {
    return res.json({ ok: true, routes: cachedFlow.routes, poolSize: cachedFlow.poolSize, generatedAt: cachedFlow.generatedAt, cached: true });
  }

  const prompt = `你是「见微 Genway」的供应链地理分析师。下面是一批来自运行时语料的真实文章（含 id、标题、来源、发布时间、摘要、地区标注）。请仅依据这批文章，归纳 2-4 条候选跨区域供应链航线，严格只输出 JSON：
{
  "routes": [
    {
      "name": "航线名称（须有文章内容支持，如「XX 从 A 地建厂到 B 地交付」）",
      "industry": "所属行业",
      "chainSummary": "链路概括：谁在哪建厂/转运/交付、涉及什么关税或出口管制；只写文章能支持的内容，40-150 字",
      "entities": ["文章中明确出现的公司/机构/园区名称"],
      "evidenceArticleIds": ["支持该航线的文章 id"]
    }
  ]
}
硬性规则：
1. evidenceArticleIds 只能从下方文章的 id 中选取，禁止编造 id；每条航线至少 1 条证据。
2. 文章不足以支撑任何航线时，输出 {"routes": []}，不要硬凑。
3. 禁止编造数字：税率、交期、百分比、产能配额等文章中没有的数字一律不得输出。
4. entities 只能列文章中明确出现的具体主体；没有就留空数组。
5. 航线须有跨区域流动特征（建厂/关税/出口管制/反补贴/本土化/近岸/转口等），并写清链路两端地区。

真实文章材料：${JSON.stringify(articlesPayload)}`;

  try {
    const text = await callAI(prompt, { json: true, temperature: 0.25 });
    const parsed = parseJsonLoose(text);
    const validIds = new Set(articlesPayload.map((a) => a.id).filter(Boolean));
    const routes: RegionFlowRoute[] = (Array.isArray(parsed?.routes) ? parsed.routes : [])
      .map((item: any) => ({
        name: String(item?.name || "").trim().slice(0, 80),
        industry: String(item?.industry || "").trim().slice(0, 60),
        chainSummary: String(item?.chainSummary || "").trim().slice(0, 400),
        entities: (Array.isArray(item?.entities) ? item.entities : [])
          .map((e: any) => String(e || "").trim())
          .filter(Boolean)
          .slice(0, 8),
        evidenceArticleIds: (Array.isArray(item?.evidenceArticleIds) ? item.evidenceArticleIds : [])
          .map((id: any) => String(id || "").trim())
          .filter((id: string) => validIds.has(id)),
      }))
      .filter((r: RegionFlowRoute) => r.name && r.chainSummary && r.evidenceArticleIds.length > 0)
      .slice(0, 4);
    const payload = { routes, poolSize: pool.length, generatedAt: new Date().toISOString() };
    regionFlowCache.set(cacheKey, payload);
    res.json({ ok: true, articles: articlesPayload.map((a) => ({ id: a.id, title: a.title, source: a.source })), ...payload });
  } catch (err) {
    console.error("Region flows error:", err);
    res.json({ ok: false, reason: "error" });
  }
});

/** 技能型单项生成公共骨架：定位文章 → 查缓存 → 调 AI → 写回对应字段 */
async function runSingleSkill(
  req: any,
  res: any,
  opts: {
    field: string;
    skillKey: string;
    certificationStandard?: "ai_single" | "scenario";
    buildPrompt: (input: {
      title: string;
      source: string;
      sourceUrl: string;
      publishedAt: string;
      category: string;
      content: string;
    }) => string;
  }
) {
  const { title, content, source, sourceUrl, publishedAt, category, articleId } = req.body || {};
  if (!title && !content) return res.status(400).json({ error: "Title or content is required" });

  const provider = activeProvider();
  if (!provider) return res.json({ ok: false, reason: "no_api_key" });
  const model = providerModel(provider);

  const target = articleId ? serverCorpus.find((a: any) => String(a?.id) === String(articleId)) : undefined;
  let effectiveContent = String(content || "").trim();
  let contentBasis: "full_article" | "rss_summary_only" = "rss_summary_only";

  // 尝试优先使用正文原文：1. 语料库自身已有的正文；2. 抓取 sourceUrl 提取全文
  if (target?.content && target.content.length > 400) {
    effectiveContent = target.content;
    contentBasis = "full_article";
  } else if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    try {
      const inspected = await inspectSource(sourceUrl);
      if (inspected?.pageText && inspected.pageText.length > 300) {
        effectiveContent = inspected.pageText.slice(0, 6000);
        contentBasis = "full_article";
        if (target && !target.content) {
          target.content = inspected.pageText.slice(0, 50000);
          // 入库闸门：这里是很多文章第一次拿到正文的地方，
          // 当场把摘要/标题引文与页面文本逐字对齐，别让它默认停在 paraphrase。
          try {
            const gated = applyEvidenceGate(target, inspected, { checkedBy: "ingest" });
            if (gated.outcome.aligned.length) {
              console.log(
                `[gate] ${opts.skillKey} 触发入库对齐：${gated.outcome.aligned.length} 条命中，升档 ${gated.rowsUpdated} 行证据。`
              );
            }
          } catch (error) {
            console.error("[gate] 技能抓取后的引文对齐失败：", error);
          }
          persistCorpus();
        }
      }
    } catch {
      // 网络抓取不可用或超时，保持 rss_summary_only
    }
  }

  const cacheKey = `${opts.skillKey}:${djb2([
    String(articleId || "").trim(),
    String(title || "").trim(),
    effectiveContent.slice(0, 500),
    contentBasis,
    provider,
    model,
    PROMPT_VERSIONS.skill,
  ].join("\n"))}`;

  const prompt = opts.buildPrompt({
    title: String(title || "无标题"),
    source: String(source || "外部信源"),
    sourceUrl: String(sourceUrl || ""),
    publishedAt: String(publishedAt || ""),
    category: String(category || "外部信源"),
    content: effectiveContent || "请基于标题讲解",
  });
  try {
    const generated = await getOrCreateCached(cacheKey, async () => {
      const text = await callAI(prompt, { json: true, temperature: 0.3 });
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = JSON.parse(text.replace(/```json/g, "").replace(/```/g, "").trim());
      }
      const cleaned = parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? sanitizeEnrichPayload(parsed)
        : parsed;
      return cleaned?.[opts.field] && typeof cleaned[opts.field] === "object"
        ? cleaned[opts.field]
        : cleaned;
    });
    const value = generated.data;
    const wasCached = generated.cached || generated.deduped;
    const fieldMeta = createFieldMeta(
      provider,
      model,
      PROMPT_VERSIONS.skill,
      opts.certificationStandard || "ai_single"
    );
    if (target) {
      target[opts.field] = value;
      target.contentBasis = contentBasis;
      attachFieldMeta(target, [opts.field], fieldMeta);
      persistCorpus();
    }
    res.json({
      ok: true,
      cached: wasCached,
      contentBasis,
      overrides: {
        [opts.field]: value,
        contentBasis,
        ...(target?.aiFieldMeta ? { aiFieldMeta: target.aiFieldMeta } : {}),
      },
      fieldMeta,
    });
  } catch (err: any) {
    console.error(`${opts.skillKey} error:`, err);
    res.json({ ok: false, reason: "error" });
  }
}

// —— 技能①：用大白话把这条新闻完整讲一遍（小白/通俗模式）——
app.post("/api/skill/plain", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "tongsuSummary",
    skillKey: "plain",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的“小白讲解员”。请把下面这条新闻，用完全不懂行的大白话从头到尾讲一遍，严格只输出 JSON：
{
  "simpleSay": "用大白话把整件事讲完整（像对朋友解释：谁、干了什么、为什么、影响谁；2-4 句，零术语）",
  "whyExplanation": "用一个生活日常比喻解释“为什么会这样”",
  "whatItMeans": "对普通人直接意味着什么（1-2 句）",
  "jargonTerms": ["原文出现的术语/黑话，供点击释义", "至少2个（若有）"]
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题用克制、可复核的表述讲解"}
要求：simpleSay 必须是完整叙述而不是口号；禁止臆造原文没有的硬数据，无法核实的用定性说法。`,
  })
);

// —— 技能②：30 秒脱水干货（核心变化 + 影响要点）——
app.post("/api/skill/dehydrate", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "dehydratedItems",
    skillKey: "dehydrate",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的“速读压缩师”。请把下面这条新闻压成 30 秒可读完的干货清单，严格只输出 JSON：
{
  "coreEntity": "核心主体（公司/机构/人名/产品）",
  "keyAction": "一句话：它干了什么/发生了什么",
  "relatedCount": 3,
  "coreShifts": ["核心事实变化1", "核心事实变化2", "核心事实变化3"],
  "impactHighlights": ["对谁有什么影响", "关键看点"]
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题压缩"}
要求：coreShifts 每项一句话直给要点；impactHighlights 写清“影响谁、怎样影响”；禁止编造原文没有的硬数据。`,
  })
);

// —— 技能③：AI 综合解读（判断 / 依据 / 影响 / 边界）——
app.post("/api/skill/interpret", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "aiInterpretation",
    skillKey: "interpret",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的新闻综合解读员。请对下面这条新闻做简短、克制、可复核的 AI 解读，严格只输出 JSON：
{
  "aiInterpretation": {
    "core": "核心判断：这件事最值得记住的结论，一句话",
    "basis": "关键依据：支撑判断的事实或机制，一句话",
    "impact": "主要影响：最需要关注的变化或受影响方，一句话",
    "limits": "判断边界：哪里仍不确定，或什么情况会推翻判断，一句话",
    "grayscale": {
      "memberships": [
        { "hypothesis": "假设A，例如产业利好", "score": 72 },
        { "hypothesis": "假设B，例如产业利空", "score": 28 }
      ],
      "evidenceStrength": "高|中|低",
      "support": ["支持该组判断的事实或机制1", "支持证据2"],
      "oppose": ["反对证据或相反事实1", "反对证据2"],
      "uncertain": ["目前无法确认的变量1", "不确定变量2"],
      "reverseRisks": ["潜在反向风险点1", "反向风险点2"],
      "decisionReason": "为什么当前只能观察，或为什么可以进入行动评估"
    }
  }
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题解读"}
要求：四项各一句；grayscale.memberships 2-4 条，score 为 0-100 的模型隶属度，不是校准概率；support/oppose/uncertain 各 2-4 条，必须区分材料事实与模型推断；reverseRisks 1-3 条；只基于输入材料，不补造事实、数字或来源；证据不足时写“现有信息有限，需继续核验”。不要自行输出最终行动结论，系统会按阈值计算。`,
  })
);

// —— 技能④：精简七要素（7W）——
app.post("/api/skill/sevenw", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "sevenWBrief",
    skillKey: "sevenw",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的新闻结构分析员。请用 7W 精简概括下面这条新闻，严格只输出 JSON：
{
  "sevenWBrief": {
    "what": "发生了什么，一句话",
    "who": "核心主体，一句话",
    "when": "关键时间，没有就写未说明",
    "where": "事件发生地或行业空间，没有就写未说明",
    "why": "主要动因，一句话",
    "how": "实现路径，一句话",
    "soWhat": "最重要的影响，一句话"
  }
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题概括"}
要求：每项只写一句，合计约 100-180 字；只概括输入材料，不补造硬数据；无法判断时写“未说明”。`,
  })
);

// 旧版 verdict 技能已移除：
// 定性由 enrich 的 oneSentenceVerdict / sevenElements.aiVerdict 统一提供，原端点产出无 UI 展示（死字段）。

// —— 技能⑤：趋势情景（短期/中期/关键变量/失效条件）——
app.post("/api/skill/trend", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "trendForecastText",
    skillKey: "trend",
    certificationStandard: "scenario",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的趋势情景分析师。请为下面这条新闻建立四行趋势模型，严格只输出 JSON：
{
  "shortTerm": "短期（1-3 个月）最可能的变化，一句话",
  "midTerm": "中期（3-12 个月）关键演化，一句话",
  "keyVariables": "需要持续观察的 1-3 个变量或信号，一句话",
  "invalidation": "出现什么条件时上述判断失效，一句话"
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：字段值只写内容，不重复“短期/中期/关键变量/失效条件”等标签，不写“一句话”；四项各一句，总计约 100-160 字；写条件变化和可核验信号，不重复新闻事实；不编造概率、比例或时间点；证据不足时写“现有信息不足以支撑强判断”。`,
  })
);

// —— 技能⑥：风险审稿（风险/误解/盲点/指标）——
app.post("/api/skill/risk", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "riskReviewText",
    skillKey: "risk",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的对抗性审稿人（红队思维）。请为下面这条新闻建立四行风险模型，严格只输出 JSON：
{
  "mainRisk": "最重要的下行风险，并指出受影响方，一句话",
  "misread": "这条新闻最容易被怎样误读，一句话",
  "blindSpot": "报道没有说明但会影响判断的关键盲点，一句话",
  "watchMetrics": "接下来可核验的关注指标，一句话"
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：字段值只写内容，不重复“主要风险/易误读/盲点/关注指标”等标签，不写“一句话”；四项各一句，总计约 100-160 字；只基于输入材料和可普遍核验的公开常识；无法判断时写“未说明”；不编造数据，不为制造冲突而夸大。`,
  })
);

// —— 技能⑦：全景时间轴（只生成前情节点数组 backstoryTimeline）——
app.post("/api/skill/timeline", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "backstoryTimeline",
    skillKey: "timeline",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的新闻编年史梳理者。请梳理今天这条新闻【之前】的关键相关事件，严格只输出 JSON 数组（不要对象外壳）：
[
  { "date": "时间节点（尽量精确到年月；不确定写约2026年X月）", "event": "此前发生的相关事件一句话", "relevance": "它与今天这篇的关系（铺垫/诱因/同类进展/背景，一句话）" }
]
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：只列 3-6 个确属铺垫/诱因/同类进展的节点，时间正序（最久远在前），宁缺毋滥；不确定的用“约”；若确实没有值得写的前情，输出空数组 []。`,
  })
);

// —— 技能⑧：影响力与利益相关方分析（stakeholderImpact）——
app.post("/api/skill/stakeholders", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "stakeholderImpact",
    skillKey: "stakeholders",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的影响分析顾问。请分析下面这条新闻的主要受影响方（利益相关方），严格只输出 JSON 数组（不要对象外壳）：
[
  { "role": "极限承压方|最大得益方|双刃剑博弈方|观望对抗方|中性观察方", "name": "具体主体（公司/机构/人群）", "type": "company|government|person|group|industry|market", "direction": "benefit|pressure|neutral", "strength": 1, "chips": "核心筹码（它掌握什么/怕失去什么）", "why": "60-120字利害推演：筹码→动作→后果" }
]
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：列出 3-6 个主要受影响方，至少覆盖 3 种角色；name 必须是具体机构/人群，不要写“投资者/消费者”这类泛称；chips 写核心筹码；why 60-120 字写清“筹码→动作→后果”，禁止“影响较大/值得关注/对观众有利/对公司有风险/双刃剑”这类片汤话；strength 1-5 表示影响强度；非金融行业禁止套用 SOFR/CCS/VIX 等宏观指标。`,
  })
);

// —— 技能⑨：底层逻辑分析（coreLogic：本质 + 核心逻辑）——
app.post("/api/skill/corelogic", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "coreLogic",
    skillKey: "corelogic",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的第一性原理分析师。请剖析下面这条新闻的底层逻辑（本质与核心机制），严格只输出 JSON 对象：
{
  "essence": "事情的本质/底层逻辑一句话（第一性概括，不重复事件本身）",
  "points": ["核心逻辑1（结构性机制，如驱动的稀缺资源、约束条件、利益结构、演化规则）", "核心逻辑2", "核心逻辑3"],
  "counterIntuitive": "最反直觉或最易被误读的一点（没有则留空字符串）"
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：essence 一句话直击本质；points 列 2-4 条，每条约 20-40 字、讲机制不讲新闻复述；counterIntuitive 点出外行最容易想反的地方；克制、不臆造数据。`,
  })
);

// —— 技能⑩：正反方博弈（bullBearDebate）——
app.post("/api/skill/debate", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "bullBearDebate",
    skillKey: "debate",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的辩论建模师。请为下面这条新闻做"正反方博弈"分析，严格只输出 JSON 对象：
{
  "bull": [{ "point": "正方论点标题（具体主体+数字/机制，≤30字）", "basis": "60-120字推理：依据→机制→结论" }],
  "bear": [{ "point": "反方论点标题（具体主体+数字/机制，≤30字）", "basis": "60-120字推理：依据→机制→结论" }],
  "coreDispute": "双方真正的分歧焦点（在争什么）一句话",
  "verdict": "bull|bear|balanced|conditional",
  "read": "当前力量判断：哪方论据更硬、为什么（60-120字）",
  "keySwingFactor": "决定胜负的唯一关键变量（一句话）"
}
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：bull 与 bear 各 3 条（至少 2 条）、针锋相对；point 必须是具体主体+动作/数字，basis 写清“依据→机制→结论”，禁止“看好/看空/风险大/前景广阔”这类空泛套话；verdict 必须基于论据强度判断，不得按论点数量推断；若事件仍是传闻，verdict 用 conditional 并说明待核实条件；非宏观金融行业禁止使用 SOFR/CCS/VIX/外债利差等指标；克制、不喊单、不臆造数据。`,
  })
);

// —— 技能⑪：AI 补充相关报道线索（relatedNews；AI 记忆召回，非实时联网）——
app.post("/api/skill/relatednews", applyRateLimit, (req, res) =>
  runSingleSkill(req, res, {
    field: "relatedNews",
    skillKey: "relatednews",
    buildPrompt: ({ title, source, category, content }) =>
      `你是「见微 Genway」的编辑推荐员。基于你的知识，为下面这条新闻推荐 3-5 条“值得一并阅读的相关报道”，严格只输出 JSON 数组（不要对象外壳）：
[
  { "title": "相关报道标题", "media": "媒体/机构名", "why": "为什么值得一起看（跟进/背景/反方/后续，一句话）" }
]
推荐维度（至少覆盖 2 个）：
1. 厂牌前哨：同公司/厂牌的历史成本、票房或战略转型案例；
2. 行业标杆：同赛道（游戏改编、影视工业化、IP 运营）的成功或失败案例；
3. 主创谱系：同导演/编剧/主演/原著作者的代表作与风格；
4. 原著/IP 方视角：IP 方对影视化的公开表态或底线诉求。
标题：${title}
来源：${source}
分类：${category}
正文/要点：${content || "请基于标题"}
要求：只列知名媒体确实报道过的题材，宁缺毋滥；若无把握，输出空数组 []。不要输出 URL 或链接，不要编造不存在的报道；这些线索会被标注为“AI 记忆召回 · 未核实”。`,
  })
);

// —— 技能⑫：身份化「正反双向预测」（personaForecast；服务“我的身份”视角）——
// 与 runSingleSkill 不同：① 需要 personaId 维度；② 结果按 personaId upsert 进 personaForecasts 数组；
// 概率带只用 低/中/高（模型估计），杜绝伪精确百分比。
app.post("/api/skill/personaforecast", applyRateLimit, async (req, res) => {
  const { articleId, title, content, source, category, personaId, personaName, personaDesc, extraContext } = req.body || {};
  if (!title && !content) return res.status(400).json({ error: "Title or content is required" });
  const pid = String(personaId || "default");
  const provider = activeProvider();
  if (!provider) return res.json({ ok: false, reason: "no_api_key" });
  const model = providerModel(provider);
  const cacheKey = `personaforecast:${djb2([
    String(articleId || "").trim(),
    String(title || "").trim(),
    String(content || "").trim(),
    pid,
    provider,
    model,
    PROMPT_VERSIONS.skill,
  ].join("\n"))}`;
  const target = articleId
    ? serverCorpus.find((a: any) => String(a?.id) === String(articleId))
    : undefined;

  // 按 personaId upsert 并写回语料
  const upsertWrite = (item: any) => {
    const stamped = { ...(item || {}), personaId: item?.personaId || pid, generatedAt: new Date().toISOString() };
    if (target) {
      const list = Array.isArray(target.personaForecasts) ? (target.personaForecasts as any[]) : [];
      const idx = list.findIndex((x) => x?.personaId === stamped.personaId);
      if (idx >= 0) list[idx] = stamped; else list.push(stamped);
      target.personaForecasts = list;
      persistCorpus();
    }
    return stamped;
  };

  const prompt = `你是「见微 Genway」的身份化双向预测建模师。请以“身份透镜”视角，为下面这条新闻做【该身份人物】的正反双向预测：既推演“事件若沿乐观路径发展，此身份会在哪些方面受益、如何兑现”，也推演“若沿悲观路径发展，会在哪些方面受损、如何兑现”。两个方向都必须给出可验证的情景、触发条件与证伪信号。严格只输出 JSON 对象（不要任何额外文字、不要 Markdown）：
{
  "personaId": "${pid}（原样返回）",
  "horizon": "主推演时间窗（如 3-6 个月；据事件性质可调，写中文）",
  "directionBias": "positive|negative|mixed（综合判断：主线当前更可能利好还是利空该身份）",
  "bull": {
    "scenario": "正向情景：事件如何展开会兑现该身份的利好（2-4 句，落到可感知的具体结果，不要空话）",
    "band": "高|中|低（该情景兑现的概率带估计）",
    "horizon": "该路径大致时间窗",
    "payoff": "对此身份最具体的受益点（一句话）",
    "triggers": ["触发条件1（若……则……）", "触发条件2", "触发条件3"],
    "falsify": ["该路径被证伪的信号（出现即此路不通，1-2 条）"]
  },
  "bear": {
    "scenario": "反向情景：事件如何展开会兑现该身份的风险（2-4 句）",
    "band": "高|中|低",
    "horizon": "该路径大致时间窗",
    "impact": "对此身份最具体的受损点（一句话）",
    "triggers": ["触发条件1（若……则……）", "触发条件2", "触发条件3"],
    "falsify": ["该路径被证伪的信号（1-2 条）"]
  },
  "keyMonitor": "一句话建议：盯住哪个指标/事件能验证哪条路径更可能兑现"
}
身份：${personaName || "该身份人物"}（定位：${personaDesc || "关注这条新闻对其自身与所处角色的影响"}）
标题：${title || "无标题"}
来源：${source || "外部信源"}
分类：${category || "外部信源"}
正文/要点：${content || "请基于标题克制推断"}
已有上下文（供参考，勿编造与之矛盾的硬数据）：
${extraContext || "（暂无；请基于标题与常识，信息不足时在 scenario 中明确写‘取决于……’）"}
要求：band 只是模型估计、务必克制；triggers/falsify 必须具体到可观察的数据或事件；不得臆造硬数据；信息不足就明说取决于什么。scenario/band 均为 AI 观点而非事实结论。`;

  try {
    const generated = await getOrCreateCached(cacheKey, async () => {
      const text = await callAI(prompt, { json: true, temperature: 0.3 });
      let parsed: any;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = JSON.parse(text.replace(/```json/g, "").replace(/```/g, "").trim());
      }
      return Array.isArray(parsed) ? parsed[0] : parsed?.bull && parsed?.bear ? parsed : parsed?.personaForecast;
    });
    const stamped = upsertWrite(generated.data || {});
    const fieldMeta = createFieldMeta(provider, model, PROMPT_VERSIONS.skill);
    if (target) attachFieldMeta(target, ["personaForecasts"], fieldMeta);
    return res.json({
      ok: true,
      cached: generated.cached || generated.deduped,
      overrides: {
        personaForecasts: target ? target.personaForecasts : [stamped],
        ...(target?.aiFieldMeta ? { aiFieldMeta: target.aiFieldMeta } : {}),
      },
      fieldMeta,
    });
  } catch (err: any) {
    console.error("personaforecast error:", err);
    return res.json({ ok: false, reason: "error" });
  }
});
}
