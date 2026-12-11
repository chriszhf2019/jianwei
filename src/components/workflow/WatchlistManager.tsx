import React, { useMemo, useState } from 'react';
import { Archive, ChevronRight, Info, Plus, Radio, Save, Tag, Target, X } from 'lucide-react';
import type { AlertLevel, NewsArticle, WatchlistItem, WatchlistKind } from '../../types';
import { buildEventBundles, relatedEventsForWatchlist } from '../../utils/decisionWorkflow';

interface WatchlistManagerProps {
  items: WatchlistItem[];
  articles: NewsArticle[];
  onAdd: (
    draft: Omit<WatchlistItem, 'id' | 'ownerUserId' | 'createdAt' | 'updatedAt'>
  ) => WatchlistItem;
  onUpdate: (id: string, updates: Partial<WatchlistItem>) => void;
  onArchive: (id: string) => void;
  onOpenChanges: () => void;
  onOpenQuickAdd?: () => void;
}

const KIND_LABELS: Record<WatchlistKind, string> = {
  company: '公司',
  theme: '主题',
  region: '地区',
  policy: '政策',
  thesis: '投资假设',
};

const ALERT_LABELS: Record<AlertLevel, string> = {
  instant: '优先处理',
  daily: '持续跟踪',
  in_app_only: '仅记录',
};

const EMPTY_DRAFT = {
  kind: 'company' as WatchlistKind,
  title: '',
  aliases: '',
  thesis: '',
  keyAssumptions: '',
  invalidationSignals: '',
  alertLevel: 'daily' as AlertLevel,
};

function splitLines(value: string): string[] {
  return value
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export const WatchlistManager: React.FC<WatchlistManagerProps> = ({
  items,
  articles,
  onAdd,
  onUpdate,
  onArchive,
  onOpenChanges,
  onOpenQuickAdd,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState(EMPTY_DRAFT);

  const activeItems = useMemo(() => items.filter((item) => item.status === 'active'), [items]);
  const bundles = useMemo(() => buildEventBundles(articles), [articles]);
  const eventCounts = useMemo(
    () =>
      new Map(
        activeItems.map((item) => [item.id, relatedEventsForWatchlist(item, bundles).length] as const)
      ),
    [activeItems, bundles]
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) return;
    onAdd({
      kind: draft.kind,
      title,
      aliases: splitLines(draft.aliases),
      thesis: draft.thesis.trim(),
      keyAssumptions: splitLines(draft.keyAssumptions),
      invalidationSignals: splitLines(draft.invalidationSignals),
      alertLevel: draft.alertLevel,
      status: 'active',
      relatedEntityIds: [],
      relatedArticleIds: [],
    });
    setDraft(EMPTY_DRAFT);
    setShowForm(false);
  };

  return (
    <section className="border-2 border-stone-800 rounded-xl bg-white p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-stone-200 pb-3">
        <div className="flex items-start gap-2.5">
          <Target className="w-5 h-5 text-[#E3120B] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-base font-serif font-bold text-stone-950">关注对象 ({activeItems.length})</h3>
            <p className="text-xs text-stone-500 mt-0.5">
              跟踪公司、主题、政策或投资假设；快捷关注词会同步生成关注对象。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onOpenChanges}
            className="px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-serif font-bold text-stone-800 flex items-center gap-1.5"
          >
            <ChevronRight className="w-3.5 h-3.5" />
            查看变化
          </button>
          <button
            type="button"
            onClick={onOpenQuickAdd}
            disabled={!onOpenQuickAdd}
            className="px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 disabled:hidden text-xs font-serif font-bold text-stone-800 flex items-center gap-1.5"
          >
            <Radio className="w-3.5 h-3.5 text-emerald-700" />
            快捷关注词
          </button>
          <button
            type="button"
            onClick={() => setShowForm((value) => !value)}
            className="px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-[#E3120B] text-white text-xs font-serif font-bold flex items-center gap-1.5"
          >
            {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showForm ? '取消' : '新建关注'}
          </button>
        </div>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-3">
          <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] leading-relaxed text-sky-900">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>处理优先级只决定个人列表中的整理顺序，不会自动发送即时通知或每日摘要。到期微信提醒请在「预测」或「决策与复盘」中开启。</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-serif font-bold text-stone-700">对象类型</span>
              <select
                value={draft.kind}
                onChange={(event) => setDraft((current) => ({ ...current, kind: event.target.value as WatchlistKind }))}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                {Object.entries(KIND_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-serif font-bold text-stone-700">名称</span>
              <input
                value={draft.title}
                onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
                placeholder="例如：宁德时代 / 欧洲电动车需求"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-serif font-bold text-stone-700">别名或关键词</span>
            <input
              value={draft.aliases}
              onChange={(event) => setDraft((current) => ({ ...current, aliases: event.target.value }))}
              placeholder="CATL, 300750, 宁德"
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-serif font-bold text-stone-700">关注理由</span>
            <textarea
              value={draft.thesis}
              onChange={(event) => setDraft((current) => ({ ...current, thesis: event.target.value }))}
              rows={2}
              placeholder="为什么值得持续跟踪？这会帮助你判断变化是否真正重要。"
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs resize-y"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] font-serif font-bold text-stone-700">关键假设</span>
              <textarea
                value={draft.keyAssumptions}
                onChange={(event) => setDraft((current) => ({ ...current, keyAssumptions: event.target.value }))}
                rows={3}
                placeholder="每行一个，例如：欧洲工厂按期爬坡"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs resize-y"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-serif font-bold text-stone-700">失效条件</span>
              <textarea
                value={draft.invalidationSignals}
                onChange={(event) => setDraft((current) => ({ ...current, invalidationSignals: event.target.value }))}
                rows={3}
                placeholder="每行一个，例如：欧洲基地再次延期"
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs resize-y"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
            <label className="space-y-1 sm:w-56">
              <span className="text-[11px] font-serif font-bold text-stone-700">处理优先级</span>
              <select
                value={draft.alertLevel}
                onChange={(event) => setDraft((current) => ({ ...current, alertLevel: event.target.value as AlertLevel }))}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="instant">优先 · 放在前面</option>
                <option value="daily">常规 · 持续跟踪</option>
                <option value="in_app_only">仅记录 · 不催办</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={!draft.title.trim()}
              className="px-4 py-2 rounded-lg bg-[#E3120B] hover:bg-red-700 disabled:opacity-40 text-white text-xs font-serif font-bold flex items-center justify-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" />
              保存关注对象
            </button>
          </div>
        </form>
      )}

      {activeItems.length === 0 ? (
        <div className="py-8 text-center text-xs text-stone-400">
          暂未创建关注对象。先添加一家公司或一个投资假设，「看变化」才有稳定的判断上下文。
        </div>
      ) : (
        <div className="divide-y divide-stone-200">
          {activeItems.map((item) => (
            <div key={item.id} className="py-3.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-stone-900 px-1.5 py-0.5 text-[10px] font-mono text-white">
                    {KIND_LABELS[item.kind]}
                  </span>
                  <span className="font-serif font-bold text-sm text-stone-950">{item.title}</span>
                  <span className="text-[10px] font-mono rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">
                    {eventCounts.get(item.id) || 0} 个事件
                  </span>
                </div>
                <p className="mt-1 text-xs text-stone-600 line-clamp-2">
                  {item.thesis || '尚未填写关注理由。建议补充当前判断，方便后续比较变化。'}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-stone-400">
                  <span className="flex items-center gap-1"><Tag className="w-3 h-3" />{item.aliases.join('、') || '无别名'}</span>
                  <span className="flex items-center gap-1"><Tag className="w-3 h-3" />{ALERT_LABELS[item.alertLevel]}</span>
                  {item.invalidationSignals.length > 0 && <span>{item.invalidationSignals.length} 个失效条件</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <select
                  value={item.alertLevel}
                  onChange={(event) => onUpdate(item.id, { alertLevel: event.target.value as AlertLevel })}
                  className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-[11px]"
                  title="处理优先级（仅作个人整理标记，不触发通知）"
                >
                  <option value="instant">优先</option>
                  <option value="daily">跟踪</option>
                  <option value="in_app_only">记录</option>
                </select>
                <button
                  type="button"
                  onClick={() => onArchive(item.id)}
                  className="p-1.5 rounded-lg text-stone-400 hover:text-amber-700 hover:bg-amber-50"
                  title="归档关注对象"
                >
                  <Archive className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
