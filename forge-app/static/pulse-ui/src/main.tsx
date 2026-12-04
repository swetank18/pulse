import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { enableTheme, readHostContext, type HostContext } from './lib/host';
import { mockApi } from './api/mockApi';
import { Gallery } from './preview/Gallery';
import { IssuePanel } from './screens/IssuePanel';
import './styles/base.css';
import './styles/components.css';
import './styles/screens.css';
import './styles/preview.css';

function App({ ctx }: { ctx: HostContext }) {
  switch (ctx.screen) {
    case 'panel': {
      const panel = <IssuePanel api={mockApi} issueKey={ctx.issueKey} timeZone={ctx.timeZone} />;
      // In the browser preview, show it at about the width Jira gives an issue panel.
      return ctx.insideForge ? panel : <div className="preview-frame">{panel}</div>;
    }
    case 'table':
    case 'dashboard':
      // Built in steps 3 and 4 (UI-BUILD section 7).
      return <p className="placeholder subtle">This PULSE screen is being built.</p>;
    default:
      return <Gallery />;
  }
}

async function start() {
  const ctx = await readHostContext();
  const previewMode = new URLSearchParams(window.location.search).get('mode') === 'dark' ? 'dark' : 'light';
  await enableTheme(previewMode);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App ctx={ctx} />
    </StrictMode>,
  );
}

void start();
