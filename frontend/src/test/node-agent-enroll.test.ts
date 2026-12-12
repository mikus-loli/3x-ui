import { describe, expect, it } from 'vitest';

import {
  AGENT_CONFIG_PATH,
  AGENT_DATA_DIR,
  agentInstallCommand,
  agentServerUrl,
  buildAgentConfig,
} from '@/pages/nodes/agentEnroll';

describe('agentServerUrl', () => {
  it('keeps an origin-only panel unchanged', () => {
    expect(agentServerUrl('https://panel.example.test', '/')).toBe('https://panel.example.test');
    expect(agentServerUrl('https://panel.example.test', '')).toBe('https://panel.example.test');
  });

  it('carries the panel base path so the agent enrolls under the mounted panel', () => {
    expect(agentServerUrl('https://panel.example.test/', '/xui/')).toBe(
      'https://panel.example.test/xui',
    );
  });
});

describe('buildAgentConfig', () => {
  it('writes the documented config shape and the fixed data directory', () => {
    const config = JSON.parse(buildAgentConfig('https://panel.example.test', 'enroll-token'));

    expect(config).toEqual({
      server: 'https://panel.example.test',
      token: 'enroll-token',
      dataDir: AGENT_DATA_DIR,
      xrayPath: `${AGENT_DATA_DIR}/bin/xray`,
      logLevel: 'warning',
    });
    expect(AGENT_CONFIG_PATH).toBe(`${AGENT_DATA_DIR}/config.json`);
  });
});

describe('agentInstallCommand', () => {
  it('pins the fork dev-channel script and carries the server and token', () => {
    expect(agentInstallCommand('https://panel.example.test', 'enroll-token')).toBe(
      "bash <(curl -fsSL https://raw.githubusercontent.com/mikus-loli/3x-ui/custom/spike/install-agent.sh) --server 'https://panel.example.test' --token 'enroll-token'",
    );
  });
});
