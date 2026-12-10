import { describe, it, expect, vi } from 'vitest';
vi.mock('../styles.css?inline', async () => ({
  default: await (
    await import('node:fs/promises')
  ).readFile(new URL('../styles.css', import.meta.url), 'utf-8'),
}));
vi.mock('../invoice-templates.css?inline', async () => ({
  default: await (
    await import('node:fs/promises')
  ).readFile(new URL('../invoice-templates.css', import.meta.url), 'utf-8'),
}));
import pdfMake from 'pdfmake/build/pdfmake.js';
import { invoicePdfDefinition } from './invoicePdf';
import { invoicePrintMarkup, invoicePrintCss, PRINT_WIDTH_PX } from './invoicePrint';
import { demoWorkspace } from './seed';
import { invoiceTotals, money, roundedInvoiceTotals } from './billing';
import { INVOICE_TEMPLATES } from './invoiceTemplates';
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
describe('Shared print layout PDFs', () => {
  it('uses the actual invoice document and its print CSS for each selected style', () => {
    const i = demoWorkspace().invoices[0];
    i.status = 'issued';
    i.roundOff = roundedInvoiceTotals(i.items, i.business.state !== i.placeOfSupply).roundOff;
    for (const { id } of INVOICE_TEMPLATES) {
      const html = invoicePrintMarkup(i, id, true);
      expect(html).toContain(`invoice-template-${id}`);
      expect(html).toContain(i.customer.name);
      expect(html).toContain('bill-seller');
      expect(html).toContain('Round off');
      expect(html).not.toContain('Amount received');
      expect(html).not.toContain('Remaining balance');
      expect(html).not.toContain('Balance due');
      expect(html).toContain(money(invoiceTotals(i).total));
    }
    expect(invoicePrintCss).toContain('@media all');
    expect(invoicePrintCss).not.toMatch(/@media\s+print\b/);
    expect(invoicePrintCss).not.toContain('@import');
    expect(invoicePrintCss).toContain('border: 1px solid var(--bill-rule)');
    expect(PRINT_WIDTH_PX).toBeCloseTo(702.99, 1);
  });
  it('includes the received amount and rounded remaining balance in draft PDFs', () => {
    const i = demoWorkspace().invoices[0];
    i.status = 'draft';
    i.items = [{ ...i.items[0], qty: 1, price: 100.42, gst: 0, discount: 0 }];
    i.roundOff = -0.42;
    i.paid = 35;
    i.lastDraftItemUpdate = {
      id: 'update-1',
      at: '2026-11-14T10:00:00.000Z',
      changes: [
        { action: 'added', name: 'Sample carton', quantity: 2, unit: 'BOX' },
        { action: 'removed', name: 'Sample bag', quantity: 1, unit: 'PCS' },
      ],
    };
    for (const { id } of INVOICE_TEMPLATES) {
      const html = invoicePrintMarkup(i, id);
      expect(html).toContain(`<dt>Amount received</dt><dd>${money(35)}</dd>`);
      expect(html).toContain(`<dt>Remaining balance</dt><dd>${money(65)}</dd>`);
      expect(html).toContain('Last item update');
      expect(html).toContain('IST');
      expect(html).toContain('<strong>Added</strong> 2 BOX · Sample carton');
      expect(html).toContain('<strong>Removed</strong> 1 PCS · Sample bag');
      expect(invoicePrintMarkup({ ...i, status: 'issued' }, id)).not.toContain('Last item update');
    }
  });
  it('shows excess draft payments as credit with zero remaining balance', () => {
    const i = demoWorkspace().invoices[0];
    i.items = [{ ...i.items[0], qty: 1, price: 100.42, gst: 0, discount: 0 }];
    i.roundOff = -0.42;
    i.paid = 150;
    for (const { id } of INVOICE_TEMPLATES) {
      const html = invoicePrintMarkup({ ...i, status: 'draft' }, id);
      expect(html).toContain(`<dt>Remaining balance</dt><dd>${money(0)}</dd>`);
      expect(html).toContain(`<dt>Available credit</dt><dd>${money(50)}</dd>`);
      expect(invoicePrintMarkup({ ...i, status: 'issued' }, id)).not.toContain('Available credit');
    }
  });
  it('keeps 12mm page margins and reuses page images without a second invoice layout', () => {
    const doc = invoicePdfDefinition(demoWorkspace().invoices[0], [image, image]);
    expect(doc.pageSize).toBe('A4');
    expect(doc.pageMargins).toEqual([
      (12 * 72) / 25.4,
      (12 * 72) / 25.4,
      (12 * 72) / 25.4,
      (12 * 72) / 25.4,
    ]);
    expect(JSON.stringify(doc.content)).toContain('"pageBreak":"before"');
    expect(doc.footer).toBeUndefined();
    expect(JSON.stringify(doc.content)).not.toContain('table');
  });
  it('creates a real PDF from the rendered page image', async () => {
    const blob = await pdfMake
      .createPdf(invoicePdfDefinition(demoWorkspace().invoices[0], [image]))
      .getBlob();
    expect(blob.type).toBe('application/pdf');
    expect(await blob.slice(0, 5).text()).toBe('%PDF-');
  });
});
