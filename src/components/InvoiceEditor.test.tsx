import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoWorkspace } from '../lib/seed';
import { InvoiceEditor } from './InvoiceEditor';
vi.mock('../lib/store', () => ({ useStore: () => ({ data: demoWorkspace(), execute: vi.fn() }) }));

it('restores private item edits and empty fields without saving the customer draft', () => {
  const initial = demoWorkspace().invoices[0];
  initial.status = 'draft';
  initial.reference = 'Saved reference';
  initial.notes = 'Saved notes';
  const onCheckpoint = vi.fn();
  const html = renderToStaticMarkup(
    <InvoiceEditor
      initial={initial}
      editingSession={{
        invoiceId: initial.id,
        existing: true,
        createdAt: initial.createdAt,
        expectedItemUpdateId: 'original-revision',
        customerId: initial.customer.id,
        date: initial.date,
        dueDate: initial.dueDate,
        place: initial.placeOfSupply,
        reference: '',
        shipping: '',
        notes: '',
        items: [{ ...initial.items[0], name: 'Unfinished item', qty: 8, price: 0 }],
      }}
      onCheckpoint={onCheckpoint}
      onAddProduct={vi.fn()}
      onDone={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(html).toContain('Unfinished item');
  expect(html).toContain('value="8"');
  expect(html).not.toContain('Saved reference');
  expect(html).not.toContain('Saved notes');
  expect(html).toContain('Pause editing');
  expect(html).toContain('Add missing product');
  expect(initial.items[0].name).not.toBe('Unfinished item');
  expect(onCheckpoint).not.toHaveBeenCalled();
});
