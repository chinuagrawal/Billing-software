import { beforeEach, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
const mocks = vi.hoisted(() => ({
  services: vi.fn(),
  manage: vi.fn(),
  view: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('./http/command', () => ({
  services: mocks.services,
  readBody: async (req: any) => req.body,
}));
vi.mock('./draftSharing', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  manageDraftShare: mocks.manage,
  readSharedDraft: mocks.view,
}));
import handler from './http/draft-share';
beforeEach(() => {
  vi.clearAllMocks();
  mocks.services.mockReturnValue({ auth: { verifyIdToken: mocks.verify }, database: {} });
  mocks.verify.mockResolvedValue({ uid: 'verified-owner' });
});
async function request(body: object, authorization?: string) {
  let output = '';
  const headers = new Map();
  const res = {
    statusCode: 200,
    setHeader: (key: string, value: string) => headers.set(key, value),
    end: (value: string) => {
      output = value;
    },
  };
  await handler(
    { method: 'POST', headers: { authorization }, body } as IncomingMessage & { body: object },
    res as unknown as ServerResponse,
  );
  return { status: res.statusCode, headers, body: JSON.parse(output) };
}
it('requires authenticated owner for link management', async () => {
  expect((await request({ action: 'create', invoiceId: 'draft1' })).status).toBe(401);
  expect(mocks.manage).not.toHaveBeenCalled();
  mocks.manage.mockResolvedValue({ token: 'b'.repeat(43) });
  const response = await request(
    { action: 'create', invoiceId: 'draft1', owner: 'other' },
    'Bearer valid',
  );
  expect(response.status).toBe(200);
  expect(mocks.manage).toHaveBeenCalledWith({}, 'verified-owner', 'draft1', 'create');
  expect(response.headers.get('Cache-Control')).toContain('no-store');
});
it('only public view accepts token access and validates tokens and document paths', async () => {
  mocks.view.mockResolvedValue({ invoice: {}, payments: [] });
  expect((await request({ action: 'view', token: 'b'.repeat(43) })).status).toBe(200);
  expect(mocks.verify).not.toHaveBeenCalled();
  expect((await request({ action: 'view', token: '../bad' })).status).toBe(404);
  expect((await request({ action: 'create', invoiceId: '../other' }, 'Bearer valid')).status).toBe(
    400,
  );
  mocks.verify.mockRejectedValue(new Error('expired'));
  expect((await request({ action: 'revoke', invoiceId: 'draft1' }, 'Bearer expired')).status).toBe(
    401,
  );
});
