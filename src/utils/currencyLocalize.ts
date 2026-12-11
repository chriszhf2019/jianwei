/**
 * 金额本地化：把美元金额换算成人民币，帮助中文读者快速建立量级感知。
 * 汇率为固定估算值，不是实时行情；界面必须标注“按固定汇率估算”。
 */
const USD_CNY_ESTIMATE = 7.1;
const AMOUNT_RE = /([\d,]+(?:\.\d+)?)\s*(亿美元|万美元|美元)/;

export const CNY_RATE_NOTE = '按 1 USD≈7.1 CNY 固定估算，非实时汇率；原文自带换算时以原文标注为准';

/**
 * 原文是否已经自带美元→人民币换算（如“35 美元（约合 233.8 元人民币）”）。
 * 原文自带时不再叠加系统估算，避免同一金额出现两个不同数字。
 */
export function hasSourceConversion(text: string): boolean {
  const value = String(text || '');
  return (
    /\d[\d,.]*\s*(?:万|亿)?美元\s*[（(][^）)]{0,40}?(?:约合|折合|约)\s*[\d,.]+\s*元/.test(value) ||
    /\d[\d,.]*\s*(?:万|亿)?美元[，,、\s]*(?:约合|折合)\s*[\d,.]+\s*元/.test(value)
  );
}

function roundOne(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

export function cnyEquivalent(text: string): string | null {
  const match = String(text || '').match(AMOUNT_RE);
  if (!match) return null;
  const amount = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount) || amount <= 0) return null;

  if (match[2] === '亿美元') {
    return `≈¥${roundOne(amount * USD_CNY_ESTIMATE)}亿元`;
  }
  if (match[2] === '万美元') {
    const cnyWan = amount * USD_CNY_ESTIMATE;
    return cnyWan >= 10_000
      ? `≈¥${roundOne(cnyWan / 10_000)}亿元`
      : `≈¥${roundOne(cnyWan)}万元`;
  }
  const cny = amount * USD_CNY_ESTIMATE;
  if (cny >= 100_000_000) return `≈¥${roundOne(cny / 100_000_000)}亿元`;
  if (cny >= 10_000) return `≈¥${roundOne(cny / 10_000)}万元`;
  return `≈¥${cny.toFixed(2)}元`;
}
