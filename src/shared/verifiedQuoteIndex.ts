import { quoteFingerprint } from './quoteMatch';

/**
 * 已逐字核验引文的客户端索引（内容级）。
 *
 * 服务端把核验结论写在 `evidence.verification`，但网页端的事件树是按语料**现算**的
 * （`utils/decisionWorkflow` 的 buildEventBundles），两边靠事件 id 接不上：
 * 事件 id 由聚类决定，聚类天天变（2026-12-12 实测 27,962 次事件编辑对 547 个活跃事件）。
 * 所以这里按「原文 URL + 归一化引文」建索引，重新聚类后照样能接上。
 *
 * 与语料闸门的区别：这里是一份只读缓存，不参与写入、不会盖写库，
 * 因此不需要修订号；但要注意它必须在事件树首次计算之前 hydrate——
 * buildEventBundles 的缓存按数组身份记，晚到的一批指纹要等下一次语料变化才生效。
 */

let fingerprints = new Set<string>();
let loadedAt: string | null = null;

export function setVerifiedQuoteFingerprints(list: readonly string[]): void {
  fingerprints = new Set(list.filter((item) => typeof item === 'string' && item));
  loadedAt = new Date().toISOString();
}

export function isQuoteVerified(url?: string | null, quote?: string | null): boolean {
  if (fingerprints.size === 0) return false;
  if (!url || !quote) return false;
  return fingerprints.has(quoteFingerprint(url, quote));
}

export function verifiedQuoteCount(): number {
  return fingerprints.size;
}

export function verifiedQuotesLoadedAt(): string | null {
  return loadedAt;
}
