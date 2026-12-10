import {
  ArrowRight,
  Building2,
  Check,
  FileText,
  Link2,
  LoaderCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import './GstHelperConnect.css';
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
  const [connected, setConnected] = useState(false);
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
    setMessage('');
    setBusy(true);
    try {
      const response = await fetch('/api/gst-helper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gstToken}` },
        body: JSON.stringify({ action: 'link', gstin, billingToken: await user.getIdToken() }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setConnected(true);
      setMessage('Connected. Return to GST Helper.');
      window.opener?.postMessage({ type: 'billing-connected', nonce }, origin);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Connection failed.');
    } finally {
      setBusy(false);
    }
  }
  const validWindow = allowed && !!window.opener && !!nonce;
  const matches = data.business.gstin === gstin;
  return (
    <main className="gst-connect">
      <div className="gst-connect-shell">
        <header className="gst-connect-top">
          <span>
            <span className="gst-connect-brand">G</span> GST Helper
          </span>
          <span>
            <ShieldCheck size={14} /> Secure connection
          </span>
        </header>
        <section className="gst-connect-card">
          <div className="gst-connect-apps" aria-hidden="true">
            <span>
              <Building2 size={27} />
            </span>
            <i>
              <Link2 size={18} />
            </i>
            <span className="gst-connect-g">G</span>
          </div>
          <p className="gst-connect-eyebrow">BILLING + GST HELPER</p>
          <h1>{connected ? 'You’re connected.' : 'Your invoices. One return.'}</h1>
          <p className="gst-connect-intro">
            {connected
              ? 'Your billing invoices are ready to sync with your filing month.'
              : 'Bring your billing invoices and marketplace reports together, without entering the same details twice.'}
          </p>
          <ol className="gst-connect-steps" aria-label="Connection progress">
            <li className={user ? 'complete' : 'active'}>
              <span>{user ? <Check size={12} /> : '1'}</span>Sign in
            </li>
            <li className={connected ? 'complete' : user ? 'active' : ''}>
              <span>{connected ? <Check size={12} /> : '2'}</span>Connect
            </li>
            <li className={connected ? 'active' : ''}>
              <span>3</span>Sync invoices
            </li>
          </ol>
          {!validWindow ? (
            <div className="gst-connect-note" role="status">
              <Link2 size={20} />
              <div>
                <strong>Start from your filing workspace</strong>
                <p>Open a client and month in GST Helper, then choose Connect billing account.</p>
              </div>
            </div>
          ) : connected ? (
            <div className="gst-connect-success" role="status">
              <Check size={26} />
              <strong>Business connected</strong>
              <p>{message}</p>
              <button onClick={() => window.close()}>
                Return to GST Helper <ArrowRight size={17} />
              </button>
            </div>
          ) : (
            <>
              <div className="gst-connect-business">
                <span className="gst-connect-business-icon">
                  <Building2 size={21} />
                </span>
                <div>
                  <small>{user ? 'BUSINESS TO CONNECT' : 'SELECTED GST HELPER CLIENT'}</small>
                  <strong>
                    {user
                      ? data.business.name || 'Your business'
                      : 'Sign in to your billing account'}
                  </strong>
                  <code>{user ? data.business.gstin || 'GSTIN not configured' : gstin}</code>
                </div>
                {user && matches && (
                  <span className="gst-connect-match">
                    <Check size={12} /> GSTIN matched
                  </span>
                )}
              </div>
              {loading ? (
                <div className="gst-connect-loading" role="status">
                  <LoaderCircle className="gst-connect-spin" size={20} /> Loading your billing
                  account…
                </div>
              ) : !user ? (
                <div className="gst-connect-auth">
                  <h2>Sign in to continue</h2>
                  <p>Use the account where you create your bills.</p>
                  <AuthForm onDone={() => {}} />
                </div>
              ) : (
                <>
                  <div className="gst-connect-permissions">
                    <div>
                      <FileText size={18} />
                      <p>
                        <strong>Read invoices for the selected month</strong>
                        <span>Invoice numbers, buyer GSTINs, items and tax amounts.</span>
                      </p>
                    </div>
                    <div>
                      <ShieldCheck size={18} />
                      <p>
                        <strong>Your billing records stay in your control</strong>
                        <span>GST Helper can read invoices. It cannot edit your bills.</span>
                      </p>
                    </div>
                  </div>
                  {!matches && (
                    <div className="gst-connect-error" role="alert">
                      This business does not match GSTIN {gstin}. Sign in with the billing account
                      for that business.
                    </div>
                  )}
                  {matches && !gstToken && (
                    <p className="gst-connect-wait" role="status">
                      Waiting for GST Helper. Keep the original window open.
                    </p>
                  )}
                  <button
                    className="gst-connect-primary"
                    disabled={busy || !gstToken || !matches}
                    onClick={connect}
                  >
                    {busy ? (
                      <>
                        <LoaderCircle className="gst-connect-spin" size={18} /> Connecting…
                      </>
                    ) : (
                      <>
                        Connect this business <ArrowRight size={18} />
                      </>
                    )}
                  </button>
                </>
              )}
              {message && (
                <div className="gst-connect-error" role="alert">
                  {message}
                </div>
              )}
            </>
          )}
          <button className="gst-connect-cancel" onClick={() => window.close()}>
            <X size={14} /> {connected ? 'Close window' : 'Cancel and return'}
          </button>
        </section>
        <footer>
          <ShieldCheck size={16} />
          <p>
            Disconnect anytime in GST Helper.
            <br />
            <span>Previously saved filing snapshots remain in your workspace.</span>
          </p>
        </footer>
      </div>
    </main>
  );
}
