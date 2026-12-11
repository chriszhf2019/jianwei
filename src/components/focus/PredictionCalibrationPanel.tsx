import React, { useMemo } from 'react';
import type { PredictionContract } from '../../types';
import { Activity, AlertTriangle, Download, Scale } from 'lucide-react';
import {
  calibrationBuckets,
  collectCalibrationSample,
  forecastMetrics,
  MIN_CALIBRATION_SAMPLE,
  monthlyCalibration,
} from '../../utils/predictionCalibration';
import { buildCalibrationReport, type Interval } from '../../utils/calibrationReport';

interface PredictionCalibrationPanelProps {
  contracts: PredictionContract[];
  excludeIds?: Set<string>;
}

export const PredictionCalibrationPanel: React.FC<PredictionCalibrationPanelProps> = ({
  contracts,
  excludeIds = new Set(),
}) => {
  const collected = useMemo(
    () => collectCalibrationSample(contracts, excludeIds),
    [contracts, excludeIds],
  );
  const data = useMemo(() => ({
    user: forecastMetrics(collected.user),
    ai: forecastMetrics(collected.ai),
    buckets: calibrationBuckets(collected.user, collected.ai),
    months: monthlyCalibration(collected),
  }), [collected]);

  const report = useMemo(
    () => buildCalibrationReport(contracts, excludeIds),
    [contracts, excludeIds],
  );
  const ciText = (interval: Interval | null) =>
    interval ? `95% CI ${interval.low}–${interval.high}` : '样本不足，无法估计区间';

  const downloadReport = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jianwei-calibration-${report.generatedAt.slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const sample = data.user.count;
  const missingEvidence = collected.missingEvidence;
  const awaitingTwoPersonReview = collected.awaitingTwoPersonReview;
  const enough = sample >= MIN_CALIBRATION_SAMPLE;
  const winner =
    enough && data.user.brier !== null && data.ai.brier !== null
      ? data.user.brier < data.ai.brier
        ? '用户在本次样本中 Brier 更低'
        : data.ai.brier < data.user.brier
          ? '模型在本次样本中 Brier 更低'
          : '双方本次 Brier 相同'
      : null;

  return (
    <div className="bg-stone-900/80 border border-stone-700 rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Scale className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-serif font-bold text-stone-100">真实契约校准面板</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-stone-400">
            已解决 {sample} 条 · 仅统计真实回测
          </span>
          <button
            type="button"
            onClick={downloadReport}
            title="导出评估快照（JSON，含数据哈希、置信区间与纳入流程）"
            className="flex items-center gap-1 rounded border border-stone-600 px-2 py-1 text-[10px] text-stone-300 hover:bg-stone-800"
          >
            <Download className="w-3 h-3" />
            导出快照
          </button>
        </div>
      </div>

      <p className="text-[10px] font-mono leading-relaxed text-stone-500">
        纳入流程：总 {report.inclusion.total} → 已结算 {report.inclusion.resolved} → 服务端存证{' '}
        {report.inclusion.withServerLedger} → 完整性通过 {report.inclusion.integrityOk} → 双人复核{' '}
        {report.inclusion.confirmed} → 有结果证据 {report.inclusion.withOutcome}
      </p>

      {sample === 0 ? (
        <p className="text-xs text-stone-400">
          暂无已解决的真实契约。完成预测回测后，这里会按概率区间计算命中率，并按回测月份列出 Brier、Log Loss 和样本量。不足 {MIN_CALIBRATION_SAMPLE} 条的月份不计算 ECE，也不会用单次结果宣称模型已校准。
          {missingEvidence > 0 ? ` 另有 ${missingEvidence} 条旧记录缺少结果证据，未进入统计。` : ''}
          {awaitingTwoPersonReview > 0 ? ` 另有 ${awaitingTwoPersonReview} 条尚未完成双人复核，未进入统计。` : ''}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'user' as const, label: '用户预测', metric: data.user, cls: 'text-red-300' },
              { key: 'ai' as const, label: '模型估计', metric: data.ai, cls: 'text-amber-300' },
            ].map((row) => (
              <div key={row.label} className="bg-stone-950 rounded-lg border border-stone-800 p-3">
                <div className="text-[10px] font-mono text-stone-500">{row.label}</div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className={`text-lg font-mono font-black ${row.cls}`}>
                    {row.metric.brier ?? '—'}
                  </span>
                  <span className="text-[10px] text-stone-500">Brier 越低越好</span>
                </div>
                <div className="mt-0.5 text-[10px] text-stone-500 font-mono">
                  Log Loss {row.metric.logLoss ?? '—'} · N={row.metric.count}
                </div>
                <div className="mt-0.5 text-[10px] font-mono text-stone-500">
                  Brier {ciText(report[row.key].brierCI)}
                </div>
                <div className="text-[10px] font-mono text-stone-500">
                  Brier 随时可看 {ciText(report[row.key].brierSequentialCI)}
                </div>
                <div className="text-[10px] font-mono text-stone-500">
                  LogLoss {ciText(report[row.key].logLossCI)}
                </div>
              </div>
            ))}
          </div>

          {!enough && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>当前样本少于 20 条，只展示累计误差，不比较“谁更准”，也不据此判断模型已校准。</span>
            </div>
          )}

          {winner && (
            <div className="flex items-center gap-2 text-[11px] text-emerald-300">
              <Activity className="w-3.5 h-3.5" />
              <span>{winner}；结论仅适用于当前样本，不代表跨领域稳定表现。</span>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="text-stone-500 font-mono">
                <tr className="border-b border-stone-700">
                  <th className="text-left py-1.5">预测区间</th>
                  <th className="text-right py-1.5">用户：N · 均值 → 命中</th>
                  <th className="text-right py-1.5">模型：N · 均值 → 命中</th>
                </tr>
              </thead>
              <tbody className="text-stone-300">
                {data.buckets.map((bucket, index) => (
                  <tr key={bucket.label} className="border-b border-stone-800/70">
                    <td className="py-1.5 font-mono">{bucket.label}</td>
                    <td className="py-1.5 text-right font-mono">
                      {bucket.userCount} · {report.bins.user[index]?.predictedMean ?? '—'}% →{' '}
                      {bucket.userObserved === null ? '—' : `${bucket.userObserved}%`}
                    </td>
                    <td className="py-1.5 text-right font-mono">
                      {bucket.aiCount} · {report.bins.ai[index]?.predictedMean ?? '—'}% →{' '}
                      {bucket.aiObserved === null ? '—' : `${bucket.aiObserved}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-serif font-bold text-stone-200">月度回测</div>
            {data.months.length === 0 ? (
              <p className="text-[11px] text-stone-400">已确认记录都没有回测日期，月度表为空。</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead className="text-stone-500 font-mono">
                    <tr className="border-b border-stone-700">
                      <th className="text-left py-1.5">回测月</th>
                      <th className="text-right py-1.5">用户 N / Brier / Log Loss</th>
                      <th className="text-right py-1.5">模型 N / Brier / Log Loss</th>
                      <th className="text-right py-1.5">ECE</th>
                    </tr>
                  </thead>
                  <tbody className="text-stone-300">
                    {data.months.map((row) => (
                      <tr key={row.month} className="border-b border-stone-800/70">
                        <td className="py-1.5 font-mono">{row.month}</td>
                        <td className="py-1.5 text-right font-mono">
                          {row.user.count} / {row.user.brier ?? '—'} / {row.user.logLoss ?? '—'}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {row.ai.count} / {row.ai.brier ?? '—'} / {row.ai.logLoss ?? '—'}
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {row.userEce === null ? '样本不足' : `${row.userEce} / ${row.aiEce}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {collected.undatedCount > 0 && (
              <p className="text-[11px] text-stone-400">
                {collected.undatedCount} 条已确认记录没有回测日期，未进入月度表。
              </p>
            )}
          </div>

          <p className="text-[10px] text-stone-500">
            口径：Brier=(P-O)²，Log Loss 对概率和结果联合评分；预测区间按 20 个百分点分桶。
            月度按回测时间的 UTC 月份汇总。不足 {MIN_CALIBRATION_SAMPLE} 条不计算 ECE，也不比较谁更准。
            模型概率仍为未校准估计。只有服务端存证、完整性校验通过且双人复核确认的记录才进入统计。
          </p>

          <details className="rounded-lg border border-stone-700 bg-stone-950/60 px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-serif font-bold text-stone-300">
              方法与局限 · 导出快照含同一份原文
            </summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[10px] leading-relaxed text-stone-400">
              {report.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
              <li>置信区间为自助法（2000 次重抽样、按样本哈希固定种子）的 95% 百分位区间，同一数据每次结果一致。</li>
              <li>"随时可看"区间为时间一致 Hoeffding 界：持续查看数据时仍保持 95% 覆盖，比固定样本区间宽，用它判断差异是否真实。</li>
            </ul>
            <p className="mt-1.5 font-mono text-[10px] text-stone-500">
              数据哈希 {report.dataHash} · 生成于 {report.generatedAt}
            </p>
          </details>
        </>
      )}
    </div>
  );
};
