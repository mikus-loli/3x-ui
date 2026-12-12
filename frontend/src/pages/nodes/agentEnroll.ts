export const AGENT_DATA_DIR = '/etc/x-ui-agent';
export const AGENT_CONFIG_PATH = `${AGENT_DATA_DIR}/config.json`;
export const AGENT_COMMAND = `xui-agent -config ${AGENT_CONFIG_PATH}`;

// install-agent.sh is pinned to the fork's dev channel (custom/spike): the
// running panel cannot discover its own repository.
const AGENT_INSTALL_REPO = 'mikus-loli/3x-ui';
const AGENT_INSTALL_REF = 'custom/spike';
export const AGENT_INSTALL_SCRIPT_URL = `https://raw.githubusercontent.com/${AGENT_INSTALL_REPO}/${AGENT_INSTALL_REF}/install-agent.sh`;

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

export function agentInstallCommand(server: string, token: string): string {
  return `bash <(curl -fsSL ${AGENT_INSTALL_SCRIPT_URL}) --server '${server}' --token '${token}'`;
}
