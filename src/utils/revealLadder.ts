import type { EventBundle } from './decisionWorkflow';
import { isVerbatimQuote } from '../shared/judgmentVocabulary';
import { primaryPublisherOf } from '../data/sourceCatalog';

/**
 * 揭开阶梯：把「这件事被查到了第几层」做成有判据的进度。
 *
 * 为什么不做成真正的迷宫或游戏关卡：这站的定位是效率型情报阅读，
 * 揭开感必须来自**证据本身到位了没有**，而不是来自"点一下解锁下一屏"。
 * 所以每一层只有三种状态，且全部由已有字段算出：
 *   done       —— 这一层有结论（包括"比对后没发现反方"这种否定结论）
 *   actionable —— 这一层还没查到，但站内确实有一个动作能推进（复用缺口词）
 *   empty      —— 这一层查不到、也没有可做的动作，就明说"还不知道"
 *
 * 红线（单测锁住）：**不许把 empty 画成 actionable**。第 3 层没有原文链接、
 * 第 4 层只有一家在说时，正确的话是"无从判断"，不是"点这里继续揭开"——
 * 后者为了通关感把未知伪装成进度，正是这站一直拒绝的那类造假。
 *
 * 层级顺序不能跳：`level` 只数**从第一层起连续 done** 的层数。
 * 即使第 4 层因为多源比对而成立，只要第 3 层没核对原文，就仍停在第 2 层。
 */

export type RevealState = 'done' | 'actionable' | 'empty';

export type RevealKey = 'surface' | 'sources' | 'verbatim' | 'contradiction' | 'judgment';

export interface RevealStep {
  key: RevealKey;
  /** 1 起，界面上的层号 */
  no: number;
  /** 这一层要回答的问题（标题） */
  question: string;
  state: RevealState;
  /** 已揭开的事实，或"查不到"的实话 */
  finding: string;
  /** actionable 时的下一步动作词，与 evidenceGap / 徽标同一套词汇 */
  action?: string;
  /** 为什么停在这里 / 这个结论的边界 */
  detail?: string;
}

export interface RevealLadder {
  steps: RevealStep[];
  /** 从第一层起**连续**已揭开的层数：严格口径，用于排序与"不许跳层"的断言 */
  level: number;
  /** 最高揭开到第几层（中间缺层不抹掉已到手的结论）：界面主数字用这个 */
  depth: number;
  /** depth 比 level 大时，中间缺的那些层号 —— 界面必须同时说出来，否则 depth 就成了吹牛 */
  holes: number[];
  total: number;
  /** 第一个没揭开的层；全揭开则为 null */
  next: RevealStep | null;
}

export const REVEAL_STATE_LABEL: Record<RevealState, string> = {
  done: '已揭开',
  actionable: '差一步',
  empty: '查不到',
};

/**
 * 还能推进的引文状态。与 `blocked` 一起列在这里是刻意的：
 * 抓不到（blocked）与没比对过（paraphrase/linked/unverified）在界面上
 * 都属于"可以再去核对一次"，但话术由 detail 区分，不混成同一个结论。
 */
const CHECKABLE_VERIFICATIONS = ['paraphrase', 'linked', 'unverified', 'blocked'];

function countContradictions(bundle: EventBundle): number {
  const delta = (bundle.event.delta || {}) as { contradictions?: unknown };
  if (Array.isArray(delta.contradictions)) return delta.contradictions.length;
  return (bundle.evidence || []).filter((item) => item.relation === 'contradicts').length;
}

export function revealLadder(input: {
  bundle: EventBundle;
  /** 已经算好的档位（唯一判据引擎的输出）；不传就按同一字段现算 */
  independentSources?: number;
  contested?: boolean;
  /** 用户是否已在这件事上留下判断/契约。未知就留空，第 5 层会老实说"还没记" */
  judged?: boolean;
}): RevealLadder {
  const { bundle } = input;
  const articles = Array.isArray(bundle.articles) ? bundle.articles : [];
  const evidence = Array.isArray(bundle.evidence) ? bundle.evidence : [];
  const sources =
    Number(input.independentSources ?? bundle.event.independentSourceCount) || 0;
  const quoteHits = evidence.filter(isVerbatimQuote).length;
  const checkable = evidence.filter(
    (item) =>
      /^https?:\/\//i.test(String(item.sourceUrl || '')) &&
      String(item.quote || '').trim().length > 0 &&
      CHECKABLE_VERIFICATIONS.includes(String(item.verification || ''))
  ).length;
  const noLink = evidence.filter((item) => !/^https?:\/\//i.test(String(item.sourceUrl || ''))).length;
  const contradictions =
    input.contested === undefined
      ? countContradictions(bundle)
      : input.contested
        ? Math.max(1, countContradictions(bundle))
        : 0;

  const steps: RevealStep[] = [];

  // 第 1 层 · 表象
  const title = String(
    bundle.event.canonicalTitle || articles[0]?.title || ''
  ).trim();
  steps.push(
    title
      ? {
          key: 'surface',
          no: 1,
          question: '现在有了什么说法',
          state: 'done',
          finding: `${articles.length} 篇报道给出同一条说法：${title}`,
          detail: '这一层只是复述报道，不代表它为真。',
        }
      : {
          key: 'surface',
          no: 1,
          question: '现在有了什么说法',
          state: 'empty',
          finding: '这个事件没有可用的标题或报道。',
        }
  );

  // 第 2 层 · 谁在说
  if (sources >= 2) {
    steps.push({
      key: 'sources',
      no: 2,
      question: '是谁在说，几家独立',
      state: 'done',
      finding: `${sources} 个独立来源在说同一件事（同一集团只算一家）。`,
      detail: '来源集团未登记时只按域名区分，不擅自判同源或独立。',
    });
  } else if (sources === 1) {
    // 实测（2026-12-12，生产语料 1031 篇 / 17 个来源集团）：99.9% 的事件只有 1 个独立来源，
    // 而这不是采集没做好——13 个活跃源里 11 个是当事方或原始文件的自发布渠道
    // （arXiv 220 篇、OpenAI 171、SEC 27、美联储 22、Cloudflare 34 …），
    // 它们报道的本来就没有"第二家"。跨源候选对只有 41 个，最高标题相似 0.195，无一为同一事件；
    // 把合并闸门从 0.46 降到 0.30 只会把白宫批文和美联储规则并成一条。
    // 所以对这一类，第 2 层的问题（谁在说）已经有答案：说话的就是当事方，
    // 真实性交给第 3 层逐字核对，而不是靠"多找一家转述"。
    const primary = primaryPublisherOf(articles[0] || {});
    if (primary.primary) {
      steps.push({
        key: 'sources',
        no: 2,
        question: '是谁在说，几家独立',
        state: 'done',
        finding: `发布方就是当事方或原始出处（${primary.authorityLabel}），中间没有转述者。`,
        detail: '它完全可能粉饰自己——所以这句话可信与否看第 3 层能否逐字核对原文，而不是看有没有第二家转载。',
      });
    } else {
      steps.push({
        key: 'sources',
        no: 2,
        question: '是谁在说，几家独立',
        state: 'actionable',
        finding: '只有一家媒体在转述。',
        action: '查来源',
        detail: '可能是通稿或单方陈述，第二家独立来源之前先当线索。',
      });
    }
  } else {
    steps.push({
      key: 'sources',
      no: 2,
      question: '是谁在说，几家独立',
      state: 'empty',
      finding: '这条没有可计数的来源。',
      detail: '来源未标注，无法判断有几家在说。',
    });
  }

  // 第 3 层 · 原文有没有这句话
  if (quoteHits > 0) {
    steps.push({
      key: 'verbatim',
      no: 3,
      question: '那句话真在原文里吗',
      state: 'done',
      finding: `${quoteHits} 条引文在来源页面逐字命中。`,
      detail: '命中由抓取时留下的正文快照证明，不是模型自述。',
    });
  } else if (checkable > 0) {
    steps.push({
      key: 'verbatim',
      no: 3,
      question: '那句话真在原文里吗',
      state: 'actionable',
      finding: `${checkable} 条引文有原文链接，但还没逐字比对过。`,
      action: '核对原文',
      detail: '引句多为入库摘要的转述，原文是否真有这句要比对才知道。',
    });
  } else if (noLink > 0) {
    steps.push({
      key: 'verbatim',
      no: 3,
      question: '那句话真在原文里吗',
      state: 'empty',
      finding: '没有原文链接，逐字比对无从做起。',
      detail: '这一层查不到，不是没做——是缺出处。',
    });
  } else {
    steps.push({
      key: 'verbatim',
      no: 3,
      question: '那句话真在原文里吗',
      state: 'empty',
      finding: '这条事件没有可核对的引文。',
    });
  }

  // 第 4 层 · 有没有反着说
  if (contradictions > 0) {
    steps.push({
      key: 'contradiction',
      no: 4,
      question: '有没有人反着说',
      state: 'done',
      finding: `出现 ${contradictions} 条相反说法，未当作已证实。`,
      detail: '有争议不等于证据更少，也不等于已澄清。',
    });
  } else if (sources >= 2) {
    steps.push({
      key: 'contradiction',
      no: 4,
      question: '有没有人反着说',
      state: 'done',
      finding: `${sources} 家来源比对后未见相反说法。`,
      detail: '这是比过的结果，不是"世界上没有反方"。',
    });
  } else {
    steps.push({
      key: 'contradiction',
      no: 4,
      question: '有没有人反着说',
      state: 'empty',
      finding: '只有一家在说，没有可比对的第二说法。',
      detail: '所以这一层是"还不知道"，不能当成"没有反方"。',
    });
  }

  // 第 5 层 · 你要怎么处理它
  steps.push(
    input.judged
      ? {
          key: 'judgment',
          no: 5,
          question: '你要怎么处理它',
          state: 'done',
          finding: '你已经在这件事上留下过判断。',
          detail: '前四层的成色决定这条判断值多少分。',
        }
      : {
          key: 'judgment',
          no: 5,
          question: '你要怎么处理它',
          state: 'actionable',
          finding: '还没记下你自己的判断。',
          action: '记下判断',
          detail: '不要求你此刻下结论，但空白也是一种没被结算的假设。',
        }
  );

  let level = 0;
  for (const step of steps) {
    if (step.state !== 'done') break;
    level += 1;
  }
  const doneNos = steps.filter((step) => step.state === 'done').map((step) => step.no);
  const depth = doneNos.length ? Math.max(...doneNos) : 0;
  // depth > level 时，界面说的"已揭开到第 N 层"必须带上中间缺的层号：
  // 实测生产语料 994 个事件里 993 个独立来源 ≤ 1，第 2 层几乎全军覆没，
  // 只用连续口径会让 354 条已逐字核验的事件也显示成 1/5，等于没有信息；
  // 只用最高层则会把"单源但核对过原文"说成查到了反方。两个都要给。
  const holes = steps
    .filter((step) => step.no <= depth && step.state !== 'done')
    .map((step) => step.no);
  return {
    steps,
    level,
    depth,
    holes,
    total: steps.length,
    next: steps.find((step) => step.state !== 'done') || null,
  };
}
