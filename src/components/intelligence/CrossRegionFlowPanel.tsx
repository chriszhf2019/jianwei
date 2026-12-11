import React, { useEffect, useState } from 'react';
import { NewsArticle } from '../../types';
import { apiFetch } from '../../utils/apiClient';
import { Globe2, Loader2, Sparkles, FileText, ArrowRight, AlertTriangle, RefreshCw } from 'lucide-react';

interface CrossRegionFlowPanelProps {
  articles: NewsArticle[];
  onOpenArticleById?: (articleId: string) => void;
  onSelectRegionFilter?: (region: string) => void;
}

interface SupplyChainRoute {
  name: string;
  industry: string;
  chainSummary: string;
  entities: string[];
  evidenceArticleIds: string[];
}

interface EvidenceArticle {
  id: string;
  title: string;
  source: string;
}

type FlowStatus = 'loading' | 'ok' | 'empty' | 'no_key' | 'error';

interface FlowsResponse {
  ok?: boolean;
  reason?: string;
  routes?: SupplyChainRoute[];
  articles?: EvidenceArticle[];
  poolSize?: number;
  generatedAt?: string;
}

export const CrossRegionFlowPanel: React.FC<CrossRegionFlowPanelProps> = ({
  onOpenArticleById,
}) => {
  const [status, setStatus] = useState<FlowStatus>('loading');
  const [routes, setRoutes] = useState<SupplyChainRoute[]>([]);
  const [poolArticles, setPoolArticles] = useState<EvidenceArticle[]>([]);
  const [poolSize, setPoolSize] = useState(0);
  const [generatedAt, setGeneratedAt] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setStatus('loading');
      try {
        const res = await apiFetch('/api/region/flows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const data = (await res.json()) as FlowsResponse;
        if (cancelled) return;
        if (data?.ok === false && data?.reason === 'no_api_key') {
          setStatus('no_key');
          return;
        }
        if (data?.ok) {
          const list = Array.isArray(data.routes) ? data.routes : [];
          setRoutes(list);
          setPoolArticles(Array.isArray(data.articles) ? data.articles : []);
          setPoolSize(Number(data.poolSize) || 0);
          setGeneratedAt(String(data.generatedAt || ''));
          setStatus(list.length > 0 ? 'ok' : 'empty');
        } else {
          setStatus('error');
        }
      } catch {
        if (!cancelled) setStatus('error');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const articleById = new Map(poolArticles.map((a) => [a.id, a]));
  const generatedLabel = (() => {
    if (!generatedAt) return '';
    const t = Date.parse(generatedAt);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  })();

  return (
    <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-7 shadow-xs space-y-6 font-sans">
      {/* 头部标题与定位 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="flex items-center space-x-2.5">
          <div className="w-8 h-8 rounded-xl bg-purple-900 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Globe2 className="w-4 h-4 text-purple-300" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-serif font-black text-stone-950 flex items-center gap-2">
              <span>跨区域产业链流动与地缘关税阻尼图</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-bold border border-purple-300">
                Spatial Supply Chain Flow
              </span>
            </h3>
            <p className="text-xs text-stone-500 mt-0.5">
              由 AI 从当前语料归纳候选供应链航线，每条航线附证据文章，可点开原文核验
            </p>
          </div>
        </div>

        {status === 'ok' && routes.length > 0 && (
          <span className="text-xs font-mono text-stone-500">
            AI 归纳候选航线 {routes.length} 条 · 语料样本 {poolSize} 篇{generatedLabel ? ` · ${generatedLabel}` : ''}
          </span>
        )}
      </div>

      {/* 加载中 */}
      {status === 'loading' && (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-stone-500">
          <Loader2 className="w-4 h-4 animate-spin text-purple-700" />
          <span>正在从当前语料归纳供应链航线…</span>
        </div>
      )}

      {/* 未配置 AI Key */}
      {status === 'no_key' && (
        <div className="flex flex-col items-center gap-2 py-12 text-sm text-stone-500">
          <Sparkles className="w-5 h-5 text-stone-300" />
          <span>未配置 AI Key，无法从语料归纳航线。可在右上角设置中配置后重试。</span>
        </div>
      )}

      {/* 语料不足 / AI 未能归纳出航线 */}
      {status === 'empty' && (
        <div className="flex flex-col items-center gap-2 py-12 text-sm text-stone-500">
          <AlertTriangle className="w-5 h-5 text-stone-300" />
          <span>当前语料中供应链相关条目不足（{poolSize} 篇），无法归纳。</span>
        </div>
      )}

      {/* 请求失败 */}
      {status === 'error' && (
        <div className="flex flex-col items-center gap-2 py-12 text-sm text-stone-500">
          <AlertTriangle className="w-5 h-5 text-stone-300" />
          <span>航线归纳请求失败，请稍后重试。</span>
          <button
            onClick={() => setReloadTick((t) => t + 1)}
            className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-serif font-bold bg-stone-900 text-white hover:bg-stone-700 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>重试</span>
          </button>
        </div>
      )}

      {/* AI 归纳的候选航线卡片 */}
      {status === 'ok' && routes.length > 0 && (
        <div className="space-y-4">
          {routes.map((route, index) => {
            const evidence = route.evidenceArticleIds
              .map((id) => articleById.get(id))
              .filter((a): a is EvidenceArticle => Boolean(a));
            return (
              <div key={`${route.name}-${index}`} className="bg-[#FAF8F5] border-2 border-stone-900 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 border-b border-stone-200 pb-3">
                  <div className="space-y-1.5">
                    {route.industry && (
                      <span className="inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-white text-stone-700 border border-stone-300">
                        {route.industry}
                      </span>
                    )}
                    <h4 className="font-serif font-black text-sm sm:text-base text-stone-950">
                      候选航线 {String(index + 1).padStart(2, '0')} · {route.name}
                    </h4>
                  </div>
                  <span className="text-[10px] font-mono text-stone-500 shrink-0">
                    AI 归纳 · 证据 {evidence.length} 篇
                  </span>
                </div>

                <p className="text-xs text-stone-700 leading-relaxed">
                  {route.chainSummary}
                </p>

                {route.entities.length > 0 && (
                  <div className="p-3.5 bg-white rounded-xl border border-stone-200 space-y-2">
                    <strong className="text-stone-900 font-serif text-xs flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-sky-600" />
                      <span>涉事实体（来自证据文章）：</span>
                    </strong>
                    <div className="flex flex-wrap gap-2">
                      {route.entities.map((ent) => (
                        <span
                          key={ent}
                          className="px-2.5 py-1 bg-stone-100 text-stone-800 font-serif font-bold text-xs rounded-lg border border-stone-300"
                        >
                          {ent}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-3.5 bg-white rounded-xl border border-stone-200 space-y-2">
                  <strong className="text-stone-900 font-serif text-xs flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-purple-700" />
                    <span>证据文章（点击穿透原文）：</span>
                  </strong>
                  <div className="flex flex-wrap gap-2">
                    {evidence.map((a) => (
                      <button
                        key={a.id}
                        onClick={() => onOpenArticleById && onOpenArticleById(a.id)}
                        title={`${a.title}${a.source ? ` (${a.source})` : ''}`}
                        className="inline-flex items-center gap-1 max-w-full px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 rounded-lg text-[11px] font-serif font-bold transition-colors cursor-pointer"
                      >
                        <span className="truncate">《{a.title}》</span>
                        <ArrowRight className="w-3 h-3 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
