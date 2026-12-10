import { beforeEach, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
const mocks = vi.hoisted(() => ({
  gst: vi.fn(),
  billing: vi.fn(),
  getUser: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
  collection: vi.fn(),
  business: vi.fn(),
  link: vi.fn(),
  query: vi.fn(),
}));
vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'gst-helper-verifier' }],
  initializeApp: vi.fn(),
}));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: mocks.gst }) }));
vi.mock('./http/command.js', () => ({
  readBody: async (req: { body: unknown }) => req.body,
  services: () => ({
    auth: { verifyIdToken: mocks.billing, getUser: mocks.getUser },
    database: {
      doc: mocks.business,
      collection: mocks.collection,
    },
  }),
}));
import handler, { linkId } from './http/gst-helper';
const gstin = '08EKGPA4015M1Z8';
async function request(
  body: object,
  token = 'gst-token',
  origin = 'https://gstfilingwebsite.vercel.app',
) {
  let data = '';
  const headers = new Map();
  const res = {
    statusCode: 200,
    setHeader: (k: string, v: string) => headers.set(k, v),
    end: (s: string) => {
      data = s;
    },
  };
  await handler(
    {
      method: 'POST',
      headers: {
        authorization: token ? `Bearer ${token}` : undefined,
        origin,
        host: 'billing-software-agd.vercel.app',
      },
      body,
    } as IncomingMessage & { body: unknown },
    res as unknown as ServerResponse,
  );
  return { status: res.statusCode, data: JSON.parse(data), headers };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.gst.mockResolvedValue({ uid: 'gst-owner' });
  mocks.billing.mockResolvedValue({ uid: 'billing-owner' });
  mocks.getUser.mockResolvedValue({ disabled: false });
  mocks.business.mockReturnValue({ get: async () => ({ data: () => ({ gstin }) }) });
  mocks.link.mockResolvedValue({
    data: () => ({ uid: 'gst-owner', gstin, owner: 'billing-owner' }),
  });
  mocks.query.mockResolvedValue({ size: 0, docs: [] });
  const query = { where: () => query, limit: () => query, get: mocks.query };
  mocks.collection.mockImplementation((path: string) =>
    path === 'gstHelperLinks'
      ? { doc: () => ({ get: mocks.link, set: mocks.set, delete: mocks.remove }) }
      : query,
  );
});
it('requires valid GST authentication and allowed origin', async () => {
  expect((await request({ action: 'invoices', gstin, period: '2026-11' }, '')).status).toBe(401);
  expect((await request({ action: 'link', gstin }, 'token', 'https://evil.example')).status).toBe(
    403,
  );
  mocks.gst.mockRejectedValue(new Error('wrong audience'));
  expect((await request({ action: 'invoices', gstin, period: '2026-11' })).status).toBe(401);
  expect(mocks.collection).not.toHaveBeenCalled();
});
it('links only after both identities and business GSTIN are checked', async () => {
  expect((await request({ action: 'link', gstin })).status).toBe(401);
  expect((await request({ action: 'link', gstin, billingToken: 'billing-token' })).status).toBe(
    200,
  );
  expect(mocks.billing).toHaveBeenCalledWith('billing-token', true);
  expect(mocks.set).toHaveBeenCalledWith(
    expect.objectContaining({ uid: 'gst-owner', owner: 'billing-owner', gstin }),
  );
  mocks.business.mockReturnValue({
    get: async () => ({ data: () => ({ gstin: 'another-business' }) }),
  });
  expect((await request({ action: 'link', gstin, billingToken: 'billing-token' })).status).toBe(
    403,
  );
});
it('cannot use another GST user connection and separates key scopes', async () => {
  expect(linkId('one', gstin)).not.toBe(linkId('two', gstin));
  mocks.link.mockResolvedValue({ data: () => ({ uid: 'someone-else', gstin, owner: 'other' }) });
  expect((await request({ action: 'invoices', gstin, period: '2026-11' })).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});
it('does not query invoices for unlinked or disabled accounts', async () => {
  mocks.link.mockResolvedValueOnce({ data: () => undefined });
  expect((await request({ action: 'invoices', gstin, period: '2026-11' })).data.connected).toBe(
    false,
  );
  mocks.getUser.mockResolvedValue({ disabled: true });
  expect((await request({ action: 'invoices', gstin, period: '2026-11' })).status).toBe(403);
  expect(mocks.query).not.toHaveBeenCalled();
});
it('exports only scoped tax fields without bank or payment data', async () => {
  mocks.query.mockResolvedValue({
    size: 1,
    docs: [
      {
        id: 'invoice-id',
        data: () => ({
          number: 'A1',
          date: '2026-11-01',
          status: 'issued',
          placeOfSupply: '08',
          paid: 100,
          business: { gstin, account: 'private-bank' },
          customer: { name: 'Buyer', type: 'B2C', gstin: '', phone: 'private-phone' },
          items: [
            {
              name: 'Product',
              hsn: '392410',
              qty: 1,
              price: 100,
              gst: 18,
              discount: 0,
              unit: 'PCS',
              costTotal: 50,
            },
          ],
        }),
      },
    ],
  });
  const result = await request({ action: 'invoices', gstin, period: '2026-11' });
  expect(result.status).toBe(200);
  expect(result.data.invoices[0].id).toBe('invoice-id');
  expect(JSON.stringify(result.data)).not.toMatch(/private-bank|private-phone|costTotal|paid/);
  expect(mocks.collection).toHaveBeenCalledWith('workspaces/billing-owner/invoices');
  expect(result.headers.get('Cache-Control')).toBe('no-store');
});
it('unlink revokes the connection and validates period', async () => {
  expect((await request({ action: 'invoices', gstin, period: '../../other' })).status).toBe(400);
  expect((await request({ action: 'unlink', gstin })).data.connected).toBe(false);
  expect(mocks.remove).toHaveBeenCalledOnce();
});
