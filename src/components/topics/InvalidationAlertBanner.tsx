import React, { useState } from 'react';
import { EnhancedTopicDossier } from './TopicsView';
import {
  ShieldAlert,
  AlertTriangle,
  ChevronRight,
  ChevronDown,
  X,
  ArrowRight,
  Target,
} from 'lucide-react';

interface InvalidationAlertBannerProps {
  topics: EnhancedTopicDossier[];
  onSelectTopic: (topicId: string) => void;
}

export const InvalidationAlertBanner: React.FC<InvalidationAlertBannerProps> = ({ topics, onSelectTopic }) => {
  const [dismissed, setDismissed] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [selectedAlertTopic, setSelectedAlertTopic] = useState<EnhancedTopicDossier | null>(null);

  // 近 7 日语料阶段为发酵/升温的专题：仅作诚实提醒，不是监测报警
  const alertTopics = React.useMemo(() => {
    return topics.filter((t) => t.stage === 'debate' || t.stage === 'breakout').slice(0, 2);
  }, [topics]);

  if (dismissed || alertTopics.length === 0) return null;

  const topAlert = alertTopics[0];

  return (
    <>
      {!expanded ? (
        <div className="flex flex-wrap items-center gap-2 font-sans">
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-amber-200 bg-amber-50 text-amber-950 text-[11px] font-serif font-bold hover:bg-amber-100 cursor-pointer"
            title="点开查看语料阶段诚实说明"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>语料阶段提醒 · 点开说明</span>
            <ChevronDown className="w-3.5 h-3.5 text-amber-700" />
          </button>
          <span className="text-[10px] font-mono text-stone-500">不是实时监测</span>
          <span className="text-[10px] font-mono text-stone-400 line-clamp-1 max-w-[18rem]">
            {topAlert.title}
          </span>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="p-1 text-stone-400 hover:text-stone-700 rounded-lg hover:bg-stone-100 cursor-pointer"
            title="关闭此提醒"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <div className="bg-stone-100 text-stone-900 border border-stone-300 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-sans animate-in slide-in-from-top-2 duration-300">
          <div className="flex items-start sm:items-center space-x-3">
            <div className="w-8 h-8 rounded-xl bg-stone-200 text-stone-700 flex items-center justify-center shrink-0 border border-stone-300">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-amber-800 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200">
                  语料阶段 · 诚实提醒
                </span>
                <span className="text-[10px] font-mono text-stone-500">不是实时监测</span>
              </div>
              <p className="text-xs sm:text-sm font-serif font-bold text-stone-900 mt-0.5">
                专题【{topAlert.title}】的阶段由近 7 日语料信号派生（匹配篇数 / 独立信源 / 矛盾词），不是编辑写死；本条不代表已检测现实博弈，也不代表证伪条件已被触及。
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0 self-end sm:self-center">
            <button
              onClick={() => setSelectedAlertTopic(topAlert)}
              className="px-3 py-1.5 bg-white hover:bg-stone-50 text-stone-800 text-xs font-serif font-bold rounded-lg transition-all shadow-xs border border-stone-300 flex items-center space-x-1 cursor-pointer"
            >
              <span>查看证伪条件</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setExpanded(false)}
              className="px-2.5 py-1.5 text-stone-500 hover:text-stone-800 text-[11px] font-serif font-bold rounded-lg hover:bg-stone-200 cursor-pointer"
              title="收起说明"
            >
              收起
            </button>
            <button
              onClick={() => setDismissed(true)}
              className="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg hover:bg-stone-200 transition-colors cursor-pointer"
              title="关闭此提醒"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 证伪条件抽屉：展示编辑种子红线，非正式触发警报 */}
      {selectedAlertTopic && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-stone-900 border border-stone-600 rounded-2xl w-full max-w-xl text-stone-100 shadow-2xl p-6 space-y-5 font-sans">
            <div className="flex items-center justify-between border-b border-stone-800 pb-3">
              <div className="flex items-center space-x-2 text-amber-300 text-xs font-serif font-bold">
                <AlertTriangle className="w-4 h-4" />
                <span>编辑种子 · 证伪条件与盯防指标 · 专题【{selectedAlertTopic.title}】</span>
              </div>
              <button
                onClick={() => setSelectedAlertTopic(null)}
                className="p-1 rounded-lg text-stone-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 bg-stone-950 border border-stone-700 rounded-xl space-y-1">
                <strong className="text-amber-300 font-serif">预设证伪条件（编辑种子）：</strong>
                <p className="text-stone-300 leading-relaxed">
                  {selectedAlertTopic.invalidationTrigger}
                </p>
              </div>

              <div className="p-3.5 bg-stone-950 border border-stone-800 rounded-xl space-y-2">
                <strong className="text-stone-200 font-serif flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" />
                  <span>编辑预设的前瞻盯防指标：</span>
                </strong>
                <ul className="space-y-1 text-stone-300">
                  {selectedAlertTopic.keyWatchpoints.map((wp, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="text-amber-500">•</span>
                      <span>{wp}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-stone-800 gap-3">
              <span className="text-[11px] text-stone-400 leading-relaxed">
                证伪条件与盯防指标来自产品配置的编辑种子；阶段由近 7 日语料信号派生。均不是实时情报，也不是已经触发的警报。
              </span>
              <button
                onClick={() => {
                  onSelectTopic(selectedAlertTopic.id);
                  setSelectedAlertTopic(null);
                }}
                className="px-4 py-2 bg-stone-100 hover:bg-white text-stone-900 font-serif font-bold rounded-xl text-xs flex items-center space-x-1 cursor-pointer shrink-0"
              >
                <span>打开专题深潜</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
