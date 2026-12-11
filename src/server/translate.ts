import { activeProvider, callAI, providerModel } from "./ai";
import { serverCorpus, persistCorpus } from "./corpus";
import { recordAuditEvent } from "./database";
import { parseJsonLoose } from "../utils/parseJsonLoose";
import type { ZhAnnotation } from "../types";

/** 翻译提示词版本，用于审计模型/提示词变更时的缓存失效与标注。 */
export const ZH_ANNOTATION_PROMPT_VERSION = "zh-annotation-v1";

/** 每次翻译批次的条数上限，防止摄取时无节制消耗 AI 预算。 */
const BATCH_LIMIT = Math.max(0, Math.min(50, Number(process.env.ZH_ANNOTATION_BATCH_LIMIT || 5)));

const TRANSLATION_PROMPT = `你是「见微 Genway」的专业新闻翻译，任务是把英文新闻标题与摘要翻译成规范、专业、精辟的简体中文，供中文读者快速阅读。

要求：
1. 只输出一个 JSON 对象，不要输出任何其它文字、解释或 Markdown 代码块标记。
2. 字段：titleZh（标题中译）、summaryZh（摘要中译）。
3. 若摘要为空，summaryZh 返回空字符串。

英文标题：
<<<TITLE>>>

英文摘要：
<<<SUMMARY>>>`;

function buildTranslationPrompt(title: string, summary: string): string {
  return TRANSLATION_PROMPT.replace("<<<TITLE>>>", String(title || "").slice(0, 400))
    .replace("<<<SUMMARY>>>", String(summary || "").slice(0, 1200));
}

/** 解析模型返回的 JSON；失败返回 null（调用方按「未翻译」处理）。 */
function parseTranslation(raw: string): { titleZh: string; summaryZh: string } | null {
  try {
    const parsed = parseJsonLoose(raw);
    const titleZh = String(parsed?.titleZh || "").trim();
    const summaryZh = String(parsed?.summaryZh || "").trim();
    if (!titleZh && !summaryZh) return null;
    return { titleZh, summaryZh };
  } catch {
    return null;
  }
}

/** 将单篇英文新闻翻译为中文注释（best-effort，失败返回 null）。 */
async function translateOne(
  title: string,
  summary: string
): Promise<Omit<ZhAnnotation, "status"> | null> {
  const provider = activeProvider();
  if (!provider) return null;
  const model = providerModel(provider);
  try {
    const text = await callAI(buildTranslationPrompt(title, summary), { temperature: 0.2 });
    const parsed = parseTranslation(text);
    if (!parsed) return null;
    return {
      titleZh: parsed.titleZh,
      summaryZh: parsed.summaryZh,
      provider,
      model,
      generatedAt: new Date().toISOString(),
    };
  } catch (error) {
    recordAuditEvent({
      actor: "system",
      action: "zh_annotation.translate",
      status: "error",
      entityType: "article",
      metadata: { error: String((error as any)?.message || error).slice(0, 300) },
    });
    return null;
  }
}

/** 未翻译时的诚实标记。 */
function untranslatedAnnotation(): ZhAnnotation {
  return { status: "untranslated", note: "英文原文，暂无可用的中文翻译（未配置 AI Key 或翻译失败）" };
}

/**
 * 为英文新闻补中文注释（标题/摘要翻译）。
 * 仅当已配置 AI 通道时真正调用模型；每次运行受 BATCH_LIMIT 约束，避免摄取时无节制消耗预算。
 * 返回本次成功翻译的条数。
 */
export async function annotateEnglishNews(): Promise<{ translated: number; skipped: number }> {
  if (BATCH_LIMIT <= 0 || !activeProvider()) {
    // 无通道或已禁用：仅确保已检测到的英文新闻带诚实「未翻译」标记。
    let marked = 0;
    for (const article of serverCorpus) {
      if (article?.isEnglish && !article?.zhAnnotation) {
        article.zhAnnotation = untranslatedAnnotation();
        marked += 1;
      }
    }
    if (marked > 0) persistCorpus();
    return { translated: 0, skipped: marked };
  }

  let translated = 0;
  let attempted = 0;
  for (const article of serverCorpus) {
    if (translated >= BATCH_LIMIT) break;
    if (!article?.isEnglish) continue;
    if (article?.zhAnnotation?.status === "translated") continue;
    if (attempted >= BATCH_LIMIT) break;
    attempted += 1;
    const result = await translateOne(article.title, article.summary || "");
    if (result) {
      article.zhAnnotation = { status: "translated", ...result };
      translated += 1;
    } else {
      article.zhAnnotation = untranslatedAnnotation();
    }
  }
  if (attempted > 0) {
    persistCorpus();
    recordAuditEvent({
      actor: "system",
      action: "zh_annotation.batch",
      entityType: "corpus",
      metadata: { translated, attempted, promptVersion: ZH_ANNOTATION_PROMPT_VERSION },
    });
  }
  return { translated, skipped: attempted - translated };
}

/** 判断一篇文章是否需要补中文注释（英文且尚无翻译）。 */
export function needsZhAnnotation(article: any): boolean {
  if (!article?.isEnglish) return false;
  return article?.zhAnnotation?.status !== "translated";
}
