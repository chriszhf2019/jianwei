import React, { useMemo, useState } from 'react';
import { UserPersona, NewsArticle } from '../../types';
import { Bot, Send, Sparkles, UserCheck, Quote, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../utils/apiClient';
import { articleSortTime } from '../../utils/articleTime';
import { MethodBadge } from '../common/MethodBadge';

interface AIStrategicAdvisorProps {
  selectedPersona: UserPersona;
  contextArticles: NewsArticle[];
  onSelectArticleTitle?: (title: string) => void;
  onOpenArticleById?: (articleId: string) => void;
  onQuestionAsked?: (contextArticleCount: number, inputMode: 'preset' | 'custom', questionLength: number) => void;
  onResponseGenerated?: (hasAnswer: boolean, citationCount: number) => void;
  onEvidenceOpened?: (articleId: string) => void;
}

export const AIStrategicAdvisor: React.FC<AIStrategicAdvisorProps> = ({
  selectedPersona,
  contextArticles,
  onSelectArticleTitle,
  onOpenArticleById,
  onQuestionAsked,
  onResponseGenerated,
  onEvidenceOpened,
}) => {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [advisorResponse, setAdvisorResponse] = useState<{
    answer: string | null;
    /** 服务端标记：本次没有生成内容 */
    fallback?: boolean;
    error?: string;
    citations: string[];
  } | null>(null);

  // 极简行内富文本渲染：将 **加粗** 段落转换为 <strong>（避免直接输出字面星号）
  const renderRich = (text: string) =>
    text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
      i % 2 === 1 ? <strong key={i}>{part}</strong> : <span key={i}>{part}</span>
    );

  // 预设问优先取「今日新增实体」：新事件出现时问题更新，语料不变时问题稳定
  const hotTopics = useMemo(() => {
    const allCounts = new Map<string, number>();
    const todayCounts = new Map<string, number>();
    const bump = (map: Map<string, number>, raw: unknown) => {
      const word = String(raw || '').trim();
      if (word.length < 2 || word.length > 16) return;
      map.set(word, (map.get(word) || 0) + 1);
    };
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayStartMs = todayStart.getTime();
    for (const article of contextArticles.slice(0, 80)) {
      const words: string[] = [];
      for (const tag of article.tags || []) words.push(String(tag || ''));
      for (const entity of article.entityMentions || []) {
        words.push(String(typeof entity === 'string' ? entity : entity?.name || ''));
      }
      const isToday = articleSortTime(article) >= todayStartMs;
      for (const word of words) {
        bump(allCounts, word);
        if (isToday) bump(todayCounts, word);
      }
    }
    const fresh = [...todayCounts.entries()]
      .filter(([word, count]) => count >= 1 && (allCounts.get(word) || 0) >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([word]) => word);
    const rest = [...allCounts.entries()]
      .filter(([word, count]) => count >= 2 && !todayCounts.has(word))
      .sort((a, b) => b[1] - a[1])
      .map(([word]) => word);
    return [...fresh, ...rest].slice(0, 3);
  }, [contextArticles]);

  const presetQuestions = useMemo(() => {
    const [first, second, third] = hotTopics;
    const questions: string[] = [];
    if (first && second) {
      questions.push(`今天语料里「${first}」与「${second}」同时升温，它们是否处在同一条传导链上？`);
    }
    if (first) {
      questions.push(`围绕「${first}」的最新进展，哪些可核验指标最值得优先观察？`);
    }
    if (third) {
      questions.push(`「${third}」相关报道集中在少数信源，交叉印证还缺什么？`);
    }
    questions.push(`作为${selectedPersona.name}，今天哪一条情报最值得我立刻调整策略？`);
    return questions;
  }, [hotTopics, selectedPersona.name]);

  const handleAsk = async (qText: string, inputMode: 'preset' | 'custom' = 'custom') => {
    if (!qText.trim()) return;
    onQuestionAsked?.(contextArticles.length, inputMode, qText.trim().length);
    setLoading(true);
    setAdvisorResponse(null);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await apiFetch('/api/strategic-advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          question: qText,
          userPersona: selectedPersona.name,
          // 只传候选池 id，不再上传语料本体；服务端按相关性与时效选材 Top 3。
          articleIds: contextArticles.map((a) => a.id),
        }),
      });
      if (!res.ok) {
        throw new Error(`顾问接口返回异常状态：${res.status}`);
      }
      const data = await res.json();
      setAdvisorResponse({
        answer: data.answer || null,
        citations: data.citations || [],
        fallback: !!data.fallback,
      });
      onResponseGenerated?.(Boolean(data.answer) && !data.fallback, Array.isArray(data.citations) ? data.citations.length : 0);
    } catch (e) {
      console.error(e);
      const aborted = e instanceof DOMException && e.name === 'AbortError';
      setAdvisorResponse({
        answer: null,
        error: aborted ? '请求超过 20 秒，已取消；本次没有生成内容。' : '网络异常，未生成内容。',
        citations: [],
        fallback: false,
      });
      onResponseGenerated?.(false, 0);
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border-2 border-stone-800 rounded-xl p-6 shadow-xs font-sans space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-stone-200 pb-3">
        <div className="flex items-center space-x-2">
          <Bot className="w-5 h-5 text-[#E3120B]" />
          <div>
            <h3 className="text-base font-serif font-bold text-stone-950">
              基于当前窗口情报回答问题
            </h3>
            <p className="text-xs text-stone-500">
              只使用当前运行时语料检索并生成回答 · 供核对，不替代事实核查或投资建议
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-1.5 text-xs text-stone-700 bg-stone-100 px-3 py-1 rounded-lg border border-stone-300">
          <UserCheck className="w-3.5 h-3.5 text-[#E3120B]" />
          <span>当前透镜：<strong>{selectedPersona.name}</strong></span>
        </div>
      </div>

      {/* Preset Questions Chips */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-serif font-bold text-stone-600">
            可直接从当前语料提问：
          <span className="font-sans font-normal text-[10px] text-stone-400">
            {hotTopics.length > 0
              ? `由当前语料热词动态生成（${hotTopics.join('、')}）`
              : '当前语料暂无高频热词，仅保留身份问题'}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {presetQuestions.map((q, idx) => (
            <button
              key={idx}
              onClick={() => {
                setQuestion(q);
                handleAsk(q, 'preset');
              }}
              disabled={loading}
              className="text-left text-xs px-3 py-1.5 bg-[#FAF8F5] hover:bg-stone-200 text-stone-800 rounded-lg border border-stone-300 hover:border-stone-800 transition-all"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* Custom Question Input Box */}
      <div className="relative">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={`例如：基于今天的关税与算力情报，${selectedPersona.name}接下来 3 个月最大的风险点是什么？`}
          rows={2}
          className="w-full p-3.5 pr-24 bg-stone-50 border border-stone-300 rounded-xl text-sm text-stone-950 placeholder:text-stone-400 focus:outline-hidden focus:border-stone-900 resize-none font-sans"
        />
        <button
          onClick={() => handleAsk(question, 'custom')}
          disabled={loading || !question.trim()}
          className="absolute right-3 bottom-3 px-4 py-2 bg-stone-900 hover:bg-[#E3120B] disabled:opacity-40 text-white text-xs font-serif font-bold rounded-lg transition-all flex items-center space-x-1.5 shadow-xs"
        >
          {loading ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>{loading ? '生成中' : '提问'}</span>
        </button>
      </div>

      {/* Response Box */}
      {advisorResponse && (
        <div className="bg-[#FAF8F5] border-2 border-stone-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-serif font-bold text-[#E3120B]">
            <Sparkles className="w-4 h-4" />
            <span>基于输入语料的 AI 回答</span>
            <MethodBadge methodId="model_interpretation" compact />
          </div>

          <div className="text-sm font-serif text-stone-900 leading-relaxed whitespace-pre-line bg-white p-4 rounded-lg border border-stone-300">
            {advisorResponse.fallback && (
              <p className="mb-2 text-[11px] font-bold text-amber-700">
                未配置可用模型，本次没有生成顾问结论。
              </p>
            )}
            {advisorResponse.answer ? (
              renderRich(advisorResponse.answer)
            ) : (
              <p className="text-stone-500">
                {advisorResponse.error || '本次未生成内容。'}
              </p>
            )}
          </div>

          {/* Citations */}
          {advisorResponse.citations && advisorResponse.citations.length > 0 && (
            <div className="pt-2 border-t border-stone-200 text-xs text-stone-600">
              <div className="font-serif font-bold text-stone-900 mb-1 flex items-center space-x-1">
                <Quote className="w-3 h-3 text-stone-500" />
                <span>回答引用的输入报道（标题定位，未逐条核验）：</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {advisorResponse.citations.map((citation, index) => {
                  const article = contextArticles.find((item) => item.title === citation);
                  return article ? (
                    <button
                      key={`${citation}-${index}`}
                      type="button"
                      onClick={() => {
                        onEvidenceOpened?.(article.id);
                        if (onOpenArticleById) onOpenArticleById(article.id);
                        else onSelectArticleTitle?.(article.title);
                      }}
                      className="inline-flex max-w-full items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1 text-left text-[10px] font-serif font-bold text-stone-700 hover:border-stone-700"
                    >
                      <Quote className="h-3 w-3 shrink-0" />
                      <span className="truncate">{citation}</span>
                    </button>
                  ) : (
                    <span key={`${citation}-${index}`} className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[10px] text-stone-600">
                      {citation}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
