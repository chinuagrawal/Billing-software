import type { Invoice, LineItem, Workspace, Command, Business } from '../types';
import { draftItemChanges } from './draftItemHistory';

export const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};
export const money = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(n);
export const compactMoney = (n: number) =>
  n >= 100000
    ? `₹${(n / 100000).toFixed(2)}L`
    : n >= 1000
      ? `₹${(n / 1000).toFixed(1)}k`
      : money(n);
export const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
export const dateLabel = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
export const uid = () => crypto.randomUUID();
export const fy = (date: string) => {
  const [year, month] = date.split('-').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
};
export function totals(
  items: Pick<LineItem, 'qty' | 'price' | 'discount' | 'gst'>[],
  interstate: boolean,
) {
  let subtotal = 0,
    discount = 0,
    taxable = 0,
    cgst = 0,
    sgst = 0,
    igst = 0;
  for (const item of items) {
    const gross = round(item.qty * item.price),
      deduction = round((gross * item.discount) / 100),
      base = round(gross - deduction);
    subtotal += gross;
    discount += deduction;
    taxable += base;
    if (interstate) igst += round((base * item.gst) / 100);
    else {
      cgst += round((base * item.gst) / 200);
      sgst += round((base * item.gst) / 200);
    }
  }
  return {
    subtotal: round(subtotal),
    discount: round(discount),
    taxable: round(taxable),
    cgst: round(cgst),
    sgst: round(sgst),
    igst: round(igst),
    tax: round(cgst + sgst + igst),
    total: round(taxable + cgst + sgst + igst),
  };
}
export function inclusiveUnitRate(price: number, gst: number, interstate: boolean) {
  return totals([{ qty: 1, price, discount: 0, gst }], interstate).total;
}
export function exclusiveUnitRate(inclusive: number, gst: number, interstate: boolean) {
  if (
    !Number.isFinite(inclusive) ||
    inclusive < 0 ||
    inclusive > 1e12 ||
    !Number.isFinite(gst) ||
    gst < 0 ||
    gst > 100
  )
    throw new Error('Enter a valid unit price and GST percentage.');
  const target = round(inclusive),
    estimate = target / (1 + gst / 100);
  const cents = Math.round(estimate * 100);
  let best = cents / 100,
    error = Infinity,
    distance = Infinity;
  // Split CGST/SGST rounding can make the straightforward division one paise off.
  // Choose the closest representable paise price using the actual invoice calculation.
  for (let candidate = Math.max(0, cents - 3); candidate <= cents + 3; candidate++) {
    const price = candidate / 100;
    const difference = Math.abs(
      Math.round(inclusiveUnitRate(price, gst, interstate) * 100) - Math.round(target * 100),
    );
    const proximity = Math.abs(price - estimate);
    if (difference < error || (difference === error && proximity < distance)) {
      best = price;
      error = difference;
      distance = proximity;
    }
  }
  return best;
}
export function roundedInvoiceTotals(items: LineItem[], interstate: boolean) {
  const t = totals(items, interstate);
  const total = Math.round(t.total);
  return { ...t, unroundedTotal: t.total, roundOff: round(total - t.total), total };
}
export function invoiceTotals(i: Invoice) {
  const t = totals(i.items, i.business.state !== i.placeOfSupply);
  const roundOff = i.roundOff ?? 0;
  return { ...t, unroundedTotal: t.total, roundOff, total: round(t.total + roundOff) };
}
export function invoiceProfit(i: Invoice) {
  if (i.status !== 'issued' || i.items.some((x) => x.costTotal === undefined)) return null;
  const cost = round(i.items.reduce((sum, x) => sum + x.costTotal!, 0));
  const t = invoiceTotals(i);
  const sales = round(t.taxable + t.roundOff);
  return { cost, sales, profit: round(sales - cost) };
}
export const paymentBalance = (i: Invoice) =>
  i.status !== 'void' ? Math.max(0, round(invoiceTotals(i).total - i.paid)) : 0;
export const availableCredit = (i: Invoice) =>
  i.status !== 'void' ? Math.max(0, round(i.paid - invoiceTotals(i).total)) : 0;
export const balance = (i: Invoice) => (i.status === 'issued' ? paymentBalance(i) : 0);
export const status = (i: Invoice) =>
  i.status === 'draft'
    ? 'Draft'
    : i.status === 'void'
      ? 'Void'
      : balance(i) <= 0
        ? 'Paid'
        : i.dueDate < today()
          ? 'Overdue'
          : i.paid > 0
            ? 'Partially paid'
            : 'Unpaid';
export function validGstin(gstin: string) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin) || !STATES[gstin.slice(0, 2)])
    return false;
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let n = 0; n < 14; n++) {
    const value = chars.indexOf(gstin[n]) * (n % 2 === 0 ? 1 : 2);
    sum += Math.floor(value / 36) + (value % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === gstin[14];
}
function insist(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const finite = (n: number) => Number.isFinite(n);
export function businessSetupError(b: Business): string {
  if (!b.name.trim()) return 'Enter your registered business name.';
  if (!STATES[b.state]) return 'Select your business state.';
  if (!validGstin(b.gstin) || b.gstin.slice(0, 2) !== b.state)
    return 'Enter a valid GSTIN matching your business state.';
  if (!b.address.trim()) return 'Enter your registered address.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) return 'Enter a valid business email.';
  if (!/^\+?\d{10,15}$/.test(b.phone.replace(/[\s()-]/g, '')))
    return 'Enter a valid business phone number.';
  if (!/^[A-Z0-9-]{1,5}$/.test(b.prefix))
    return 'Choose an invoice prefix of 1–5 uppercase letters, numbers or hyphens.';
  if (
    (b.bankName || b.account || b.ifsc) &&
    !(b.bankName.trim() && b.account.trim() && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(b.ifsc))
  )
    return 'Complete the bank name, account number and valid IFSC, or leave all bank fields empty.';
  return '';
}
export function applyCommand(current: Workspace, command: Command): Workspace {
  const state = structuredClone(current);
  const log = (action: string, detail: string) =>
    state.audit.unshift({ id: uid(), action, detail, at: new Date().toISOString() });
  if (command.type === 'saveBusiness') {
    const b = command.business;
    insist(
      !b.invoiceTemplate || ['classic', 'modern', 'minimal'].includes(b.invoiceTemplate),
      'Choose a valid invoice style.',
    );
    if (b.setupCompleted) {
      const problem = businessSetupError(b);
      insist(!problem, problem);
    }
    insist(b.name.trim() && STATES[b.state], 'Business name and state are required.');
    insist(
      /^[A-Z0-9-]{1,5}$/.test(b.prefix),
      'Invoice prefix must contain 1–5 uppercase letters, numbers or hyphens.',
    );
    insist(
      !b.gstin || (validGstin(b.gstin) && b.gstin.slice(0, 2) === b.state),
      'Enter a valid GSTIN matching your business state.',
    );
    state.business = b;
    log('Business updated', b.name);
  }
  if (command.type === 'saveCustomer') {
    const c = command.customer;
    insist(c.name.trim() && STATES[c.state], 'Customer name and state are required.');
    insist(
      c.type !== 'B2B' || (validGstin(c.gstin) && c.gstin.slice(0, 2) === c.state),
      'A B2B customer needs a valid GSTIN matching their state.',
    );
    insist(c.type !== 'B2C' || !c.gstin, 'Use B2B for GST-registered customers.');
    state.customers = [c, ...state.customers.filter((x) => x.id !== c.id)];
    log('Customer saved', c.name);
  }
  if (command.type === 'saveProduct') {
    const p = command.product,
      old = state.products.find((x) => x.id === p.id);
    insist(
      p.name.trim() && p.sku.trim() && /^\d{4,8}$/.test(p.hsn),
      'Name, SKU and a 4–8 digit HSN/SAC are required.',
    );
    insist(
      [p.price, p.cost, p.stock, p.lowStock, p.gst].every((n) => finite(n) && n >= 0) &&
        p.gst <= 100,
      'Product values must be valid positive numbers.',
    );
    insist(
      !state.products.some((x) => x.id !== p.id && x.sku.toLowerCase() === p.sku.toLowerCase()),
      'This SKU is already in use.',
    );
    if (command.costCorrection) {
      insist(old, 'Save the product before correcting its cost.');
      insist(
        old.cost === command.costCorrection.previousCost,
        'Stock cost changed. Reopen the product and try again.',
      );
      insist(
        command.costCorrection.reason.trim().length >= 3 &&
          command.costCorrection.reason.trim().length <= 500,
        'Enter a correction reason (3–500 characters).',
      );
      log(
        'Stock cost corrected',
        `${p.name}: ${money(old.cost)} → ${money(p.cost)} per ${p.unit} · Stock ${old.stock} · ${command.costCorrection.reason.trim()}`,
      );
    }
    state.products = [
      {
        ...p,
        cost: command.costCorrection ? p.cost : (old?.cost ?? p.cost),
        stock: old?.stock ?? p.stock,
      },
      ...state.products.filter((x) => x.id !== p.id),
    ];
    log('Product saved', p.name);
  }
  if (command.type === 'purchase') {
    const purchase = command.purchase;
    const p = state.products.find((x) => x.id === purchase.productId);
    insist(
      p &&
        finite(purchase.quantity) &&
        purchase.quantity > 0 &&
        finite(purchase.unitCost) &&
        purchase.unitCost >= 0,
      'Enter a valid purchase quantity and unit cost.',
    );
    insist(
      /^\d{4}-\d{2}-\d{2}$/.test(purchase.date) && purchase.date <= today(),
      'Choose a purchase date no later than today.',
    );
    insist(
      !(state.purchases || []).some((x) => x.id === purchase.id),
      'This purchase has already been recorded.',
    );
    const newStock = round(p.stock + purchase.quantity);
    insist(
      newStock > p.stock && Number.isSafeInteger(Math.round(newStock * purchase.unitCost * 100)),
      'Purchase exceeds supported quantity or value.',
    );
    p.cost =
      Math.round(
        ((p.stock * p.cost + purchase.quantity * purchase.unitCost) / newStock) * 1000000,
      ) / 1000000;
    p.stock = newStock;
    state.purchases = [structuredClone(purchase), ...(state.purchases || [])];
    log(
      'Purchase received',
      `${p.name}: +${purchase.quantity} at ${money(purchase.unitCost)} · ${purchase.reference}`,
    );
  }
  if (command.type === 'stock') {
    const p = state.products.find((x) => x.id === command.id);
    insist(
      p &&
        finite(command.quantity) &&
        command.quantity !== 0 &&
        p.stock + command.quantity >= 0 &&
        command.reason.trim(),
      'Enter a valid stock change and reason. Stock cannot become negative.',
    );
    p.stock = round(p.stock + command.quantity);
    log(
      'Stock adjusted',
      `${p.name}: ${command.quantity > 0 ? '+' : ''}${command.quantity} · ${command.reason}`,
    );
  }
  if (command.type === 'saveInvoice') {
    const i = structuredClone(command.invoice),
      existing = state.invoices.find((x) => x.id === i.id);
    insist(!existing || existing.status === 'draft', 'An issued invoice cannot be edited.');
    insist(
      command.expectedItemUpdateId === undefined ||
        command.expectedItemUpdateId === (existing?.lastDraftItemUpdate?.id ?? null),
      'This draft’s items changed while it was open. Reopen it and review the latest items before saving.',
    );
    delete i.lastDraftItemUpdate;
    if (existing?.lastDraftItemUpdate) i.lastDraftItemUpdate = existing.lastDraftItemUpdate;
    const reservedNumber =
      existing?.number && existing.number !== 'DRAFT' ? existing.number : undefined;
    insist(
      !reservedNumber ||
        (i.date === existing!.date &&
          i.customer.id === existing!.customer.id &&
          state.business.gstin === existing!.business.gstin),
      'A reopened invoice must keep its date, customer and business GSTIN.',
    );
    delete i.roundOff;
    const customer = state.customers.find((c) => c.id === i.customer.id);
    insist(customer, 'Select a customer.');
    i.customer = structuredClone(customer);
    insist(i.items.length > 0 && i.items.length <= 50, 'Add between 1 and 50 invoice items.');
    insist(
      i.date && i.dueDate >= i.date && i.date <= today(),
      'Invoice date cannot be in the future; due date must follow invoice date.',
    );
    insist(STATES[i.placeOfSupply], 'Select a valid place of supply.');
    for (const item of i.items)
      insist(
        item.name &&
          /^\d{4,8}$/.test(item.hsn) &&
          [item.qty, item.price, item.discount, item.gst].every(finite) &&
          item.qty > 0 &&
          item.price >= 0 &&
          item.discount >= 0 &&
          item.discount <= 100 &&
          item.gst >= 0 &&
          item.gst <= 100,
        'Check item quantities, prices, HSN and tax rates.',
      );
    insist(
      i.items.every((item) => Number.isSafeInteger(Math.round(item.qty * item.price * 100))) &&
        Number.isSafeInteger(Math.round(invoiceTotals(i).total * 100)),
      'Invoice value exceeds the supported currency precision.',
    );
    i.business = structuredClone(state.business);
    i.roundOff = roundedInvoiceTotals(i.items, i.business.state !== i.placeOfSupply).roundOff;
    i.paid = existing?.paid ?? 0;
    insist(
      !command.issue || invoiceTotals(i).total >= i.paid,
      'This draft has available credit. Add the remaining items or correct the recorded payment before issuing. You can keep saving it as a draft.',
    );
    insist(
      !i.paid || existing?.customer.id === i.customer.id,
      'A draft with payments must keep the same customer.',
    );
    insist(
      !i.paid || existing?.date === i.date,
      'A draft with payments must keep the same invoice date.',
    );
    i.items.forEach((item) => {
      delete item.costTotal;
    });
    if (command.issue) {
      insist(
        validGstin(i.business.gstin) &&
          i.business.gstin.slice(0, 2) === i.business.state &&
          i.business.address.trim(),
        'Add your valid GSTIN and business address in Settings before issuing a tax invoice.',
      );
      insist(i.customer.address.trim(), 'Add the customer billing address before issuing.');
      insist(
        i.customer.type !== 'B2B' || validGstin(i.customer.gstin),
        'A valid customer GSTIN is required for B2B.',
      );
      const quantities = new Map<string, number>();
      i.items.forEach((x) =>
        quantities.set(x.productId, (quantities.get(x.productId) || 0) + x.qty),
      );
      for (const [id, qty] of quantities) {
        const p = state.products.find((x) => x.id === id);
        insist(p && p.stock >= qty, `Insufficient stock for ${p?.name || 'a removed product'}.`);
        p.stock = round(p.stock - qty);
      }
      i.items.forEach((item) => {
        const p = state.products.find((x) => x.id === item.productId)!;
        item.costTotal = round(item.qty * p.cost);
      });
      if (reservedNumber) {
        i.number = reservedNumber;
      } else {
        const financialYear = fy(i.date),
          next = (state.counters[financialYear] || 0) + 1;
        insist(next <= 99999, 'Invoice sequence limit reached for this financial year.');
        i.number = `${i.business.prefix}/${financialYear}/${String(next).padStart(4, '0')}`;
        insist(
          i.number.length <= 16,
          'Invoice number exceeds 16 characters. Shorten your invoice prefix in Settings.',
        );
        state.counters[financialYear] = next;
      }
      i.status = 'issued';
      state.payments = state.payments.map((payment) =>
        payment.invoiceId === i.id ? { ...payment, invoiceNumber: i.number } : payment,
      );
      log('Invoice issued', `${i.number} · ${i.customer.name}`);
    } else {
      i.status = 'draft';
      i.number = reservedNumber || 'DRAFT';
      const changes = draftItemChanges(existing?.items ?? [], i.items);
      if (changes.length) {
        const update = { id: uid(), at: new Date().toISOString(), changes };
        i.lastDraftItemUpdate = update;
        state.audit.unshift({
          id: update.id,
          at: update.at,
          action: 'Draft items updated',
          detail: i.customer.name,
          draftItemUpdate: { ...update, invoiceId: i.id },
        });
      } else {
        log('Draft saved', i.customer.name);
      }
    }
    state.invoices = [i, ...state.invoices.filter((x) => x.id !== i.id)];
  }
  if (command.type === 'undoPayment') {
    const payment = state.payments.find((p) => p.id === command.id);
    insist(
      payment && payment.invoiceId === command.invoiceId,
      'Payment entry was already undone or could not be found.',
    );
    const invoice = state.invoices.find((i) => i.id === payment.invoiceId);
    insist(
      invoice && invoice.status !== 'void' && invoice.paid >= payment.amount,
      'Invoice payment balance cannot be adjusted.',
    );
    insist(
      command.reason.trim().length >= 3 && command.reason.trim().length <= 500,
      'Enter a reason (3–500 characters).',
    );
    invoice.paid = round(invoice.paid - payment.amount);
    state.payments = state.payments.filter((p) => p.id !== payment.id);
    log('Payment undone', `${command.reason.trim()} · Original receipt ${JSON.stringify(payment)}`);
  }
  if (command.type === 'payment') {
    const p = command.payment,
      i = state.invoices.find((x) => x.id === p.invoiceId);
    insist(
      i && i.status !== 'void',
      'Payments can only be recorded against drafts or issued invoices.',
    );
    insist(!state.payments.some((x) => x.id === p.id), 'This payment has already been recorded.');
    insist(finite(p.amount) && round(p.amount) > 0, 'Payment must be greater than zero.');
    insist(
      i.status === 'draft' || round(p.amount) <= paymentBalance(i),
      'Payment cannot exceed the balance of an issued invoice.',
    );
    insist(
      round(i.paid + round(p.amount)) <= 1_000_000_000_000 &&
        Number.isSafeInteger(Math.round((i.paid + round(p.amount)) * 100)),
      'Total payments exceed the supported amount.',
    );
    insist(
      p.date >= i.date && p.date <= today(),
      'Payment date must be between the invoice date and today.',
    );
    i.paid = round(i.paid + round(p.amount));
    state.payments.unshift({
      ...p,
      amount: round(p.amount),
      invoiceNumber: i.number,
      customerName: i.customer.name,
    });
    log('Payment received', `${i.number} · ${money(p.amount)}`);
  }
  if (command.type === 'deleteDraft') {
    const invoice = state.invoices.find((x) => x.id === command.id);
    insist(
      invoice && invoice.status === 'draft' && invoice.paid === 0,
      'Only an unpaid draft can be deleted. Issued invoices must be cancelled instead.',
    );
    insist(
      !state.payments.some((p) => p.invoiceId === command.id),
      'A draft with recorded payments cannot be deleted.',
    );
    insist(
      invoice?.number === 'DRAFT',
      'A reopened numbered invoice must be reissued or cancelled, not deleted.',
    );
    state.invoices = state.invoices.filter((x) => x.id !== command.id);
    log('Draft deleted', `${invoice.id} · ${invoice.customer.name}`);
  }
  if (command.type === 'reopenInvoice') {
    const invoice = state.invoices.find((i) => i.id === command.id);
    insist(
      invoice && invoice.status !== 'void' && invoice.number !== 'DRAFT',
      'Only a numbered invoice can release its number.',
    );
    const year = fy(invoice.date);
    const last = state.counters[year] || 0;
    const expected = `${invoice.business.prefix}/${year}/${String(last).padStart(4, '0')}`;
    insist(
      last > 0 && invoice.number === expected,
      'Only the latest invoice number in this financial year can be released. Later invoice numbers already exist.',
    );
    insist(
      command.unfiledConfirmed === true &&
        command.reason.trim().length >= 3 &&
        command.reason.trim().length <= 500,
      'Confirm the invoice is unfiled, has no IRN, and enter a reason.',
    );
    log(
      'Invoice reopened as draft',
      `${command.reason.trim()} · Confirmed unfiled and no IRN · Previous invoice ${JSON.stringify(invoice)}`,
    );
    for (const item of invoice.status === 'issued' ? invoice.items : []) {
      const product = state.products.find((p) => p.id === item.productId);
      insist(product, 'An invoice product is missing. Restore it before reopening.');
      const restored = round(product.stock + item.qty);
      product.cost =
        Math.round(
          ((product.stock * product.cost + (item.costTotal ?? item.qty * product.cost)) /
            restored) *
            1000000,
        ) / 1000000;
      product.stock = restored;
    }
    invoice.status = 'draft';
    invoice.number = 'DRAFT';
    state.counters[year] = last - 1;
    state.payments = state.payments.map((p) =>
      p.invoiceId === invoice.id ? { ...p, invoiceNumber: 'DRAFT' } : p,
    );
  }
  if (command.type === 'void') {
    const i = state.invoices.find((x) => x.id === command.id);
    insist(
      i && i.status === 'issued' && i.paid === 0,
      'Only unpaid issued invoices can be voided. Paid invoices need a credit-note/refund workflow.',
    );
    i.status = 'void';
    i.items.forEach((item) => {
      const p = state.products.find((x) => x.id === item.productId);
      if (p) {
        const restored = round(p.stock + item.qty);
        p.cost =
          Math.round(
            ((p.stock * p.cost + (item.costTotal ?? item.qty * p.cost)) / restored) * 1000000,
          ) / 1000000;
        p.stock = restored;
      }
    });
    log('Invoice voided', `${i.number} · stock restored`);
  }
  return state;
}
export function download(name: string, content: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function csv(rows: (string | number)[][]) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((value) => {
            let s = String(value);
            if (/^[=+@\-\t\r]/.test(s)) s = `'${s}`;
            return `"${s.replaceAll('"', '""')}"`;
          })
          .join(','),
      )
      .join('\r\n')
  );
}
