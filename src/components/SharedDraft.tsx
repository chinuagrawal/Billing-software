import { useEffect, useState } from 'react';
import { RefreshCw, FileText } from 'lucide-react';
import { draftShareRequest } from '../lib/draftSharing';
import type { DraftStatement } from '../lib/draftSharing';
import { availableCredit, paymentBalance, invoiceTotals, money, dateLabel } from '../lib/billing';
import { draftUpdateDate } from '../lib/draftItemHistory';
import { InvoiceDocument } from './InvoiceDocument';
import { InvoiceFileActions } from './InvoiceFileActions';
import { resolveTemplate } from '../lib/invoiceTemplates';

export function SharedDraft({ token }: { token: string }) {
  const [statement, setStatement] = useState<DraftStatement | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const previous = document.title;
    document.title = 'Live draft statement · Lekhvanta';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex,nofollow,noarchive';
    document.head.appendChild(robots);
    return () => {
      document.title = previous;
      robots.remove();
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    let running = false;
    let controller: AbortController | undefined;
    setStatement(null);
    setError('');
    async function load() {
      if (running || document.hidden) return;
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        setError('This draft link is invalid. Ask the business for a current link.');
        return;
      }
      running = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 15000);
      try {
        const result = await draftShareRequest<DraftStatement>(
          { action: 'view', token },
          undefined,
          controller.signal,
        );
        if (!cancelled) {
          setStatement(result);
          setError('');
        }
      } catch (error) {
        if (!cancelled) {
          setStatement(null);
          setError(
            (error as Error).name === 'AbortError'
              ? 'Refresh timed out. Please retry.'
              : (error as Error).message,
          );
        }
      } finally {
        clearTimeout(timeout);
        running = false;
      }
    }
    void load();
    const interval = setInterval(() => void load(), 30000);
    const visible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      cancelled = true;
      controller?.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [token, refresh]);
  const invoice = statement?.invoice;
  return (
    <main className="shared-draft-shell">
      <header className="shared-draft-header">
        <div>
          <FileText size={24} />
          <div>
            <strong>{invoice?.business.name || 'Draft statement'}</strong>
            <p>Live draft statement</p>
          </div>
        </div>
        <button className="button secondary" onClick={() => setRefresh((value) => value + 1)}>
          <RefreshCw size={15} />
          Refresh
        </button>
      </header>
      {!statement && !error && <p role="status">Loading current draft and payments…</p>}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {statement && invoice && (
        <>
          <div className="shared-draft-info">
            <h1>{invoice.customer.name}</h1>
            <p>
              Last checked {draftUpdateDate(statement.checkedAt)} · Refreshes every 30 seconds while
              open.
            </p>
          </div>
          <section className="shared-draft-balances" aria-label="Draft balance">
            <div>
              <span>Draft total</span>
              <strong>{money(invoiceTotals(invoice).total)}</strong>
            </div>
            <div>
              <span>Amount received</span>
              <strong>{money(invoice.paid)}</strong>
            </div>
            <div>
              <span>Remaining balance</span>
              <strong>{money(paymentBalance(invoice))}</strong>
            </div>
            {availableCredit(invoice) > 0 && (
              <div>
                <span>Available credit</span>
                <strong>{money(availableCredit(invoice))}</strong>
              </div>
            )}
          </section>
          <section className="shared-draft-payments">
            <h2>Payment transactions</h2>
            {statement.payments.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Method</th>
                      <th>Reference</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{dateLabel(payment.date)}</td>
                        <td>{payment.method}</td>
                        <td>{payment.reference || '—'}</td>
                        <td>{money(payment.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No payments recorded yet.</p>
            )}
          </section>
          <section className="shared-draft-history" aria-label="Draft item history">
            <h2>Draft item history</h2>
            <p>Saved item additions and removals, newest first.</p>
            {statement.itemHistory?.length ? (
              statement.itemHistory.map((update, index) => (
                <details key={update.id} open={index === 0 || undefined}>
                  <summary>
                    {index === 0 ? 'Latest update · ' : ''}
                    <time dateTime={update.at}>{draftUpdateDate(update.at)}</time>
                  </summary>
                  <ul>
                    {update.changes.map((change, itemIndex) => (
                      <li key={itemIndex}>
                        <span className={`draft-history-action ${change.action}`}>
                          {change.action === 'added' ? 'Added' : 'Removed'}
                        </span>
                        <span>
                          {change.quantity} {change.unit} · {change.name}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ))
            ) : (
              <p>No saved item changes recorded yet.</p>
            )}
          </section>
          <InvoiceFileActions
            invoice={invoice}
            template={resolveTemplate(invoice.business.invoiceTemplate)}
            sample={false}
          />
          <InvoiceDocument
            invoice={invoice}
            template={resolveTemplate(invoice.business.invoiceTemplate)}
          />
        </>
      )}
      <footer className="shared-draft-footer">Shared through Lekhvanta</footer>
    </main>
  );
}
