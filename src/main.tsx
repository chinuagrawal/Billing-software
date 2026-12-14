import React from 'react';
import ReactDOM from 'react-dom/client';
import { StoreProvider } from './lib/store';
import App from './App';
import { useEffect, useState } from 'react';
import { SharedDraft } from './components/SharedDraft';
import './styles.css';
import './invoice-templates.css';
function Root() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  if (hash.startsWith('#draft/')) return <SharedDraft key={hash} token={hash.slice(7)} />;
  return (
    <StoreProvider>
      <App />
    </StoreProvider>
  );
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
