import { describe, expect, it } from 'vitest';

import {
  buildNodeAccessUrl,
  buildNodeInstallCommand,
  INSTALL_SCRIPT_URL,
  isDomainName,
  isIpv4Address,
  shellQuote,
} from '@/pages/nodes/nodeInstall';

const base = {
  address: 'node.example.test',
  panelPort: 2053,
  basePath: '/panel/',
  adminUser: 'admin',
  adminPassword: 'PanelPass123',
  tlsMode: 'none' as const,
};

describe('buildNodeInstallCommand', () => {
  it('passes every panel setting to install.sh through the variables it reads', () => {
    expect(buildNodeInstallCommand(base)).toBe(
      `XUI_NONINTERACTIVE=1 XUI_PANEL_PORT=2053 XUI_WEB_BASE_PATH=/panel/ XUI_USERNAME=admin XUI_PASSWORD=PanelPass123 XUI_SSL_MODE=none bash <(curl -Ls ${INSTALL_SCRIPT_URL})`,
    );
  });

  it('adds the domain only when the certificate is issued for a domain', () => {
    expect(buildNodeInstallCommand({ ...base, tlsMode: 'domain' })).toContain(
      'XUI_SSL_MODE=domain XUI_DOMAIN=node.example.test bash',
    );
    expect(buildNodeInstallCommand({ ...base, tlsMode: 'ip' })).not.toContain('XUI_DOMAIN=');
  });

  it('quotes credentials that would otherwise break the shell assignment', () => {
    expect(buildNodeInstallCommand({ ...base, adminPassword: "pa'ss $word" })).toContain(
      "XUI_PASSWORD='pa'\\''ss $word'",
    );
    expect(shellQuote('plain-token_1')).toBe('plain-token_1');
    expect(shellQuote('')).toBe("''");
  });
});

describe('buildNodeAccessUrl', () => {
  it('shows the scheme the installer will actually serve', () => {
    expect(buildNodeAccessUrl({ ...base, basePath: 'panel' })).toBe(
      'http://node.example.test:2053/panel/',
    );
    expect(buildNodeAccessUrl({ ...base, tlsMode: 'domain' })).toBe(
      'https://node.example.test:2053/panel/',
    );
  });

  it('brackets IPv6 literals and returns nothing without an address', () => {
    expect(buildNodeAccessUrl({ ...base, address: '2001:db8::1', basePath: '/' })).toBe(
      'http://[2001:db8::1]:2053/',
    );
    expect(buildNodeAccessUrl({ ...base, address: '' })).toBe('');
  });
});

describe('address shapes install.sh accepts', () => {
  it('accepts only dotted quads without leading zeros', () => {
    expect(isIpv4Address('203.0.113.9')).toBe(true);
    expect(isIpv4Address('203.0.113.900')).toBe(false);
    expect(isIpv4Address('203.0.113.09')).toBe(false);
    expect(isIpv4Address('node.example.test')).toBe(false);
  });

  it('accepts the domain grammar used by the installer', () => {
    expect(isDomainName('node.example.test')).toBe(true);
    expect(isDomainName('xn--fiqs8s.example')).toBe(true);
    expect(isDomainName('localhost')).toBe(false);
    expect(isDomainName('203.0.113.9')).toBe(false);
  });
});
