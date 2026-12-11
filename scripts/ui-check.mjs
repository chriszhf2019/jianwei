#!/usr/bin/env node
/**
 * 界面实测：把「可读性 / 信息密度」这两项设计判断变成可复现的数字。
 *
 * 用法：
 *   pnpm dev                       # 或任何跑起来的实例
 *   BASE_URL=http://127.0.0.1:3123 node scripts/ui-check.mjs
 *
 * 产出：
 *   output/playwright/design-verify/<name>.png   截图（桌面 / 窄窗 / 手机）
 *   output/playwright/design-verify/report.json  每个页面的字号与徽章统计
 *
 * 浏览器：优先用 Playwright 自带的 Chromium；没装成则回退系统 Google Chrome（channel: 'chrome'）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3123').replace(/\/$/, '');
const OUT_DIR = process.env.OUT_DIR || path.join(process.cwd(), 'output', 'playwright', 'design-verify');
const LABEL = process.env.LABEL || new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

const TARGETS = [
  { name: 'home-desktop', hash: '#/home', width: 1440, height: 900, fullPage: false , dismissText: '跳过，直接看今日变化' },
  { name: 'home-laptop', hash: '#/home', width: 900, height: 1000, fullPage: false , dismissText: '跳过，直接看今日变化' },
  { name: 'home-mobile', hash: '#/home', width: 390, height: 844, fullPage: false, mobile: true , dismissText: '跳过，直接看今日变化' },
  { name: 'feed-rows-desktop', hash: '#/home', width: 1440, height: 1400, fullPage: false, scroll: 900 , dismissText: '跳过，直接看今日变化' },
  { name: 'focus-desktop', hash: '#/my_focus', width: 1440, height: 1100, fullPage: false },
  { name: 'intelligence-desktop', hash: '#/intelligence', width: 1440, height: 1100, fullPage: false },
  { name: 'admin-quality-desktop', hash: '#/admin', width: 1440, height: 1500, fullPage: false, clickText: '数据库与分析语料' },
];

/** 页面内审计：小于阈值的可见文字 + 元信息徽章数量。 */
function auditScript(minPx) {
  const walk = (root, threshold) => {
    const small = [];
    let smallChars = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    let node;
    while ((node = walker.nextNode())) {
      const text = (node.textContent || '').trim();
      if (!text || text.length < 2) continue;
      const el = node.parentElement;
      if (!el || seen.has(el)) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const size = Math.round(parseFloat(style.fontSize) * 10) / 10;
      if (size < threshold) {
        seen.add(el);
        smallChars += text.length;
        if (small.length < 12) small.push({ px: size, text: text.slice(0, 40) });
      }
    }
    return { belowMinCount: seen.size, belowMinChars: smallChars, samples: small };
  };
  return `(${walk.toString()})(document, ${minPx})`;
}

function chipAudit() {
  // 只数「看起来像徽章」的叶子节点：有边框或有底色、文字短、在卡片首行里。
  const isChip = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || el.getBoundingClientRect().width === 0) return false;
    const text = (el.textContent || '').trim();
    if (!text || text.length > 14) return false;
    const bordered = parseFloat(s.borderTopWidth) > 0 || s.backgroundColor !== 'rgba(0, 0, 0, 0)';
    return bordered;
  };
  const leafChipsIn = (root) => {
    const hits = [];
    for (const el of root.querySelectorAll('span, div')) {
      if (!isChip(el)) continue;
      // 去掉容器：父级也算徽章时只留最里层
      if (el.parentElement && el.parentElement !== root && isChip(el.parentElement)) continue;
      hits.push(el);
    }
    return hits;
  };
  const cards = Array.from(document.querySelectorAll('article'));
  const counts = cards
    .map((card) => {
      const firstRow = card.querySelector(':scope > div');
      if (!firstRow) return 0;
      return leafChipsIn(firstRow).length;
    })
    .filter((n) => n > 0)
    .sort((a, b) => b - a);
  return {
    cardsMeasured: cards.length,
    maxChips: counts[0] || 0,
    medianChips: counts[Math.floor(counts.length / 2)] || 0,
  };
}

async function launch() {
  try {
    const browser = await chromium.launch({ headless: true });
    return { browser, channel: 'chromium' };
  } catch (error) {
    console.log(`[ui-check] Chromium 未就绪（${String(error.message).split('\n')[0]}），回退系统 Chrome`);
    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    return { browser, channel: 'chrome' };
  }
}

const { browser, channel } = await launch();
const only = (process.env.ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const targets = only.length ? TARGETS.filter((t) => only.includes(t.name)) : TARGETS;
fs.mkdirSync(OUT_DIR, { recursive: true });
const report = { base: BASE, label: LABEL, browser: channel, startedAt: new Date().toISOString(), pages: [] };

for (const target of targets) {
  const context = await browser.newContext({
    viewport: { width: target.width, height: target.height },
    deviceScaleFactor: target.mobile ? 2 : 1,
    isMobile: Boolean(target.mobile),
    hasTouch: Boolean(target.mobile),
    userAgent: target.mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      : undefined,
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200));
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err.message).slice(0, 200)));

  const entry = { page: target.name, viewport: `${target.width}x${target.height}` };
  try {
    await page.goto(`${BASE}/${target.hash}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(
      () => document.body && document.body.innerText.length > 120,
      { timeout: 45000 }
    );
    // 语料分批加载 + 大视图懒加载，给首屏一次稳定机会再测
    await page.waitForTimeout(4500);
    if (target.dismissText) {
      // 首次进入的引导层会盖住正文，先关掉再量
      const skip = page.getByText(target.dismissText, { exact: false }).first();
      if (await skip.count()) {
        await skip.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(1200);
      }
    }
    if (target.clickText) {
      const tab = page.getByText(target.clickText, { exact: false }).first();
      await tab.click({ timeout: 8000 });
      await page.waitForTimeout(2500);
    }
    if (target.scroll) await page.mouse.wheel(0, target.scroll);
    await page.waitForTimeout(600);

    entry.audit = await page.evaluate(auditScript(Number(process.env.MIN_PX || 12)));
    entry.chips = await page.evaluate(`(${chipAudit.toString()})()`);
    entry.textLength = await page.evaluate('document.body.innerText.length');
    await page.screenshot({ path: path.join(OUT_DIR, `${LABEL}-${target.name}.png`), fullPage: Boolean(target.fullPage) });
  } catch (error) {
    entry.error = String(error.message).split('\n')[0];
  }
  entry.consoleErrors = consoleErrors.slice(0, 6);
  report.pages.push(entry);
  const a = entry.audit;
  console.log(
    `${entry.error ? '✗' : '✓'} ${target.name.padEnd(22)} ` +
    (a
      ? `小字元素 ${String(a.belowMinCount).padStart(4)} 个 / ${String(a.belowMinChars).padStart(5)} 字 · `
      : '') +
    (entry.chips ? `元信息徽章 最多 ${entry.chips.maxChips} / 中位 ${entry.chips.medianChips} · ` : '') +
    (entry.consoleErrors.length ? `控制台报错 ${entry.consoleErrors.length}` : '无报错')
  );
  await context.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT_DIR, `${LABEL}-report.json`), JSON.stringify(report, null, 2));
console.log(`\n截图与报告：${path.relative(process.cwd(), OUT_DIR)}/ （前缀 ${LABEL}-）`);
