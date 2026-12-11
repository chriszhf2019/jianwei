import type { AiFieldMeta, CausalFact, CausalGraph, CausalGraphLink, CausalGraphNode, CausalTier, EvidenceItem, GrayscaleAssessment, NewsArticle } from "../types";
import type { AIProvider } from "./ai";
import { evaluateQuoteMatch } from "./sourceVerification";
import { extractRoleEntities, type RoleEntityHint } from "../utils/roleEntities";

export const PROMPT_VERSIONS = {
  analyze: "analyze-2026-09-12-v2",
  enrich: "enrich-2026-10-26-v8",
  causal_repair: "causal-repair-2026-10-14-v1",
  seven_elements_repair: "seven-elements-repair-2026-10-25-v1",
  bull_bear_repair: "bull-bear-repair-2026-10-25-v1",
  stakeholder_repair: "stakeholder-repair-2026-10-25-v1",
  skill: "skill-2026-10-25-v8",
  region_interpret: "region-interpret-2026-09-13-v1",
  region_flow: "region-flow-2026-11-05-v1",
  frequency_analysis: "frequency-analysis-2026-09-13-v1",
  annotations: "annotations-2026-09-12-v3",
  evidence_reextract: "evidence-reextract-2026-09-12-v1",
} as const;

function asText(value: unknown, max = 500): string {
  return String(value || "").trim().slice(0, max);
}

function safeHttpUrl(value: unknown): string | null {
  const raw = asText(value, 2000);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function clampScore(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(Math.max(0, Math.min(100, n)));
}

/** 把模型证据链限定为可展示、可审计的结构；链接存在也不代表已核验。 */
export function sanitizeEvidenceChain(value: unknown): EvidenceItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap((raw: any, index) => {
    const claim = asText(raw?.claim, 300);
    const sourceFact = asText(raw?.sourceFact, 800);
    if (!claim || !sourceFact) return [];
    const sourceUrl = safeHttpUrl(raw?.sourceUrl);
    const relation: EvidenceItem['relation'] = ["supports", "contradicts", "context"].includes(String(raw?.relation))
      ? String(raw.relation) as EvidenceItem['relation']
      : "supports";
    return [{
      id: asText(raw?.id, 80) || `ev-${index + 1}`,
      claim,
      sourceFact,
      reliability: asText(raw?.reliability, 160) || "模型未说明可靠性依据",
      confidenceScore: clampScore(raw?.confidenceScore),
      sourceUrl,
      quote: asText(raw?.quote, 500),
      sourceName: asText(raw?.sourceName, 160),
      publishedAt: asText(raw?.publishedAt, 80) || null,
      sourceType: ["primary_document", "official_statement", "reported_media", "unknown"].includes(String(raw?.sourceType))
        ? String(raw.sourceType)
        : "unknown",
      relation,
      verificationStatus: sourceUrl ? "linked" : "unlinked",
    }];
  });
}

/**
 * 灰度认知：把极端定性改为 0-100 的模型隶属度，并执行黑/白决策阈值。
 * 阈值：顶级隶属度 >= 70、至少 2 条支持证据、证据强度中/高、支持证据不少于反对证据。
 */
export function sanitizeGrayscaleAssessment(input: any): GrayscaleAssessment | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const memberships: Array<{ hypothesis: string; score: number }> = Array.isArray(input.memberships)
    ? input.memberships.slice(0, 6).flatMap((raw: any) => {
        const hypothesis = asText(raw?.hypothesis, 120);
        if (!hypothesis) return [];
        return [{ hypothesis, score: clampScore(raw?.score) }];
      })
    : [];
  const support = Array.isArray(input.support)
    ? input.support.map((item: any) => asText(item, 320)).filter(Boolean).slice(0, 8)
    : [];
  const oppose = Array.isArray(input.oppose)
    ? input.oppose.map((item: any) => asText(item, 320)).filter(Boolean).slice(0, 8)
    : [];
  const uncertain = Array.isArray(input.uncertain)
    ? input.uncertain.map((item: any) => asText(item, 320)).filter(Boolean).slice(0, 8)
    : [];
  const reverseRisks = Array.isArray(input.reverseRisks)
    ? input.reverseRisks.map((item: any) => asText(item, 320)).filter(Boolean).slice(0, 8)
    : [];
  const evidenceStrength: GrayscaleAssessment["evidenceStrength"] =
    ["高", "中", "低"].includes(String(input.evidenceStrength))
      ? String(input.evidenceStrength) as GrayscaleAssessment["evidenceStrength"]
      : "低";
  const topScore = memberships.reduce((max, item) => Math.max(max, item.score), 0);
  const passesThreshold =
    topScore >= 70 &&
    support.length >= 2 &&
    evidenceStrength !== "低" &&
    support.length >= oppose.length;
  const decision: GrayscaleAssessment["decision"] = passesThreshold ? "行动" : "持续观察";
  const decisionReason = passesThreshold
    ? asText(input.decisionReason, 500) || "顶级隶属度、支持证据数量与证据强度达到行动评估阈值。"
    : [
        topScore < 70 ? `顶级隶属度仅 ${topScore}%，未达到 70% 阈值` : "",
        support.length < 2 ? `支持证据只有 ${support.length} 条，少于 2 条` : "",
        evidenceStrength === "低" ? "证据强度为低" : "",
        support.length < oppose.length ? "反对证据多于支持证据" : "",
      ].filter(Boolean).join("；") || "未达到行动阈值。";
  return {
    memberships,
    evidenceStrength,
    support,
    oppose,
    uncertain,
    reverseRisks,
    decision,
    decisionReason,
  };
}

const CAUSAL_TIER_ALIASES: Record<string, CausalTier> = {
  root: "root", e0: "root", seed: "root", event: "root", "种子": "root", "始发": "root",
  cause: "cause", root_cause: "cause", driver: "cause", "根因": "cause", "因果": "cause",
  ripple1: "ripple1", first: "ripple1", first_order: "ripple1", order1: "ripple1", "一阶": "ripple1",
  ripple2: "ripple2", second: "ripple2", second_order: "ripple2", order2: "ripple2", "二阶": "ripple2",
  ripple3: "ripple3", third: "ripple3", third_order: "ripple3", order3: "ripple3", "三阶": "ripple3",
};

/**
 * 清洗模型返回的显式因果图谱：
 * - 只保留合法层级与可读标签，节点上限 18、边上限 40；
 * - 同时接受 links 与 parentIds 两种写法；
 * - 断链自动挂回最近的合法上游（ripple1→root，ripple2→ripple1，ripple3→ripple2），
 *   避免图上出现孤岛；不创造任何模型未给出的节点。
 */
export function sanitizeCausalGraph(input: unknown): CausalGraph | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const source = input as any;
  if (!Array.isArray(source.nodes)) return undefined;

  const nodes: CausalGraphNode[] = [];
  const usedIds = new Set<string>();
  let rootSeen = false;
  for (const raw of source.nodes.slice(0, 18)) {
    let tier = CAUSAL_TIER_ALIASES[String(raw?.tier || "").trim().toLowerCase()];
    const label = asText(raw?.label, 40);
    if (!tier || !label) continue;
    // 只允许一个 E₀；模型多写的“根节点”降级为一阶，避免图上出现多个中心。
    if (tier === "root") {
      if (rootSeen) tier = "ripple1";
      else rootSeen = true;
    }
    let id = asText(raw?.id, 60) || `cg-${nodes.length + 1}`;
    while (usedIds.has(id)) id = `${id}_${nodes.length + 1}`;
    usedIds.add(id);
    const parentIds: string[] = Array.isArray(raw?.parentIds)
      ? Array.from(new Set<string>(raw.parentIds.map((p: unknown) => asText(p, 60)).filter(Boolean))).slice(0, 5)
      : [];
    const confidence = Number(raw?.confidence);
    const sectors = Array.isArray(raw?.sectors)
      ? raw.sectors.map((s: unknown) => asText(s, 40)).filter(Boolean).slice(0, 5)
      : [];
    const factIds: string[] = Array.isArray(raw?.factIds)
      ? Array.from(new Set<string>(raw.factIds.map((value: unknown) => asText(value, 40)).filter(Boolean))).slice(0, 4)
      : [];
    nodes.push({
      id,
      tier,
      label,
      description: asText(raw?.description, 240),
      ...(parentIds.length ? { parentIds } : {}),
      ...(asText(raw?.timeWindow, 40) ? { timeWindow: asText(raw.timeWindow, 40) } : {}),
      ...(Number.isFinite(confidence) && confidence > 0 ? { confidence: clampScore(confidence) } : {}),
      ...(sectors.length ? { sectors } : {}),
      ...(factIds.length ? { factIds } : {}),
    });
  }
  if (!nodes.some((n) => n.tier === "root")) return undefined;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: CausalGraphLink[] = [];
  const seenLinks = new Set<string>();
  const pushLink = (sourceId: string, targetId: string, label?: string) => {
    if (!byId.has(sourceId) || !byId.has(targetId) || sourceId === targetId) return;
    const key = `${sourceId}->${targetId}`;
    if (seenLinks.has(key)) return;
    seenLinks.add(key);
    links.push({ source: sourceId, target: targetId, ...(label ? { label: asText(label, 30) } : {}) });
  };

  if (Array.isArray(source.links)) {
    for (const raw of source.links.slice(0, 40)) {
      pushLink(asText(raw?.source, 60), asText(raw?.target, 60), asText(raw?.label, 30));
    }
  }
  // parentIds 与 links 可能只写了其中一种，二者都视为边。
  for (const node of nodes) {
    for (const parentId of node.parentIds || []) pushLink(parentId, node.id);
  }

  // 断链修复：每个非根节点至少有一条入边；只挂到模型已给出的上游，不新增节点。
  const incoming = new Set(links.map((l) => l.target));
  const root = nodes.find((n) => n.tier === "root")!;
  for (const node of nodes) {
    if (incoming.has(node.id)) continue;
    if (node.tier === "cause") {
      pushLink(node.id, root.id, "驱动触发");
      incoming.add(root.id);
      continue;
    }
    const parent =
      node.tier === "ripple1"
        ? root
        : node.tier === "ripple2"
          ? nodes.find((n) => n.tier === "ripple1")
          : nodes.find((n) => n.tier === "ripple2");
    if (!parent) continue;
    pushLink(parent.id, node.id, "级联");
    incoming.add(node.id);
  }

  // 层级归位：cause 是 root 的“因”（cause→root），ripple1 是 root 的“果”（root→ripple1）。
  // 模型偶发把 cause 放在 root 下游、把 ripple1 挂在 cause 下面，这里确定性纠正（幂等）。
  const rootId = root.id;
  const causeIds = new Set(nodes.filter((n) => n.tier === "cause").map((n) => n.id));
  const ripple1Ids = new Set(nodes.filter((n) => n.tier === "ripple1").map((n) => n.id));
  const corrected: CausalGraphLink[] = [];
  for (const link of links) {
    if (link.source === rootId && causeIds.has(link.target)) continue; // root→cause 错位
    if (ripple1Ids.has(link.target) && link.source !== rootId) continue; // 非root→ripple1 错位
    corrected.push(link);
  }
  for (const cid of causeIds) {
    if (!corrected.some((l) => l.source === cid && l.target === rootId)) {
      corrected.push({ source: cid, target: rootId, label: "驱动触发" });
    }
  }
  for (const rid of ripple1Ids) {
    if (!corrected.some((l) => l.source === rootId && l.target === rid)) {
      corrected.push({ source: rootId, target: rid, label: "一阶波及" });
    }
  }
  links.length = 0;
  links.push(...corrected);

  return nodes.length >= 2 ? { nodes, links: links.slice(0, 40) } : undefined;
}

/**
 * 清洗第一阶段事实表：
 * - 只保留主体 + 动作可读的条目，上限 16 条；
 * - 引句逐字核验：只有原文中确实出现的引句才标记 quoteVerified=true；
 * - 模型不能自报“已核实”，该字段完全由服务端派生。
 */
export function sanitizeFactTable(input: unknown, sourceText: string): CausalFact[] {
  if (!Array.isArray(input)) return [];
  const text = String(sourceText || "");
  const facts: CausalFact[] = [];
  const usedIds = new Set<string>();
  for (const raw of input.slice(0, 16)) {
    const subject = asText(raw?.subject, 60);
    const action = asText(raw?.action, 120);
    const impact = asText(raw?.impact, 200);
    if (!subject || !action) continue;
    let id = asText(raw?.id, 40) || `f-${facts.length + 1}`;
    while (usedIds.has(id)) id = `${id}_${facts.length + 1}`;
    usedIds.add(id);
    const quote = asText(raw?.evidenceQuote, 300);
    const match = quote ? evaluateQuoteMatch(text, quote) : null;
    facts.push({
      id,
      subject,
      action,
      ...(asText(raw?.object, 80) ? { object: asText(raw.object, 80) } : {}),
      impact,
      ...(asText(raw?.timeWindow, 40) ? { timeWindow: asText(raw.timeWindow, 40) } : {}),
      evidenceQuote: quote,
      quoteVerified: match?.status === "verified_quote",
      sourceField: "content",
    });
  }
  return facts;
}

export type CausalQualitySeverity = "hard" | "soft";

export interface CausalGraphQualityIssue {
  severity: CausalQualitySeverity;
  code:
    | "too_few_nodes"
    | "insufficient_branching"
    | "generic_label"
    | "no_concrete_anchor"
    | "no_evidence_anchor"
    | "unverified_quote";
  message: string;
  nodeId?: string;
}

/** 放之四海皆准的空泛套话；命中即视为不合格节点。 */
const GENERIC_LABEL_PATTERNS: RegExp[] = [
  /供给侧(变动|变化|调整)/,
  /成本传导/,
  /竞争格局(重构|变化|调整)/,
  /宏观(格局|环境)(演变|变化)/,
  /产业周期(调整|变化)/,
  /结构性(调整|变化)/,
  /核心供需变化/,
  /产业链(重构|调整|变化)/,
  /市场(格局|情绪|结构)变化/,
  /行业(格局|生态)演变/,
];

/**
 * 因果图谱质量闸门（确定性规则，不调用模型）：
 * - hard：节点数不足、分叉不足、命中套话——必须修复，否则不应展示为“多阶因果推演”；
 * - soft：ripple 节点缺少实体/量级锚点——作为修复建议，不单独阻断。
 */
export function assessCausalGraphQuality(
  graph: CausalGraph | undefined,
  context: { entities?: string[]; facts?: CausalFact[] } = {}
): CausalGraphQualityIssue[] {
  if (!graph) return [];
  const issues: CausalGraphQualityIssue[] = [];

  if (graph.nodes.length < 8) {
    issues.push({
      severity: "hard",
      code: "too_few_nodes",
      message: `因果图只有 ${graph.nodes.length} 个节点，至少需要 8 个（1 根因 + 3 一阶 + 2 二阶 + 1 三阶起）`,
    });
  }

  const root = graph.nodes.find((node) => node.tier === "root");
  const rootChildren = root ? graph.links.filter((link) => link.source === root.id).length : 0;
  if (rootChildren < 3) {
    issues.push({
      severity: "hard",
      code: "insufficient_branching",
      message: `始发事件只有 ${rootChildren} 个一阶分支，至少需要 3 个，禁止单线串联`,
    });
  }

  const entities = (context.entities || []).map((name) => String(name || "").trim()).filter(Boolean);
  const facts = context.facts || [];
  const factById = new Map(facts.map((fact) => [fact.id, fact]));

  for (const node of graph.nodes) {
    if (node.tier === "root") continue;
    for (const pattern of GENERIC_LABEL_PATTERNS) {
      if (pattern.test(node.label) || pattern.test(node.description)) {
        issues.push({
          severity: "hard",
          code: "generic_label",
          nodeId: node.id,
          message: `节点「${node.label}」使用了空泛套话，必须改成“具体主体 + 动作 + 具体影响”`,
        });
        break;
      }
    }
    if (node.tier === "ripple1" || node.tier === "ripple2" || node.tier === "ripple3") {
      const text = `${node.label} ${node.description}`;
      const hasNumber = /\d/.test(text);
      const hasLatin = /[A-Za-z]{2,}/.test(text);
      // 只有在能拿到文章实体时才做实体锚点判断，避免误伤没有实体标注的语料。
      const hasEntity = entities.length === 0 ? true : entities.some((name) => text.includes(name));
      if (!hasNumber && !hasLatin && !hasEntity) {
        issues.push({
          severity: "soft",
          code: "no_concrete_anchor",
          nodeId: node.id,
          message: `节点「${node.label}」缺少可核实的实体或量级锚点`,
        });
      }
      if (facts.length > 0) {
        const cited = (node.factIds || [])
          .map((id) => factById.get(id))
          .filter((fact): fact is CausalFact => Boolean(fact));
        if (cited.length === 0) {
          issues.push({
            severity: "soft",
            code: "no_evidence_anchor",
            nodeId: node.id,
            message: `节点「${node.label}」未引用任何事实条目，无法回溯原文`,
          });
        } else if (!cited.some((fact) => fact.quoteVerified)) {
          issues.push({
            severity: "soft",
            code: "unverified_quote",
            nodeId: node.id,
            message: `节点「${node.label}」引用的事实在原文中未找到逐字引句`,
          });
        }
      }
    }
  }

  return issues;
}

/**
 * 清洗模型返回的深层字段。
 * 当前只做结构与范围校验；语义真实性仍由逐条核验流程负责。
 */
export interface SevenElementsQualityIssue {
  severity: "hard" | "soft";
  code:
    | "missing_seven_elements"
    | "low_confidence"
    | "missing_role_entity"
    | "contradictory_undisclosed"
    | "empty_field";
  message: string;
  field?: string;
}

/**
 * 七要素确定性质量闸门：
 * - 置信度低于 60 分 → hard，前端拦截；
 * - 原文已出现导演/编剧/主演等角色实体，但 who/how 未点名，或声称“未披露” → hard；
 * - 字段为空 → what 为 hard，其余为 soft。
 * 角色实体由服务端正则预扫描，可复核，不调用模型。
 */
export function assessSevenElementsQuality(
  sevenElements: any,
  sourceText: string
): { issues: SevenElementsQualityIssue[]; roleEntities: RoleEntityHint[] } {
  const roleEntities = extractRoleEntities(sourceText);
  if (!sevenElements || typeof sevenElements !== "object") {
    return {
      issues: [{ severity: "hard", code: "missing_seven_elements", message: "未返回七要素结构" }],
      roleEntities,
    };
  }

  const issues: SevenElementsQualityIssue[] = [];
  const valueOf = (key: string) => String(sevenElements?.[key] || "").trim();
  const fields = ["what", "who", "when", "where", "why", "how", "soWhat"] as const;
  for (const field of fields) {
    if (!valueOf(field)) {
      issues.push({
        severity: field === "what" ? "hard" : "soft",
        code: "empty_field",
        field,
        message: `七要素 ${field} 为空`,
      });
    }
  }

  const confidence = Number(sevenElements?.aiVerdict?.confidenceScore || 0);
  if (confidence > 0 && confidence < 60) {
    issues.push({
      severity: "hard",
      code: "low_confidence",
      field: "aiVerdict.confidenceScore",
      message: `模型自评 ${confidence}/100，低于 60 分展示阈值`,
    });
  }

  const who = valueOf("who");
  const how = valueOf("how");
  const combined = `${who} ${how}`;
  const lower = combined.toLowerCase();
  if (roleEntities.length > 0) {
    const missing = roleEntities.filter((entity) => {
      const candidates = [entity.name, ...(entity.aliases || [])];
      return !candidates.some((candidate) => lower.includes(candidate.toLowerCase()));
    });
    if (missing.length > 0) {
      issues.push({
        severity: "hard",
        code: "missing_role_entity",
        field: "who/how",
        message: `原文已出现角色实体（${missing.slice(0, 4).map((item) => item.name).join("、")}），但 who/how 未点名`,
      });
    }
    if (/未披露|未提及|材料未说明|原文未说明/.test(combined)) {
      issues.push({
        severity: "hard",
        code: "contradictory_undisclosed",
        field: "who/how",
        message: "原文已出现角色实体，who/how 却声称“未披露/未提及”",
      });
    }
  }

  return { issues, roleEntities };
}

const MACRO_METRIC_RE = /SOFR|CCS|VIX|离岸外债|交叉货币|外债利差|隔夜利率/i;
const FINANCE_DOMAIN_RE = /宏观金融|债券|外汇|利率|银行|证券|固收/i;

/**
 * 清洗 coreLogic：
 * - 保留 essence / points / counterIntuitive；
 * - 校验 industryDomain 与 watchMetrics；
 * - 非金融行业出现 SOFR/CCS/VIX 等宏观指标时直接剔除，防止“电影项目盯隔夜利率”。
 */
export function sanitizeCoreLogic(input: any): any {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const essence = asText(input.essence, 400);
  const points = Array.isArray(input.points)
    ? input.points.map((point: unknown) => asText(point, 400)).filter(Boolean).slice(0, 4)
    : [];
  const counterIntuitive = asText(input.counterIntuitive, 400);
  const industryDomain = asText(input.industryDomain, 40);
  const watchMetrics = Array.isArray(input.watchMetrics)
    ? input.watchMetrics.slice(0, 4).flatMap((raw: any) => {
        const label = asText(raw?.label, 80);
        const note = asText(raw?.note, 200);
        if (!label) return [];
        if (MACRO_METRIC_RE.test(label) && !FINANCE_DOMAIN_RE.test(industryDomain)) return [];
        return [{ label, note }];
      })
    : [];

  return {
    essence,
    points,
    ...(counterIntuitive ? { counterIntuitive } : {}),
    ...(industryDomain ? { industryDomain } : {}),
    ...(watchMetrics.length ? { watchMetrics } : {}),
  };
}

const BULL_BEAR_GENERIC_RE =
  /看好|看空|风险大|前景广阔|空间巨大|值得关注|不确定性较大|双刃剑|利好|利空|谨慎乐观/;
const MACRO_DEBATE_RE = /SOFR|CCS|VIX|离岸外债|交叉货币|外债利差/i;

export function sanitizeBullBearDebate(input: any): any {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const sanitizeSide = (side: any) =>
    Array.isArray(side)
      ? side.slice(0, 4).flatMap((raw: any) => {
          const point = asText(raw?.point, 120);
          if (!point) return [];
          const basis = asText(raw?.basis, 400);
          return [{ point, ...(basis ? { basis } : {}) }];
        })
      : [];
  const verdictRaw = String(input.verdict || "").trim();
  const verdict = ["bull", "bear", "balanced", "conditional"].includes(verdictRaw)
    ? (verdictRaw as "bull" | "bear" | "balanced" | "conditional")
    : undefined;
  return {
    bull: sanitizeSide(input.bull),
    bear: sanitizeSide(input.bear),
    ...(asText(input.coreDispute, 300) ? { coreDispute: asText(input.coreDispute, 300) } : {}),
    ...(asText(input.read, 400) ? { read: asText(input.read, 400) } : {}),
    ...(verdict ? { verdict } : {}),
    ...(asText(input.keySwingFactor, 200) ? { keySwingFactor: asText(input.keySwingFactor, 200) } : {}),
  };
}

export interface BullBearQualityIssue {
  severity: "hard" | "soft";
  code:
    | "missing_debate"
    | "too_few_points"
    | "missing_core_dispute"
    | "missing_verdict"
    | "missing_swing_factor"
    | "generic_point"
    | "missing_basis"
    | "short_basis"
    | "cross_domain_indicator";
  message: string;
  side?: "bull" | "bear";
  index?: number;
}

/** 正反方博弈质量闸门：空泛口号、缺依据、跨行业指标、论点不足都会被拦截。 */
export function assessBullBearDebateQuality(
  debate: any,
  context: { industryDomain?: string } = {}
): BullBearQualityIssue[] {
  if (!debate || typeof debate !== "object" || Array.isArray(debate)) {
    return [{ severity: "hard", code: "missing_debate", message: "未返回正反方博弈结构" }];
  }
  const issues: BullBearQualityIssue[] = [];
  const bull = Array.isArray(debate.bull) ? debate.bull : [];
  const bear = Array.isArray(debate.bear) ? debate.bear : [];
  if (bull.length < 2) {
    issues.push({ severity: "hard", code: "too_few_points", side: "bull", message: `正方只有 ${bull.length} 条论点，至少需要 2 条` });
  }
  if (bear.length < 2) {
    issues.push({ severity: "hard", code: "too_few_points", side: "bear", message: `反方只有 ${bear.length} 条论点，至少需要 2 条` });
  }
  if (!String(debate.coreDispute || "").trim()) {
    issues.push({ severity: "hard", code: "missing_core_dispute", message: "缺少双方分歧焦点" });
  }
  if (!String(debate.verdict || "").trim()) {
    issues.push({ severity: "hard", code: "missing_verdict", message: "缺少结构化胜负判断 verdict" });
  }
  if (!String(debate.keySwingFactor || "").trim()) {
    issues.push({ severity: "hard", code: "missing_swing_factor", message: "缺少决定胜负的关键变量" });
  }

  const finance = FINANCE_DOMAIN_RE.test(String(context.industryDomain || ""));
  const sides: Array<["bull" | "bear", any[]]> = [
    ["bull", bull],
    ["bear", bear],
  ];
  for (const [side, list] of sides) {
    list.forEach((item: any, index: number) => {
      const point = String(item?.point || "").trim();
      const basis = String(item?.basis || "").trim();
      if (BULL_BEAR_GENERIC_RE.test(point)) {
        issues.push({
          severity: "hard",
          code: "generic_point",
          side,
          index,
          message: `${side === "bull" ? "正方" : "反方"}第 ${index + 1} 条论点是空泛口号：“${point}”`,
        });
      }
      if (!basis) {
        issues.push({
          severity: "soft",
          code: "missing_basis",
          side,
          index,
          message: `${side === "bull" ? "正方" : "反方"}第 ${index + 1} 条缺少推理依据`,
        });
      } else if (basis.length < 30) {
        issues.push({
          severity: "soft",
          code: "short_basis",
          side,
          index,
          message: `${side === "bull" ? "正方" : "反方"}第 ${index + 1} 条依据过短，未形成“依据→机制→结论”`,
        });
      }
      if (!finance && (MACRO_DEBATE_RE.test(point) || MACRO_DEBATE_RE.test(basis))) {
        issues.push({
          severity: "hard",
          code: "cross_domain_indicator",
          side,
          index,
          message: `${side === "bull" ? "正方" : "反方"}第 ${index + 1} 条使用了与行业无关的宏观金融指标`,
        });
      }
    });
  }

  return issues;
}

const STAKEHOLDER_ROLES = [
  "极限承压方",
  "最大得益方",
  "双刃剑博弈方",
  "观望对抗方",
  "中性观察方",
] as const;

const STAKEHOLDER_GENERIC_RE =
  /影响较大|值得关注|对观众有利|对公司有风险|双刃剑|利好|利空|不确定性较大|前景不明/;
const STAKEHOLDER_GENERIC_NAME_RE = /^(投资者|消费者|观众|用户|市场|行业|公司|企业|政府|社会)$/;

export function sanitizeStakeholderImpact(input: any): any[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 8).flatMap((raw: any) => {
    const name = asText(raw?.name, 120);
    const why = asText(raw?.why, 400);
    if (!name || !why) return [];
    const roleRaw = String(raw?.role || "").trim();
    const role = (STAKEHOLDER_ROLES as readonly string[]).includes(roleRaw)
      ? roleRaw
      : undefined;
    const directionRaw = String(raw?.direction || "").trim();
    const direction = ["benefit", "pressure", "neutral"].includes(directionRaw)
      ? (directionRaw as "benefit" | "pressure" | "neutral")
      : role === "极限承压方"
        ? "pressure"
        : role === "最大得益方"
          ? "benefit"
          : "neutral";
    const strengthRaw = Number(raw?.strength);
    const strength = Number.isFinite(strengthRaw)
      ? Math.max(1, Math.min(5, Math.round(strengthRaw)))
      : 3;
    return [{
      name,
      type: asText(raw?.type, 40) || "group",
      direction,
      strength,
      why,
      ...(role ? { role } : {}),
      ...(asText(raw?.chips, 160) ? { chips: asText(raw.chips, 160) } : {}),
    }];
  });
}

export interface StakeholderQualityIssue {
  severity: "hard" | "soft";
  code:
    | "too_few_parties"
    | "missing_name"
    | "missing_reason"
    | "generic_reason"
    | "generic_name"
    | "cross_domain_indicator"
    | "short_reason"
    | "missing_chips"
    | "too_few_roles"
    | "missing_pressure_or_benefit";
  message: string;
  index?: number;
}

/** 利益相关方质量闸门：片汤话、泛称、跨行业指标、角色覆盖不足都会被拦截。 */
export function assessStakeholderImpactQuality(
  list: any,
  context: { industryDomain?: string } = {}
): StakeholderQualityIssue[] {
  if (!Array.isArray(list) || list.length === 0) {
    return [{ severity: "hard", code: "too_few_parties", message: "未返回利益相关方" }];
  }
  const issues: StakeholderQualityIssue[] = [];
  if (list.length < 3) {
    issues.push({ severity: "hard", code: "too_few_parties", message: `只有 ${list.length} 个相关方，至少需要 3 个` });
  }
  const finance = FINANCE_DOMAIN_RE.test(String(context.industryDomain || ""));
  const roles = new Set<string>();
  let hasPressure = false;
  let hasBenefit = false;

  list.forEach((item: any, index: number) => {
    const name = String(item?.name || "").trim();
    const why = String(item?.why || "").trim();
    const chips = String(item?.chips || "").trim();
    const role = String(item?.role || "").trim();
    if (!name) {
      issues.push({ severity: "hard", code: "missing_name", index, message: `第 ${index + 1} 个相关方缺少名称` });
    } else if (STAKEHOLDER_GENERIC_NAME_RE.test(name)) {
      issues.push({ severity: "hard", code: "generic_name", index, message: `“${name}”过于泛化，必须写具体机构/人群` });
    }
    if (!why) {
      issues.push({ severity: "hard", code: "missing_reason", index, message: `${name || `第 ${index + 1} 个相关方`}缺少利害推演` });
    } else {
      if (STAKEHOLDER_GENERIC_RE.test(why)) {
        issues.push({ severity: "hard", code: "generic_reason", index, message: `${name}的利害推演是片汤话：“${why.slice(0, 24)}…”` });
      }
      if (why.length < 30) {
        issues.push({ severity: "soft", code: "short_reason", index, message: `${name}的利害推演过短，未形成“筹码→动作→后果”` });
      }
    }
    if (!chips) {
      issues.push({ severity: "soft", code: "missing_chips", index, message: `${name}缺少核心筹码` });
    }
    if (!finance && (MACRO_DEBATE_RE.test(why) || MACRO_DEBATE_RE.test(chips))) {
      issues.push({ severity: "hard", code: "cross_domain_indicator", index, message: `${name}使用了与行业无关的宏观金融指标` });
    }
    if (role) roles.add(role);
    if (item?.direction === "pressure") hasPressure = true;
    if (item?.direction === "benefit") hasBenefit = true;
  });

  if (roles.size < 3) {
    issues.push({ severity: "soft", code: "too_few_roles", message: `只覆盖 ${roles.size} 种角色，建议至少 3 种` });
  }
  if (!hasPressure || !hasBenefit) {
    issues.push({ severity: "soft", code: "missing_pressure_or_benefit", message: "矩阵缺少承压方或得益方，影响对撞不完整" });
  }

  return issues;
}

export function sanitizeEnrichPayload(input: any): any {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const cleaned = { ...input };

  if (input.aiInterpretation && typeof input.aiInterpretation === "object") {
    const { grayscale: _rawGrayscale, ...interpretation } = input.aiInterpretation;
    const grayscale = sanitizeGrayscaleAssessment(input.aiInterpretation.grayscale);
    cleaned.aiInterpretation = grayscale
      ? { ...interpretation, grayscale }
      : interpretation;
  }

  if (Array.isArray(input.evidenceChain)) {
    cleaned.evidenceChain = sanitizeEvidenceChain(input.evidenceChain);
  }

  if (input.sevenElements && typeof input.sevenElements === "object") {
    const aiVerdict = input.sevenElements.aiVerdict;
    if (aiVerdict && typeof aiVerdict === "object") {
      cleaned.sevenElements = {
        ...input.sevenElements,
        aiVerdict: {
          ...aiVerdict,
          confidenceScore: clampScore(aiVerdict.confidenceScore),
          volatility: ["高", "中", "低"].includes(String(aiVerdict.volatility)) ? aiVerdict.volatility : "中",
          actionLevel: ["行动", "关注", "观望"].includes(String(aiVerdict.actionLevel)) ? aiVerdict.actionLevel : "观望",
        },
      };
    }
  }

  if (input.coreLogic && typeof input.coreLogic === "object") {
    cleaned.coreLogic = sanitizeCoreLogic(input.coreLogic);
  }

  if (input.bullBearDebate && typeof input.bullBearDebate === "object") {
    cleaned.bullBearDebate = sanitizeBullBearDebate(input.bullBearDebate);
  }

  if (Array.isArray(input.stakeholderImpact)) {
    cleaned.stakeholderImpact = sanitizeStakeholderImpact(input.stakeholderImpact);
  }

  if (input.rippleEffect && typeof input.rippleEffect === "object") {
    const rawRipple = input.rippleEffect;
    const ripple: any = { ...rawRipple };
    if (Array.isArray(rawRipple.multiSources)) {
      ripple.multiSources = rawRipple.multiSources.slice(0, 8).flatMap((raw: any) => {
        const sourceName = asText(raw?.sourceName, 160);
        const excerpt = asText(raw?.excerpt, 500);
        if (!sourceName) return [];
        return [{
          sourceName,
          tier: asText(raw?.tier, 80) || "未标注",
          stance: asText(raw?.stance, 40) || "中性",
          verified: false,
          excerpt,
        }];
      });
    }
    const causalGraph = sanitizeCausalGraph(rawRipple.causalGraph);
    if (causalGraph) ripple.causalGraph = causalGraph;
    cleaned.rippleEffect = ripple;
  }

  return cleaned;
}

export interface RegionImpactInterpretation {
  whyHere: string;
  drivers: string[];
  crossRegion: Array<{
    target: string;
    direction: "benefit" | "pressure" | "mixed";
    mechanism: string;
    confidence: "高" | "中" | "低";
  }>;
  watch: string[];
  guidance: string;
  limits: string;
}

export function sanitizeRegionImpact(input: any): RegionImpactInterpretation {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const crossRegion = Array.isArray(source.crossRegion)
    ? source.crossRegion.slice(0, 8).flatMap((raw: any) => {
        const target = asText(raw?.target, 120);
        const mechanism = asText(raw?.mechanism, 360);
        if (!target || !mechanism) return [];
        return [{
          target,
          direction: ["benefit", "pressure", "mixed"].includes(String(raw?.direction))
            ? String(raw.direction) as "benefit" | "pressure" | "mixed"
            : "mixed",
          mechanism,
          confidence: ["高", "中", "低"].includes(String(raw?.confidence))
            ? String(raw.confidence) as "高" | "中" | "低"
            : "低",
        }];
      })
    : [];
  return {
    whyHere: asText(source.whyHere, 700),
    drivers: Array.isArray(source.drivers)
      ? source.drivers.map((item: any) => asText(item, 240)).filter(Boolean).slice(0, 6)
      : [],
    crossRegion,
    watch: Array.isArray(source.watch)
      ? source.watch.map((item: any) => asText(item, 240)).filter(Boolean).slice(0, 8)
      : [],
    guidance: asText(source.guidance, 700),
    limits: asText(source.limits, 700),
  };
}

export interface FrequencyAnalysisResult {
  observedPattern: string;
  possibleDrivers: Array<{
    driver: string;
    evidence: string;
    mechanism: string;
    confidence: "高" | "中" | "低";
  }>;
  alternativeExplanation: string;
  watch: string[];
  limits: string;
}

export function sanitizeFrequencyAnalysis(input: any): FrequencyAnalysisResult {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  return {
    observedPattern: asText(source.observedPattern, 800),
    possibleDrivers: Array.isArray(source.possibleDrivers)
      ? source.possibleDrivers.slice(0, 6).flatMap((raw: any) => {
          const driver = asText(raw?.driver, 180);
          const evidence = asText(raw?.evidence, 500);
          const mechanism = asText(raw?.mechanism, 500);
          if (!driver || (!evidence && !mechanism)) return [];
          return [{
            driver,
            evidence,
            mechanism,
            confidence: ["高", "中", "低"].includes(String(raw?.confidence))
              ? String(raw.confidence) as "高" | "中" | "低"
              : "低",
          }];
        })
      : [],
    alternativeExplanation: asText(source.alternativeExplanation, 800),
    watch: Array.isArray(source.watch)
      ? source.watch.map((item: any) => asText(item, 240)).filter(Boolean).slice(0, 8)
      : [],
    limits: asText(source.limits, 800),
  };
}

export function createFieldMeta(
  provider: AIProvider,
  model: string,
  promptVersion: string,
  certificationStandard: AiFieldMeta["certificationStandard"] = "ai_single"
): AiFieldMeta {
  return {
    generatedAt: new Date().toISOString(),
    provider,
    model,
    promptVersion,
    method: "ai_generation",
    certificationStandard,
    calibrationStatus: "uncalibrated",
  };
}

export function attachFieldMeta(
  target: NewsArticle | Record<string, any>,
  fields: string[],
  meta: AiFieldMeta
): void {
  const current = (target as any).aiFieldMeta && typeof (target as any).aiFieldMeta === "object"
    ? (target as any).aiFieldMeta
    : {};
  for (const field of fields) current[field] = meta;
  (target as any).aiFieldMeta = current;
}
