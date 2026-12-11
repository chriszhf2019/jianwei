import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  Globe,
  Layers,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../../utils/apiClient';
import type {
  SourceConcentration,
  SourceCoverage,
  SourceRegistryRow,
} from '../../../utils/sourceRegistry';
import { cadenceLabel, cadenceStatus, sourceHealth } from '../../../utils/sourceRegistry';

interface SourcesResponse {
  ok: boolean;
  persisted: boolean;
  seeded?: { inserted: number; total: number; enabledUpdated: number; skipped: boolean };
  sources: SourceRegistryRow[];
}

interface CoverageDailyRow {
  day: string;
  registered: number;
  enabled: number;
  checked: number;
  ok: number;
  stale: number;
  failing: number;
  neverChecked: number;
  corpusSources: number;
  articlesTotal: number;
  top1Share: number;
  hhi: number;
}

interface CoverageResponse {
  ok: boolean;
  coverage: SourceCoverage;
  concentration?: SourceConcentration;
  history?: CoverageDailyRow[];
  gaps: string[];
  generatedAt: string;
}

const HEALTH_META: Record<string, { label: string; tone: string }> = {
  ok: { label: '正常', tone: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  stale: { label: '长期未成功', tone: 'text-amber-700 bg-amber-50 border-amber-200' },
  failing: { label: '采集失败', tone: 'text-red-700 bg-red-50 border-red-200' },
  never_checked: { label: '未检查', tone: 'text-stone-600 bg-stone-100 border-stone-200' },
};

function StatCard({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="border border-stone-200 bg-white px-4 py-3">
      <div className="text-[10px] font-mono uppercase tracking-wider text-stone-500">{label}</div>
      <div className="mt-1 font-serif text-2xl font-bold text-stone-950">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-stone-500">{hint}</div>}
    </div>
  );
}

function BucketTable({ title, rows }: { title: string; rows: Array<{ key: string; count: number }> }) {
  return (
    <div className="border border-stone-200 bg-white">
      <div className="border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">{title}</div>
      <div className="max-h-56 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="px-3 py-4 text-xs text-stone-500">暂无来源</div>
        ) : (
          <table className="w-full text-[11px]">
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-stone-50 last:border-0">
                  <td className="px-3 py-1.5 text-stone-700">{row.key}</td>
                  <td className="px-3 py-1.5 text-right font-mono text-stone-900">{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function SourcesTab() {
  const [sources, setSources] = useState<SourceRegistryRow[]>([]);
  const [coverage, setCoverage] = useState<SourceCoverage | null>(null);
  const [concentration, setConcentration] = useState<SourceConcentration | null>(null);
  const [history, setHistory] = useState<CoverageDailyRow[]>([]);
  const [gaps, setGaps] = useState<string[]>([]);
  const [generatedAt, setGeneratedAt] = useState('');
  const [persisted, setPersisted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [listRes, coverageRes] = await Promise.all([
        apiFetch('/api/admin/sources'),
        apiFetch('/api/admin/sources/coverage'),
      ]);
      if (!listRes.ok || !coverageRes.ok) {
        const status = listRes.ok ? coverageRes.status : listRes.status;
        setError(status === 403 ? '需要管理员权限。' : `读取失败（HTTP ${status}）。`);
        return;
      }
      const list = (await listRes.json()) as SourcesResponse;
      const cov = (await coverageRes.json()) as CoverageResponse;
      setSources(list.sources || []);
      setPersisted(list.persisted !== false);
      setCoverage(cov.coverage);
      setConcentration(cov.concentration || null);
      setHistory(cov.history || []);
      setGaps(cov.gaps || []);
      setGeneratedAt(cov.generatedAt || '');
    } catch (err: any) {
      setError(`读取失败：${String(err?.message || err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const now = generatedAt || new Date().toISOString();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-stone-950">
            <Globe className="h-4 w-4 text-blue-600" />
            信源中心 · 覆盖矩阵
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-stone-600">
            注册表是唯一来源：每个数字由 sources 表与 articles 表实时算出，可用 SQL 复算。
            健康状态只认真实采集回填的时间戳——"未检查"表示尚无成功记录，不代表源头失效。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {generatedAt && (
            <span className="text-[11px] font-mono text-stone-500">
              {new Date(generatedAt).toLocaleString('zh-CN')}
            </span>
          )}
          <button
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-1.5 border border-stone-300 bg-white px-3 py-1.5 text-xs font-bold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {!persisted && (
        <div className="border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          当前实例为不落盘模式，注册表不会被写入；以下为空表是预期行为。
        </div>
      )}

      {error && (
        <div className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      {coverage && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="注册来源" value={coverage.totals.registered} />
            <StatCard label="启用中" value={coverage.totals.enabled} />
            <StatCard label="停用" value={coverage.totals.disabled} />
            <StatCard label="已检查" value={coverage.totals.checked} />
            <StatCard
              label="未检查"
              value={coverage.totals.neverChecked}
              hint="尚无采集时间戳"
            />
            <StatCard
              label="需关注"
              value={coverage.totals.failing + coverage.totals.stale}
              hint="失败 + 长期未成功"
            />
          </div>

          <div className="border border-stone-200 bg-white">
            <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
              <Layers className="h-3.5 w-3.5 text-blue-600" />
              六层覆盖
            </div>
            <div className="divide-y divide-stone-50">
              {coverage.byLayer.map((layer) => {
                const share = coverage.totals.registered
                  ? Math.round((layer.count / coverage.totals.registered) * 100)
                  : 0;
                return (
                  <div key={layer.layer} className="flex items-center gap-3 px-3 py-2">
                    <span className="w-6 font-mono text-[11px] text-stone-500">L{layer.layer}</span>
                    <span className="w-52 shrink-0 text-xs text-stone-800">{layer.label}</span>
                    <div className="h-2 flex-1 bg-stone-100">
                      <div
                        className={`h-2 ${layer.count === 0 ? 'bg-stone-200' : 'bg-blue-500'}`}
                        style={{ width: `${share}%` }}
                      />
                    </div>
                    <span className="w-24 text-right font-mono text-[11px] text-stone-700">
                      {layer.count} 条 · 启用 {layer.enabled}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <BucketTable title="按国家 / 地区" rows={coverage.byCountry} />
            <BucketTable title="按语言" rows={coverage.byLanguage} />
            <BucketTable title="按来源类型" rows={coverage.byType} />
            <BucketTable title="按领域" rows={coverage.byDomain} />
          </div>

          {gaps.length > 0 && (
            <div className="border border-amber-200 bg-amber-50 px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <AlertTriangle className="h-3.5 w-3.5" />
                覆盖空缺（按注册表如实计算）
              </div>
              <ul className="mt-1 list-inside list-disc text-[11px] leading-5 text-amber-800">
                {gaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          )}

          {concentration && concentration.totalArticles > 0 && (
            <div className="border border-stone-200 bg-white">
              <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
                <Globe className="h-3.5 w-3.5 text-purple-600" />
                单源依赖度（按语料实际来源计算）
              </div>
              <div className="grid gap-3 px-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="头部来源份额"
                  value={concentration.top1 ? `${Math.round(concentration.top1.share * 100)}%` : '—'}
                  hint={concentration.top1 ? concentration.top1.name : '无来源名'}
                />
                <StatCard
                  label="前五来源合计"
                  value={`${Math.round(concentration.top5Share * 100)}%`}
                  hint="无来源名文章不计入分子"
                />
                <StatCard
                  label="集中度 HHI"
                  value={concentration.hhi.toFixed(3)}
                  hint="越接近 1 越依赖单一来源"
                />
                <StatCard
                  label="有名字的来源数"
                  value={concentration.distinctSources}
                  hint={`共 ${concentration.totalArticles} 篇`}
                />
              </div>
              {concentration.dominant.length > 0 && (
                <div className="border-t border-amber-100 bg-amber-50/60 px-3 py-2 text-[11px] text-amber-800">
                  单源依赖（≥40%）：
                  {concentration.dominant
                    .map((item) => `${item.name} ${Math.round(item.share * 100)}%`)
                    .join('、')}
                  。同一通讯社的多家转载仍需靠独立来源组去重，这里的份额只说明"语料被谁喂大"。
                </div>
              )}
            </div>
          )}

          {history.length > 0 && (
            <div className="border border-stone-200 bg-white">
              <div className="border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
                覆盖逐日快照（最近 {history.length} 天，北京时间）
              </div>
              <div className="max-h-64 overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-stone-50 text-stone-500">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">日期</th>
                      <th className="px-2 py-1.5 font-medium">注册</th>
                      <th className="px-2 py-1.5 font-medium">启用</th>
                      <th className="px-2 py-1.5 font-medium">已检查</th>
                      <th className="px-2 py-1.5 font-medium">正常</th>
                      <th className="px-2 py-1.5 font-medium">失败</th>
                      <th className="px-2 py-1.5 font-medium">长期未成功</th>
                      <th className="px-2 py-1.5 font-medium">语料来源</th>
                      <th className="px-2 py-1.5 font-medium">文章</th>
                      <th className="px-2 py-1.5 font-medium">头部份额</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.day} className="border-b border-stone-50 last:border-0">
                        <td className="px-3 py-1.5 font-mono text-stone-800">{row.day}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">{row.registered}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">{row.enabled}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">{row.checked}</td>
                        <td className="px-2 py-1.5 font-mono text-emerald-700">{row.ok}</td>
                        <td className="px-2 py-1.5 font-mono text-red-600">{row.failing}</td>
                        <td className="px-2 py-1.5 font-mono text-amber-700">{row.stale}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">{row.corpusSources}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">{row.articlesTotal}</td>
                        <td className="px-2 py-1.5 font-mono text-stone-600">
                          {Math.round(row.top1Share * 100)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t border-stone-50 px-3 py-2 text-[10px] text-stone-500">
                快照只在服务运行且发生真实采集后写入，缺行表示当天没有数据，不补造。
              </div>
            </div>
          )}
        </>
      )}

      <div className="border border-stone-200 bg-white">
        <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
          <Database className="h-3.5 w-3.5 text-emerald-600" />
          注册表（{sources.length}）
        </div>
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-stone-50 text-stone-500">
              <tr>
                <th className="px-3 py-2 font-medium">名称</th>
                <th className="px-2 py-2 font-medium">层</th>
                <th className="px-2 py-2 font-medium">国家</th>
                <th className="px-2 py-2 font-medium">语言</th>
                <th className="px-2 py-2 font-medium">类型</th>
                <th className="px-2 py-2 font-medium">接入</th>
                <th className="px-2 py-2 font-medium">频次</th>
                <th className="px-2 py-2 font-medium">状态</th>
                <th className="px-2 py-2 font-medium">最近成功</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((source) => {
                const health = sourceHealth(source, now);
                const meta = HEALTH_META[health];
                const cadence = cadenceStatus(source, now);
                return (
                  <tr key={source.id} className="border-b border-stone-50 last:border-0">
                    <td className="max-w-[16rem] truncate px-3 py-1.5 text-stone-800" title={source.name}>
                      {source.name}
                      {!source.enabled && <span className="ml-1 text-stone-400">（停用）</span>}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-stone-600">L{source.layer}</td>
                    <td className="px-2 py-1.5 text-stone-600">{source.country || '—'}</td>
                    <td className="px-2 py-1.5 text-stone-600">{source.language || '—'}</td>
                    <td className="px-2 py-1.5 text-stone-600">{source.sourceType}</td>
                    <td className="px-2 py-1.5 text-stone-600">{source.accessMethod}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap text-stone-600">
                      {cadenceLabel(source.updateFrequencyMin)}
                    </td>
                    <td className="px-2 py-1.5">
                      <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 ${meta.tone}`}>
                        {health === 'ok' ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : health === 'failing' ? (
                          <XCircle className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {meta.label}
                      </span>
                      {cadence === 'overdue' && (
                        <span className="ml-1 border border-orange-200 bg-orange-50 px-1 py-0.5 text-orange-700">
                          逾期
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-stone-500">
                      {source.lastSuccessAt ? source.lastSuccessAt.slice(0, 16).replace('T', ' ') : '—'}
                    </td>
                  </tr>
                );
              })}
              {sources.length === 0 && !loading && (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-xs text-stone-500">
                    暂无注册来源。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {coverage && coverage.corpusTopSources.length > 0 && (
        <div className="border border-stone-200 bg-white">
          <div className="border-b border-stone-100 px-3 py-2 text-xs font-bold text-stone-800">
            语料里实际出现的来源（前 30）
          </div>
          <div className="grid gap-x-6 gap-y-1 px-3 py-3 sm:grid-cols-2 lg:grid-cols-3">
            {coverage.corpusTopSources.map((item) => (
              <div key={item.name} className="flex items-center gap-2 text-[11px]">
                <span className={`w-1.5 h-1.5 rounded-full ${item.registered ? 'bg-emerald-500' : 'bg-stone-300'}`} />
                <span className="min-w-0 flex-1 truncate text-stone-700" title={item.name}>
                  {item.name}
                </span>
                <span className="font-mono text-stone-500">{item.count}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-stone-50 px-3 py-2 text-[10px] text-stone-500">
            绿点 = 名称与注册表匹配；灰点 = 语料里有来源名但注册表未登记（可能是历史来源或 RSS 名称差异）。
          </div>
        </div>
      )}
    </div>
  );
}
