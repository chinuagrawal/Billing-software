import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { services, readBody } from './command.js';
import { validGstin } from '../../src/lib/billing.js';
import type { Invoice } from '../../src/types.js';

const origins = new Set(['https://gstfilingwebsite.vercel.app', 'http://localhost:5173']);
export function linkId(uid: string, gstin: string) {
  return createHash('sha256')
    .update(JSON.stringify([uid, gstin]))
    .digest('hex');
}
export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const origin = req.headers.origin;
  if (origin && origins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  }
  const reply = (status: number, body: object) => {
    res.statusCode = status;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };
  // The billing connection page makes same-origin calls. Others use the fixed allowlist.
  const sameOrigin =
    origin === `https://${req.headers.host}` || origin === `http://${req.headers.host}`;
  if (origin && !origins.has(origin) && !sameOrigin)
    return reply(403, { error: 'Origin not allowed.' });
  if (req.method === 'OPTIONS') return reply(204, {});
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return reply(401, { error: 'Sign in to GST Helper.' });
  try {
    const app =
      getApps().find((a) => a.name === 'gst-helper-verifier') ||
      initializeApp({ projectId: 'gstfiling-66d45' }, 'gst-helper-verifier');
    let uid: string;
    try {
      uid = (await getAuth(app).verifyIdToken(token)).uid;
    } catch {
      return reply(401, { error: 'GST Helper sign-in expired. Sign in again.' });
    }
    const body = (await readBody(req)) as Record<string, unknown>;
    const gstin = String(body.gstin || '');
    if (!validGstin(gstin)) return reply(400, { error: 'Invalid supplier GSTIN.' });
    const service = services();
    const link = service.database.collection('gstHelperLinks').doc(linkId(uid, gstin));
    if (body.action === 'unlink') {
      await link.delete();
      return reply(200, { connected: false });
    }
    if (body.action === 'link') {
      if (typeof body.billingToken !== 'string')
        return reply(401, { error: 'Sign in to Billing.' });
      let owner: string;
      try {
        owner = (await service.auth.verifyIdToken(body.billingToken, true)).uid;
      } catch {
        return reply(401, { error: 'Billing sign-in expired.' });
      }
      const business = await service.database.doc(`workspaces/${owner}/settings/business`).get();
      if (business.data()?.gstin !== gstin)
        return reply(403, { error: 'This billing account does not own the selected GSTIN.' });
      await link.set({ uid, gstin, owner, connectedAt: new Date().toISOString() });
      return reply(200, { connected: true });
    }
    if (body.action !== 'invoices') return reply(400, { error: 'Unknown action.' });
    const month = String(body.period || '');
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))
      return reply(400, { error: 'Invalid filing month.' });
    const linked = (await link.get()).data();
    if (!linked) return reply(200, { connected: false, invoices: [] });
    if (linked.uid !== uid || linked.gstin !== gstin)
      return reply(403, { error: 'Account connection mismatch.' });
    const account = await service.auth.getUser(linked.owner);
    if (account.disabled) return reply(403, { error: 'Billing account is disabled.' });
    const snap = await service.database
      .collection(`workspaces/${linked.owner}/invoices`)
      .where('date', '>=', `${month}-01`)
      .where('date', '<=', `${month}-31`)
      .limit(10001)
      .get();
    if (snap.size > 10000)
      return reply(422, { error: 'This month exceeds the 10,000 invoice sync limit.' });
    const invoices = snap.docs
      .map((d) => ({ ...d.data(), id: d.id }) as Invoice)
      .filter((i) => i.business.gstin === gstin);
    // Only export tax-related fields. Addresses, payment data and bank details stay in Billing.
    return reply(200, {
      connected: true,
      syncedAt: new Date().toISOString(),
      invoices: invoices.map((i) => ({
        id: i.id,
        number: i.number,
        date: i.date,
        status: i.status,
        gstin: i.business.gstin,
        placeOfSupply: i.placeOfSupply,
        customerType: i.customer.type,
        customerGstin: i.customer.gstin,
        customerName: i.customer.name,
        roundOff: i.roundOff || 0,
        items: i.items.map(({ name, hsn, unit, qty, price, discount, gst }) => ({
          name,
          hsn,
          unit,
          qty,
          price,
          discount,
          gst,
        })),
      })),
    });
  } catch {
    return reply(503, {
      error: 'Billing sync could not finish. Retry; existing saved invoices have not been changed.',
    });
  }
}
