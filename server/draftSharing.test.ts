import { describe, expect, it } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { manageDraftShare, readSharedDraft, tokenHash } from './draftSharing';
import { demoWorkspace } from '../src/lib/seed';
import type { Invoice } from '../src/types';

function fixture() {
  const records = new Map<string, any>();
  function collection(path: string) {
    return {
      doc: (id: string) => ref(`${path}/${id}`),
      where: (field: string, _operator: string, value: unknown) => ({ path, field, value }),
    };
  }
  function ref(path: string): any {
    return { path, collection: (name: string) => collection(`${path}/${name}`) };
  }
  const database = {
    collection,
    runTransaction: async (work: (tx: any) => Promise<unknown>) => {
      const staged = new Map(records);
      const result = await work({
        get: async (reference: any) => {
          if (reference.field)
            return {
              docs: [...records.entries()]
                .filter(
                  ([path, data]) =>
                    path.startsWith(reference.path + '/') &&
                    reference.field
                      .split('.')
                      .reduce((value: any, field: string) => value?.[field], data) ===
                      reference.value,
                )
                .map(([, data]) => ({ data: () => structuredClone(data) })),
            };
          return {
            exists: records.has(reference.path),
            data: () => structuredClone(records.get(reference.path)),
          };
        },
        set: (reference: any, data: unknown) => staged.set(reference.path, structuredClone(data)),
        delete: (reference: any) => staged.delete(reference.path),
      });
      records.clear();
      for (const [key, value] of staged) records.set(key, value);
      return result;
    },
  } as unknown as Firestore;
  const invoice: Invoice = {
    ...demoWorkspace().invoices[0],
    id: 'draft1',
    number: 'DRAFT',
    status: 'draft',
    paid: 0,
    notes: 'PRIVATE INTERNAL NOTE',
  };
  records.set('workspaces/owner/invoices/draft1', invoice);
  records.set('workspaces/owner/payments/pay1', {
    id: 'pay1',
    invoiceId: 'draft1',
    date: invoice.date,
    amount: 100,
    method: 'Cash',
    reference: 'UTR123',
  });
  records.set('workspaces/owner/payments/other', {
    id: 'other',
    invoiceId: 'someone-else',
    amount: 999,
  });
  return { database, records, invoice };
}

describe('Live draft sharing', () => {
  it('reuses one token and serves fresh invoice data with only its own payment records', async () => {
    const { database, records, invoice } = fixture();
    const { token } = await manageDraftShare(database, 'owner', 'draft1', 'create');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await manageDraftShare(database, 'owner', 'draft1', 'create')).toEqual({ token });
    expect(await manageDraftShare(database, 'owner', 'draft1', 'status')).toEqual({ token });
    const first = await readSharedDraft(database, token!);
    expect(first.payments).toHaveLength(1);
    expect(first.payments[0].reference).toBe('UTR123');
    expect(first.invoice.notes).toBe('');
    expect(first.invoice.items[0]).not.toHaveProperty('costTotal');
    expect(first.invoice.business.account).toBe('');
    expect(JSON.stringify(first)).not.toContain('PRIVATE INTERNAL NOTE');
    const updated = { ...invoice, paid: 500, items: [{ ...invoice.items[0], qty: 3 }] };
    records.set('workspaces/owner/invoices/draft1', updated);
    const second = await readSharedDraft(database, token!);
    expect(second.invoice.paid).toBe(500);
    expect(second.invoice.items[0].qty).toBe(3);
    records.delete('workspaces/owner/payments/pay1');
    expect((await readSharedDraft(database, token!)).payments).toHaveLength(0);
  });
  it('revokes access and creates a different token when sharing is enabled again', async () => {
    const { database } = fixture();
    const first = await manageDraftShare(database, 'owner', 'draft1', 'create');
    await manageDraftShare(database, 'owner', 'draft1', 'revoke');
    await expect(readSharedDraft(database, first.token!)).rejects.toThrow('unavailable');
    expect(await manageDraftShare(database, 'owner', 'draft1', 'status')).toEqual({ token: null });
    const second = await manageDraftShare(database, 'owner', 'draft1', 'create');
    expect(second.token).not.toBe(first.token);
  });
  it('shares the full dated item history for only this draft, without private audit fields or duplicate updates', async () => {
    const { database, records, invoice } = fixture();
    const older = {
      id: 'older',
      at: '2026-12-01T10:00:00.000Z',
      changes: [{ name: 'Cotton bags', unit: 'PCS', quantity: 10, action: 'added' as const }],
    };
    const latest = {
      id: 'latest',
      at: '2026-12-14T10:00:00.000Z',
      changes: [{ name: 'Cotton bags', unit: 'PCS', quantity: 2, action: 'removed' as const }],
    };
    records.set('workspaces/owner/invoices/draft1', { ...invoice, lastDraftItemUpdate: latest });
    for (const update of [older, latest]) {
      records.set(`workspaces/owner/audit/${update.id}`, {
        id: update.id,
        at: update.at,
        action: 'Draft items updated',
        detail: 'PRIVATE AUDIT DETAIL',
        draftItemUpdate: {
          ...update,
          invoiceId: 'draft1',
          internal: 'PRIVATE NESTED FIELD',
          changes: update.changes.map((change) => ({ ...change, costTotal: 999 })),
        },
      });
    }
    records.set('workspaces/owner/audit/other-draft', {
      draftItemUpdate: { ...older, id: 'other-draft', invoiceId: 'other-draft' },
    });
    records.set('workspaces/other-owner/audit/other-owner', {
      draftItemUpdate: { ...older, id: 'other-owner', invoiceId: 'draft1' },
    });
    const { token } = await manageDraftShare(database, 'owner', 'draft1', 'create');
    const statement = await readSharedDraft(database, token!);
    expect(statement.itemHistory).toEqual([latest, older]);
    expect(JSON.stringify(statement)).not.toContain('PRIVATE');
    expect(JSON.stringify(statement.itemHistory)).not.toMatch(/invoiceId|costTotal|internal/);
    const next = { ...latest, id: 'next', at: '2026-12-14T11:00:00.000Z' };
    records.set('workspaces/owner/invoices/draft1', { ...invoice, lastDraftItemUpdate: next });
    expect((await readSharedDraft(database, token!)).itemHistory).toEqual([next, latest, older]);
  });
  it('returns empty history for older drafts and retains a snapshot update when no audit entry exists', async () => {
    const { database, records, invoice } = fixture();
    delete invoice.lastDraftItemUpdate;
    records.set('workspaces/owner/invoices/draft1', invoice);
    const { token } = await manageDraftShare(database, 'owner', 'draft1', 'create');
    expect((await readSharedDraft(database, token!)).itemHistory).toEqual([]);
    const update = {
      id: 'snapshot',
      at: '2026-12-14T10:00:00.000Z',
      changes: [{ name: 'Cotton bags', unit: 'PCS', quantity: 1, action: 'added' as const }],
    };
    records.set('workspaces/owner/invoices/draft1', { ...invoice, lastDraftItemUpdate: update });
    expect((await readSharedDraft(database, token!)).itemHistory).toEqual([update]);
  });
  it('denies other owners, mismatched customers, issued bills, missing invoices and deleting accounts', async () => {
    const { database, records, invoice } = fixture();
    await expect(manageDraftShare(database, 'other-owner', 'draft1', 'create')).rejects.toThrow(
      'unavailable',
    );
    const { token } = await manageDraftShare(database, 'owner', 'draft1', 'create');
    records.set('workspaces/owner/invoices/draft1', {
      ...invoice,
      customer: { ...invoice.customer, id: 'new-client' },
    });
    await expect(readSharedDraft(database, token!)).rejects.toThrow('unavailable');
    records.set('workspaces/owner/invoices/draft1', { ...invoice, status: 'issued' });
    await expect(readSharedDraft(database, token!)).rejects.toThrow('unavailable');
    await expect(manageDraftShare(database, 'owner', 'draft1', 'create')).rejects.toThrow(
      'saved drafts',
    );
    records.set('workspaces/owner/invoices/draft1', invoice);
    records.set('accountLifecycle/owner', { deleting: true });
    await expect(readSharedDraft(database, token!)).rejects.toThrow('unavailable');
    records.delete('accountLifecycle/owner');
    records.delete('workspaces/owner/invoices/draft1');
    await expect(readSharedDraft(database, token!)).rejects.toThrow('unavailable');
    expect(records.has(`draftLinks/${tokenHash(token!)}`)).toBe(true);
    await expect(readSharedDraft(database, 'a'.repeat(43))).rejects.toThrow('unavailable');
  });
});
