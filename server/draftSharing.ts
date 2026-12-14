import { createHash, randomBytes } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import type { Audit, DraftItemUpdate, Invoice, Payment } from '../src/types.js';
import type { DraftStatement } from '../src/lib/draftSharing.js';

export class DraftShareError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const unavailable = () =>
  new DraftShareError(404, 'This draft link is unavailable. Ask the business for a current link.');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

function publicItemUpdate(update: DraftItemUpdate): DraftItemUpdate {
  return {
    id: update.id,
    at: update.at,
    changes: update.changes.map(({ name, unit, quantity, action }) => ({
      name,
      unit,
      quantity,
      action,
    })),
  };
}

// Return only the customer-facing bill, receipts and item changes. Internal costs, audit logs,
// private notes, other customers and account credentials never enter this response.
export function draftStatement(
  invoice: Invoice,
  payments: Payment[],
  audit: Audit[] = [],
): DraftStatement {
  const updates = [
    ...(invoice.lastDraftItemUpdate ? [invoice.lastDraftItemUpdate] : []),
    ...audit.flatMap(({ draftItemUpdate }) =>
      draftItemUpdate?.invoiceId === invoice.id ? [draftItemUpdate] : [],
    ),
  ];
  const itemHistory = [
    ...new Map(updates.map((update) => [update.id, publicItemUpdate(update)])).values(),
  ].sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  return {
    invoice: {
      id: 'shared-draft',
      number: invoice.number,
      status: 'draft',
      date: invoice.date,
      dueDate: invoice.dueDate,
      placeOfSupply: invoice.placeOfSupply,
      createdAt: invoice.createdAt,
      paid: invoice.paid,
      ...(invoice.roundOff !== undefined ? { roundOff: invoice.roundOff } : {}),
      reference: invoice.reference,
      shippingAddress: '',
      notes: '',
      business: {
        name: invoice.business.name,
        gstin: invoice.business.gstin,
        state: invoice.business.state,
        address: invoice.business.address,
        phone: invoice.business.phone,
        email: invoice.business.email,
        invoiceTemplate: invoice.business.invoiceTemplate || 'classic',
        bankName: '',
        account: '',
        ifsc: '',
        upi: '',
        terms: '',
        prefix: '',
      },
      customer: {
        id: 'customer',
        name: invoice.customer.name,
        type: invoice.customer.type,
        gstin: invoice.customer.gstin,
        state: invoice.customer.state,
        address: invoice.customer.address,
        email: '',
        phone: '',
      },
      items: invoice.items.map(({ name, hsn, unit, qty, price, discount, gst }) => ({
        productId: '',
        name,
        hsn,
        unit,
        qty,
        price,
        discount,
        gst,
      })),
      ...(invoice.lastDraftItemUpdate
        ? {
            lastDraftItemUpdate: publicItemUpdate(invoice.lastDraftItemUpdate),
          }
        : {}),
    },
    payments: payments
      .map(({ id, date, method, amount, reference }) => ({ id, date, method, amount, reference }))
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    itemHistory,
    checkedAt: new Date().toISOString(),
  };
}

export async function manageDraftShare(
  database: Firestore,
  owner: string,
  invoiceId: string,
  action: 'status' | 'create' | 'revoke',
) {
  const root = database.collection('workspaces').doc(owner);
  const shareRef = root.collection('draftShares').doc(invoiceId);
  // Generated once per operation, so Firestore retries use the same token.
  const newToken = randomBytes(32).toString('base64url');
  return database.runTransaction(async (tx) => {
    const lifecycle = await tx.get(database.collection('accountLifecycle').doc(owner));
    if (lifecycle.exists) throw unavailable();
    const invoiceSnap = await tx.get(root.collection('invoices').doc(invoiceId));
    const shareSnap = await tx.get(shareRef);
    const invoice = invoiceSnap.data() as Invoice | undefined;
    if (!invoice) throw unavailable();
    const previous = shareSnap.data();
    if (action === 'revoke') {
      if (previous?.token)
        tx.delete(database.collection('draftLinks').doc(tokenHash(previous.token)));
      tx.delete(shareRef);
      return { token: null };
    }
    if (invoice.status !== 'draft')
      throw new DraftShareError(422, 'Live links are available for saved drafts.');
    const current =
      previous?.customerId === invoice.customer.id ? (previous.token as string) : null;
    if (action === 'status') return { token: current };
    if (current) return { token: current };
    if (previous?.token)
      tx.delete(database.collection('draftLinks').doc(tokenHash(previous.token)));
    tx.set(shareRef, {
      token: newToken,
      customerId: invoice.customer.id,
      createdAt: new Date().toISOString(),
    });
    tx.set(database.collection('draftLinks').doc(tokenHash(newToken)), {
      owner,
      invoiceId,
      customerId: invoice.customer.id,
    });
    return { token: newToken };
  });
}

export async function readSharedDraft(database: Firestore, token: string) {
  return database.runTransaction(async (tx) => {
    const linkSnap = await tx.get(database.collection('draftLinks').doc(tokenHash(token)));
    const link = linkSnap.data();
    if (!link) throw unavailable();
    const root = database.collection('workspaces').doc(link.owner);
    const lifecycle = await tx.get(database.collection('accountLifecycle').doc(link.owner));
    const invoiceSnap = await tx.get(root.collection('invoices').doc(link.invoiceId));
    const shareSnap = await tx.get(root.collection('draftShares').doc(link.invoiceId));
    const invoice = invoiceSnap.data() as Invoice | undefined;
    if (
      lifecycle.exists ||
      !invoice ||
      invoice.status !== 'draft' ||
      invoice.customer.id !== link.customerId ||
      shareSnap.data()?.token !== token
    )
      throw unavailable();
    const payments = await tx.get(
      root.collection('payments').where('invoiceId', '==', link.invoiceId),
    );
    const history = await tx.get(
      root.collection('audit').where('draftItemUpdate.invoiceId', '==', link.invoiceId),
    );
    return draftStatement(
      invoice,
      payments.docs.map((doc) => doc.data() as Payment),
      history.docs.map((doc) => doc.data() as Audit),
    );
  });
}
