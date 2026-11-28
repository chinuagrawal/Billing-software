import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readInvoiceEditingSessions, writeInvoiceEditingSessions } from './invoiceEditingSession';
import type { InvoiceEditingSession } from './invoiceEditingSession';

const session: InvoiceEditingSession = {
  invoiceId: 'draft-one',
  existing: true,
  createdAt: '2026-11-28T08:00:00.000Z',
  expectedItemUpdateId: 'original-customer-visible-update',
  customerId: 'customer-one',
  date: '2026-11-01',
  dueDate: '2026-11-30',
  place: '08',
  reference: '',
  shipping: '',
  notes: 'Private unfinished edit',
  items: [
    {
      productId: 'p1',
      name: 'Test item',
      hsn: '420222',
      unit: 'PCS',
      qty: 8,
      price: 0,
      gst: 18,
      discount: 0,
    },
  ],
};
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Private invoice editing sessions', () => {
  it('restores all unfinished values and the original change-history version', () => {
    writeInvoiceEditingSessions('cloud:owner-one', [session]);
    expect(readInvoiceEditingSessions('cloud:owner-one')).toEqual([session]);
    expect(readInvoiceEditingSessions('cloud:owner-two')).toEqual([]);
    expect(readInvoiceEditingSessions('demo')).toEqual([]);
    writeInvoiceEditingSessions('cloud:owner-one', []);
    expect(readInvoiceEditingSessions('cloud:owner-one')).toEqual([]);
  });
  it('ignores damaged browser data and surfaces write failures to the caller', () => {
    storage.set('lekhvanta-invoice-editing-v1:demo', '{bad json');
    expect(readInvoiceEditingSessions('demo')).toEqual([]);
    storage.set(
      'lekhvanta-invoice-editing-v1:demo',
      JSON.stringify([{ ...session, items: [null] }]),
    );
    expect(readInvoiceEditingSessions('demo')).toEqual([]);
    vi.stubGlobal('sessionStorage', {
      setItem() {
        throw new Error('Quota exceeded');
      },
    });
    expect(() => writeInvoiceEditingSessions('demo', [session])).toThrow('Quota exceeded');
  });
});
