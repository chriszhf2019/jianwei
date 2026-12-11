import React from 'react';
import { AlertTriangle, CloudOff, RefreshCw } from 'lucide-react';
import { useUserPrefs } from '../../state/UserPrefsContext';
import { ledgerIssueSummary } from '../../shared/predictionLedger';

/**
 * 预测账本状态提示。
 *
 * 契约只有进了服务端账本才算「可结算、可复盘」：那边有 integrity_hash、到期由服务端判定。
 * 留在 localStorage 的判断换台机器或清个缓存就没了，而此前界面完全不显示这件事。
 * 现在把差异摊开：还能补录的给重试按钮，补不回来的（已结算却不在账本里）说清后果。
 */
export function LedgerSyncNotice({ className = '' }: { className?: string }) {
  const { ledgerIssues, ledgerSync, retryPredictionLedger } = useUserPrefs();
  const [busy, setBusy] = React.useState(false);

  if (!ledgerIssues.length && ledgerSync.ok) return null;
  const retryable = ledgerIssues.filter((issue) => issue.retryable);

  return (
    <div className={`rounded-xl border p-3 space-y-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-serif font-bold">
          {ledgerSync.ok ? (
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
          ) : (
            <CloudOff className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>
            {ledgerSync.ok
              ? ledgerIssueSummary(ledgerIssues)
              : '暂时读不到服务端账本，下面列出的判断尚未确认是否已存证'}
          </span>
        </div>
        <button
          type="button"
          onClick={async () => {
            setBusy(true);
            await retryPredictionLedger();
            setBusy(false);
          }}
          disabled={busy}
          className="px-2.5 py-1 rounded-lg border border-stone-700 bg-stone-800 hover:bg-stone-700 text-[12px] font-serif font-bold disabled:opacity-50 shrink-0"
        >
          <span className="inline-flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            {busy ? '同步中' : '重试同步'}
          </span>
        </button>
      </div>

      {ledgerIssues.length > 0 && (
        <ul className="space-y-1">
          {ledgerIssues.slice(0, 5).map((issue) => (
            <li key={`${issue.kind}:${issue.id}`} className="text-[12px] leading-relaxed flex items-start gap-1.5">
              <span
                className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${
                  issue.retryable ? 'bg-amber-400' : 'bg-rose-400'
                }`}
              />
              <span className="text-stone-300">
                <span className="font-serif font-bold text-stone-100">
                  {issue.question ? issue.question.slice(0, 40) : '未命名契约'}
                </span>
                <span className="text-stone-400"> — {issue.detail}</span>
              </span>
            </li>
          ))}
          {ledgerIssues.length > 5 && (
            <li className="text-[12px] text-stone-500">另有 {ledgerIssues.length - 5} 条同类问题</li>
          )}
        </ul>
      )}

      {retryable.length === 0 && ledgerIssues.length > 0 && (
        <p className="text-[12px] text-stone-500">
          这些条目无法由重试自动修复，请在当前设备继续处理，或导出 JSON 后人工补录。
        </p>
      )}
    </div>
  );
}
