import type { PredictionContract } from '../types';
import { apiFetch } from './apiClient';

type RequestLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isSavedContract(value: unknown): value is PredictionContract {
  if (!value || typeof value !== 'object') return false;
  const contract = value as Partial<PredictionContract>;
  return Boolean(contract.id && contract.articleId && contract.question && contract.createdAt);
}

async function findAlreadySavedContract(
  contract: PredictionContract,
  request: RequestLike
): Promise<PredictionContract | null> {
  try {
    const response = await request('/api/predictions', { method: 'GET' });
    if (!response.ok) return null;
    const data = await response.json();
    const existing = Array.isArray(data?.contracts)
      ? data.contracts.find((item: unknown) => isSavedContract(item) && item.id === contract.id)
      : null;
    if (!existing) return null;
    return existing.articleId === contract.articleId && existing.question === contract.question
      ? existing
      : null;
  } catch {
    return null;
  }
}

/** 只有服务端返回完整契约时才视为存证成功，禁止用本地状态冒充权威账本。 */
export async function savePredictionContractToLedger(
  contract: PredictionContract,
  request: RequestLike = apiFetch
): Promise<PredictionContract | null> {
  try {
    const response = await request('/api/predictions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(contract),
    });
    if (response.status === 409) return findAlreadySavedContract(contract, request);
    if (!response.ok) return null;
    const data = await response.json();
    return isSavedContract(data?.contract) ? data.contract : null;
  } catch {
    return null;
  }
}
