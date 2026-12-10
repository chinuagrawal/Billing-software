import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoWorkspace } from '../lib/seed';
import { PaymentForm } from './Forms';
const context = vi.hoisted(() => ({ paid: 150, status: 'draft' as 'draft' | 'issued' }));
vi.mock('../lib/store', () => ({
  useStore: () => {
    const data = demoWorkspace();
    data.invoices = [
      {
        ...data.invoices[0],
        status: context.status,
        paid: context.paid,
        items: [{ ...data.invoices[0].items[0], qty: 1, price: 100, discount: 0, gst: 0 }],
        roundOff: 0,
      },
    ];
    return { data, execute: vi.fn() };
  },
}));
it('offers overpaid drafts for a top-up and removes the remaining-amount input limit', () => {
  context.status = 'draft';
  context.paid = 150;
  const html = renderToStaticMarkup(
    <PaymentForm invoice={demoWorkspace().invoices[0]} onDone={vi.fn()} onCancel={vi.fn()} />,
  );
  expect(html).toContain('Available credit');
  expect(html).toContain('credit on this draft');
  const amount = html.match(/<input[^>]*type="number"[^>]*>/)?.[0];
  expect(amount).toBeDefined();
  expect(amount).not.toContain('max=');
  expect(html).toContain(`value="${demoWorkspace().invoices[0].id}"`);
});
it('keeps the outstanding-amount limit for issued invoices', () => {
  context.status = 'issued';
  context.paid = 25;
  const html = renderToStaticMarkup(
    <PaymentForm invoice={demoWorkspace().invoices[0]} onDone={vi.fn()} onCancel={vi.fn()} />,
  );
  expect(html.match(/<input[^>]*type="number"[^>]*>/)?.[0]).toContain('max="75"');
});
