/**
 * 信源探活：把「要不要往清单里加源」变成有证据的决定。
 *
 * 直接复用产品自己的解析器与探针（src/server/feeds.ts 的 pingFeed / diagnoseFeedContract），
 * 所以这里测出来的「可用」等于摄取链路真的能用，不是 curl 拿到一个 200。
 *
 * 用法：
 *   npx tsx scripts/feed-probe.ts                    # 探 SOURCE_CATALOG 全量
 *   npx tsx scripts/feed-probe.ts --only 财经         # 只探某个领域
 *   npx tsx scripts/feed-probe.ts --url <rss> --url <rss>   # 探临时候选源
 *
 * 表格里「单轮可进语料」按默认配额 20/源 折算，用来一眼看出限流后各源还剩多少话语权。
 */
import { SOURCE_CATALOG } from '../src/data/sourceCatalog';
import { pingFeed, diagnoseFeedContract } from '../src/server/feeds';

interface Candidate {
  id: string;
  name: string;
  url: string;
  domain: string;
  authority: string;
  defaultEnabled: boolean;
}

interface ProbeResult {
  candidate: Candidate;
  itemCount: number;
  status: string;
  error: string;
  sample: string[];
}

const INTAKE_CAP = Math.max(0, Number(process.env.JIANWEI_FEED_INTAKE_CAP ?? 20) || 20);
const argv = process.argv.slice(2);

function flags(name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === `--${name}` && argv[i + 1]) out.push(argv[++i]);
  }
  return out;
}

const only = flags('only');
const defaultsOnly = argv.includes('--defaults');
const candidates: Candidate[] = [
  ...SOURCE_CATALOG.filter(
    (item) =>
      (!defaultsOnly || item.defaultEnabled) &&
      (only.length === 0 || only.includes(item.domain) || only.includes(item.authorityLabel))
  ).map((item) => ({
    id: item.id,
    name: item.name,
    url: item.url,
    domain: item.domain,
    authority: item.authorityLabel,
    defaultEnabled: item.defaultEnabled,
  })),
  ...flags('url').map((url, index) => ({
    id: `candidate-${index + 1}`,
    name: url.replace(/^https?:\/\//, '').split('/')[0],
    url,
    domain: '候选',
    authority: '未登记',
    defaultEnabled: false,
  })),
];

if (candidates.length === 0) {
  console.error('没有匹配的候选源（检查 --only 参数）');
  process.exit(1);
}

const CONCURRENCY = 4;
const results: ProbeResult[] = [];
const queue = [...candidates];

async function probe(candidate: Candidate): Promise<void> {
  const ping = await pingFeed(candidate.url, 20000);
  let sample: string[] = [];
  if (ping.status !== 'error') {
    try {
      const diag = await diagnoseFeedContract(candidate.url, 20000);
      sample = (diag.sampleItems || []).map((item) => String(item.title || '').slice(0, 46));
    } catch {
      /* 探活成功即可，样本抓取失败不影响结论 */
    }
  }
  results.push({
    candidate,
    itemCount: Number(ping.itemCount || 0),
    status: ping.status,
    error: String(ping.error || ''),
    sample,
  });
}

async function worker(): Promise<void> {
  while (queue.length) {
    const next = queue.shift();
    if (next) await probe(next);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, worker));

results.sort(
  (a, b) => a.candidate.domain.localeCompare(b.candidate.domain) || b.itemCount - a.itemCount
);

const ICON: Record<string, string> = { healthy: '✓', warning: '△', error: '✗' };
console.log(`\n单轮配额 ${INTAKE_CAP}/源（JIANWEI_FEED_INTAKE_CAP=0 表示不限）\n`);
console.log('领域      信源                              状态 抓到  配额后  默认  备注');
console.log('─'.repeat(100));
for (const item of results) {
  const capped = INTAKE_CAP > 0 ? Math.min(item.itemCount, INTAKE_CAP) : item.itemCount;
  const note = item.error ? item.error.slice(0, 44) : item.sample[0] || '';
  console.log(
    `${item.candidate.domain.padEnd(8)} ${(item.candidate.name || '').slice(0, 30).padEnd(32)} ` +
      `${ICON[item.status] || '?'} ${String(item.itemCount).padStart(5)} ${String(capped).padStart(7)}  ` +
      `${item.candidate.defaultEnabled ? '开  ' : '关  '} · ${note}`
  );
}

const usable = results.filter((item) => item.status !== 'error');
const rawTotal = usable.reduce((sum, item) => sum + item.itemCount, 0) || 1;
const shares = usable.map((item) => {
  const capped = INTAKE_CAP > 0 ? Math.min(item.itemCount, INTAKE_CAP) : item.itemCount;
  return { name: item.candidate.name, raw: item.itemCount, capped };
});
const capTotal = shares.reduce((sum, item) => sum + item.capped, 0) || 1;
const topRaw = [...shares].sort((a, b) => b.raw - a.raw)[0];
const topCap = [...shares].sort((a, b) => b.capped - a.capped)[0];
const hhi = (key: 'raw' | 'capped') =>
  shares.reduce((sum, item) => {
    const share = item[key] / (key === 'raw' ? rawTotal : capTotal);
    return sum + share * share;
  }, 0);

console.log('─'.repeat(100));
console.log(`可用 ${usable.length}/${results.length} 个 · 一轮抓到 ${rawTotal} 条`);
if (topRaw) {
  console.log(
    `不限配额：最大来源 ${topRaw.name} 占 ${((topRaw.raw / rawTotal) * 100).toFixed(1)}% · HHI ${hhi('raw').toFixed(3)}`
  );
  console.log(
    `配额 ${INTAKE_CAP}/源：最大来源 ${topCap?.name} 占 ${(((topCap?.capped ?? 0) / capTotal) * 100).toFixed(1)}% · HHI ${hhi('capped').toFixed(3)} · 一轮进语料 ${capTotal} 条`
  );
}
