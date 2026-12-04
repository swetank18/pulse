// Where the UI is running: inside a Forge iframe, or a plain browser tab for preview.
// @forge/bridge throws as soon as it is imported outside Forge, so it is only
// ever loaded with a dynamic import after insideForge() says yes.

export type Screen = 'gallery' | 'panel' | 'table' | 'dashboard' | 'unknown';

export interface HostContext {
  screen: Screen;
  insideForge: boolean;
  issueKey: string | null;
  projectKey: string | null;
  timeZone: string | undefined;
  siteUrl: string | null;
}

/** Module keys requested in forge-app/manifest.yml (see UI-BUILD section 6). */
const SCREEN_BY_MODULE: Record<string, Screen> = {
  'pulse-issue-panel': 'panel',
  'pulse-requirements': 'table',
  'pulse-dashboard': 'dashboard',
};

export function insideForge(): boolean {
  const bridge = (globalThis as { __bridge?: { callBridge?: unknown } }).__bridge;
  return Boolean(bridge?.callBridge);
}

type ColorMode = 'light' | 'dark';

/** Turns on Atlassian design tokens before the first render. */
export async function enableTheme(previewMode: ColorMode = 'light'): Promise<void> {
  if (insideForge()) {
    const { view } = await import('@forge/bridge');
    await view.theme.enable();
    return;
  }
  const { setGlobalTheme } = await import('@atlaskit/tokens/set-global-theme');
  await setGlobalTheme({ colorMode: previewMode, light: 'light', dark: 'dark', spacing: 'spacing', typography: 'typography', shape: 'shape' });
}

export async function readHostContext(): Promise<HostContext> {
  if (insideForge()) {
    const { view } = await import('@forge/bridge');
    const ctx = await view.getContext();
    const extension = (ctx.extension ?? {}) as {
      issue?: { key?: string };
      project?: { key?: string };
    };
    return {
      screen: SCREEN_BY_MODULE[ctx.moduleKey] ?? 'unknown',
      insideForge: true,
      issueKey: extension.issue?.key ?? null,
      projectKey: extension.project?.key ?? null,
      timeZone: ctx.timezone,
      siteUrl: ctx.siteUrl ?? null,
    };
  }
  // Browser preview: ?screen=panel&issue=PULSE-1&site=https://your-site.atlassian.net etc.
  const params = new URLSearchParams(window.location.search);
  const screen = (params.get('screen') as Screen | null) ?? 'gallery';
  return {
    screen: ['gallery', 'panel', 'table', 'dashboard'].includes(screen) ? screen : 'gallery',
    insideForge: false,
    issueKey: params.get('issue') ?? 'PULSE-1',
    projectKey: params.get('project') ?? 'PULSE',
    timeZone: undefined,
    siteUrl: params.get('site'),
  };
}

/**
 * Opens a Jira work item in a new tab. Inside Forge, plain links don't leave the
 * iframe, so this goes through the bridge router. In the preview it needs ?site=.
 */
export async function openIssue(siteUrl: string | null, issueKey: string): Promise<void> {
  const path = `/browse/${encodeURIComponent(issueKey)}`;
  if (insideForge()) {
    const { router } = await import('@forge/bridge');
    await router.open(siteUrl ? `${siteUrl}${path}` : path);
    return;
  }
  if (siteUrl) window.open(`${siteUrl}${path}`, '_blank', 'noopener');
}
