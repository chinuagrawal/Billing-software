import { useEffect, useState } from 'react';
import { Copy, Link2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { draftShareRequest, draftShareUrl } from '../lib/draftSharing';

export function DraftShareActions({ invoiceId }: { invoiceId: string }) {
  const { mode, user } = useStore();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const url = token ? draftShareUrl(token) : '';
  useEffect(() => {
    setToken(null);
    setError('');
    setNotice('');
    if (mode !== 'cloud' || !user) return;
    const controller = new AbortController();
    setBusy(true);
    void user
      .getIdToken()
      .then((authToken) =>
        draftShareRequest<{ token: string | null }>(
          { action: 'status', invoiceId },
          authToken,
          controller.signal,
        ),
      )
      .then((result) => {
        if (!controller.signal.aborted) setToken(result.token);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [invoiceId, mode, user]);
  async function manage(action: 'create' | 'revoke') {
    if (!user) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await draftShareRequest<{ token: string | null }>(
        { action, invoiceId },
        await user.getIdToken(),
      );
      setToken(result.token);
      if (action === 'revoke') setNotice('Sharing stopped. The old link is disabled.');
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="draft-share-actions no-print" aria-label="Live draft link">
      <div>
        <strong>Live draft link</strong>
        <p>
          Clients can view the saved draft, payment entries and current balance. Anyone with this
          link can view this draft.
        </p>
      </div>
      {mode !== 'cloud' ? (
        <p>Sign in to share a saved cloud draft.</p>
      ) : (
        <>
          {url ? (
            <>
              <label>
                Client link
                <input
                  aria-label="Client draft link"
                  readOnly
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <div className="draft-share-buttons">
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => {
                    if (!navigator.clipboard) {
                      setNotice('Select the link above and copy it.');
                      return;
                    }
                    void navigator.clipboard
                      .writeText(url)
                      .then(() => setNotice('Link copied. Paste it in WhatsApp or email.'))
                      .catch(() => setNotice('Select the link above and copy it.'));
                  }}
                >
                  <Copy size={15} />
                  Copy live link
                </button>
                <a
                  className="button secondary"
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open client view
                </a>
                <button
                  className="button secondary danger-text"
                  disabled={busy}
                  onClick={() => void manage('revoke')}
                >
                  Stop sharing
                </button>
              </div>
              <small>
                The same link updates after you save edits or record payments. Available while this
                invoice is a draft.
              </small>
            </>
          ) : (
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void manage('create')}
            >
              <Link2 size={15} />
              {busy ? 'Creating…' : 'Create live draft link'}
            </button>
          )}
        </>
      )}
      {(error || notice) && <p role={error ? 'alert' : 'status'}>{error || notice}</p>}
    </section>
  );
}
