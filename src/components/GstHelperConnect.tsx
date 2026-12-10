import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';
import { AuthForm } from './Settings';

export function GstHelperConnect() {
  const { user, data, loading } = useStore();
  const params = new URLSearchParams(location.search);
  const origin = params.get('origin') || '';
  const nonce = params.get('nonce') || '';
  const gstin = params.get('gstin') || '';
  const allowed = ['https://gstfilingwebsite.vercel.app', 'http://localhost:5173'].includes(origin);
  const [gstToken, setGstToken] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!allowed || !window.opener || !nonce) return;
    const receive = (event: MessageEvent) => {
      if (
        event.origin === origin &&
        event.source === window.opener &&
        event.data?.nonce === nonce &&
        event.data?.type === 'gst-auth'
      )
        setGstToken(event.data.token);
    };
    window.addEventListener('message', receive);
    window.opener.postMessage({ type: 'billing-ready', nonce }, origin);
    return () => window.removeEventListener('message', receive);
  }, [origin, nonce, allowed]);
  async function connect() {
    if (!user || !gstToken) return;
    setBusy(true);
    try {
      const response = await fetch('/api/gst-helper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gstToken}` },
        body: JSON.stringify({ action: 'link', gstin, billingToken: await user.getIdToken() }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setMessage('Connected. Return to GST Helper.');
      window.opener?.postMessage({ type: 'billing-connected', nonce }, origin);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Connection failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main style={{ maxWidth: 520, margin: '64px auto', padding: 24 }}>
      <h1>Connect to GST Helper</h1>
      {!allowed || !window.opener ? (
        <p>Open this screen using Connect Billing in GST Helper.</p>
      ) : (
        <>
          <p>
            Allow your GST Helper account to read invoices for <strong>{gstin}</strong> by filing
            month. This does not allow changes to your bills.
          </p>
          {loading ? (
            <p>Loading account…</p>
          ) : !user ? (
            <AuthForm onDone={() => {}} />
          ) : (
            <>
              <p>
                Business: {data.business.name} · {data.business.gstin}
              </p>
              <button
                disabled={busy || !gstToken || data.business.gstin !== gstin}
                onClick={connect}
              >
                Connect this business
              </button>
              {data.business.gstin !== gstin && (
                <p>This business GSTIN must match the selected GST Helper client.</p>
              )}
            </>
          )}
          <p>
            Disconnect at any time from GST Helper. Previously saved filing snapshots remain there.
          </p>
          <p role="status">{message}</p>
        </>
      )}
    </main>
  );
}
