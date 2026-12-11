import type { Express, Request, Response } from "express";
import {
  eventOverviewFromDb,
  findEventByArticle,
  getEventFacets,
  getPersistedEvent,
  isActiveEvent,
  listEventClaims,
  listEventTimeline,
  listEventConflicts,
  listEvidenceRevisions,
  listRelatedEvents,
  searchPersistedEvents,
} from "../database";
import { NO_PERSIST } from "../settings";
import { classifySourceCategory, sourceCategoryLabel } from "../../utils/sourceCategory";
import { deriveReviewStatus } from "../../utils/verificationStatus";

export type RateLimiter = (req: Request, res: Response, next: () => void) => void;

/**
 * 用户侧事件库（3.0 P5）：公开只读接口。
 *
 * 只暴露落库后仍然活跃的事件；时间线按来源分列，主张/证据原样返回，
 * 不做二次生成。退役事件不在此出现。
 */
/** 组装事件详情：主张、时间线、独立性分组都来自落库记录，不做二次生成。 */
function eventDetailPayload(id: string) {
  const detail = getPersistedEvent(id);
  if (!detail) return null;
  const claims = listEventClaims(id);
  const timeline = listEventTimeline(id);
  const groups = new Map<string, number>();
  for (const claim of claims) {
    for (const evidence of claim.evidence) {
      if (!evidence.independenceGroup) continue;
      groups.set(evidence.independenceGroup, (groups.get(evidence.independenceGroup) || 0) + 1);
    }
  }
  const conflicts = listEventConflicts(id);
  const revisions = listEvidenceRevisions(id);
  const contestedClaimIds = new Set(
    conflicts
      .filter((conflict) => conflict.status === "confirmed")
      .flatMap((conflict) => [conflict.leftClaimId, conflict.rightClaimId]),
  );
  // 重大新闻/人物事件/企业公告提高核验门槛：已证实从 2 个独立来源提到 3 个。
  const highStakes = /公告|披露|立案|处罚|回购|增持|减持|并购|重组|诉讼|调查|任免|辞职|被查|逮捕|判决|处罚决定/.test(
    String(detail.event.title || ""),
  );
  // 四态核验：逐条主张按证据确定性推导，不新增模型调用。
  const claimsWithReview = claims.map((claim) => ({
    ...claim,
    reviewStatus: deriveReviewStatus({
      verdict: claim.verdict,
      confirmedConflict: contestedClaimIds.has(claim.id),
      highStakes,
      evidence: claim.evidence.map((evidence) => ({
        verification: evidence.verification,
        independenceGroup: evidence.independenceGroup,
        sourceName: evidence.sourceName,
      })),
    }),
    evidence: claim.evidence.map((evidence) => {
      const category = classifySourceCategory(evidence.sourceName, evidence.sourceUrl);
      return { ...evidence, sourceCategory: category, sourceCategoryLabel: sourceCategoryLabel(category) };
    }),
  }));
  // 修正时间：证据修订记录本身就是「后续确认或修正」的时间节点，按原记录生成，不改写时间。
  const correctionEntries = revisions.map((revision) => ({
    id: `tlrev_${revision.id}`,
    kind: "correction" as const,
    at: revision.createdAt,
    label: `证据修订：${revision.field} ${revision.oldValue || "-"} → ${revision.newValue || "-"}${revision.note ? `（${revision.note}）` : ""}`,
    sourceName: revision.supersededSourceName || null,
    articleId: null,
    sourceUrl: revision.supersededSourceUrl || null,
  }));
  const timelineWithCorrections = [...timeline, ...correctionEntries].sort(
    (left, right) => String(left.at).localeCompare(String(right.at)) || String(left.id).localeCompare(String(right.id)),
  );
  const facets = getEventFacets(id);
  return {
    ok: true,
    event: detail.event,
    articles: detail.articles,
    claims: claimsWithReview,
    timeline: timelineWithCorrections,
    conflicts,
    revisions,
    contestedClaimIds: [...contestedClaimIds],
    subject: facets.subject,
    entities: facets.entities,
    sources: facets.sources,
    relatedEvents: listRelatedEvents(id, 5),
    independence: [...groups.entries()]
      .map(([group, evidenceCount]) => ({ group, evidenceCount }))
      .sort((left, right) => right.evidenceCount - left.evidenceCount),
    note: "时间线区分事件发生时间（仅取标题明示日期）、首次公开披露、各篇报道、入库与快照时间；原文未给出事件发生时间时不推测。冲突候选只是数值不一致，系统不判定哪一条为准。",
  };
}

export function registerEventPublicRoutes(app: Express, applyRateLimit: RateLimiter): void {
  app.get("/api/events", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    const limit = Number(req.query.limit);
    const offset = Number(req.query.offset);
    const query = typeof req.query.q === "string" ? req.query.q : "";
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      events: searchPersistedEvents(
        query,
        Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 40,
        Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0,
      ),
    });
  });

  // 首页事件概览：直接读事件库（独立事件数、新增、变化与按日趋势），与事件档案同一份数据。
  app.get("/api/events/summary", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    const days = Number(req.query.days);
    res.json({
      ok: true,
      persisted: !NO_PERSIST,
      ...eventOverviewFromDb(Number.isFinite(days) && days > 0 ? days : 7),
    });
  });

  // 文章 → 所属事件：供文章详情页展示事件档案（必须注册在 /:id 之前，避免被视为事件 id）。
  app.get("/api/events/by-article/:articleId", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    const articleId = String(req.params.articleId || "");
    const event = findEventByArticle(articleId);
    if (!event) return res.status(404).json({ ok: false, error: "event_not_found" });
    const payload = eventDetailPayload(event.id);
    if (!payload) return res.status(404).json({ ok: false, error: "event_not_found" });
    res.json(payload);
  });

  app.get("/api/events/:id", applyRateLimit, (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=60");
    const id = String(req.params.id || "");
    if (!isActiveEvent(id)) {
      return res.status(404).json({ ok: false, error: "event_not_found" });
    }
    const payload = eventDetailPayload(id);
    if (!payload) return res.status(404).json({ ok: false, error: "event_not_found" });
    res.json(payload);
  });
}
