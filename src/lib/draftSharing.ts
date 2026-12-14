import type { DraftItemUpdate, Invoice, Payment } from '../types';
export interface DraftStatement {
  invoice: Invoice;
  payments: Pick<Payment, 'id' | 'date' | 'method' | 'amount' | 'reference'>[];
  itemHistory: DraftItemUpdate[];
  checkedAt: string;
}
export function draftShareUrl(token: string) {
  return `${location.origin}/#draft/${token}`;
}
export async function draftShareRequest<T>(
  body: object,
  token?: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/draft-share', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
    cache: 'no-store',
  });
  const result = await response
    .json()
    .catch(() => ({ error: 'Draft sharing is unavailable. Please retry.' }));
  if (!response.ok) throw new Error(result.error || 'Unable to open this draft.');
  return result as T;
}
