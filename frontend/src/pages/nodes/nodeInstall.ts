/**
 * Shapes the node-install wizard hands to the official install.sh. The script
 * takes no CLI flags: everything is an environment variable read in
 * non-interactive mode (install.sh: `XUI_NONINTERACTIVE`, `XUI_PANEL_PORT`,
 * `XUI_WEB_BASE_PATH`, `XUI_USERNAME`, `XUI_PASSWORD`, `XUI_SSL_MODE`,
 * `XUI_DOMAIN`).
 */

export type InstallTlsMode = 'none' | 'domain' | 'ip';

export interface NodeInstallSpec {
  address: string;
  panelPort: number;
  basePath: string;
  adminUser: string;
  adminPassword: string;
  tlsMode: InstallTlsMode;
}

export const INSTALL_SCRIPT_URL =
  'https://raw.githubusercontent.com/mhsanaei/3x-ui/master/install.sh';

const SHELL_SAFE_VALUE = /^[A-Za-z0-9_@%+=:,./-]+$/;

/** Quotes a value for a POSIX `VAR=value` assignment. */
export function shellQuote(value: string): string {
  if (SHELL_SAFE_VALUE.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Matches install.sh's `ip_ssl_ipv4`: dotted quads, no leading zeros. */
export function isIpv4Address(value: string): boolean {
  const parts = value.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}

/** Matches install.sh's `is_domain`, so a domain TLS command cannot be refused. */
export function isDomainName(value: string): boolean {
  return /^([A-Za-z0-9](-*[A-Za-z0-9])*\.)+(xn--[a-z0-9]{2,}|[A-Za-z]{2,})$/.test(value.trim());
}

/** Mirrors `normalizeBasePath` in internal/web/service/node.go. */
export function accessPath(basePath: string): string {
  const trimmed = basePath.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  return trimmed ? `/${trimmed}/` : '/';
}

export function buildNodeInstallCommand(
  spec: NodeInstallSpec,
  scriptUrl: string = INSTALL_SCRIPT_URL,
): string {
  const env = [
    'XUI_NONINTERACTIVE=1',
    `XUI_PANEL_PORT=${shellQuote(String(spec.panelPort))}`,
    `XUI_WEB_BASE_PATH=${shellQuote(spec.basePath.trim() || '/')}`,
    `XUI_USERNAME=${shellQuote(spec.adminUser.trim())}`,
    `XUI_PASSWORD=${shellQuote(spec.adminPassword)}`,
    `XUI_SSL_MODE=${spec.tlsMode}`,
  ];
  if (spec.tlsMode === 'domain') {
    env.push(`XUI_DOMAIN=${shellQuote(spec.address.trim())}`);
  }
  return `${env.join(' ')} bash <(curl -Ls ${shellQuote(scriptUrl)})`;
}

/** The address the installer prints once it finishes, in the same shape. */
export function buildNodeAccessUrl(spec: NodeInstallSpec): string {
  const address = spec.address.trim();
  if (!address) return '';
  const scheme = spec.tlsMode === 'none' ? 'http' : 'https';
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
  return `${scheme}://${host}:${spec.panelPort}${accessPath(spec.basePath)}`;
}
