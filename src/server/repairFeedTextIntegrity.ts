import { normalizeArticleTexts } from "../utils/feedText";
import { persistCorpus, serverCorpus } from "./corpus";
import { NO_PERSIST } from "./settings";

/**
 * 启动时的一次性回填：清理历史语料里残留的 HTML 实体与裸标签。
 *
 * 纯文本判定在 src/utils/feedText.ts（无副作用，可单测）；本模块只负责
 * 遍历运行时语料并落库。字段白名单与「不碰引文」的约束见该文件注释。
 */
export function repairFeedTextIntegrity(): number {
  let articlesTouched = 0;
  for (const article of serverCorpus) {
    if (normalizeArticleTexts(article) > 0) articlesTouched += 1;
  }
  if (articlesTouched > 0 && !NO_PERSIST) {
    persistCorpus();
    console.log(`[feedText] normalized HTML entity residue in ${articlesTouched} corpus articles.`);
  }
  return articlesTouched;
}
