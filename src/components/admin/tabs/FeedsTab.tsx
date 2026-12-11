import React, { useState } from 'react';
import {
  ShieldCheck, Key, Users, Rss, FileText, RefreshCw, Plus, Trash2, Lock, Eye, EyeOff,
  CheckCircle2, AlertCircle, Sparkles, Server, Activity, UserPlus, Edit2, Database,
  HardDrive, Zap, Cpu, RotateCcw, Sliders, Radio, Download, Search, Check, X,
  ExternalLink, Clock, BarChart3, Calendar, LogIn, BookOpen, Crosshair, Lightbulb,
  TrendingUp, Filter, ChevronLeft, ChevronRight, UserCheck, Layers, HelpCircle, Globe,
  SlidersHorizontal,
} from 'lucide-react';
import { SECTOR_TAXONOMY_DEFAULT } from '../../../utils/sectorTaxonomy';
import { SOURCE_CATALOG } from '../../../data/sourceCatalog';
import { relationTagDefinition } from '../../../utils/newsRelations';
import { AiCostPanel } from '../AiCostPanel';
import { FeedHealthPanel } from '../FeedHealthPanel';
import type { AdminTabScope } from './scope';

export function FeedsTab({ s }: { s: AdminTabScope }) {
  const { feedList, handleAddFeed, handleRemoveFeed, handleRemoveMultipleFeeds, handleTogglePresetFeed, handleTriggerIngest, ingesting, newFeedUrl, renderCorpusHealthModule, setNewFeedUrl, showToast } = s;
  const [showAllSources, setShowAllSources] = useState(false);
  const visibleSources = SOURCE_CATALOG.filter(
    (source) => showAllSources || source.defaultEnabled || feedList.includes(source.url)
  );
  return (
        <div className="space-y-6">
          {/* main 上新增的信源健康面板：并入 Feeds 标签，避免丢失 */}
          <FeedHealthPanel
            feedList={feedList}
            onRemoveFeed={handleRemoveFeed}
            onRemoveMultipleFeeds={handleRemoveMultipleFeeds}
            onShowToast={showToast}
          />

          {/* 语料健康度模块 */}
          {renderCorpusHealthModule()}

          <div className="bg-white border-2 border-stone-800 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200 pb-4">
            <div>
              <h2 className="text-lg font-serif font-black text-stone-950">
                全局外部信源管道与实时调度中枢
              </h2>
              <p className="text-xs text-stone-500 mt-0.5">
                支持一键订阅主流权威通讯社 RSS 源、管理自定义数据源，并执行定时爬取与全量语料摄取。
              </p>
            </div>

            <button
              onClick={handleTriggerIngest}
              disabled={ingesting || feedList.length === 0}
              className="px-4 py-2 bg-stone-900 hover:bg-[#E3120B] text-white rounded-xl text-xs font-serif font-bold flex items-center space-x-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ingesting ? 'animate-spin' : ''}`} />
              <span>{ingesting ? '正在执行全局摄取…' : '立即触发手动摄取'}</span>
            </button>
          </div>

          {/* Preset Authoritative Sources */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-serif font-bold text-stone-900 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-blue-600" />
                <span>精选权威信源 · 官方 / 主研究 / 专业媒体</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAllSources((value) => !value)}
                className="text-[11px] font-serif font-bold text-stone-600 hover:text-stone-950 underline underline-offset-2"
              >
                {showAllSources ? '仅看推荐源' : `查看全部信源 (${SOURCE_CATALOG.length})`}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleSources.map((source) => {
                const isSubscribed = feedList.includes(source.url);
                return (
                  <div
                    key={source.id}
                    onClick={() => handleTogglePresetFeed(source.url)}
                    className={`p-3.5 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                      isSubscribed
                        ? 'border-emerald-600 bg-emerald-50/50 shadow-2xs'
                        : 'border-stone-200 hover:border-stone-400 bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-serif font-bold text-xs text-stone-900">{source.name}</span>
                        <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded font-bold ${isSubscribed ? 'bg-emerald-600 text-white' : 'bg-stone-100 text-stone-600'}`}>
                          {isSubscribed ? '✓ 已订阅' : '+ 未启用'}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-900 text-white">
                          {source.domain}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-stone-300 bg-white text-stone-700">
                          {source.authorityLabel}
                        </span>
                        {source.defaultEnabled && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                            推荐
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-500 mt-1.5 leading-relaxed">{source.description}</p>
                      {source.relationTags.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {source.relationTags.map((tag) => (
                            <span key={tag} className="text-[10px] px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                              {relationTagDefinition(tag).label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-stone-400 mt-2 truncate">{source.url}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Custom Feed Input */}
          <div className="space-y-2 pt-3 border-t border-stone-100">
            <h3 className="text-xs font-serif font-bold text-stone-900">
              添加自定义 RSS / Atom 数据源地址
            </h3>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="输入公网 RSS 订阅地址 (例如: https://news.mit.edu/rss/feed)"
                value={newFeedUrl}
                onChange={(e) => setNewFeedUrl(e.target.value)}
                className="flex-1 px-3.5 py-2 text-xs bg-stone-50 border border-stone-300 rounded-xl focus:outline-hidden focus:border-stone-900 font-mono"
              />
              <button
                onClick={handleAddFeed}
                className="px-4 py-2 bg-stone-900 hover:bg-[#E3120B] text-white rounded-xl text-xs font-serif font-bold flex items-center space-x-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>添加信源</span>
              </button>
            </div>
          </div>

          {/* Active Feeds List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-serif font-bold text-stone-800">
                当前活跃的数据源管道列表 ({feedList.length})
              </h3>
            </div>
            {feedList.length === 0 ? (
              <div className="p-8 border-2 border-dashed border-stone-300 rounded-xl text-center text-xs text-stone-500">
                暂未配置外部 RSS 信源，系统将仅使用运行时内置预置情报语料。
              </div>
            ) : (
              <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                {feedList.map((url: string, idx: number) => (
                  <div key={idx} className="p-3 flex items-center justify-between text-xs hover:bg-stone-50">
                    <span className="font-mono text-stone-800 truncate pr-4">{url}</span>
                    <button
                      onClick={() => handleRemoveFeed(url)}
                      className="text-stone-400 hover:text-rose-600 p-1 cursor-pointer shrink-0"
                      title="移除该信源"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
  );
}
