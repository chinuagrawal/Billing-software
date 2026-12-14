import type { IncomingMessage, ServerResponse } from 'node:http';
import { services, readBody } from './command.js';
import { DraftShareError, manageDraftShare, readSharedDraft } from '../draftSharing.js';

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  const reply = (status: number, body: object) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(405, { error: 'Use POST.' });
  }
  let body: Record<string, unknown>;
  try {
    body = await readBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
  } catch {
    return reply(400, { error: 'Invalid request.' });
  }
  const viewing = body.action === 'view';
  const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!viewing && !bearer) return reply(401, { error: 'Sign in to manage draft links.' });
  if (viewing && (typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.token)))
    return reply(404, { error: 'This draft link is unavailable.' });
  if (
    !viewing &&
    (!['status', 'create', 'revoke'].includes(String(body.action)) ||
      typeof body.invoiceId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(body.invoiceId))
  )
    return reply(400, { error: 'Invalid draft link request.' });
  try {
    const service = services();
    if (viewing) return reply(200, await readSharedDraft(service.database, body.token as string));
    let owner: string;
    try {
      owner = (await service.auth.verifyIdToken(bearer!, true)).uid;
    } catch {
      return reply(401, { error: 'Your sign-in expired. Sign in again.' });
    }
    return reply(
      200,
      await manageDraftShare(
        service.database,
        owner,
        body.invoiceId as string,
        body.action as 'status' | 'create' | 'revoke',
      ),
    );
  } catch (error) {
    if (error instanceof DraftShareError) return reply(error.status, { error: error.message });
    return reply(503, { error: 'Draft sharing is temporarily unavailable. Please retry.' });
  }
}
