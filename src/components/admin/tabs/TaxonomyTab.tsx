import React from 'react';
import {
  ShieldCheck, Key, Users, Rss, FileText, RefreshCw, Plus, Trash2, Lock, Eye, EyeOff,
  CheckCircle2, AlertCircle, Sparkles, Server, Activity, UserPlus, Edit2, Database,
  HardDrive, Zap, Cpu, RotateCcw, Sliders, Radio, Download, Search, Check, X,
  ExternalLink, Clock, BarChart3, Calendar, LogIn, BookOpen, Crosshair, Lightbulb,
  TrendingUp, Filter, ChevronLeft, ChevronRight, UserCheck, Layers, HelpCircle, Globe,
  SlidersHorizontal,
} from 'lucide-react';
import { SECTOR_TAXONOMY_DEFAULT } from '../../../utils/sectorTaxonomy';
import { DEFAULT_DAILY_RANKING_WEIGHTS, type DailyRankingWeights } from '../../../utils/rankingWeights';
import { apiFetch } from '../../../utils/apiClient';
import { AiCostPanel } from '../AiCostPanel';
import type { AdminTabScope } from './scope';

const RECENCY_FIELDS: Array<{ key: keyof DailyRankingWeights['recency']; label: string }> = [
  { key: 'within6h', label: '6 小时内' },
  { key: 'within24h', label: '24 小时内' },
  { key: 'within72h', label: '3 天内' },
  { key: 'within7d', label: '7 天内' },
];

const MATERIALITY_FIELDS: Array<{ key: keyof DailyRankingWeights['materiality']; label: string }> = [
  { key: 'independentSources2', label: '≥2 独立来源' },
  { key: 'independentSources3', label: '≥3 独立来源追加' },
  { key: 'contradictionPerItem', label: '每条矛盾证据' },
  { key: 'contradictionCap', label: '矛盾证据上限' },
  { key: 'sevenElements', label: '已生成七要素' },
  { key: 'aiInterpretation', label: '含深度解读' },
  { key: 'personaMatch', label: '身份相关' },
  { key: 'highSignalTag', label: '高信号标签' },
  { key: 'stateChanged', label: '事件状态变化' },
];

export function TaxonomyTab({ s }: { s: AdminTabScope }) {
  const { handleSaveSettings, sectorKeywordsState, setSectorKeywordsState, showToast } = s;
  const [ranking, setRanking] = React.useState<DailyRankingWeights | null>(null);
  const [rankingUpdatedAt, setRankingUpdatedAt] = React.useState<string | null>(null);
  const [rankingBusy, setRankingBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    apiFetch('/api/admin/ranking-weights')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!alive || !data?.weights) return;
        setRanking(data.weights as DailyRankingWeights);
        setRankingUpdatedAt(data.updatedAt || null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const saveRanking = async () => {
    if (!ranking || rankingBusy) return;
    setRankingBusy(true);
    try {
      const response = await apiFetch('/api/admin/ranking-weights', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weights: ranking }),
      });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || 'save_failed');
      setRanking(data.weights as DailyRankingWeights);
      setRankingUpdatedAt(new Date().toISOString());
      showToast('success', '排序权重已保存，首页下次加载生效');
    } catch {
      showToast('error', '排序权重保存失败，请稍后重试');
    } finally {
      setRankingBusy(false);
    }
  };

  const resetRanking = async () => {
    if (rankingBusy) return;
    setRankingBusy(true);
    try {
      const response = await apiFetch('/api/admin/ranking-weights', { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok || !data?.ok) throw new Error(data?.error || 'reset_failed');
      setRanking(data.weights as DailyRankingWeights);
      setRankingUpdatedAt(null);
      showToast('success', '已恢复代码默认排序权重');
    } catch {
      showToast('error', '恢复默认权重失败，请稍后重试');
    } finally {
      setRankingBusy(false);
    }
  };

  const updateRecency = (key: keyof DailyRankingWeights['recency'], value: number) =>
    setRanking((prev) => (prev ? { ...prev, recency: { ...prev.recency, [key]: value } } : prev));
  const updateMateriality = (key: keyof DailyRankingWeights['materiality'], value: number) =>
    setRanking((prev) => (prev ? { ...prev, materiality: { ...prev.materiality, [key]: value } } : prev));
  const updateTop = (key: 'high' | 'watch', value: number) =>
    setRanking((prev) => (prev ? { ...prev, thresholds: { ...prev.thresholds, [key]: value } } : prev));

  // 纠偏反馈复核队列：只读收集结果并标记处理状态，不改写线上规则
  const [feedbackRows, setFeedbackRows] = React.useState<
    Array<{
      id: number;
      kind: string;
      targetId: string;
      fromValue?: string;
      toValue?: string;
      note?: string;
      status: string;
      processedAt?: string;
      createdAt: string;
    }>
  >([]);
  const [feedbackKind, setFeedbackKind] = React.useState('');
  const [feedbackStatus, setFeedbackStatus] = React.useState('');
  const [feedbackSinceDays, setFeedbackSinceDays] = React.useState(0);
  const [feedbackLoading, setFeedbackLoading] = React.useState(false);
  const [feedbackReloadKey, setFeedbackReloadKey] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    setFeedbackLoading(true);
    const params = new URLSearchParams();
    if (feedbackKind) params.set('kind', feedbackKind);
    if (feedbackStatus) params.set('status', feedbackStatus);
    if (feedbackSinceDays > 0) params.set('sinceDays', String(feedbackSinceDays));
    apiFetch(`/api/admin/user-feedback?${params.toString()}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!alive) return;
        setFeedbackRows(Array.isArray(data?.feedback) ? data.feedback : []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setFeedbackLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [feedbackKind, feedbackStatus, feedbackSinceDays, feedbackReloadKey]);

  const processFeedback = async (id: number, status: 'processed' | 'pending') => {
    try {
      const response = await apiFetch(`/api/admin/user-feedback/${id}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error('process_failed');
      setFeedbackReloadKey((value) => value + 1);
      showToast('success', status === 'processed' ? '已标记为已处理' : '已恢复为待处理');
    } catch {
      showToast('error', '更新反馈状态失败');
    }
  };
  return (
        <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
            <div>
              <h2 className="text-lg font-serif font-black text-stone-950">
                9大行业赛道关键词规则与覆盖分类字典
              </h2>
              <p className="text-xs text-stone-500 mt-0.5">
                产品配置的编辑种子：用于语料覆盖扫描、热度点名、赛道密度与分类打标。改词表不等于市场或事件已发生，也不是实时情报。
              </p>
            </div>

            <button
              onClick={() => {
                const def: Record<string, string> = {};
                for (const sec of SECTOR_TAXONOMY_DEFAULT) def[sec.id] = sec.keywords.join(', ');
                setSectorKeywordsState(def);
                showToast('success', '已重置为系统默认赛道词库');
              }}
              className="px-3 py-1.5 rounded-xl border border-stone-300 hover:bg-stone-100 text-stone-700 text-xs font-serif font-bold flex items-center space-x-1 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>重置默认词典</span>
            </button>
          </div>

          {/* Sector Visual Editor */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {SECTOR_TAXONOMY_DEFAULT.map((sec) => {
              return (
                <div key={sec.id} className="border border-stone-200 rounded-xl p-4 bg-stone-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-serif font-bold text-xs text-stone-900">
                      {sec.name} <span className="font-mono text-stone-400 font-normal">({sec.id})</span>
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={sectorKeywordsState[sec.id] || ''}
                    onChange={(e) =>
                      setSectorKeywordsState({
                        ...sectorKeywordsState,
                        [sec.id]: e.target.value,
                      })
                    }
                    placeholder="输入关键词，以逗号分隔"
                    className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:outline-hidden focus:border-stone-900 font-sans"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex justify-end pt-4 border-t border-stone-200">
            <button
              onClick={() => handleSaveSettings()}
              className="px-6 py-2.5 bg-stone-900 hover:bg-[#E3120B] text-white rounded-xl text-xs font-serif font-bold transition-all shadow-xs flex items-center space-x-2 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>保存全局赛道词典</span>
            </button>
          </div>

          {/* 首页每日重点排序权重：运行时配置，默认值仍以代码为准 */}
          <div className="border border-stone-200 rounded-xl p-4 sm:p-5 bg-stone-50/50 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-serif font-black text-stone-950">首页「每日重点」排序权重</h3>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  保存后首页下次加载生效；分数与界面「排序口径」说明读取同一份配置。
                  {rankingUpdatedAt ? ` 最近保存：${new Date(rankingUpdatedAt).toLocaleString()}` : ' 当前使用代码默认值。'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={resetRanking}
                  disabled={rankingBusy || !ranking}
                  className="px-3 py-1.5 rounded-xl border border-stone-300 hover:bg-stone-100 text-stone-700 text-xs font-serif font-bold flex items-center space-x-1 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3" />
                  <span>恢复默认</span>
                </button>
                <button
                  onClick={saveRanking}
                  disabled={rankingBusy || !ranking}
                  className="px-4 py-1.5 rounded-xl bg-stone-900 hover:bg-[#E3120B] text-white text-xs font-serif font-bold flex items-center space-x-1 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3" />
                  <span>{rankingBusy ? '保存中…' : '保存权重'}</span>
                </button>
              </div>
            </div>

            {!ranking ? (
              <p className="text-xs text-stone-400">正在读取当前权重…</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] font-serif font-bold text-stone-700 mb-1.5">新鲜度加分</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {RECENCY_FIELDS.map((field) => (
                      <label key={field.key} className="text-[11px] text-stone-600 space-y-1">
                        <span>{field.label}</span>
                        <input
                          type="number"
                          min={0}
                          value={ranking.recency[field.key]}
                          onChange={(e) => updateRecency(field.key, Number(e.target.value))}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:outline-hidden focus:border-stone-900 font-mono"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-serif font-bold text-stone-700 mb-1.5">实质信号加分</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {MATERIALITY_FIELDS.map((field) => (
                      <label key={field.key} className="text-[11px] text-stone-600 space-y-1">
                        <span>{field.label}</span>
                        <input
                          type="number"
                          min={0}
                          value={ranking.materiality[field.key]}
                          onChange={(e) => updateMateriality(field.key, Number(e.target.value))}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:outline-hidden focus:border-stone-900 font-mono"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-serif font-bold text-stone-700 mb-1.5">阈值与封顶</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {[
                      { label: '重要变化阈值', value: ranking.thresholds.high, onChange: (value: number) => updateTop('high', value) },
                      { label: '值得关注阈值', value: ranking.thresholds.watch, onChange: (value: number) => updateTop('watch', value) },
                      { label: '无实质信号封顶', value: ranking.noMaterialCap, onChange: (value: number) => setRanking((prev) => (prev ? { ...prev, noMaterialCap: value } : prev)) },
                      { label: '无实质新鲜度折算', value: ranking.noMaterialRecencyMultiplier, onChange: (value: number) => setRanking((prev) => (prev ? { ...prev, noMaterialRecencyMultiplier: value } : prev)) },
                      { label: '总分封顶', value: ranking.totalCap, onChange: (value: number) => setRanking((prev) => (prev ? { ...prev, totalCap: value } : prev)) },
                    ].map((field) => (
                      <label key={field.label} className="text-[11px] text-stone-600 space-y-1">
                        <span>{field.label}</span>
                        <input
                          type="number"
                          min={0}
                          step={field.label.includes('折算') ? 0.1 : 1}
                          value={field.value}
                          onChange={(e) => field.onChange(Number(e.target.value))}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:outline-hidden focus:border-stone-900 font-mono"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <p className="text-[10px] text-stone-400">
                  代码默认值：重要变化 ≥{DEFAULT_DAILY_RANKING_WEIGHTS.thresholds.high}、值得关注 ≥{DEFAULT_DAILY_RANKING_WEIGHTS.thresholds.watch}、总分封顶 {DEFAULT_DAILY_RANKING_WEIGHTS.totalCap}。非法或负数输入保存时会自动回落默认值。
                </p>
              </div>
            )}
          </div>
          {/* 纠偏反馈复核队列：只看、只标记，不改写线上规则 */}
          <div className="border border-stone-200 rounded-xl p-4 sm:p-5 bg-stone-50/50 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-serif font-black text-stone-950">纠偏反馈复核</h3>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  分类纠偏与监控词别名误匹配由用户提交；这里只做人工复核与标记，不会自动改变线上分类或匹配规则。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={feedbackKind}
                  onChange={(event) => setFeedbackKind(event.target.value)}
                  className="px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg font-mono"
                >
                  <option value="">全部类型</option>
                  <option value="category_correction">分类纠偏</option>
                  <option value="watch_alias">监控词别名</option>
                </select>
                <select
                  value={feedbackStatus}
                  onChange={(event) => setFeedbackStatus(event.target.value)}
                  className="px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg font-mono"
                >
                  <option value="">全部状态</option>
                  <option value="pending">待处理</option>
                  <option value="processed">已处理</option>
                </select>
                <select
                  value={feedbackSinceDays}
                  onChange={(event) => setFeedbackSinceDays(Number(event.target.value))}
                  className="px-2 py-1.5 text-xs bg-white border border-stone-300 rounded-lg font-mono"
                >
                  <option value={0}>全部时间</option>
                  <option value={7}>近 7 天</option>
                  <option value={30}>近 30 天</option>
                </select>
                <button
                  type="button"
                  onClick={() => setFeedbackReloadKey((value) => value + 1)}
                  disabled={feedbackLoading}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 hover:bg-stone-100 text-stone-700 text-xs font-serif font-bold flex items-center space-x-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3" />
                  <span>{feedbackLoading ? '读取中…' : '刷新'}</span>
                </button>
              </div>
            </div>

            {feedbackRows.length === 0 ? (
              <p className="text-xs text-stone-400">
                {feedbackLoading ? '正在读取反馈…' : '当前筛选条件下没有反馈记录。'}
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {feedbackRows.map((row) => (
                  <div key={row.id} className="rounded-lg border border-stone-200 bg-white p-2.5 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-stone-300 bg-stone-50 text-stone-700">
                        {row.kind === 'category_correction' ? '分类纠偏' : row.kind === 'watch_alias' ? '监控词别名' : row.kind}
                        {' · '}
                        {row.status === 'processed' ? '已处理' : '待处理'}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-stone-400 font-mono">{row.createdAt.replace('T', ' ').slice(0, 16)}</span>
                        <button
                          type="button"
                          onClick={() => void processFeedback(row.id, row.status === 'processed' ? 'pending' : 'processed')}
                          className="px-2 py-0.5 rounded border border-stone-400 text-[10px] font-serif font-bold text-stone-700 hover:bg-stone-100"
                        >
                          {row.status === 'processed' ? '恢复待处理' : '标记已处理'}
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-stone-700">
                      目标：{row.targetId}
                      {row.fromValue || row.toValue ? ` · ${row.fromValue || '未标'} → ${row.toValue || '未填'}` : ''}
                    </div>
                    {row.note && <div className="text-[11px] text-stone-600">说明：{row.note}</div>}
                    {row.processedAt && (
                      <div className="text-[10px] text-stone-400">
                        处理时间：{row.processedAt.replace('T', ' ').slice(0, 16)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
  );
}
