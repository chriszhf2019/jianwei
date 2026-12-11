import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Download,
  FileCheck2,
  Fingerprint,
  FlaskConical,
  Scale,
  ShieldCheck,
  Target,
  XCircle,
} from 'lucide-react';
import type { EventOutcomeRecord, EventOutcomeVerdict, FollowedEvent, NewsArticle, PredictionContract } from '../../types';
import { buildCalibrationReport } from '../../utils/calibrationReport';
import { buildEventBundles } from '../../utils/decisionWorkflow';
import { buildEvidenceGrade, type EvidenceGrade } from '../../utils/eventCase';
import {
  CALIBER_EFFECTIVE_AT,
  CALIBER_VERSION,
  OUTCOME_GATE_PER_GROUP,
  RESEARCH_PROTOCOL,
  RESEARCH_PROTOCOL_REVISIONS,
  STATUS_LABEL,
  buildMethodSnapshot,
  buildOutcomeStats,
  caliberRows,
  hypothesisEntries,
  prospectiveOutcomes,
  type HypothesisStatus,
  type OutcomeCoverage,
} from '../../utils/researchLedger';
import {
  fetchEventOutcomeGroups,
  submitEventOutcomeReview,
  type EventOutcomeGroupView,
} from '../../utils/eventOutcomeClient';
import { fetchShadowJudgments } from '../../utils/shadowClient';
import {
  DECISION_WINDOW_HOURS,
  SHADOW_MIN_SAMPLE,
  buildDecisionStats,
  buildShadowPoolStats,
  type ShadowJudgmentView,
} from '../../utils/shadowPool';
import { fetchPostmortems } from '../../utils/postmortemClient';
import {
  POSTMORTEM_MIN_SAMPLE,
  buildPostmortemStats,
  type PostmortemRecord,
} from '../../utils/postmortem';
import { useLocalState } from '../../hooks/useLocalState';
import { CROSS_DOMAIN_INVARIANTS, DOMAIN_PROFILES } from '../../config/domainProfiles';

interface MethodologyViewProps {
  contracts: PredictionContract[];
  followedEvents: FollowedEvent[];
  /** 旧口径（v1）单人登记的历史记录：只展示，不进入主分析。 */
  eventOutcomes: EventOutcomeRecord[];
  articles: NewsArticle[];
  onClearOutcome: (eventId: string) => void;
  onOpenCalibration: () => void;
  onOpenChanges: () => void;
}

const STATUS_CLS: Record<HypothesisStatus, string> = {
  ready: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  insufficient: 'border-amber-200 bg-amber-50 text-amber-900',
  untracked: 'border-stone-300 bg-stone-100 text-stone-600',
};

const GRADE_CLS: Record<EvidenceGrade['grade'], string> = {
  strong: 'border-emerald-200 bg-emerald-50 text-emerald-900',
  medium: 'border-amber-200 bg-amber-50 text-amber-900',
  weak: 'border-stone-300 bg-stone-100 text-stone-600',
};

const GRADE_LABEL: Record<EvidenceGrade['grade'], string> = {
  strong: '证据强',
  medium: '证据中',
  weak: '证据弱',
};

const VERDICT_LABEL: Record<EventOutcomeVerdict, string> = {
  confirmed: '被证实',
  refuted: '被推翻',
  undetermined: '未有定论',
};

const VERDICT_ACTIVE: Record<EventOutcomeVerdict, string> = {
  confirmed: 'border-emerald-400 bg-emerald-50 text-emerald-900',
  refuted: 'border-red-400 bg-red-50 text-red-900',
  undetermined: 'border-stone-400 bg-stone-100 text-stone-800',
};

const REQUIREMENTS = [
  {
    title: '可复现',
    body: '同一批数据、同一版本，结论必然相同。事实判等与证据分级都是固定规则，置信区间用数据哈希做随机种子。',
    where: '口径表逐条对应代码',
  },
  {
    title: '可证伪',
    body: '判断不以观点形式存在，只以带验证日期与判定口径的预测契约存在；每条主张同时写明什么会推翻它。',
    where: '案卷 ③ · 预测擂台',
  },
  {
    title: '可校准',
    body: '只统计服务端存证、完整性通过、复核确认且有结果证据的契约；用 Brier 与可靠性分桶衡量，样本不足就明说不足。',
    where: '预测校准',
  },
  {
    title: '可追溯',
    body: '每个事实都能回到具体报道与来源类型；每份评估都能导出带数据哈希的快照，供第三方复核。',
    where: '案卷 ① · 导出快照',
  },
];

function todayKey(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export const MethodologyView: React.FC<MethodologyViewProps> = ({
  contracts,
  followedEvents,
  eventOutcomes,
  articles,
  onClearOutcome,
  onOpenCalibration,
  onOpenChanges,
}) => {
  const report = useMemo(() => buildCalibrationReport(contracts), [contracts]);
  const rows = useMemo(() => caliberRows(), []);
  const [exported, setExported] = useState(false);

  // 事件结局以服务端双人盲评为账本；满两条判定前，接口不返回任何人的结论。
  const [groups, setGroups] = useState<EventOutcomeGroupView[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reviewerName, setReviewerName] = useLocalState<string>('event-reviewer-name', '', { version: 1 });
  const [formEventId, setFormEventId] = useState<string | null>(null);
  const [draftVerdict, setDraftVerdict] = useState<EventOutcomeVerdict>('confirmed');
  const [draftBasis, setDraftBasis] = useState('');
  const [draftSource, setDraftSource] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // 影子组合：未立约事件的判断登记，结局复用上面的双人盲评。
  const [shadowItems, setShadowItems] = useState<ShadowJudgmentView[] | null>(null);
  const [shadowError, setShadowError] = useState(false);

  // 判错复盘：错判契约的环节归因（故障树式无责复盘）。
  const [postmortems, setPostmortems] = useState<PostmortemRecord[] | null>(null);
  const [postmortemError, setPostmortemError] = useState(false);

  const refreshGroups = useCallback(async () => {
    const next = await fetchEventOutcomeGroups();
    if (next) {
      setGroups(next);
      setLoadError(false);
    } else {
      setGroups((prev) => prev ?? []);
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void refreshGroups();
  }, [refreshGroups]);

  const refreshShadow = useCallback(async () => {
    const next = await fetchShadowJudgments();
    if (next) {
      setShadowItems(next);
      setShadowError(false);
    } else {
      setShadowItems((prev) => prev ?? []);
      setShadowError(true);
    }
  }, []);

  useEffect(() => {
    void refreshShadow();
  }, [refreshShadow]);

  const refreshPostmortems = useCallback(async () => {
    const next = await fetchPostmortems();
    if (next) {
      setPostmortems(next);
      setPostmortemError(false);
    } else {
      setPostmortems((prev) => prev ?? []);
      setPostmortemError(true);
    }
  }, []);

  useEffect(() => {
    void refreshPostmortems();
  }, [refreshPostmortems]);

  const groupByEvent = useMemo(
    () => new Map((groups || []).map((group) => [group.eventId, group])),
    [groups]
  );

  /** 只有两人一致裁决的结局进入 H2 主分析。 */
  const adjudicatedRecords = useMemo<EventOutcomeRecord[]>(
    () =>
      (groups || [])
        .filter((group) => group.status === 'agreed' && group.consensus && group.grade)
        .map((group) => {
          const follow = followedEvents.find((item) => item.eventId === group.eventId);
          const snapshot = follow?.evidenceSnapshot;
          const latest = group.reviews[group.reviews.length - 1];
          return {
            eventId: group.eventId,
            title: group.title || follow?.title || group.eventId,
            verdict: group.consensus as EventOutcomeVerdict,
            labeledAt: latest?.createdAt || new Date().toISOString(),
            observedAt: String(group.reviews[0]?.createdAt || '').slice(0, 10),
            grade: group.grade as EventOutcomeRecord['grade'],
            sourceCount: snapshot?.sourceCount ?? 0,
            contradictionCount: snapshot?.contradictionCount ?? 0,
            snapshotTiming: snapshot ? 'follow' : group.snapshotTiming || 'label',
            caliberVersion: group.caliberVersion || CALIBER_VERSION,
          };
        }),
    [groups, followedEvents]
  );

  const stats = useMemo(
    () => buildOutcomeStats(prospectiveOutcomes(adjudicatedRecords)),
    [adjudicatedRecords]
  );

  const bundlesById = useMemo(
    () => new Map(buildEventBundles(articles).map((bundle) => [bundle.event.id, bundle])),
    [articles]
  );

  /** 待判定/待第二判定/待裁决争议：只要还没有一致裁决，就留在待办里。 */
  const candidates = useMemo(
    () =>
      followedEvents
        .filter((follow) => groupByEvent.get(follow.eventId)?.status !== 'agreed')
        .map((follow) => {
          const bundle = bundlesById.get(follow.eventId);
          const grade: EvidenceGrade | null =
            follow.evidenceSnapshot
              ? {
                  grade: follow.evidenceSnapshot.grade,
                  label: '',
                  sourceCount: follow.evidenceSnapshot.sourceCount,
                  officialCount: 0,
                  contradictionCount: follow.evidenceSnapshot.contradictionCount,
                  reasons: [],
                  upgrade: '',
                }
              : bundle
                ? buildEvidenceGrade(bundle)
                : null;
          return { follow, grade, group: groupByEvent.get(follow.eventId) };
        })
        .sort((left, right) => (left.follow.followedAt < right.follow.followedAt ? 1 : -1))
        .slice(0, 10),
    [followedEvents, groupByEvent, bundlesById]
  );

  const funnel = report.inclusion;
  const prospective = prospectiveOutcomes(adjudicatedRecords);
  const adjudicatedGroups = (groups || []).filter((group) => group.status === 'agreed');
  const disputedGroups = (groups || []).filter((group) => group.status === 'disputed');
  const pendingGroups = (groups || []).filter((group) => group.status === 'pending');

  const coverage = useMemo<OutcomeCoverage>(() => {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const overdue = followedEvents.filter(
      (follow) => new Date(follow.followedAt).getTime() < cutoff && !groupByEvent.has(follow.eventId)
    );
    return {
      followed: followedEvents.length,
      overdueUnregistered: overdue.length,
      adjudicated: adjudicatedGroups.length,
      disputed: disputedGroups.length,
      awaitingSecond: pendingGroups.length,
    };
  }, [followedEvents, groupByEvent, adjudicatedGroups.length, disputedGroups.length, pendingGroups.length]);

  const shadowStats = useMemo(() => buildShadowPoolStats(shadowItems || []), [shadowItems]);
  const postmortemStats = useMemo(
    () => buildPostmortemStats(contracts, postmortems || []),
    [contracts, postmortems]
  );
  const hypotheses = useMemo(
    () => hypothesisEntries(report, adjudicatedRecords, shadowStats, postmortemStats),
    [report, adjudicatedRecords, shadowStats, postmortemStats]
  );
  const decision = useMemo(
    () => buildDecisionStats(followedEvents, contracts, shadowItems || []),
    [followedEvents, contracts, shadowItems]
  );
  /** 过了决断点还没做出决定的事件：最多列 5 条，提醒去案卷补一个决定。 */
  const openDecision = useMemo(() => {
    const decided = new Set((shadowItems || []).map((item) => item.eventId));
    contracts.forEach((contract) => {
      if (contract.eventId) decided.add(contract.eventId);
    });
    const cutoff = Date.now() - DECISION_WINDOW_HOURS * 60 * 60 * 1000;
    return followedEvents
      .filter((follow) => new Date(follow.followedAt).getTime() < cutoff && !decided.has(follow.eventId))
      .slice(0, 5);
  }, [followedEvents, contracts, shadowItems]);
  const shadowSamples = useMemo(
    () => (shadowItems || []).filter((item) => item.kind === 'shadow').slice(0, 8),
    [shadowItems]
  );

  const submitReview = async (follow: FollowedEvent, grade: EvidenceGrade) => {
    const reviewer = reviewerName.trim();
    if (reviewer.length < 2) {
      setNotice('先填复核人姓名（至少 2 个字）：两位复核人要能区分，同一人不能算两次。');
      return;
    }
    setSubmitting(true);
    const result = await submitEventOutcomeReview({
      eventId: follow.eventId,
      reviewer,
      verdict: draftVerdict,
      title: follow.title,
      basis: draftBasis,
      sourceUrl: draftSource,
      grade: grade.grade,
      snapshotTiming: follow.evidenceSnapshot ? 'follow' : 'label',
      caliberVersion: CALIBER_VERSION,
    });
    setSubmitting(false);
    if (result.ok) {
      setNotice('已登记一条盲判定。满两位复核人之前，任何人的结论都不会显示。');
      setFormEventId(null);
      setDraftBasis('');
      setDraftSource('');
      setDraftVerdict('confirmed');
      void refreshGroups();
    } else if (result.reason === 'reviewer_already_recorded') {
      setNotice('这位复核人已经登记过该事件：同一条判定不能算两人，请换一位复核人。');
    } else if (result.reason === 'offline') {
      setNotice('提交失败：连不上服务端，判定没有保存，请稍后重试。');
    } else {
      setNotice('提交失败：服务端拒绝。请确认已登录后再试。');
    }
  };

  const downloadSnapshot = () => {
    const snapshot = buildMethodSnapshot(
      contracts,
      adjudicatedRecords,
      new Set(),
      coverage,
      {
        shadowPool: shadowStats,
        decisionPoint: decision,
      },
      postmortemStats
    );
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jianwei-method-${todayKey()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setExported(true);
    window.setTimeout(() => setExported(false), 1800);
  };

  return (
    <div className="mx-auto max-w-5xl px-3 py-6 sm:px-6 sm:py-8">
      <header className="border-b-2 border-stone-950 pb-4">
        <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#E3120B]">
          方法 · 口径 {CALIBER_VERSION} · 研究方案 {RESEARCH_PROTOCOL.version}
        </p>
        <h1 className="mt-1 font-serif text-2xl font-black tracking-tight text-stone-950 sm:text-3xl">
          研究方法与台账
        </h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-stone-600">
          把"事实—变化—判断—结算"这条链当成研究对象：先定可检验的假设与预注册方案，再用产品自己采集数据核对。
          这里的每个结论都能追回口径、来源与原始记录；每份评估都能导出复核。
        </p>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 text-stone-700">
          <FileCheck2 className="h-3.5 w-3.5 text-stone-500" />
          口径 {CALIBER_VERSION} · {CALIBER_EFFECTIVE_AT} 生效
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 text-stone-700">
          <Scale className="h-3.5 w-3.5 text-stone-500" />
          纳入样本 {funnel.included} 条
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 text-stone-700">
          <FlaskConical className="h-3.5 w-3.5 text-stone-500" />
          已裁决结局 {prospective.length} 条
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-stone-300 bg-white px-2.5 py-1 font-mono text-stone-700">
          <Fingerprint className="h-3.5 w-3.5 text-stone-500" />
          {report.dataHash}
        </span>
        <button
          type="button"
          onClick={downloadSnapshot}
          className="inline-flex items-center gap-1 rounded-full border border-stone-900 bg-stone-900 px-3 py-1 font-serif font-bold text-white hover:bg-[#E3120B]"
        >
          <Download className="h-3.5 w-3.5" />
          {exported ? '已导出' : '导出研究快照'}
        </button>
      </div>

      {/* 四条要求 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">四条要求</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {REQUIREMENTS.map((item) => (
            <div key={item.title} className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-[#E3120B]" />
                <h3 className="font-serif text-sm font-black text-stone-900">{item.title}</h3>
              </div>
              <p className="mt-1.5 text-[12px] leading-relaxed text-stone-600">{item.body}</p>
              <p className="mt-1 font-mono text-[10px] text-stone-400">落地：{item.where}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 口径表 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">口径表 · {CALIBER_VERSION}</h2>
        <p className="mt-1 text-[11px] text-stone-500">
          表格里的数值直接取自代码常量，不在这里另写一份；改口径会升版本，旧契约按签订时的版本结算。
        </p>
        <div className="mt-3 overflow-hidden rounded-xl border border-stone-200 bg-white">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-stone-200 bg-[#FAF8F5] text-[10px] font-mono uppercase tracking-wider text-stone-500">
                <th className="px-3 py-2 font-bold">项目</th>
                <th className="px-3 py-2 font-bold">判定规则</th>
                <th className="px-3 py-2 font-bold">在哪能看到</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.item} className="border-b border-stone-100 last:border-0">
                  <td className="whitespace-nowrap px-3 py-2 font-serif font-bold text-stone-900">{row.item}</td>
                  <td className="px-3 py-2 leading-relaxed text-stone-700">{row.rule}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] text-stone-400">{row.where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 研究方案（预注册） */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">
          研究方案 {RESEARCH_PROTOCOL.version} · 预注册
        </h2>
        <p className="mt-1 text-[11px] text-stone-500">
          先写死问题、结局定义和分析门槛，再看数据；方案在采集前发布，避免按结果改口径。
        </p>
        <div className="mt-3 space-y-2 rounded-xl border border-stone-200 bg-white px-4 py-3 text-[12px] leading-relaxed text-stone-700">
          <p><span className="font-serif font-bold text-stone-900">研究问题：</span>{RESEARCH_PROTOCOL.question}</p>
          <p><span className="font-serif font-bold text-stone-900">分析单元：</span>{RESEARCH_PROTOCOL.unit}</p>
          <p><span className="font-serif font-bold text-stone-900">结局定义：</span>{RESEARCH_PROTOCOL.outcome}</p>
          <p><span className="font-serif font-bold text-stone-900">时间窗口：</span>{RESEARCH_PROTOCOL.window}</p>
          <div>
            <p className="font-serif font-bold text-stone-900">纳入：</p>
            <ul className="list-disc pl-5">
              {RESEARCH_PROTOCOL.inclusion.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <div>
            <p className="font-serif font-bold text-stone-900">排除：</p>
            <ul className="list-disc pl-5">
              {RESEARCH_PROTOCOL.exclusion.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <p><span className="font-serif font-bold text-stone-900">主分析：</span>{RESEARCH_PROTOCOL.primary}</p>
          <p><span className="font-serif font-bold text-stone-900">次要分析：</span>{RESEARCH_PROTOCOL.secondary}</p>
          <p><span className="font-serif font-bold text-stone-900">停止规则：</span>{RESEARCH_PROTOCOL.stopping}</p>
          <div>
            <p className="font-serif font-bold text-stone-900">已知偏差：</p>
            <ul className="list-disc pl-5">
              {RESEARCH_PROTOCOL.bias.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          <div>
            <p className="font-serif font-bold text-stone-900">方案修订：</p>
            <ul className="list-disc pl-5">
              {RESEARCH_PROTOCOL_REVISIONS.map((item) => (
                <li key={item.version}><span className="font-mono text-[11px] text-stone-500">{item.version}</span> · {item.note}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 假设台账 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">假设台账</h2>
        <p className="mt-1 text-[11px] text-stone-500">
          每条假设都写明检验门槛；达不到门槛就如实标"样本不足"或"未采数"，不拿估计值充数。
        </p>
        <div className="mt-3 space-y-2">
          {hypotheses.map((item) => (
            <div key={item.id} className="rounded-xl border border-stone-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  {item.id}
                </span>
                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-serif font-bold ${STATUS_CLS[item.status]}`}>
                  {STATUS_LABEL[item.status]}
                </span>
              </div>
              <p className="mt-1.5 text-[12px] font-serif font-bold leading-snug text-stone-900">{item.statement}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600">{item.detail}</p>
              <p className="mt-1 font-mono text-[10px] text-stone-400">检验门槛：{item.gate}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 事件结局登记 · 双人盲评 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">事件结局登记 · H2 数据采集</h2>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
          每条结局由两位复核人各自独立登记：满两条之前，页面与接口都不显示任何人的结论；两人一致才算裁决，
          分歧单列、不进入主分析。少于 {OUTCOME_GATE_PER_GROUP} 条确定结局的组只显示计数，不显示比例。
        </p>

        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
          <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-stone-600">
            已关注 {coverage.followed} · 已裁决 {coverage.adjudicated}
          </span>
          {coverage.awaitingSecond > 0 && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-900">
              待第二判定 {coverage.awaitingSecond}
            </span>
          )}
          {coverage.disputed > 0 && (
            <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-red-900">
              争议 {coverage.disputed}
            </span>
          )}
          <span
            className={`rounded-full border px-2 py-0.5 ${
              coverage.overdueUnregistered > 0
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-stone-300 bg-white text-stone-600'
            }`}
          >
            关注满 30 天未登记 {coverage.overdueUnregistered}
          </span>
        </div>
        {coverage.overdueUnregistered > 0 && (
          <p className="mt-1 text-[10px] leading-relaxed text-stone-500">
            只登记"有结论"的事件会让样本失真：关注满 30 天但还没登记的，请补登；没有定论也要登记"未有定论"。
          </p>
        )}
        {loadError && (
          <p className="mt-1 text-[10px] text-amber-800">暂未从服务端读到结局记录；此刻提交会失败，请稍后刷新。</p>
        )}
        {notice && (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900">
            {notice}
          </p>
        )}

        {candidates.map(({ follow, grade, group }) => (
          <div key={follow.eventId} className="mt-2 rounded-xl border border-stone-200 bg-white px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {grade && (
                <span className={`rounded border px-1.5 py-0.5 text-[9px] font-serif font-bold ${GRADE_CLS[grade.grade]}`}>
                  {GRADE_LABEL[grade.grade]}
                </span>
              )}
              {!follow.evidenceSnapshot && grade && (
                <span className="rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[9px] text-stone-500">
                  事后口径
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-[12px] font-serif font-bold text-stone-900">
                {follow.title}
              </span>
              <span className="font-mono text-[10px] text-stone-400">
                关注于 {follow.followedAt.slice(0, 10)}
              </span>
            </div>
            {group && (
              <p className="mt-1 text-[10px] leading-snug text-amber-800">
                {group.status === 'pending'
                  ? `已有 ${group.count} 条盲判定，等待第二位复核人。`
                  : '两条判定不一致（争议），可由第三位复核人裁决。'}
              </p>
            )}

            {formEventId === follow.eventId ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-2">
                <label className="block text-[10px] text-stone-500">
                  复核人姓名
                  <input
                    value={reviewerName}
                    onChange={(event) => setReviewerName(event.target.value)}
                    placeholder="至少 2 个字；两位复核人不能同名"
                    className="mt-0.5 w-full rounded border border-stone-300 bg-white px-2 py-1 text-[11px] text-stone-800"
                  />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(['confirmed', 'refuted', 'undetermined'] as EventOutcomeVerdict[]).map((verdict) => (
                    <button
                      key={verdict}
                      type="button"
                      onClick={() => setDraftVerdict(verdict)}
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                        draftVerdict === verdict ? VERDICT_ACTIVE[verdict] : 'border-stone-300 bg-white text-stone-600'
                      }`}
                    >
                      {VERDICT_LABEL[verdict]}
                    </button>
                  ))}
                </div>
                <textarea
                  value={draftBasis}
                  onChange={(event) => setDraftBasis(event.target.value)}
                  rows={2}
                  placeholder="依据：后续报道或官方说法，尽量粘贴原文（可留空，但留空会降低可复核性）"
                  className="w-full rounded border border-stone-300 bg-white px-2 py-1 text-[11px] text-stone-800"
                />
                <input
                  value={draftSource}
                  onChange={(event) => setDraftSource(event.target.value)}
                  placeholder="出处链接（可选）"
                  className="w-full rounded border border-stone-300 bg-white px-2 py-1 text-[11px] text-stone-800"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting || !grade}
                    onClick={() => grade && void submitReview(follow, grade)}
                    className="rounded bg-stone-900 px-2.5 py-1 text-[10px] font-serif font-bold text-white hover:bg-[#E3120B] disabled:opacity-40"
                  >
                    {submitting ? '提交中…' : '提交盲判定'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFormEventId(null);
                      setNotice(null);
                    }}
                    className="text-[10px] text-stone-500 hover:text-stone-800"
                  >
                    取消
                  </button>
                  <span className="text-[9px] text-stone-400">第二位复核人请勿与第一位商量结论。</span>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFormEventId(follow.eventId);
                  setNotice(null);
                  setDraftBasis('');
                  setDraftSource('');
                }}
                className="mt-1.5 rounded border border-stone-300 bg-white px-2 py-0.5 text-[10px] font-bold text-stone-700 hover:border-stone-500"
              >
                {group ? '作为第二/第三位复核人登记' : '登记判定'}
              </button>
            )}
          </div>
        ))}
        {candidates.length === 0 && (
          <p className="mt-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-[12px] text-stone-500">
            没有待判定的事件：已关注的都已一致裁决。去"看变化"关注几个事件，之后在这里回填结局。
          </p>
        )}

        {adjudicatedGroups.length > 0 && (
          <div className="mt-4 overflow-hidden rounded-xl border border-stone-200 bg-white">
            <div className="border-b border-stone-200 bg-[#FAF8F5] px-3 py-1.5 text-[10px] text-stone-500">
              主分析样本：只用两人一致裁决、且来自关注时快照的记录（{prospective.length} 条）
            </div>
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-stone-200 bg-[#FAF8F5] text-[10px] font-mono uppercase tracking-wider text-stone-500">
                  <th className="px-3 py-2 font-bold">证据强度</th>
                  <th className="px-3 py-2 font-bold">确定结局</th>
                  <th className="px-3 py-2 font-bold">证实 / 推翻 / 未定</th>
                  <th className="px-3 py-2 font-bold">证实率</th>
                </tr>
              </thead>
              <tbody>
                {stats.map((row) => (
                  <tr key={row.grade} className="border-b border-stone-100 last:border-0">
                    <td className="px-3 py-2 font-serif font-bold text-stone-900">{row.label}</td>
                    <td className="px-3 py-2 text-stone-700">{row.determinate}</td>
                    <td className="px-3 py-2 font-mono text-stone-700">
                      {row.confirmed} / {row.refuted} / {row.undetermined}
                    </td>
                    <td className="px-3 py-2 text-stone-700">
                      {row.confirmRate === null
                        ? `样本不足（需 ${OUTCOME_GATE_PER_GROUP} 条确定结局）`
                        : `${row.confirmRate}%${row.confirmRateCI ? `（${row.confirmRateCI.low}–${row.confirmRateCI.high}%）` : ''}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {disputedGroups.length > 0 && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50/40 px-3 py-2">
            <p className="text-[11px] font-serif font-bold text-red-900">
              争议 {disputedGroups.length} 条 · 不计入主分析
            </p>
            <ul className="mt-1 space-y-1.5">
              {disputedGroups.map((group) => (
                <li key={group.eventId} className="text-[11px] leading-snug text-stone-800">
                  <span className="font-serif font-bold">{group.title}</span>
                  <span className="text-stone-600">
                    {' '}
                    ——{' '}
                    {group.reviews
                      .map((review) => `${review.reviewer}：${review.verdict ? VERDICT_LABEL[review.verdict] : '—'}`)
                      .join('；')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {adjudicatedGroups.length > 0 && (
          <details className="mt-3 rounded-xl border border-stone-200 bg-white px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-700">
              已裁决 {adjudicatedGroups.length} 条 · 展开
            </summary>
            <ul className="mt-2 space-y-1.5">
              {adjudicatedGroups.map((group) => (
                <li key={group.eventId} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="shrink-0 rounded border border-stone-300 px-1 py-px text-[9px] text-stone-600">
                    {group.grade ? GRADE_LABEL[group.grade] : '—'} · {group.consensus ? VERDICT_LABEL[group.consensus] : '—'}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-stone-800">{group.title}</span>
                  <span className="shrink-0 text-[9px] text-stone-400">
                    {group.reviews.map((review) => review.reviewer).join(' / ')}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {eventOutcomes.length > 0 && (
          <details className="mt-3 rounded-xl border border-stone-200 bg-white px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-500">
              v1 单判旧记录 {eventOutcomes.length} 条 · 不进入主分析
            </summary>
            <ul className="mt-2 space-y-1.5">
              {eventOutcomes.map((item) => (
                <li key={item.eventId} className="flex items-center gap-1.5 text-[11px]">
                  <span className="shrink-0 rounded border border-stone-300 px-1 py-px text-[9px] text-stone-600">
                    {GRADE_LABEL[item.grade]} · {VERDICT_LABEL[item.verdict]}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-stone-800">{item.title}</span>
                  <span className="shrink-0 font-mono text-[9px] text-stone-400">
                    {item.snapshotTiming === 'follow' ? '关注时快照' : '事后口径'} · {item.observedAt}
                  </span>
                  <button
                    type="button"
                    onClick={() => onClearOutcome(item.eventId)}
                    className="shrink-0 text-[9px] text-stone-400 hover:text-red-700"
                  >
                    撤销
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        <p className="mt-2 text-[9px] leading-relaxed text-stone-400">
          盲评的边界：只保证两位复核人看不到对方的结论，不保证两人真的独立；同一人换名登记两次，盲评无效。
          方案从 v1 升到 v2 之后，旧口径的单人记录只作展示，不再计入主分析。
        </p>
      </section>

      {/* 影子组合 · 决断点 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">影子组合 · 决断点</h2>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
          主样本只统计签了约的题，天生乐观。影子登记把"看了、想过、但没签约"的判断也留底，
          到期按事件结局的两人一致裁决结算，用来量出挑题挑掉了多少。决断点：关注一个事件后{' '}
          {DECISION_WINDOW_HOURS} 小时内必须做出决定——立约、影子登记或明确放弃。
        </p>

        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
          <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-stone-600">
            影子登记 {shadowStats.registered}（影子 {shadowStats.shadow} · 放弃 {shadowStats.abandon}）
          </span>
          <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-stone-600">
            已裁决 {shadowStats.adjudicated} · 确定结局 {shadowStats.determinate}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 ${
              decision.open > 0 ? 'border-red-200 bg-red-50 text-red-900' : 'border-stone-300 bg-white text-stone-600'
            }`}
          >
            决断点遵守率 {decision.complianceRate === null ? '—' : `${decision.complianceRate}%`}
            （过点 {decision.pastDeadline} · 未决断 {decision.open}）
          </span>
        </div>

        {shadowError && (
          <p className="mt-1 text-[10px] text-amber-800">暂未从服务端读到影子记录，统计可能不完整。</p>
        )}

        <p className="mt-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-[11px] leading-relaxed text-stone-700">
          {shadowStats.determinate >= SHADOW_MIN_SAMPLE ? (
            <>
              影子样本 {shadowStats.determinate} 条确定结局：平均概率{' '}
              <span className="font-mono font-bold">{shadowStats.meanProbability}%</span>，实际证实率{' '}
              <span className="font-mono font-bold">{shadowStats.confirmRate}%</span>，Brier{' '}
              <span className="font-mono font-bold">{shadowStats.brier}</span>。
              与主样本的校准差就是挑题的净效应（两池命题不同，比较的是"分配的概率与实际频率之差"，不是同一批题）。
            </>
          ) : (
            <>
              影子样本确定结局 {shadowStats.determinate} / {SHADOW_MIN_SAMPLE} 条，达到门槛前只累计，不报 Brier，
              也不下"挑题偏乐观"的结论。登记入口在任意事件案卷的 ③「凭什么下注」。
            </>
          )}
        </p>

        {openDecision.length > 0 && (
          <div className="mt-2 rounded-xl border border-red-200 bg-red-50/40 px-3 py-2">
            <p className="text-[11px] font-serif font-bold text-red-900">
              过了决断点还没决定的事件（{decision.open} 条，列前 {openDecision.length} 条）
            </p>
            <ul className="mt-1 space-y-1">
              {openDecision.map((follow) => (
                <li key={follow.eventId} className="text-[11px] leading-snug text-stone-800">
                  <span className="font-serif font-bold">{follow.title}</span>
                  <span className="text-stone-500"> · 关注于 {follow.followedAt.slice(0, 10)} · 去"看变化"的案卷里立约、登记影子或放弃</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {shadowSamples.length > 0 && (
          <details className="mt-2 rounded-xl border border-stone-200 bg-white px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-700">
              影子判断 {shadowSamples.length} 条 · 展开
            </summary>
            <ul className="mt-2 space-y-1.5">
              {shadowSamples.map((item) => (
                <li key={item.eventId} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="shrink-0 rounded border border-stone-300 px-1 py-px font-mono text-[9px] text-stone-600">
                    {item.probability}%
                  </span>
                  <span className="min-w-0 flex-1 truncate text-stone-800">{item.title || item.eventId}</span>
                  <span className="shrink-0 text-[9px] text-stone-400">
                    {item.outcome
                      ? `已裁决：${VERDICT_LABEL[item.outcome]}`
                      : item.outcomeStatus === 'pending'
                        ? '等待第二判定'
                        : item.outcomeStatus === 'disputed'
                          ? '结局有争议'
                          : '结局未登记'}
                    {' · '}
                    {item.createdAt.slice(0, 10)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        <p className="mt-2 text-[9px] leading-relaxed text-stone-400">
          影子的边界：只覆盖你实际看过的事件，仍不代表全语料；登记前你看过哪些信息无法审计；
          放弃登记必须写理由，但不进入影子样本，只算决断点遵守。
        </p>
      </section>

      {/* 判错复盘 · 故障树 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">判错复盘 · 故障树</h2>
        <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
          判错了不只记一句"我错了"：借事故调查的做法，把错误定位到判断链的某一环——取数、取证、框架、赋值、
          口径、时点、结算，或如实归给运气。只对双人确认、且你这一侧判错的契约开放；归因写一次不可改，
          满 {POSTMORTEM_MIN_SAMPLE} 条才报环节分布，避免用两三次复盘就总结出"经验"。
        </p>

        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
          <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-stone-600">
            可复盘 {postmortemStats.eligible} · 已复盘 {postmortemStats.attributed}
            {postmortemStats.coverage !== null ? `（覆盖 ${postmortemStats.coverage}%）` : ''}
          </span>
          <span className="rounded-full border border-stone-300 bg-white px-2 py-0.5 text-stone-600">
            流程可查 {postmortemStats.avoidable} · 纯运气 {postmortemStats.randomOnly}
          </span>
          {postmortemStats.eligible > postmortemStats.attributed && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-900">
              还有 {postmortemStats.eligible - postmortemStats.attributed} 条错判未复盘
            </span>
          )}
        </div>

        {postmortemError && (
          <p className="mt-1 text-[10px] text-amber-800">暂未从服务端读到复盘记录，统计可能不完整。</p>
        )}

        {postmortemStats.attributed === 0 ? (
          <p className="mt-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-[11px] leading-relaxed text-stone-700">
            还没有复盘记录：在"我的关注 · 契约"里打开一条已结算、双人确认且判错的契约，点"复盘这条"，
            把错误归到具体环节。归到流程环节的，必须写一句下一步加什么检查。
          </p>
        ) : (
          <div className="mt-2 rounded-xl border border-stone-200 bg-white px-3 py-2.5">
            <div className="space-y-1">
              {postmortemStats.stageCounts.map((row) => (
                <div key={row.key} className="flex items-center gap-2 text-[11px]">
                  <span className="w-8 shrink-0 font-serif font-bold text-stone-800">{row.label}</span>
                  <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100">
                    <div
                      className={`h-full rounded-full ${row.key === 'random' ? 'bg-stone-400' : 'bg-sky-600'}`}
                      style={{
                        width: `${
                          postmortemStats.attributed > 0
                            ? (row.count / postmortemStats.attributed) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right font-mono text-[10px] text-stone-500">
                    {row.count} 次{row.share !== null ? ` · ${row.share}%` : ''}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-stone-700">
              {postmortemStats.gateMet ? (
                <>
                  出现最多的环节是「{postmortemStats.topStage?.label}」（{postmortemStats.topStage?.count} 次）。
                  下一步优先给这一环加检查；占比是"这一环被指到的次数 / 已复盘条数"，多选归因下合计可超过 100%。
                </>
              ) : (
                <>
                  已复盘 {postmortemStats.attributed} / {POSTMORTEM_MIN_SAMPLE} 条，达到门槛前只累计次数，
                  不报占比、不下"错在哪一环"的结论。
                </>
              )}
            </p>
            {postmortemStats.gateMet && postmortemStats.topStage && (
              <p className="mt-1 text-[11px] leading-relaxed text-stone-600">
                下一步：给「{postmortemStats.topStage.label}」加一道检查，比反复提醒自己"更努力"有用。
              </p>
            )}
          </div>
        )}

        <p className="mt-2 text-[9px] leading-relaxed text-stone-400">
          归因是本人自评：可能把错误顺手归给"运气"或外部环节，复盘者与当事人是同一人；
          "运气"必须单独成立——流程各环节都说得通时才允许只归给运气。
        </p>
      </section>

      {/* 跨学科应用 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">跨学科应用</h2>
        <p className="mt-1 text-[11px] text-stone-500">
          同一套认知链换到别的学科，只换定义，不换逻辑；下面写的是四件事在每个领域的领域化版本。
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {CROSS_DOMAIN_INVARIANTS.map((item) => (
            <li key={item.title} className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2">
              <p className="text-[12px] font-serif font-black text-emerald-950">{item.title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-900/80">{item.body}</p>
            </li>
          ))}
        </ul>
        <div className="mt-3 overflow-hidden rounded-xl border border-stone-200 bg-white">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-stone-200 bg-[#FAF8F5] text-[10px] font-mono uppercase tracking-wider text-stone-500">
                <th className="px-3 py-2 font-bold">领域</th>
                <th className="px-3 py-2 font-bold">事实单元</th>
                <th className="px-3 py-2 font-bold">变化信号</th>
                <th className="px-3 py-2 font-bold">判断与结算</th>
                <th className="px-3 py-2 font-bold">状态</th>
              </tr>
            </thead>
            <tbody>
              {DOMAIN_PROFILES.map((profile) => (
                <tr key={profile.id} className="border-b border-stone-100 last:border-0">
                  <td className="whitespace-nowrap px-3 py-2 font-serif font-bold text-stone-900">{profile.domain}</td>
                  <td className="px-3 py-2 leading-relaxed text-stone-700">{profile.factUnit}</td>
                  <td className="px-3 py-2 leading-relaxed text-stone-700">{profile.changeSignal}</td>
                  <td className="px-3 py-2 leading-relaxed text-stone-700">
                    {profile.judgmentForm}
                    <span className="text-stone-400">；结算：{profile.settlement}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px]">
                    {profile.status === 'live' ? (
                      <span className="text-emerald-700">已实现</span>
                    ) : (
                      <span className="text-stone-400">可移植</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 纳入漏斗 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">校准纳入漏斗</h2>
        <p className="mt-2 rounded-xl border border-stone-200 bg-white px-4 py-3 font-mono text-[11px] leading-relaxed text-stone-700">
          总数 {funnel.total} → 已结算 {funnel.resolved} → 服务端存证 {funnel.withServerLedger} → 完整性通过{' '}
          {funnel.integrityOk} → 复核确认 {funnel.confirmed} → 有结果证据 {funnel.withOutcome} → 纳入{' '}
          <span className="font-bold text-stone-950">{funnel.included}</span>
        </p>
      </section>

      {/* 局限 */}
      <section className="mt-8">
        <h2 className="font-serif text-lg font-black text-stone-950">已知局限</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-stone-700">
          {report.limitations.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <div className="mt-8 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onOpenCalibration}
          className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-[12px] font-serif font-bold text-white hover:bg-[#E3120B]"
        >
          <Activity className="h-3.5 w-3.5" />
          去看预测校准
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onOpenChanges}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3.5 py-2 text-[12px] font-serif font-bold text-stone-700 hover:border-stone-500 hover:text-stone-900"
        >
          <Target className="h-3.5 w-3.5" />
          回看变化案卷
        </button>
      </div>
    </div>
  );
};

