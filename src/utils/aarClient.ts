import { apiFetch } from './apiClient';
import type { AarRecord, AarSurprise } from './aar';

/** AAR 复盘卡的服务端接口：每条契约写一次、不可修改。 */

export async function fetchAars(): Promise<AarRecord[] | null> {
  try {
    const response = await apiFetch('/api/aars');
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.records) ? (data.records as AarRecord[]) : [];
  } catch {
    return null;
  }
}

export type AarResult =
  | { ok: true }
  | { ok: false; reason: 'already_recorded' | 'invalid' | 'offline' | 'other' };

export async function submitAar(draft: {
  contractId: string;
  surprise: AarSurprise;
  why: string;
  keep: string;
  improve: string;
}): Promise<AarResult> {
  try {
    const response = await apiFetch('/api/aars', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    });
    if (response.ok) return { ok: true };
    const payload = await response.json().catch(() => null);
    const error = String(payload?.error || '');
    if (error.includes('already_recorded')) return { ok: false, reason: 'already_recorded' };
    if (error.includes('invalid')) return { ok: false, reason: 'invalid' };
    return { ok: false, reason: 'other' };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}
