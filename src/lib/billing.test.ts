import { describe, it, expect } from 'vitest';
import {
  applyCommand,
  round,
  invoiceProfit,
  totals,
  fy,
  validGstin,
  balance,
  paymentBalance,
  availableCredit,
  invoiceTotals,
  roundedInvoiceTotals,
  inclusiveUnitRate,
  exclusiveUnitRate,
  status,
  csv,
  today,
} from './billing';
import { emptyWorkspace, defaultBusiness } from './seed';
import type { Invoice, LineItem, Workspace } from '../types';
const line: LineItem = {
  productId: 'p1',
  name: 'Test product',
  hsn: '420222',
  unit: 'PCS',
  qty: 2,
  price: 1000,
  discount: 10,
  gst: 18,
};
function gst(prefix: string) {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let n = 0; n < 14; n++) {
    const p = chars.indexOf(prefix[n]) * (n % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return prefix + chars[(36 - (sum % 36)) % 36];
}
function fixture(): { state: Workspace; invoice: Invoice } {
  const state = emptyWorkspace();
  state.business = {
    ...defaultBusiness,
    gstin: gst('08ABCDE1234F1Z'),
    address: 'Jaipur, Rajasthan',
  };
  const customer = {
    id: 'c1',
    name: 'Test Customer',
    type: 'B2C' as const,
    email: '',
    phone: '',
    gstin: '',
    state: '08',
    address: 'Jaipur',
  };
  state.customers = [customer];
  state.products = [
    {
      id: 'p1',
      name: line.name,
      sku: 'TEST-1',
      hsn: line.hsn,
      category: 'Test',
      price: 1000,
      cost: 500,
      gst: 18,
      stock: 10,
      lowStock: 2,
      unit: 'PCS',
      color: 'sage',
    },
  ];
  return {
    state,
    invoice: {
      id: 'i1',
      number: 'DRAFT',
      customer,
      business: state.business,
      date: today(),
      dueDate: today(),
      placeOfSupply: '08',
      shippingAddress: 'Jaipur',
      reference: '',
      items: [{ ...line }],
      notes: '',
      status: 'draft',
      paid: 0,
      createdAt: new Date().toISOString(),
    },
  };
}
describe('GST and currency calculations', () => {
  it('splits local GST after discount', () => {
    expect(totals([line], false)).toEqual({
      subtotal: 2000,
      discount: 200,
      taxable: 1800,
      cgst: 162,
      sgst: 162,
      igst: 0,
      tax: 324,
      total: 2124,
    });
  });
  it('charges only IGST on interstate supplies', () => {
    expect(totals([line], true)).toMatchObject({ cgst: 0, sgst: 0, igst: 324, total: 2124 });
  });
  it('rounds each tax component to paise', () => {
    expect(totals([{ ...line, qty: 1, price: 99.99, discount: 0, gst: 5 }], false)).toMatchObject({
      cgst: 2.5,
      sgst: 2.5,
      total: 104.99,
    });
  });
  it('handles multiple GST rates independently', () => {
    expect(
      totals(
        [
          { ...line, qty: 1, price: 100, discount: 0, gst: 5 },
          { ...line, qty: 1, price: 100, discount: 0, gst: 18 },
        ],
        true,
      ).total,
    ).toBe(223);
  });
  it('assigns financial years at the April boundary', () => {
    expect(fy('2026-03-31')).toBe('25-26');
    expect(fy('2026-04-01')).toBe('26-27');
  });
  it('checks GSTIN format, state and checksum', () => {
    const valid = gst('08ABCDE1234F1Z');
    expect(validGstin(valid)).toBe(true);
    expect(validGstin(valid.slice(0, 14) + (valid[14] === '0' ? '1' : '0'))).toBe(false);
    expect(validGstin('99ABCDE1234F1Z0')).toBe(false);
  });
});
describe('invoice lifecycle and stock integrity', () => {
  it('saves a draft without consuming stock or a number', () => {
    const { state, invoice } = fixture();
    const next = applyCommand(state, { type: 'saveInvoice', invoice, issue: false });
    expect(next.products[0].stock).toBe(10);
    expect(next.counters).toEqual({});
    expect(next.invoices[0].status).toBe('draft');
  });
  it('issues with a unique sequence and deducts stock once', () => {
    const { state, invoice } = fixture();
    const next = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    expect(next.products[0].stock).toBe(8);
    expect(next.invoices[0].number).toBe(`AE/${fy(today())}/0001`);
    expect(() => applyCommand(next, { type: 'saveInvoice', invoice, issue: true })).toThrow(
      'cannot be edited',
    );
    expect(state.products[0].stock).toBe(10);
  });
  it('increments invoice sequence for the next sale', () => {
    const { state, invoice } = fixture();
    const next = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    const second = applyCommand(next, {
      type: 'saveInvoice',
      invoice: { ...invoice, id: 'i2' },
      issue: true,
    });
    expect(second.invoices[0].number).toBe(`AE/${fy(today())}/0002`);
  });
  it('rejects aggregated overselling across repeated lines without partial mutation', () => {
    const { state, invoice } = fixture();
    invoice.items = [
      { ...line, qty: 6 },
      { ...line, qty: 6 },
    ];
    expect(() => applyCommand(state, { type: 'saveInvoice', invoice, issue: true })).toThrow(
      'Insufficient stock',
    );
    expect(state.products[0].stock).toBe(10);
    expect(state.invoices).toHaveLength(0);
  });
  it('blocks issuance without supplier GSTIN', () => {
    const { state, invoice } = fixture();
    state.business.gstin = '';
    expect(() => applyCommand(state, { type: 'saveInvoice', invoice, issue: true })).toThrow(
      'valid GSTIN',
    );
  });
  it('preserves issued customer and business snapshots', () => {
    const { state, invoice } = fixture();
    let next = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    next = applyCommand(next, {
      type: 'saveBusiness',
      business: { ...state.business, name: 'New name' },
    });
    next = applyCommand(next, {
      type: 'saveCustomer',
      customer: { ...state.customers[0], name: 'New customer name' },
    });
    expect(next.invoices[0].business.name).toBe('Agrawal Enterprises');
    expect(next.invoices[0].customer.name).toBe('Test Customer');
  });
  it('voids unpaid invoices, restores stock and retains the sequence', () => {
    const { state, invoice } = fixture();
    const issued = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    const next = applyCommand(issued, { type: 'void', id: 'i1' });
    expect(next.products[0].stock).toBe(10);
    expect(balance(next.invoices[0])).toBe(0);
    expect(next.counters[fy(today())]).toBe(1);
    expect(() => applyCommand(next, { type: 'void', id: 'i1' })).toThrow();
  });
  it('rejects invalid quantities, discounts and non-finite prices', () => {
    for (const change of [{ qty: -1 }, { discount: 101 }, { price: NaN }]) {
      const { state, invoice } = fixture();
      invoice.items = [{ ...line, ...change }];
      expect(() => applyCommand(state, { type: 'saveInvoice', invoice, issue: false })).toThrow();
    }
  });
  it('prevents product edits from overwriting a stock balance', () => {
    const { state } = fixture();
    const next = applyCommand(state, {
      type: 'saveProduct',
      product: { ...state.products[0], stock: 900, name: 'Updated' },
    });
    expect(next.products[0].stock).toBe(10);
  });
  it('rejects stock adjustments that would make inventory negative', () => {
    const { state } = fixture();
    expect(() =>
      applyCommand(state, { type: 'stock', id: 'p1', quantity: -11, reason: 'Count correction' }),
    ).toThrow();
    const next = applyCommand(state, {
      type: 'stock',
      id: 'p1',
      quantity: 5,
      reason: 'Purchase received',
    });
    expect(next.products[0].stock).toBe(15);
    expect(next.audit[0].detail).toContain('Purchase received');
  });
  it('rejects duplicate SKUs', () => {
    const { state } = fixture();
    expect(() =>
      applyCommand(state, { type: 'saveProduct', product: { ...state.products[0], id: 'p2' } }),
    ).toThrow('SKU');
  });
  it('requires a matching state and GSTIN for B2B customers', () => {
    const { state } = fixture();
    expect(() =>
      applyCommand(state, {
        type: 'saveCustomer',
        customer: { ...state.customers[0], type: 'B2B', gstin: gst('08ABCDE1234F1Z'), state: '27' },
      }),
    ).toThrow('matching');
  });
  it('enforces the 16-character invoice-number limit', () => {
    const { state, invoice } = fixture();
    state.business.prefix = 'ABCDE';
    state.counters[fy(today())] = 9999;
    expect(() => applyCommand(state, { type: 'saveInvoice', invoice, issue: true })).toThrow(
      '16 characters',
    );
    expect(state.products[0].stock).toBe(10);
  });
});
describe('payments and exports', () => {
  function issued() {
    const { state, invoice } = fixture();
    return applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
  }
  const payment = {
    id: 'pay1',
    invoiceId: 'i1',
    invoiceNumber: '',
    customerName: '',
    amount: 500,
    date: today(),
    method: 'UPI',
    reference: 'UTR1',
  };
  it('records partial and complete payments', () => {
    let state = issued();
    state = applyCommand(state, { type: 'payment', payment });
    expect(balance(state.invoices[0])).toBe(1624);
    expect(status(state.invoices[0])).toBe('Partially paid');
    state = applyCommand(state, {
      type: 'payment',
      payment: { ...payment, id: 'pay2', amount: 1624 },
    });
    expect(status(state.invoices[0])).toBe('Paid');
    expect(state.invoices[0].paid).toBe(invoiceTotals(state.invoices[0]).total);
  });
  it('rejects overpayment, zero-rounded values, duplicate receipts and voiding paid invoices', () => {
    let state = issued();
    expect(() =>
      applyCommand(state, { type: 'payment', payment: { ...payment, amount: 9999 } }),
    ).toThrow();
    expect(() =>
      applyCommand(state, { type: 'payment', payment: { ...payment, amount: 0.001 } }),
    ).toThrow();
    state = applyCommand(state, { type: 'payment', payment });
    expect(() => applyCommand(state, { type: 'payment', payment })).toThrow('already');
    expect(() => applyCommand(state, { type: 'void', id: 'i1' })).toThrow('credit-note');
  });
  it('records draft payments and preserves them through issuing', () => {
    const { state, invoice } = fixture();
    const next = applyCommand(state, { type: 'saveInvoice', invoice, issue: false });
    const paid = applyCommand(next, { type: 'payment', payment });
    expect(paid.invoices[0].paid).toBe(payment.amount);
    expect(() => applyCommand(paid, { type: 'deleteDraft', id: invoice.id })).toThrow();
    const reduced = { ...invoice, items: invoice.items.map((item) => ({ ...item, price: 0 })) };
    const reducedDraft = applyCommand(paid, {
      type: 'saveInvoice',
      invoice: reduced,
      issue: false,
    });
    expect(availableCredit(reducedDraft.invoices[0])).toBe(payment.amount);
    expect(() =>
      applyCommand(reducedDraft, { type: 'saveInvoice', invoice: reduced, issue: true }),
    ).toThrow('available credit');
    const issued = applyCommand(paid, { type: 'saveInvoice', invoice, issue: true });
    expect(issued.invoices[0].paid).toBe(payment.amount);
    expect(issued.payments[0].invoiceNumber).toBe(issued.invoices[0].number);
  });
  it('quotes CSV values and neutralizes spreadsheet formulas', () => {
    expect(csv([['=HYPERLINK("bad")', 'a,b', 'line\n2']])).toContain('"\'=HYPERLINK(""bad"")"');
    expect(csv([['a,b']])).toBe('\uFEFF"a,b"');
  });
});

describe('Historical purchase costing', () => {
  it('averages remaining stock and freezes issued profit across later purchases and edits', () => {
    let { state, invoice } = fixture();
    state = applyCommand(state, {
      type: 'purchase',
      purchase: {
        id: 'buy1',
        productId: 'p1',
        quantity: 10,
        unitCost: 700,
        date: today(),
        reference: 'Supplier bill 1',
      },
    });
    expect(state.products[0].cost).toBe(600);
    expect(state.products[0].stock).toBe(20);
    invoice.items[0].costTotal = 1; // Client cost is never authoritative.
    state = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    expect(invoiceProfit(state.invoices[0])).toEqual({ sales: 1800, cost: 1200, profit: 600 });
    state = applyCommand(state, {
      type: 'purchase',
      purchase: {
        id: 'buy2',
        productId: 'p1',
        quantity: 2,
        unitCost: 800,
        date: today(),
        reference: 'Supplier bill 2',
      },
    });
    expect(state.products[0].cost).toBe(620);
    expect(invoiceProfit(state.invoices[0])?.profit).toBe(600);
    state = applyCommand(state, {
      type: 'saveProduct',
      product: { ...state.products[0], cost: 1 },
    });
    expect(state.products[0].cost).toBe(620);
    state = applyCommand(state, { type: 'void', id: invoice.id });
    expect(state.products[0].stock).toBe(22);
    expect(state.products[0].cost).toBeCloseTo((20 * 620 + 1200) / 22, 6);
    expect(invoiceProfit(state.invoices[0])).toBeNull();
  });
  it('does not invent historical costs or allow duplicate/invalid purchases', () => {
    const { state, invoice } = fixture();
    expect(invoiceProfit({ ...invoice, status: 'issued' })).toBeNull();
    const purchase = {
      id: 'buy1',
      productId: 'p1',
      quantity: 1,
      unitCost: 0,
      date: today(),
      reference: 'Free stock',
    };
    const next = applyCommand(state, { type: 'purchase', purchase });
    expect(next.purchases).toHaveLength(1);
    expect(() => applyCommand(next, { type: 'purchase', purchase })).toThrow('already');
    expect(() =>
      applyCommand(state, { type: 'purchase', purchase: { ...purchase, quantity: -1 } }),
    ).toThrow();
  });
});

describe('Draft deletion', () => {
  it('removes only the requested draft without changing stock, counters or issued sales', () => {
    const { state, invoice } = fixture();
    state.invoices = [
      invoice,
      { ...invoice, id: 'issued', status: 'issued', number: 'AE/26-27/0001' },
    ];
    const next = applyCommand(state, { type: 'deleteDraft', id: invoice.id });
    expect(next.invoices.map((i) => i.id)).toEqual(['issued']);
    expect(next.products).toEqual(state.products);
    expect(next.counters).toEqual(state.counters);
    expect(next.audit[0].action).toBe('Draft deleted');
    expect(state.invoices).toHaveLength(2);
    expect(() => applyCommand(next, { type: 'deleteDraft', id: 'issued' })).toThrow(
      'Only an unpaid draft',
    );
  });
});

describe('Invoice rupee round-off', () => {
  it('rounds down, up and exact halves while leaving line taxes intact', () => {
    for (const [price, expected, adjustment] of [
      [100.49, 100, -0.49],
      [100.5, 101, 0.5],
      [100.99, 101, 0.01],
      [100, 100, 0],
      [0.49, 0, -0.49],
      [0.5, 1, 0.5],
    ]) {
      const item = { ...line, qty: 1, price, gst: 0, discount: 0 };
      const t = roundedInvoiceTotals([item], false);
      expect(t.total).toBe(expected);
      expect(t.roundOff).toBe(adjustment);
      expect(t.taxable).toBe(price);
      expect(t.tax).toBe(0);
    }
    const item = { ...line, qty: 3, price: 99.99, gst: 18, discount: 3 };
    for (const interstate of [false, true]) {
      const raw = totals([item], interstate),
        rounded = roundedInvoiceTotals([item], interstate);
      expect(rounded.taxable).toBe(raw.taxable);
      expect(rounded.cgst).toBe(raw.cgst);
      expect(rounded.sgst).toBe(raw.sgst);
      expect(rounded.igst).toBe(raw.igst);
      expect(rounded.total).toBe(Math.round(raw.total));
    }
  });
  it('computes the saved adjustment on the server and uses it for payment limits and balance', () => {
    const { state, invoice } = fixture();
    invoice.items = [{ ...line, qty: 1, price: 100.42, gst: 0, discount: 0 }];
    invoice.roundOff = 0.5;
    const next = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
    const issued = next.invoices[0];
    expect(issued.roundOff).toBe(-0.42);
    expect(invoiceTotals(issued).total).toBe(100);
    expect(balance(issued)).toBe(100);
    const payment = {
      id: 'pay-round',
      invoiceId: issued.id,
      invoiceNumber: '',
      customerName: '',
      amount: 100.01,
      date: today(),
      method: 'Cash',
      reference: '',
    };
    expect(() => applyCommand(next, { type: 'payment', payment })).toThrow('cannot exceed');
    const paid = applyCommand(next, { type: 'payment', payment: { ...payment, amount: 100 } });
    expect(balance(paid.invoices[0])).toBe(0);
    expect(invoiceProfit(issued)?.sales).toBe(100);
  });
  it('preserves legacy issued totals without a saved adjustment', () => {
    const { invoice } = fixture();
    invoice.items = [{ ...line, qty: 1, price: 100.42, gst: 0, discount: 0 }];
    invoice.status = 'issued';
    expect(invoiceTotals(invoice).total).toBe(100.42);
    expect(invoiceTotals(invoice).roundOff).toBe(0);
  });
});

describe('Editable GST-inclusive unit rates', () => {
  it('converts inclusive prices back to a paise unit rate for local and interstate GST', () => {
    for (const interstate of [false, true]) {
      expect(exclusiveUnitRate(118, 18, interstate)).toBe(100);
      expect(inclusiveUnitRate(exclusiveUnitRate(118, 18, interstate), 18, interstate)).toBe(118);
      expect(exclusiveUnitRate(100.49, 0, interstate)).toBe(100.49);
      expect(exclusiveUnitRate(0, 18, interstate)).toBe(0);
    }
    expect(exclusiveUnitRate(99.99, 18, false)).toBe(84.73);
    expect(inclusiveUnitRate(84.73, 18, false)).toBe(99.99);
  });
  it('chooses the nearest actual tax-rounded amount when an exact paise price is impossible', () => {
    const price = exclusiveUnitRate(0.06, 18, false);
    expect(price).toBe(0.05);
    expect(inclusiveUnitRate(price, 18, false)).toBe(0.05);
    for (const interstate of [false, true])
      for (const gst of [0, 5, 12, 18, 28, 40, 100])
        for (let cents = 0; cents < 200; cents++) {
          const target = cents / 100,
            chosen = exclusiveUnitRate(target, gst, interstate);
          const difference = Math.abs(round(inclusiveUnitRate(chosen, gst, interstate) - target));
          expect(difference).toBeLessThanOrEqual(0.01);
        }
  });
  it('rejects invalid prices and GST values', () => {
    for (const [price, gst] of [
      [-1, 18],
      [Infinity, 18],
      [100, NaN],
      [100, -1],
      [100, 101],
      [1e13, 18],
    ])
      expect(() => exclusiveUnitRate(price, gst, false)).toThrow();
  });
});

describe('Product cost corrections', () => {
  it('corrects current cost without changing stock or issued invoice profit', () => {
    const { state: initial, invoice } = fixture();
    const state = applyCommand(initial, { type: 'saveInvoice', invoice, issue: true });
    const historical = invoiceProfit(state.invoices[0]);
    const product = { ...state.products[0] };
    const stock = product.stock;
    const corrected = applyCommand(state, {
      type: 'saveProduct',
      product: { ...product, cost: 450, stock: 999 },
      costCorrection: { previousCost: product.cost, reason: 'Opening cost typo' },
    });
    expect(corrected.products[0].cost).toBe(450);
    expect(corrected.products[0].stock).toBe(stock);
    expect(invoiceProfit(corrected.invoices[0])).toEqual(historical);
    expect(JSON.stringify(corrected.audit)).toContain('Opening cost typo');
  });
  it('rejects a stale correction or a missing reason', () => {
    const { state } = fixture();
    const product = { ...state.products[0], cost: 450 };
    expect(() =>
      applyCommand(state, {
        type: 'saveProduct',
        product,
        costCorrection: { previousCost: 123, reason: 'Opening cost typo' },
      }),
    ).toThrow('Stock cost changed');
    expect(() =>
      applyCommand(state, {
        type: 'saveProduct',
        product,
        costCorrection: { previousCost: state.products[0].cost, reason: '' },
      }),
    ).toThrow('correction reason');
    expect(state.products[0].cost).toBe(500);
  });
});

it('undoes a receipt once, restores balance and retains its audit history', () => {
  const { state, invoice } = fixture();
  const issued = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
  const receipt = {
    id: 'undo-test',
    invoiceId: invoice.id,
    invoiceNumber: '',
    customerName: '',
    amount: 100,
    date: invoice.date,
    method: 'Cash',
    reference: 'test receipt',
  };
  const paid = applyCommand(issued, { type: 'payment', payment: receipt });
  const command = {
    type: 'undoPayment' as const,
    id: receipt.id,
    invoiceId: invoice.id,
    reason: 'Entered by mistake',
  };
  const undone = applyCommand(paid, command);
  expect(undone.invoices[0].paid).toBe(0);
  expect(undone.payments).toHaveLength(0);
  expect(JSON.stringify(undone.audit)).toContain('test receipt');
  expect(() => applyCommand(undone, command)).toThrow();
  expect(applyCommand(undone, { type: 'void', id: invoice.id }).invoices[0].status).toBe('void');
});

it('releases the latest paid invoice number and reissues it exactly once', () => {
  const { state, invoice } = fixture();
  const issued = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
  const receipt = {
    id: 'reopen-test',
    invoiceId: invoice.id,
    invoiceNumber: '',
    customerName: '',
    amount: 100,
    date: invoice.date,
    method: 'Cash',
    reference: '',
  };
  const paid = applyCommand(issued, { type: 'payment', payment: receipt });
  const command = {
    type: 'reopenInvoice' as const,
    id: invoice.id,
    reason: 'Issued by mistake',
    unfiledConfirmed: true as const,
  };
  const reopened = applyCommand(paid, command);
  expect(reopened.invoices[0].status).toBe('draft');
  expect(reopened.invoices[0].number).toBe('DRAFT');
  expect(reopened.invoices[0].paid).toBe(100);
  expect(reopened.products[0].stock).toBe(state.products[0].stock);
  expect(() => applyCommand(reopened, command)).toThrow();
  expect(() => applyCommand(reopened, { type: 'deleteDraft', id: invoice.id })).toThrow();
  const saved = applyCommand(reopened, { type: 'saveInvoice', invoice, issue: false });
  expect(saved.invoices[0].number).toBe('DRAFT');
  const reissued = applyCommand(saved, { type: 'saveInvoice', invoice, issue: true });
  expect(reissued.invoices[0].number).toBe(issued.invoices[0].number);
  expect(reissued.invoices[0].paid).toBe(100);
  expect(reissued.counters).toEqual(issued.counters);
  expect(reissued.products[0].stock).toBe(issued.products[0].stock);
});

it('gives a released number to the next invoice and rejects release of older numbers', () => {
  const { state, invoice } = fixture();
  const first = applyCommand(state, { type: 'saveInvoice', invoice, issue: true });
  const command = {
    type: 'reopenInvoice' as const,
    id: invoice.id,
    reason: 'Accidental issue',
    unfiledConfirmed: true as const,
  };
  const draft = applyCommand(first, command);
  const next = applyCommand(draft, {
    type: 'saveInvoice',
    invoice: { ...invoice, id: 'next-invoice' },
    issue: true,
  });
  expect(next.invoices[0].number).toBe(first.invoices[0].number);
  const final = applyCommand(next, { type: 'saveInvoice', invoice, issue: true });
  expect(final.invoices[0].number).not.toBe(next.invoices[0].number);
  expect(() => applyCommand(final, { ...command, id: 'next-invoice' })).toThrow('latest invoice');
});

it('tracks net draft item changes against the previous save and protects newer changes', () => {
  const { state, invoice } = fixture();
  const extra = { ...line, productId: 'p2', name: 'Extra item', qty: 1 };
  const baseline = { ...invoice, items: [...invoice.items, extra] };
  state.invoices = [baseline]; // Existing draft without recorded history.
  const command = {
    type: 'saveInvoice' as const,
    invoice: { ...invoice, items: [...invoice.items, { ...line, qty: 1 }] },
    issue: false,
    expectedItemUpdateId: null,
  };
  const saved = applyCommand(state, command);
  const update = saved.invoices[0].lastDraftItemUpdate!;
  expect(update.changes).toEqual([
    { action: 'added', name: line.name, quantity: 1, unit: line.unit },
    { action: 'removed', name: extra.name, quantity: 1, unit: extra.unit },
  ]);
  expect(saved.audit[0].draftItemUpdate).toEqual({ ...update, invoiceId: invoice.id });
  expect(() => applyCommand(saved, command)).toThrow('items changed while it was open');
  const noteOnly = applyCommand(saved, {
    ...command,
    invoice: { ...command.invoice, notes: 'Monthly account' },
    expectedItemUpdateId: update.id,
  });
  expect(noteOnly.invoices[0].lastDraftItemUpdate).toEqual(update);
});

it('accepts advance payments on a draft and applies credit as more items are added', () => {
  const { state, invoice } = fixture();
  invoice.items = [{ ...line, qty: 1, price: 100, discount: 0, gst: 0 }];
  const draft = applyCommand(state, { type: 'saveInvoice', invoice, issue: false });
  const payment = {
    id: 'advance-one',
    invoiceId: invoice.id,
    invoiceNumber: '',
    customerName: '',
    amount: 150,
    date: invoice.date,
    method: 'Cash',
    reference: '',
  };
  const paid = applyCommand(draft, { type: 'payment', payment });
  expect(paid.invoices[0].paid).toBe(150);
  expect(paymentBalance(paid.invoices[0])).toBe(0);
  expect(availableCredit(paid.invoices[0])).toBe(50);
  expect(() => applyCommand(paid, { type: 'payment', payment })).toThrow('already');
  const toppedUp = applyCommand(paid, {
    type: 'payment',
    payment: { ...payment, id: 'advance-two', amount: 25 },
  });
  expect(availableCredit(toppedUp.invoices[0])).toBe(75);
  const extraItems = { ...invoice, items: [{ ...invoice.items[0], qty: 2 }] };
  const edited = applyCommand(toppedUp, { type: 'saveInvoice', invoice: extraItems, issue: false });
  expect(edited.invoices[0].paid).toBe(175);
  expect(paymentBalance(edited.invoices[0])).toBe(25);
  expect(availableCredit(edited.invoices[0])).toBe(0);
  const issued = applyCommand(edited, { type: 'saveInvoice', invoice: extraItems, issue: true });
  expect(balance(issued.invoices[0])).toBe(25);
  const undone = applyCommand(paid, {
    type: 'undoPayment',
    id: payment.id,
    invoiceId: invoice.id,
    reason: 'Wrong receipt',
  });
  expect(availableCredit(undone.invoices[0])).toBe(0);
  expect(paymentBalance(undone.invoices[0])).toBe(100);
  expect(() =>
    applyCommand(draft, { type: 'payment', payment: { ...payment, amount: Infinity } }),
  ).toThrow();
  expect(() =>
    applyCommand(paid, {
      type: 'payment',
      payment: { ...payment, id: 'too-large', amount: 1_000_000_000_000 },
    }),
  ).toThrow('supported amount');
});
