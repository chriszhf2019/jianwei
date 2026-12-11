import React, { useEffect, useMemo, useState } from 'react';
import { Check, Headphones, Radio, Sparkles, UserCheck, X } from 'lucide-react';
import { USER_PERSONAS } from '../../data/intelligenceData';
import type { RadarKeyword, UserPersona, UserPersonaId } from '../../types';

const DISMISS_KEY = 'jianwei:new-user-guide-v1';

export function readGuideDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeGuideDismissed(value: boolean): void {
  try {
    if (value) localStorage.setItem(DISMISS_KEY, '1');
    else localStorage.removeItem(DISMISS_KEY);
  } catch {
    /* ignore quota / private mode */
  }
}

interface NewUserGuideProps {
  selectedPersona: UserPersona;
  radarKeywords: RadarKeyword[];
  followedTags: string[];
  followedEventIds: string[];
  isGuest?: boolean;
  onSelectPersona: (id: UserPersonaId) => void;
  onAddRadar: (keyword: RadarKeyword) => void;
  onOpenAudioBriefing: () => void;
  /** 引导完成后继续看今日变化 */
  onFinished?: () => void;
  /** 关闭/跳过引导时通知父组件（父组件同步收起主路径提示） */
  onDismiss?: () => void;
}

/**
 * 新用户 / 空关注三步引导：选身份透镜 → 加 1–3 个关注词 → 听今日简报。
 * 不删任何功能；只是在首屏给出一条主路径。游客与已登录空关注用户都可用。
 */
export const NewUserGuide: React.FC<NewUserGuideProps> = ({
  selectedPersona,
  radarKeywords,
  followedTags,
  followedEventIds,
  isGuest = false,
  onSelectPersona,
  onAddRadar,
  onOpenAudioBriefing,
  onFinished,
  onDismiss,
}) => {
  const [personaTouched, setPersonaTouched] = useState(false);
  const [customKeyword, setCustomKeyword] = useState('');
  const [briefingTouched, setBriefingTouched] = useState(false);
  const [hidden, setHidden] = useState(false);

  const hasFocus =
    radarKeywords.length > 0 || followedTags.length > 0 || followedEventIds.length > 0;

  useEffect(() => {
    if (readGuideDismissed()) setHidden(true);
  }, []);

  const step1Done = personaTouched || Boolean(selectedPersona?.id);
  const step2Done = radarKeywords.length > 0 || followedTags.length > 0;
  const step3Done = briefingTouched;
  const allDone = step1Done && step2Done && step3Done;

  const suggestions = useMemo(() => {
    const fromPersona = selectedPersona?.focusKeywords?.slice(0, 4) ?? [];
    const extras = ['人工智能', '半导体', '新能源', '货币政策'];
    const merged = [...fromPersona, ...extras];
    const existing = new Set(radarKeywords.map((r) => r.keyword));
    return Array.from(new Set(merged)).filter((k) => !existing.has(k)).slice(0, 6);
  }, [selectedPersona, radarKeywords]);

  if (hidden) return null;

  const dismiss = (finish?: boolean) => {
    writeGuideDismissed(true);
    setHidden(true);
    onDismiss?.();
    if (finish) onFinished?.();
  };

  const addKeyword = (keyword: string) => {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    if (radarKeywords.some((r) => r.keyword === trimmed)) return;
    if (radarKeywords.length >= 3) return;
    onAddRadar({
      id: `rk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      keyword: trimmed,
      count: 0,
      countChange: '',
      sentimentTrend: '',
      marketAttention: '',
      level: 'orange',
      recentNewsTitle: '',
    });
    setCustomKeyword('');
  };

  return (
    <section
      aria-label="新用户三步引导"
      className="mb-5 overflow-hidden rounded-2xl border-2 border-stone-900 bg-[#FAF8F5] shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 bg-stone-950 px-4 py-3 text-stone-100 sm:px-5">
        <div className="min-w-0">
          <p className="font-serif text-base font-black tracking-tight sm:text-lg">
            三步开始用见微
          </p>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-stone-300 sm:text-xs">
            {isGuest
              ? '游客也能先走完主路径：选身份 → 加关注词 → 听今日简报。深度工具仍在「更多」里。'
              : hasFocus
                ? '你已经有关注对象；想重走一遍也可以，或直接关掉。'
                : '先别翻全部模块。按这三步建立「今天发生了什么」的阅读入口。'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => dismiss(false)}
          className="shrink-0 rounded-lg border border-stone-600 p-1.5 text-stone-300 hover:bg-stone-800 hover:text-white"
          aria-label="关闭引导"
          title="跳过引导，直接看今日变化"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <ol className="grid gap-0 divide-y divide-stone-200 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {/* Step 1 */}
        <li className="p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                step1Done ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'
              }`}
            >
              {step1Done ? <Check className="h-3.5 w-3.5" /> : '1'}
            </span>
            <div>
              <p className="font-serif text-sm font-black text-stone-950">选身份透镜</p>
              <p className="text-[11px] text-stone-500">决定「这件事和我有什么关系」</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {USER_PERSONAS.map((p) => {
              const active = selectedPersona.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectPersona(p.id);
                    setPersonaTouched(true);
                  }}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11.5px] transition-colors ${
                    active
                      ? 'border-stone-900 bg-stone-900 text-white'
                      : 'border-stone-300 bg-white text-stone-700 hover:border-stone-500'
                  }`}
                  title={p.tagline}
                >
                  <span className="inline-flex items-center gap-1 font-serif font-bold">
                    <UserCheck className="h-3 w-3 shrink-0 opacity-70" />
                    {p.name}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-stone-500">
            当前：<strong className="text-stone-800">{selectedPersona.name}</strong> · {selectedPersona.tagline}
          </p>
        </li>

        {/* Step 2 */}
        <li className="p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                step2Done ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'
              }`}
            >
              {step2Done ? <Check className="h-3.5 w-3.5" /> : '2'}
            </span>
            <div>
              <p className="font-serif text-sm font-black text-stone-950">加 1–3 个关注词</p>
              <p className="text-[11px] text-stone-500">告诉系统「我要持续盯谁」</p>
            </div>
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {radarKeywords.slice(0, 3).map((r) => (
              <span
                key={r.id}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800"
              >
                <Radio className="h-3 w-3" />
                {r.keyword}
              </span>
            ))}
          </div>
          {radarKeywords.length < 3 && (
            <>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((kw) => (
                  <button
                    key={kw}
                    type="button"
                    onClick={() => addKeyword(kw)}
                    className="rounded-full border border-dashed border-stone-400 bg-white px-2.5 py-1 text-[11px] text-stone-700 hover:border-[#E3120B] hover:text-[#E3120B]"
                  >
                    + {kw}
                  </button>
                ))}
              </div>
              <form
                className="mt-2 flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  addKeyword(customKeyword);
                }}
              >
                <input
                  value={customKeyword}
                  onChange={(e) => setCustomKeyword(e.target.value)}
                  placeholder="或输入自定义词"
                  maxLength={32}
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-stone-900"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-stone-800"
                >
                  添加
                </button>
              </form>
            </>
          )}
          {radarKeywords.length >= 3 && (
            <p className="text-[11px] text-emerald-700">已加满 3 个，足够开始盯盘。</p>
          )}
        </li>

        {/* Step 3 */}
        <li className="p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                step3Done ? 'bg-emerald-600 text-white' : 'bg-stone-900 text-white'
              }`}
            >
              {step3Done ? <Check className="h-3.5 w-3.5" /> : '3'}
            </span>
            <div>
              <p className="font-serif text-sm font-black text-stone-950">听今日简报</p>
              <p className="text-[11px] text-stone-500">用一条主路径读懂今天</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setBriefingTouched(true);
              onOpenAudioBriefing();
            }}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#E3120B] px-4 py-2.5 text-sm font-serif font-bold text-white shadow-sm transition hover:bg-red-700 active:scale-[0.98]"
          >
            <Headphones className="h-4 w-4" />
            打开晨间简报
          </button>
          <p className="mt-2 text-[11px] leading-snug text-stone-500">
            简报用浏览器朗读今日重点。听完后可点下方一条新闻做「读懂」。
          </p>
          {allDone && (
            <button
              type="button"
              onClick={() => dismiss(true)}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-stone-900 bg-white px-3 py-2 text-xs font-serif font-bold text-stone-900 hover:bg-stone-100"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#E3120B]" />
              完成，打开完整工作台
            </button>
          )}
        </li>
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 bg-stone-50 px-4 py-2.5 text-[11px] text-stone-500 sm:px-5">
        <span>深度阅读、结构分析、事件库、竞对工具仍在顶部/底部「更多」，不删只是收进次级入口。</span>
        <button
          type="button"
          onClick={() => dismiss(false)}
          className="font-bold text-stone-700 underline-offset-2 hover:underline"
        >
          跳过，直接看今日变化
        </button>
      </div>
    </section>
  );
};
