#!/usr/bin/env node
/**
 * 预测契约「服务端真源」端到端验证。
 *
 * 验证的是这条产品承诺能不能落地：写在浏览器里的判断，会不会自动进服务端账本；
 * 进不去的（已结算但从未存证），界面是否明确说出来。
 *
 * 用法：
 *   在沙箱实例（独立 data 目录）上跑，别对着生产库跑：
 *   BASE_URL=http://127.0.0.1:3125 node scripts/ledger-e2e.mjs
 *
 * 步骤：种两条只存在于 localStorage 的契约 → 打开 #/my_focus/contracts →
 * 看服务端账本收到几条、界面提示剩什么。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:3125').replace(/\/$/, '');
const OUT_DIR = process.env.OUT_DIR || path.join(process.cwd(), 'output', 'playwright', 'design-verify');

const contract = (over) => ({
  id: 'e2e-' + over.id,
  articleId: 'e2e-article-' + over.id,
  articleTitle: '本地契约（端到端验证用）',
  articleCategory: '财经',
  question: over.question,
  createdAt: new Date().toISOString(),
  targetVerificationDate: '2027-06-30',
  userPred: {
    direction: 'positive',
    directionText: '会',
    confidence: 0.62,
    premises: ['验证脚本注入'],
    falsifiableIndicator: '到期公告',
  },
  aiPred: { modelName: 'e2e', direction: 'negative', directionText: '不会', confidence: 0.4, verdict: '脚本' },
  gapSummary: '端到端验证数据',
  status: over.status,
  ...(over.extra || {}),
});

const seed = [
  contract({ id: 'pending', question: '端到端：这条 pending 契约应被自动写入服务端账本', status: 'pending' }),
  contract({
    id: 'resolved',
    question: '端到端：这条已结算契约无法通过创建接口补录',
    status: 'verified_hit_user',
    extra: { actualOutcome: '成立', brierScore: 0, resolutionDate: new Date().toISOString() },
  }),
];

async function launch() {
  try {
    return { browser: await chromium.launch({ headless: true }), channel: 'chromium' };
  } catch (error) {
    console.log(`[ledger-e2e] Chromium 未就绪，回退系统 Chrome（${String(error.message).split('\n')[0]}）`);
    return { browser: await chromium.launch({ headless: true, channel: 'chrome' }), channel: 'chrome' };
  }
}

const { browser, channel } = await launch();
fs.mkdirSync(OUT_DIR, { recursive: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1500 } });
await context.addInitScript((data) => {
  localStorage.setItem('jianwei:prediction-contracts', JSON.stringify({ v: 1, d: data }));
}, seed);
const page = await context.newPage();

const results = [];
function assert(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

await page.goto(`${BASE}/#/my_focus/contracts`, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => document.body && document.body.innerText.includes('人机前瞻预测契约'), {
  timeout: 60000,
});
// 同步是异步的：轮询等服务端账本出现这条 pending 契约（最多 20 秒）
let ledger = [];
for (let attempt = 0; attempt < 20; attempt += 1) {
  ledger = await page.evaluate(async () => {
    const res = await fetch('/api/predictions');
    const data = await res.json();
    return Array.isArray(data?.contracts) ? data.contracts : [];
  });
  if (ledger.some((item) => item.id === 'e2e-pending')) break;
  await page.waitForTimeout(1000);
}

assert(
  '本地 pending 契约被自动补录进服务端账本',
  ledger.some((item) => item.id === 'e2e-pending'),
  `账本内 ${ledger.length} 条：${ledger.map((item) => item.id).join(', ') || '空'}`
);
assert(
  '已结算但从未存证的契约不被伪造进账本',
  !ledger.some((item) => item.id === 'e2e-resolved'),
  '创建接口只接受 pending，界面应提示人工处理'
);

// 同步后界面提示：应只剩那条无法自动修复的
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => document.body && document.body.innerText.includes('人机前瞻预测契约'), {
  timeout: 60000,
});
await page.waitForTimeout(6000);
const bodyText = await page.evaluate(() => document.body.innerText);
assert('界面显示账本存证状态提示', /待补录|需人工处理|读不到服务端账本/.test(bodyText), '');
assert(
  '未存证条目被点名而不是静默留在列表里',
  bodyText.includes('无法由重试自动修复') || bodyText.includes('未写入服务端账本') || bodyText.includes('需人工处理'),
  ''
);

fs.mkdirSync(OUT_DIR, { recursive: true });
await page.screenshot({ path: path.join(OUT_DIR, 'ledger-e2e-contracts.png'), fullPage: false });

// 收尾：删掉测试写入的账本条目，别把验证数据留在库里
const cleanup = await page.evaluate(async (ids) => {
  const out = {};
  for (const id of ids) {
    const res = await fetch(`/api/predictions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    out[id] = res.status;
  }
  return out;
}, ledger.map((item) => item.id));
assert('清理测试契约', Object.values(cleanup).every((status) => status === 200 || status === 404), JSON.stringify(cleanup));

const ledgerAfter = await page.evaluate(async () => {
  const res = await fetch('/api/predictions');
  const data = await res.json();
  return (data?.contracts || []).filter((item) => String(item.id).startsWith('e2e-')).length;
});
assert('账本已无测试残留', ledgerAfter === 0, `剩余 ${ledgerAfter} 条`);

await browser.close();
const reportPath = path.join(OUT_DIR, 'ledger-e2e-report.json');
fs.writeFileSync(reportPath, JSON.stringify({ base: BASE, browser: channel, results }, null, 2));
const failed = results.filter((item) => !item.ok).length;
console.log(`\n${failed === 0 ? '全部通过 ✅' : failed + ' 项失败 ❌'}　报告：${path.relative(process.cwd(), reportPath)}`);
process.exit(failed === 0 ? 0 : 1);
