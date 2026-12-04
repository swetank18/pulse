import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { enableTheme, readHostContext, type HostContext } from './lib/host';
import { mockApi } from './api/mockApi';
import { ErrorState } from './components/states';
import { Gallery } from './preview/Gallery';
import { Dashboard } from './screens/Dashboard';
import { IssuePanel } from './screens/IssuePanel';
import { RequirementsTable } from './screens/RequirementsTable';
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
    case 'table': {
      const table = (
        <RequirementsTable
          api={mockApi}
          projectKey={ctx.projectKey ?? 'PULSE'}
          siteUrl={ctx.siteUrl}
          timeZone={ctx.timeZone}
        />
      );
      // In the browser preview, show it at about the width of a Confluence page.
      return ctx.insideForge ? table : <div className="preview-frame preview-frame--page">{table}</div>;
    }
    case 'dashboard': {
      const dashboard = (
        <Dashboard
          api={mockApi}
          projectKey={ctx.projectKey ?? 'PULSE'}
          siteUrl={ctx.siteUrl}
          timeZone={ctx.timeZone}
        />
      );
      // In the browser preview, show it at about the width of a Jira project page on a 1280 px screen.
      return ctx.insideForge ? dashboard : <div className="preview-frame preview-frame--project">{dashboard}</div>;
    }
    case 'unknown':
      // A module key in the manifest that this build doesn't know.
      return (
        <ErrorState
          text="This PULSE screen isn't available in this version of the app."
          action="Ask your admin to update the PULSE app."
        />
      );
    default:
      return <Gallery />;
  }
}

async function start() {
  const root = createRoot(document.getElementById('root')!);
  let ctx: HostContext;
  try {
    ctx = await readHostContext();
  } catch {
    root.render(
      <ErrorState
        text="PULSE couldn't start in this page."
        action="Refresh the page. If it keeps happening, ask your admin to check that the PULSE app is installed."
      />,
    );
    return;
  }
  const previewMode = new URLSearchParams(window.location.search).get('mode') === 'dark' ? 'dark' : 'light';
  try {
    await enableTheme(previewMode);
  } catch {
    // Keep going: the CSS falls back to the light theme values.
  }
  root.render(
    <StrictMode>
      <App ctx={ctx} />
    </StrictMode>,
  );
}

void start();
