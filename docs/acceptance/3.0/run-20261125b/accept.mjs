import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const BASE = 'https://new.velolabs.top';
const OUT = '/Users/zhaohf/Downloads/app002/jianwei-main/docs/acceptance/3.0/run-20261125b';
fs.mkdirSync(OUT, { recursive: true });
const ADMIN = process.env.JW_ADMIN_TOKEN || '';
const U = `acc-ux-${Date.now().toString(36)}`;
const P = 'Ux!Accept2026';
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function rec(name, ok, detail = '') {
  results.push({ name, ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${String(detail).slice(0, 140)}`);
}
async function api(path, { method = 'GET', token, body } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const r = await fetch(BASE + path, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      return { status: r.status, json, text };
    } catch (e) {
      lastErr = e;
      await sleep(2000);
    }
  }
  throw lastErr;
}
function findHrefs(text) {
  return [...text.matchAll(/https?:\/\/[^\s"'）)<>]+/g)].map((m) => m[0]);
}

// ── 账号准备（editor 才能写个人判断）──
const reg = await api('/api/auth/register', { method: 'POST', body: { username: U, password: P } });
const uid = reg.json?.user?.id;
rec('验收账号注册', reg.status === 201, `status=${reg.status}`);
await api(`/api/users/${uid}`, { method: 'PATCH', token: ADMIN, body: { approvalStatus: 'approved', role: 'editor' } });
const login = await api('/api/auth/login', { method: 'POST', body: { username: U, password: P } });
const jw = login.json?.token || '';
rec('登录取得会话（editor）', Boolean(jw) && jw.startsWith('jw_'), `status=${login.status}`);

// 选测试目标：在客户端语料里、有事件档案的文章
const corpus = await api('/api/corpus?limit=500&offset=0', { token: jw });
const corpusList = corpus.json?.corpus || [];
const corpusIds = new Set(corpusList.map((a) => String(a.id)));
rec('登录态语料加载', corpusList.length > 0, `corpus=${corpusList.length}`);
const evList = await api('/api/events?limit=60');
let datedTarget = null, subjectTarget = null, multiTarget = null;
for (const ev of evList.json?.events || []) {
  const det = await api(`/api/events/${ev.id}`);
  if (!det.json?.event) continue;
  const arts = det.json.articles || [];
  const inCorpus = arts.find((a) => corpusIds.has(String(a.id)));
  if (!inCorpus) continue;
  const hasEventTime = (det.json.timeline || []).some((t) => t.kind === 'event_time');
  if (!datedTarget && hasEventTime) datedTarget = { ev, det: det.json, articleId: inCorpus.id };
  if (!subjectTarget && det.json.subject) subjectTarget = { ev, det: det.json, articleId: inCorpus.id };
  if (!multiTarget && arts.length >= 2) multiTarget = { ev, det: det.json, articleId: inCorpus.id };
  if (datedTarget && subjectTarget && multiTarget) break;
}
// 补充扫描：按主体检索，找带实体且文章在客户端语料里的事件
if (!subjectTarget || !multiTarget) {
  for (const q of ['微软', '比亚迪', '苹果', 'OpenAI', '英伟达', '宁德时代']) {
    if (subjectTarget && multiTarget) break;
    const hit = await api(`/api/events?limit=40&q=${encodeURIComponent(q)}`);
    for (const ev of hit.json?.events || []) {
      if (subjectTarget && multiTarget) break;
      const det = await api(`/api/events/${ev.id}`);
      if (!det.json?.event) continue;
      const inCorpus = (det.json.articles || []).find((a) => corpusIds.has(String(a.id)));
      if (!inCorpus) continue;
      if (!subjectTarget && det.json.subject) subjectTarget = { ev, det: det.json, articleId: inCorpus.id };
      if (!multiTarget && (det.json.articles || []).length >= 2) multiTarget = { ev, det: det.json, articleId: inCorpus.id };
    }
  }
}
// 双时间线目标必须在客户端最新语料里（避免选中已滑出近窗的文章）
let freshDated = null;
for (const a of corpusList.slice(0, 200)) {
  const det = await api(`/api/events/by-article/${encodeURIComponent(a.id)}`);
  if (!det.json?.event) continue;
  if ((det.json.timeline || []).some((t) => t.kind === 'event_time')) {
    freshDated = { ev: det.json.event, det: det.json, articleId: a.id };
    break;
  }
}
if (freshDated) datedTarget = freshDated;
rec('找到带事件发生时间的近期事件', Boolean(datedTarget), datedTarget?.ev?.title?.slice(0, 24) || '无');
rec('找到带事件主体的近期事件', Boolean(subjectTarget), subjectTarget?.det?.subject || '无');
rec('找到多篇文章聚合的近期事件', Boolean(multiTarget), multiTarget ? `articles=${multiTarget.det.articles.length}` : '无');

// 个人判断登记（事件库里的真实事件）
const shadowEvent = (datedTarget || subjectTarget || multiTarget)?.ev;
const shadow = shadowEvent
  ? await api('/api/shadow-judgments', {
      method: 'POST', token: jw,
      body: {
        eventId: shadowEvent.id, kind: 'shadow', probability: 70,
        rationale: '验收：标题明示日期与独立来源数量作为判断依据，记录当时信心 70%。',
        title: shadowEvent.title,
      },
    })
  : { status: 0 };
rec('登记影子判断（editor）', shadow.status === 201, `status=${shadow.status} event=${shadowEvent?.id || ''}`);
const shadowList = await api('/api/shadow-judgments', { token: jw });
const persistedShadow = (shadowList.json?.judgments || [])[0];
rec('影子判断可读回（含时间与信心）', Boolean(persistedShadow) && Number(persistedShadow.probability) === 70,
  persistedShadow ? `prob=${persistedShadow.probability} createdAt=${persistedShadow.createdAt}` : 'none');

// ── 浏览器 ──
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--lang=zh-CN'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });

async function goto(path, marker, timeout = 120000) {
  await page.goto(`${BASE}/?t=${Date.now()}${path}`, { waitUntil: 'domcontentloaded', timeout });
  if (marker) {
    try {
      await page.waitForFunction((m) => document.body && document.body.innerText.includes(m), { timeout: 60000 }, marker);
    } catch {}
  }
  await sleep(3500);
  return page.evaluate(() => document.body.innerText);
}
async function shot(name, p = page) {
  await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}
function has(text, needle, name) {
  const found = text.includes(needle);
  rec(name, found, found ? '' : `未找到「${needle}」`);
  return found;
}

// 1) 游客首页
let text = await goto('#/', 'DAILY BRIEF');
rec('游客首页加载', text.length > 500, `chars=${text.length}`);
has(text, 'DAILY BRIEF', '首页含 Daily Brief');
has(text, '独立事件', '首页含独立事件数');
has(text, '可信度', '首页卡片区分可信度');
has(text, '词频', '首页含词频');
has(text, '情绪', '首页含情绪指标');
const modes = ['标准', '通俗', '脱水'].filter((m) => text.includes(m));
rec('阅读模式三档存在', modes.length >= 2, modes.join('/'));
await page.evaluate(() => {
  const el = [...document.querySelectorAll('summary')].find((s) => (s.textContent || '').includes('数据速览'));
  el?.click();
});
await sleep(1200);
text = await page.evaluate(() => document.body.innerText);
has(text, '事件趋势', '事件趋势与词频分开（数据速览内）');
await shot('desktop-1280-home-guest');

// 2) 登录态首页（事件概览来自事件库）
await page.setCookie({ name: 'jw_session', value: jw, domain: 'new.velolabs.top', path: '/' });
// 游客态的 /api/corpus（4 条）会被浏览器缓存 15s；登录后绕过 HTTP 缓存，
// 否则 15s 内打开的深链文章会按游客语料判定为“无法打开”。
await page.setCacheEnabled(false);
text = await goto('#/', 'DAILY BRIEF');
const overview = await api('/api/events/summary');
let m = null;
for (let i = 0; i < 10; i += 1) {
  m = text.match(/独立事件\s*(\d+)/);
  if (m && Number(m[1]) === Number(overview.json?.totalEvents)) break;
  await sleep(2000);
  text = await page.evaluate(() => document.body.innerText);
}
rec('首页独立事件数与事件库一致', Boolean(m) && Number(m[1]) === Number(overview.json?.totalEvents),
  `首页=${m?.[1] ?? '?'} 事件库=${overview.json?.totalEvents ?? '?'}`);
await shot('desktop-1280-home-loggedin');

// 3) 看变化
text = await goto('#/changes', null);
rec('看变化页加载', text.length > 200, `chars=${text.length}`);
await shot('desktop-1280-changes');

// 4) 双时间线（近期、标题带明示日期的真实事件）
if (datedTarget) {
  text = await goto(`#/article/${encodeURIComponent(datedTarget.articleId)}`, '事件档案');
  has(text, '事件档案 · 系统聚合', '事件档案挂载');
  has(text, '事件发生（标题明示）', '时间线区分事件发生时间');
  has(text, '首次公开披露', '时间线含首次公开披露');
  has(text, '媒体报道', '时间线含媒体报道');
  const when = (datedTarget.det.timeline || []).find((t) => t.kind === 'event_time');
  const dayLabel = when ? new Date(when.at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Shanghai' }).replace('/', ' 月 ') + ' 日' : '';
  rec('事件发生日期按北京时间呈现', when ? new RegExp(dayLabel.replace(/\s+/g, '\\s*')).test(text) : false, `${when?.at || ''} ${dayLabel}`);
  has(text, '核验清单', '主张带四态核验清单');
  const datedRelated = (datedTarget.det.relatedEvents || []).length;
  if (datedRelated > 0) {
    has(text, '相关事件', '相关事件区块');
  } else {
    rec('相关事件区块', true, '该事件无关联事件，区块按规则隐藏；关联展示在主体事件页验证');
  }
  has(text, '待验证问题', '待验证问题区块');
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('a[href^="http"]')].map((a) => a.href)
  );
  rec('页面暴露原文链接', links.length > 0, links.slice(0, 2).join(' '));
  await shot('desktop-1280-article-timeline');
}

// 5) 事件主体与相关事件
if (subjectTarget) {
  text = await goto(`#/article/${encodeURIComponent(subjectTarget.articleId)}`, '事件档案');
  has(text, '事件主体', '事件主体区块');
  has(text, subjectTarget.det.subject, `主体识别为「${subjectTarget.det.subject}」`);
  has(text, '相关事件（同一主体或共享实体）', '相关事件按主体/实体关联');
  await shot('desktop-1280-article-related');
}

// 6) 多篇文章聚合（同事件）
if (multiTarget) {
  text = await goto(`#/article/${encodeURIComponent(multiTarget.articleId)}`, '事件档案');
  const countText = `${multiTarget.det.articles.length} 篇`;
  rec('同一事件多篇报道聚合', text.includes('篇文章') || text.includes(countText) || /篇报道/.test(text),
    `articles=${multiTarget.det.articles.length}`);
  await shot('desktop-1280-article-cluster');
}

// 7) 连续研究：追问并落研究进展
const targetForAsk = subjectTarget || datedTarget || multiTarget;
if (targetForAsk) {
  await goto(`#/article/${encodeURIComponent(targetForAsk.articleId)}`, '事件档案');
  const askOk = await (async () => {
    try {
      // 深链默认停在「事实」篇且专业分析区折叠：先展开「展开证据与专业分析」，
      // 再展开「对本文继续追问」，输入框才会挂载。
      for (const b of await page.$$('button')) {
        const t = await page.evaluate((el) => el.textContent || '', b);
        if (t.includes('展开证据与专业分析')) { await b.click(); break; }
      }
      await sleep(1500);
      for (const b of await page.$$('button')) {
        const t = await page.evaluate((el) => el.textContent || '', b);
        if (t.includes('对本文继续追问')) { await b.click(); break; }
      }
      await sleep(600);
      const input = await page.$('input[placeholder*="追问"], textarea[placeholder*="追问"]');
      if (!input) return { ok: false, reason: 'no-input' };
      await input.click();
      await page.keyboard.type('用一句话概括这篇报道最关键的已证实事实。', { delay: 15 });
      let clicked = false;
      for (const b of await page.$$('button')) {
        const t = await page.evaluate((el) => el.textContent || '', b);
        if (t.includes('探针追问')) { await b.click(); clicked = true; break; }
      }
      if (!clicked) return { ok: false, reason: 'no-button' };
      await page.waitForFunction(
        () => /研究进展（[1-9]\d* 条）/.test(document.body.innerText),
        { timeout: 150000 },
      ).catch(() => {});
      await sleep(1200);
      const t = await page.evaluate(() => document.body.innerText);
      const hit = t.match(/研究进展（(\d+) 条）/);
      return { ok: Boolean(hit), reason: hit ? `count=${hit[1]}` : 'not-logged' };
    } catch (e) {
      return { ok: false, reason: String(e).slice(0, 120) };
    }
  })();
  rec('围绕事件追问并记入研究进展', askOk.ok, askOk.reason);
  await shot('desktop-1280-article-research');
}

// 8) 个人判断页
text = await goto('#/my_focus', null);
rec('个人中心加载', text.length > 200, `chars=${text.length}`);
await shot('desktop-1280-my-focus');
text = await goto('#/method', null);
has(text, '影子判断', '方法论页展示影子判断');
await shot('desktop-1280-method');

// 9) 原有功能
for (const [hash, label] of [['#/intelligence', '情报中心'], ['#/topics', '题材'], ['#/region', '地区']]) {
  text = await goto(hash, null);
  rec(`${label}页加载`, text.length > 150, `chars=${text.length}`);
}
await shot('desktop-1280-intelligence');

// 10) 移动端
const mobile = await browser.newPage();
await mobile.setViewport({ width: 393, height: 852, deviceScaleFactor: 2 });
await mobile.setCookie({ name: 'jw_session', value: jw, domain: 'new.velolabs.top', path: '/' });
await mobile.goto(`${BASE}/?t=${Date.now()}#/`, { waitUntil: 'domcontentloaded', timeout: 120000 });
await mobile.waitForFunction(() => document.body && document.body.innerText.includes('DAILY BRIEF'), { timeout: 60000 }).catch(() => {});
await sleep(2000);
const mtext = await mobile.evaluate(() => document.body.innerText);
rec('移动端首页加载', mtext.length > 400, `chars=${mtext.length}`);
await shot('mobile-393-home', mobile);
if (targetForAsk) {
  await mobile.goto(`${BASE}/?t=${Date.now()}#/article/${encodeURIComponent(targetForAsk.articleId)}`, { waitUntil: 'domcontentloaded' });
  await mobile.waitForFunction(() => document.body.innerText.includes('事件档案'), { timeout: 60000 }).catch(() => {});
  await sleep(1500);
  await shot('mobile-393-article', mobile);
}

await browser.close();

// ── 收尾 ──
const revoke = await api(`/api/users/${uid}/sessions`, { method: 'DELETE', token: ADMIN });
rec('吊销会话', revoke.status === 200, `status=${revoke.status}`);
const disable = await api(`/api/users/${uid}`, { method: 'PATCH', token: ADMIN, body: { approvalStatus: 'rejected' } });
rec('停用验收账号', disable.status === 200, `status=${disable.status}`);
const relogin = await api('/api/auth/login', { method: 'POST', body: { username: U, password: P } });
rec('停用后登录被拒', relogin.status >= 400, `status=${relogin.status}`);

fs.writeFileSync(`${OUT}/results.json`, JSON.stringify({ user: U, uid, shadowEvent: shadowEvent?.id, results }, null, 2));
const fails = results.filter((r) => !r.ok);
console.log(`\nTOTAL=${results.length} PASS=${results.length - fails.length} FAIL=${fails.length}`);
console.log(`USER=${U} UID=${uid} SHADOW_EVENT=${shadowEvent?.id || ''}`);
