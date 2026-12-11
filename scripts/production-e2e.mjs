#!/usr/bin/env node
/**
 * 隔离生产验收：真实正文抓取 -> AI 分析 -> 来源核验 -> 预测落库 -> 结算复核。
 *
 * 运行在复制的数据库和临时服务上，不写入线上业务库。需要：
 *   BASE_URL、JIANWEI_ADMIN_USER、JIANWEI_ADMIN_PASSWORD
 */

const BASE = String(process.env.BASE_URL || "").replace(/\/$/, "");
const USERNAME = String(process.env.JIANWEI_ADMIN_USER || "").trim();
const PASSWORD = String(process.env.JIANWEI_ADMIN_PASSWORD || "");
const RUN_ID = `e2e_${Date.now()}`;

if (!BASE || !USERNAME || !PASSWORD) {
  throw new Error("BASE_URL, JIANWEI_ADMIN_USER and JIANWEI_ADMIN_PASSWORD are required");
}

function log(stage, detail = "") {
  console.log(`[e2e] ${stage}${detail ? `: ${detail}` : ""}`);
}

async function request(path, { method = "GET", body, token, timeoutMs = 20_000 } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { status: response.status, data };
}

function assert(condition, message, detail) {
  if (!condition) {
    const suffix = detail === undefined ? "" : ` | ${JSON.stringify(detail).slice(0, 800)}`;
    throw new Error(`${message}${suffix}`);
  }
}

function textLength(value) {
  return String(value || "").replace(/\s+/g, " ").trim().length;
}

function chooseQuote(pageText) {
  const normalized = String(pageText || "").replace(/\s+/g, " ").trim();
  const matches = normalized.match(/[^。！？.!?]{20,120}[。！？.!?]/g) || [];
  const match = matches.find((item) => item.trim().length >= 20);
  return (match || normalized.slice(0, 80)).trim();
}

async function main() {
  const health = await request("/api/health");
  assert(health.status === 200 && health.data.status === "ok", "health check failed", health);
  assert(health.data.hasApiKey === true, "AI provider is not configured", health.data.ai);

  const login = await request("/api/auth/login", {
    method: "POST",
    body: { username: USERNAME, password: PASSWORD },
  });
  assert(login.status === 200 && login.data.ok === true && login.data.token, "admin login failed", login);
  const token = String(login.data.token);
  log("auth", `login ok (${login.data.user?.role || "unknown"})`);

  const me = await request("/api/auth/me", { token });
  assert(me.status === 200 && me.data.user?.username === USERNAME, "authenticated identity mismatch", me);
  assert(me.data.user?.mustChangePassword !== true, "admin must change password before launch", me.data.user);

  const guestMe = await request("/api/auth/me");
  assert(guestMe.status === 200 && guestMe.data.user?.isGuest === true, "guest read access failed", guestMe);
  const guestWrite = await request("/api/preferences", {
    method: "PUT",
    body: { payload: { e2e: true }, version: 0 },
  });
  assert(guestWrite.status === 401, "guest preference write was not rejected", guestWrite);
  log("auth", "guest read works and guest write is rejected");

  const preferences = await request("/api/preferences", { token });
  assert(preferences.status === 200, "authenticated preference read failed", preferences);

  const corpus = await request("/api/corpus?limit=80", { token });
  assert(corpus.status === 200 && Array.isArray(corpus.data.corpus), "corpus unavailable", corpus);
  const candidates = corpus.data.corpus
    .filter((article) => article?.sourceUrl && (textLength(article.summary) >= 40 || textLength(article.content) >= 200))
    .sort((left, right) => {
      const score = (article) => /(ithome|techcrunch|theverge|reuters|bbc|cnbc|theguardian)\.com/i.test(String(article.sourceUrl)) ? 1 : 0;
      return score(right) - score(left);
    })
    .slice(0, 6);
  assert(candidates.length > 0, "no article with a source URL was available");

  let selected = null;
  let fetched = null;
  for (const article of candidates) {
    log("fetch", `${article.sourceName || "source"} ${String(article.title || "").slice(0, 48)}`);
    try {
      const result = await request("/api/fetch-article", {
        method: "POST",
        token,
        body: { url: article.sourceUrl, force: true },
        timeoutMs: 90_000,
      });
      if (result.status === 200 && result.data.ok === true && textLength(result.data.pageText) >= 200) {
        selected = article;
        fetched = result.data;
        break;
      }
    } catch (error) {
      log("fetch", `skip (${String(error?.message || error).slice(0, 100)})`);
    }
  }
  assert(selected && fetched, "all candidate article pages were unavailable", {
    tried: candidates.map((article) => article.sourceUrl),
  });
  const pageText = String(fetched.pageText);
  log("fetch", `article body captured (${textLength(pageText)} chars)`);

  const analysisResponse = await request("/api/analyze", {
    method: "POST",
    token,
    body: {
      articleId: selected.id,
      title: fetched.title || selected.title,
      content: pageText.slice(0, 8000),
      source: fetched.sourceName || selected.sourceName,
      sourceUrl: fetched.finalUrl || selected.sourceUrl,
      category: selected.category || "科技",
    },
    timeoutMs: 240_000,
  });
  const analysis = analysisResponse.data?.data;
  assert(
    analysisResponse.status === 200 && analysisResponse.data.fallback === false && analysis,
    "AI analysis failed",
    analysisResponse.data,
  );
  assert(textLength(analysis.oneSentenceVerdict) >= 8, "AI analysis has no verdict", analysis);
  assert(analysis.sevenElements && textLength(analysis.sevenElements.what) >= 8, "AI analysis has no seven elements", analysis.sevenElements);
  assert(textLength(analysis.summary) >= 20, "AI analysis has no summary", analysis);
  assert(Array.isArray(analysis.logicTree?.variableWeights) && analysis.logicTree.variableWeights.length > 0, "AI analysis has no logic tree", analysis.logicTree);
  log("analysis", `AI result complete (${analysisResponse.data.cached ? "cached" : "fresh"})`);

  const quote = chooseQuote(pageText);
  const inspection = await request("/api/source/inspect", {
    method: "POST",
    token,
    body: { url: fetched.finalUrl || selected.sourceUrl, quote, force: true },
    timeoutMs: 90_000,
  });
  assert(
    inspection.status === 200 && inspection.data.status === "verified_quote" && inspection.data.quoteFound === true,
    "source quote verification failed",
    inspection.data,
  );
  log("source", `quote verified (${quote.length} chars)`);

  const now = new Date();
  const targetDate = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const contractId = `contract-${RUN_ID}`;
  const contract = {
    id: contractId,
    contractNumber: `FC-${now.toISOString().slice(0, 10).replaceAll("-", "")}-E2E-${String(now.getTime()).slice(-4)}`,
    articleId: String(selected.id),
    articleTitle: fetched.title || selected.title,
    articleCategory: selected.category || "科技",
    question: "在隔离验收环境中，这条真实新闻的分析、证据与预测流程能否形成可复核记录？",
    resolutionCriteria: "正文抓取成功、AI 分析完整、来源引句精确命中，且预测账本返回完整契约时为“是”。",
    resolutionOracle: {
      yesCriteria: "四项服务端记录全部存在且完整性校验为真。",
      noCriteria: "任一步骤失败或记录缺失。",
      sources: [fetched.finalUrl || selected.sourceUrl],
    },
    scoringRule: "隔离验收记录，不进入公开评分样本。",
    domain: selected.category || "科技",
    createdAt: now.toISOString(),
    dataCutoffAt: now.toISOString(),
    targetVerificationDate: targetDate,
    userPred: {
      direction: "positive",
      directionText: "闭环成立",
      confidence: 80,
      premises: ["页面正文由真实来源抓取", "AI 分析返回完整结构", "来源引句可在正文中精确匹配"],
      falsifiableIndicator: "任一服务端步骤返回失败或无法持久化。",
    },
    aiPred: {
      modelName: "见微生产验收",
      direction: "positive",
      directionText: "可形成完整记录",
      confidence: 75,
      verdict: String(analysis.oneSentenceVerdict),
    },
    gapSummary: "方向一致，用于验证记录链路而非评估预测准确率。",
    status: "pending",
  };

  const created = await request("/api/predictions", {
    method: "POST",
    token,
    body: contract,
  });
  assert(created.status === 201 && created.data.ok === true && created.data.contract?.integrityValid === true, "prediction ledger write failed", created);
  log("prediction", "contract persisted with a valid integrity hash");

  const resolved = await request(`/api/predictions/${encodeURIComponent(contractId)}/resolve`, {
    method: "POST",
    token,
    body: {
      status: "verified_both_win",
      actualOutcome: "隔离验收确认正文、AI 分析、来源证据和预测记录均已完成。",
      outcomeEvidence: "正文抓取成功，AI 分析字段完整，来源引句精确命中，预测契约完整性校验通过。",
      outcomeSourceUrl: fetched.finalUrl || selected.sourceUrl,
      brierScore: 0,
      reviewer: "见微验收",
    },
  });
  assert(resolved.status === 200 && resolved.data.ok === true, "prediction resolution failed", resolved);

  const secondReview = await request(`/api/predictions/${encodeURIComponent(contractId)}/reviews`, {
    method: "POST",
    token,
    body: {
      reviewer: "见微复核",
      decision: "confirm",
      notes: "隔离环境第二轮复核，记录完整性一致。",
    },
  });
  assert(secondReview.status === 201 && secondReview.data.ok === true, "prediction review failed", secondReview);

  const ledger = await request("/api/predictions", { token });
  const saved = ledger.data.contracts?.find((item) => item.id === contractId);
  assert(saved, "resolved contract missing from ledger");
  assert(saved.status === "verified_both_win", "resolved contract has the wrong status", saved);
  assert(saved.integrityValid === true, "resolved contract integrity check failed", saved);
  assert(saved.reviewStatus === "confirmed" && saved.confirmationCount >= 2, "prediction review consensus failed", saved);
  log("review", "resolution and second-person confirmation persisted");

  const freezeVersion = `e2e-${now.toISOString().replace(/[:.]/g, "-")}`;
  const frozen = await request("/api/predictions/freeze", {
    method: "POST",
    token,
    body: { version: freezeVersion },
  });
  assert(frozen.status === 201 && frozen.data.ok === true && frozen.data.contractCount >= 1, "prediction ledger freeze failed", frozen);
  log("snapshot", `ledger frozen (${frozen.data.contractCount} contract)`);

  console.log(JSON.stringify({
    ok: true,
    articleId: selected.id,
    sourceUrl: fetched.finalUrl || selected.sourceUrl,
    analysisVerdict: String(analysis.oneSentenceVerdict).slice(0, 160),
    sourceStatus: inspection.data.status,
    contractId,
    contractStatus: saved.status,
    reviewStatus: saved.reviewStatus,
    snapshotVersion: freezeVersion,
  }, null, 2));
}

main().catch((error) => {
  console.error(`[e2e] FAILED: ${String(error?.message || error)}`);
  process.exit(1);
});
