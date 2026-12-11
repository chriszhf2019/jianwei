/**
 * 历史语料的 AI 字段清理（纯函数）。
 *
 * 早期摄取逻辑会给每篇文章伪造：
 * - tongsuSummary.simpleSay = 原始 RSS 摘要，其余字段为空；
 * - dehydratedItems.coreEntity = 来源名、keyAction = 标题，且没有任何要点。
 * 这些占位值会让界面把通稿原文当成「大白话」、把来源域名当成核心主体、
 * 把标题当成「AI 解读（动机）」。这里只识别「与旧模板完全一致」的形状，
 * 不会误删真实生成的内容；函数幂等，可在每次加载语料时执行。
 */
export interface DerivedFieldSanitizeResult<T> {
  items: T[];
  changed: number;
}

export function sanitizeFabricatedDerivedFields<T extends Record<string, any>>(
  items: T[]
): DerivedFieldSanitizeResult<T> {
  let changed = 0;
  const next = items.map((article) => {
    const summary = String(article?.summary || "").trim();
    const ts = article?.tongsuSummary;
    const di = article?.dehydratedItems;
    const fabricatedTongsu =
      Boolean(summary) &&
      ts &&
      typeof ts === "object" &&
      String(ts.simpleSay || "").trim() === summary &&
      !String(ts.whyExplanation || "").trim() &&
      !String(ts.whatItMeans || "").trim() &&
      !(Array.isArray(ts.jargonTerms) && ts.jargonTerms.length > 0);
    const fabricatedDehydrated =
      di &&
      typeof di === "object" &&
      String(di.coreEntity || "").trim() === String(article?.sourceName || "").trim() &&
      String(di.keyAction || "").trim() === String(article?.title || "").trim() &&
      !(Array.isArray(di.coreShifts) && di.coreShifts.length > 0) &&
      !(Array.isArray(di.impactHighlights) && di.impactHighlights.length > 0);
    if (!fabricatedTongsu && !fabricatedDehydrated) return article;
    changed += 1;
    return {
      ...article,
      ...(fabricatedTongsu
        ? { tongsuSummary: { simpleSay: "", whyExplanation: "", whatItMeans: "", jargonTerms: [] } }
        : {}),
      ...(fabricatedDehydrated
        ? {
            dehydratedItems: {
              coreEntity: "",
              keyAction: "",
              relatedCount: 0,
              coreShifts: [],
              impactHighlights: [],
            },
          }
        : {}),
    };
  });
  return { items: next, changed };
}
