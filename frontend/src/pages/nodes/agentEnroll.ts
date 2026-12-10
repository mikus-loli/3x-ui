export const AGENT_DATA_DIR = '/etc/x-ui-agent';
export const AGENT_CONFIG_PATH = `${AGENT_DATA_DIR}/config.json`;
export const AGENT_COMMAND = `xui-agent -config ${AGENT_CONFIG_PATH}`;

// Enrollment is served at the panel root (`/agent-api` under the base path), so
// the agent needs the panel URL including the base path, not just the origin.
export function agentServerUrl(origin: string, basePath?: string): string {
  const path = (basePath || '').trim();
  const root = origin.replace(/\/+$/, '');
  if (!path || path === '/') return root;
  return root + '/' + path.replace(/^\/+|\/+$/g, '');
}

export function buildAgentConfig(server: string, token: string): string {
  return JSON.stringify(
    {
      server,
      token,
      dataDir: AGENT_DATA_DIR,
      xrayPath: `${AGENT_DATA_DIR}/bin/xray`,
      logLevel: 'warning',
    },
    null,
    2,
  );
}
