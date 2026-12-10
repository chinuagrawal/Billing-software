import { useEffect, useState } from 'react';
import { Trash2, FileCheck2, Save, Info } from 'lucide-react';
import type { Invoice, LineItem } from '../types';
import { useStore } from '../lib/store';
import {
  dateLabel,
  money,
  totals,
  today,
  uid,
  roundedInvoiceTotals,
  inclusiveUnitRate,
  round,
} from '../lib/billing';
import { Field, StateSelect } from './ui';
import { InclusiveRateInput } from './InclusiveRateInput';
import type { InvoiceEditingSession } from '../lib/invoiceEditingSession';

export function InvoiceEditor({
  initial,
  editingSession,
  onCheckpoint,
  onAddProduct,
  onDone,
  onCancel,
}: {
  initial?: Invoice;
  editingSession?: InvoiceEditingSession;
  onCheckpoint: (session: InvoiceEditingSession) => void;
  onAddProduct: (invoiceId: string) => void;
  onDone: (text: string, invoiceId: string) => void;
  onCancel: () => void;
}) {
  const { data, execute } = useStore();
  const [invoiceId] = useState(() => editingSession?.invoiceId || initial?.id || uid());
  const [createdAt] = useState(
    () => editingSession?.createdAt || initial?.createdAt || new Date().toISOString(),
  );
  const [customerId, setCustomerId] = useState(
    editingSession?.customerId ?? initial?.customer.id ?? '',
  );
  const [date, setDate] = useState(editingSession?.date ?? initial?.date ?? today()),
    [dueDate, setDueDate] = useState(editingSession?.dueDate ?? initial?.dueDate ?? today()),
    [place, setPlace] = useState(
      editingSession?.place ?? initial?.placeOfSupply ?? data.business.state,
    );
  const [reference, setReference] = useState(editingSession?.reference ?? initial?.reference ?? ''),
    [shipping, setShipping] = useState(editingSession?.shipping ?? initial?.shippingAddress ?? ''),
    [notes, setNotes] = useState(editingSession?.notes ?? initial?.notes ?? '');
  const [items, setItems] = useState<LineItem[]>(editingSession?.items ?? initial?.items ?? []),
    [suggestionsOpen, setSuggestionsOpen] = useState(false),
    [activeSuggestion, setActiveSuggestion] = useState(0),
    [productSearch, setProductSearch] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [expectedItemUpdateId] = useState(
    editingSession
      ? editingSession.expectedItemUpdateId
      : (initial?.lastDraftItemUpdate?.id ?? null),
  );
  const [existing] = useState(
    editingSession?.existing ?? data.invoices.some((invoice) => invoice.id === initial?.id),
  );
  useEffect(() => {
    onCheckpoint({
      invoiceId,
      existing,
      createdAt,
      expectedItemUpdateId,
      customerId,
      date,
      dueDate,
      place,
      reference,
      shipping,
      notes,
      items,
    });
  }, [
    invoiceId,
    existing,
    createdAt,
    expectedItemUpdateId,
    customerId,
    date,
    dueDate,
    place,
    reference,
    shipping,
    notes,
    items,
    onCheckpoint,
  ]);
  const searchTerms = productSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingProducts = data.products.filter((p) => {
    const searchable = `${p.name} ${p.sku} ${p.hsn}`.toLowerCase();
    return searchTerms.every((term) => searchable.includes(term));
  });
  const received =
    data.invoices.find((invoice) => invoice.id === invoiceId)?.paid ?? initial?.paid ?? 0;
  const customer = data.customers.find((c) => c.id === customerId),
    sum = roundedInvoiceTotals(items, place !== data.business.state);
  const update = (index: number, key: keyof LineItem, value: string | number) =>
    setItems(items.map((item, n) => (n === index ? { ...item, [key]: value } : item)));
  const add = (product: string) => {
    const p = data.products.find((p) => p.id === product);
    if (!p) return;
    setItems([
      ...items,
      {
        productId: p.id,
        name: p.name,
        hsn: p.hsn,
        unit: p.unit,
        qty: 1,
        price: p.price,
        gst: p.gst,
        discount: 0,
      },
    ]);
    setSuggestionsOpen(false);
    setProductSearch('');
    setActiveSuggestion(0);
  };
  async function save(issue: boolean) {
    setError('');
    if (!customer) {
      setError('Select a customer before saving.');
      return;
    }
    setBusy(true);
    try {
      await execute({
        type: 'saveInvoice',
        issue,
        expectedItemUpdateId,
        invoice: {
          id: invoiceId,
          number: 'DRAFT',
          customer: { ...customer },
          business: { ...data.business },
          date,
          dueDate,
          placeOfSupply: place,
          shippingAddress: shipping || customer.address,
          reference,
          items,
          notes,
          status: 'draft',
          paid: 0,
          createdAt,
        },
      });
      onDone(
        issue
          ? 'Invoice issued and inventory updated.'
          : 'Draft saved. You can come back to it anytime.',
        invoiceId,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="editor-body">
      <div className="editor-intro">
        <span className="document-icon">
          <FileCheck2 size={22} />
        </span>
        <div>
          <strong>{data.business.name}</strong>
          <p>Tax invoice · {initial?.number || 'Number assigned when issued'}</p>
        </div>
        <span className="tiny-tag">INR ₹</span>
      </div>
      {data.customers.length === 0 || data.products.length === 0 ? (
        <div className="info-banner">
          <Info size={18} />
          Add at least one customer and product before creating your first invoice.
        </div>
      ) : null}
      <div className="invoice-editing-note">
        <span>Unfinished edits are kept privately in this tab until you save.</span>
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => onAddProduct(invoiceId)}
        >
          Add missing product
        </button>
      </div>
      <div className="form-grid three">
        <Field label="Bill to *">
          <select
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              const c = data.customers.find((c) => c.id === e.target.value);
              if (c) {
                setPlace(c.state);
                setShipping(c.address);
              }
            }}
          >
            <option value="">Select customer</option>
            {data.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.type}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Invoice date *">
          <input
            type="date"
            max={today()}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              if (dueDate < e.target.value) setDueDate(e.target.value);
            }}
          />
        </Field>
        <Field label="Due date *">
          <input
            type="date"
            min={date}
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </Field>
        <Field label="Place of supply *">
          <StateSelect value={place} onChange={setPlace} />
        </Field>
        <Field label="Reference number">
          <input
            placeholder="e.g. PO-1001"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
      </div>
      {customer && (
        <div className="customer-preview">
          <strong>{customer.type} customer</strong>
          <span>{customer.gstin || 'Unregistered consumer'}</span>
          <span>
            {customer.address || 'Billing address missing — update the customer before issuing.'}
          </span>
        </div>
      )}
      <div className="items-heading">
        <h3>Invoice items</h3>
        <span>Unit rates shown before discount</span>
      </div>
      <div
        className="invoice-product-search"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setSuggestionsOpen(false);
        }}
      >
        <Field label="Search products">
          <input
            type="text"
            role="combobox"
            aria-label="Search products"
            aria-autocomplete="list"
            aria-expanded={suggestionsOpen}
            aria-controls="invoice-product-suggestions"
            aria-activedescendant={
              suggestionsOpen && matchingProducts[activeSuggestion]
                ? `product-suggestion-${activeSuggestion}`
                : undefined
            }
            autoComplete="off"
            placeholder="Type a product name, SKU or HSN…"
            value={productSearch}
            onFocus={() => setSuggestionsOpen(true)}
            onChange={(e) => {
              setProductSearch(e.target.value);
              setActiveSuggestion(0);
              setSuggestionsOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSuggestionsOpen(false);
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setSuggestionsOpen(true);
                const next = Math.max(
                  0,
                  Math.min(
                    matchingProducts.length - 1,
                    activeSuggestion + (e.key === 'ArrowDown' ? 1 : -1),
                  ),
                );
                setActiveSuggestion(next);
                document
                  .getElementById(`product-suggestion-${next}`)
                  ?.scrollIntoView({ block: 'nearest' });
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (suggestionsOpen && matchingProducts[activeSuggestion])
                  add(matchingProducts[activeSuggestion].id);
              }
            }}
          />
        </Field>
        {suggestionsOpen && (
          <div
            className="invoice-product-suggestions"
            id="invoice-product-suggestions"
            role="listbox"
            aria-label="Matching products"
          >
            {matchingProducts.length === 0 && <p role="status">No matching products</p>}
            {matchingProducts.map((p, index) => (
              <div
                key={p.id}
                id={`product-suggestion-${index}`}
                role="option"
                aria-selected={activeSuggestion === index}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveSuggestion(index)}
                onClick={() => add(p.id)}
              >
                <strong>{p.name}</strong>
                <small>
                  {p.sku} · HSN {p.hsn} · {p.stock} {p.unit} in stock
                </small>
                <span>
                  {money(inclusiveUnitRate(p.price, p.gst, place !== data.business.state))} incl.
                  GST
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="table-scroll editor-table">
        <table>
          <thead>
            <tr>
              <th>Item / HSN</th>
              <th>Qty</th>
              <th>Rate excl. GST ₹</th>
              <th>Rate incl. GST</th>
              <th>Disc. %</th>
              <th>GST %</th>
              <th>Amount incl. GST</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={index}>
                <td>
                  <strong>{item.name}</strong>
                  <small>
                    {item.hsn} · {item.unit}
                  </small>
                </td>
                <td>
                  <input
                    aria-label={`Quantity for ${item.name}`}
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={item.qty}
                    onChange={(e) => update(index, 'qty', Number(e.target.value))}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Price for ${item.name}`}
                    type="number"
                    min="0"
                    step="0.01"
                    value={item.price}
                    onChange={(e) => update(index, 'price', Number(e.target.value))}
                  />
                </td>
                <td className="amount gst-inclusive-rate">
                  <InclusiveRateInput
                    item={item}
                    interstate={place !== data.business.state}
                    onPrice={(price) => update(index, 'price', price)}
                  />
                </td>
                <td>
                  <input
                    aria-label={`Discount for ${item.name}`}
                    type="number"
                    min="0"
                    max="100"
                    value={item.discount}
                    onChange={(e) => update(index, 'discount', Number(e.target.value))}
                  />
                </td>
                <td>
                  <input
                    aria-label={`GST for ${item.name}`}
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={item.gst}
                    onChange={(e) => update(index, 'gst', Number(e.target.value))}
                  />
                </td>
                <td className="amount">
                  {money(totals([item], place !== data.business.state).total)}
                </td>
                <td>
                  <button
                    className="icon-button danger-text"
                    aria-label={`Remove ${item.name}`}
                    onClick={() => setItems(items.filter((_, n) => n !== index))}
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && (
          <div className="items-empty">Add products above to start building your invoice.</div>
        )}
      </div>
      {items.length > 0 && (
        <p className="form-hint">
          Unit rates are before discount. Each line amount includes GST after discount and line
          rounding. Edit either unit rate to update the other. GST rounding may adjust the inclusive
          rate by a paise.
        </p>
      )}
      <div className="invoice-bottom">
        <div className="invoice-notes">
          <Field label="Delivery address">
            <textarea
              rows={2}
              value={shipping}
              onChange={(e) => setShipping(e.target.value)}
              placeholder="Same as billing address"
            />
          </Field>
          <Field label="Notes for your customer">
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add a delivery note or payment instruction…"
            />
          </Field>
          <p className="form-hint">
            <Info size={14} />
            Issuing an invoice reserves its number and deducts stock. Issued invoices are locked.
          </p>
        </div>
        <div className="totals-box">
          <div>
            <span>Subtotal</span>
            <strong>{money(sum.subtotal)}</strong>
          </div>
          <div>
            <span>Discount</span>
            <strong>− {money(sum.discount)}</strong>
          </div>
          <div>
            <span>Taxable value</span>
            <strong>{money(sum.taxable)}</strong>
          </div>
          {place !== data.business.state ? (
            <div>
              <span>IGST</span>
              <strong>{money(sum.igst)}</strong>
            </div>
          ) : (
            <>
              <div>
                <span>CGST</span>
                <strong>{money(sum.cgst)}</strong>
              </div>
              <div>
                <span>{['04', '26', '31', '35', '38'].includes(place) ? 'UTGST' : 'SGST'}</span>
                <strong>{money(sum.sgst)}</strong>
              </div>
            </>
          )}
          <div>
            <span>Round off</span>
            <strong>
              {sum.roundOff > 0 ? '+' : ''}
              {money(sum.roundOff)}
            </strong>
          </div>
          <div className="grand-total">
            <span>Total amount</span>
            <strong>{money(sum.total)}</strong>
          </div>
          {received > 0 && (
            <>
              <div>
                <span>Amount received</span>
                <strong>{money(received)}</strong>
              </div>
              <div>
                <span>Remaining balance</span>
                <strong>{money(Math.max(0, round(sum.total - received)))}</strong>
              </div>
              {received > sum.total && (
                <div>
                  <span>Available credit</span>
                  <strong>{money(round(received - sum.total))}</strong>
                </div>
              )}
            </>
          )}
          <small>Due on {dueDate ? dateLabel(dueDate) : '—'}</small>
        </div>
      </div>
      {error && (
        <div role="alert" className="error-banner">
          {error}
        </div>
      )}
      <div className="modal-actions">
        <button className="button secondary" disabled={busy} onClick={onCancel}>
          Pause editing
        </button>
        <div>
          <button className="button secondary" disabled={busy} onClick={() => save(false)}>
            <Save size={16} />
            Save draft
          </button>
          <button className="button primary" disabled={busy} onClick={() => save(true)}>
            <FileCheck2 size={16} />
            {busy ? 'Saving…' : 'Issue invoice'}
          </button>
        </div>
      </div>
    </div>
  );
}
