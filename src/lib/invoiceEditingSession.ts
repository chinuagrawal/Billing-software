import { useCallback, useEffect, useState } from 'react';
import type { LineItem } from '../types';

export interface InvoiceEditingSession {
  invoiceId: string;
  existing: boolean;
  createdAt: string;
  expectedItemUpdateId: string | null;
  customerId: string;
  date: string;
  dueDate: string;
  place: string;
  reference: string;
  shipping: string;
  notes: string;
  items: LineItem[];
}

const storageKey = (scope: string) => `lekhvanta-invoice-editing-v1:${scope}`;

export function readInvoiceEditingSessions(scope: string): InvoiceEditingSession[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey(scope)) || '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter(
      (entry): entry is InvoiceEditingSession =>
        entry &&
        typeof entry.existing === 'boolean' &&
        [
          'invoiceId',
          'createdAt',
          'customerId',
          'date',
          'dueDate',
          'place',
          'reference',
          'shipping',
          'notes',
        ].every((field) => typeof entry[field] === 'string') &&
        (entry.expectedItemUpdateId === null || typeof entry.expectedItemUpdateId === 'string') &&
        Array.isArray(entry.items) &&
        entry.items.every(
          (item: LineItem) =>
            item &&
            ['productId', 'name', 'hsn', 'unit'].every(
              (field) => typeof item[field as keyof LineItem] === 'string',
            ) &&
            ['qty', 'price', 'discount', 'gst'].every((field) =>
              Number.isFinite(item[field as keyof LineItem]),
            ),
        ),
    );
  } catch {
    return [];
  }
}

export function writeInvoiceEditingSessions(scope: string, sessions: InvoiceEditingSession[]) {
  sessionStorage.setItem(storageKey(scope), JSON.stringify(sessions));
}

export function useInvoiceEditingSessions(scope: string) {
  const [saved, setSaved] = useState(() => ({
    scope,
    sessions: readInvoiceEditingSessions(scope),
  }));
  const [storageError, setStorageError] = useState('');
  useEffect(() => {
    setSaved({ scope, sessions: readInvoiceEditingSessions(scope) });
    setStorageError('');
  }, [scope]);
  const sessions = saved.scope === scope ? saved.sessions : [];
  const update = useCallback(
    (session: InvoiceEditingSession | null, invoiceId: string) => {
      setSaved((current) => {
        const previous =
          current.scope === scope ? current.sessions : readInvoiceEditingSessions(scope);
        const remaining = previous.filter((entry) => entry.invoiceId !== invoiceId);
        const next = session ? [session, ...remaining] : remaining;
        return { scope, sessions: next };
      });
    },
    [scope],
  );
  useEffect(() => {
    if (saved.scope !== scope) return;
    try {
      writeInvoiceEditingSessions(scope, saved.sessions);
      setStorageError('');
    } catch {
      setStorageError(
        'Browser storage is unavailable. Your unfinished edits are held in this open app. Keep this tab open until you save the draft.',
      );
    }
  }, [saved, scope]);
  const remember = useCallback(
    (session: InvoiceEditingSession) => update(session, session.invoiceId),
    [update],
  );
  const forget = useCallback((invoiceId: string) => update(null, invoiceId), [update]);
  return { sessions, remember, forget, storageError };
}
