import { describe, expect, it, vi } from 'vitest';

import { HttpUtil, Msg } from '@/utils';
import { collectShareLinks, shareLinksFileName } from '@/pages/clients/shareLinks';

// The panel answers `/clients/links/:email` with one flat share link per
// attached inbound; a failed lookup comes back as success:false, never a throw.
function mockLinksByEmail(table: Record<string, string[] | null>) {
  return vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
    const email = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
    const links = table[email];
    if (!links) return new Msg<string[]>(false, 'Request failed');
    return new Msg<string[]>(true, '', links);
  });
}

describe('client share link export', () => {
  it('writes one link per line in selection order', async () => {
    mockLinksByEmail({
      'alice@x': ['vless://a'],
      'bob@x': ['vmess://b', 'trojan://c'],
    });

    const result = await collectShareLinks(['alice@x', 'bob@x']);

    expect(result.text).toBe('vless://a\r\nvmess://b\r\ntrojan://c');
    expect(result.exported).toBe(2);
    expect(result.failed).toEqual([]);
  });

  it('keeps exporting the rest when one client lookup fails', async () => {
    mockLinksByEmail({ 'alice@x': null, 'bob@x': ['vless://b'] });

    const result = await collectShareLinks(['alice@x', 'bob@x']);

    expect(result.text).toBe('vless://b');
    expect(result.exported).toBe(1);
    expect(result.failed).toEqual(['alice@x']);
  });

  it('skips clients without links and drops blank entries', async () => {
    mockLinksByEmail({ 'empty@x': [], 'blank@x': ['', '   '] });

    const result = await collectShareLinks(['empty@x', 'blank@x']);

    expect(result.text).toBe('');
    expect(result.exported).toBe(0);
    expect(result.failed).toEqual([]);
  });

  it('queries every selected client across concurrency batches', async () => {
    const emails = Array.from({ length: 17 }, (_, index) => `c${index}@x`);
    const get = mockLinksByEmail(
      Object.fromEntries(emails.map((email) => [email, [`vless://${email}`]])),
    );

    const result = await collectShareLinks(emails);

    expect(get).toHaveBeenCalledTimes(17);
    expect(result.text.split('\r\n')).toHaveLength(17);
    expect(result.text.startsWith('vless://c0@x\r\nvless://c1@x')).toBe(true);
    expect(result.exported).toBe(17);
    expect(result.failed).toEqual([]);
  });

  it('names the file after the local export day', () => {
    expect(shareLinksFileName(new Date(2026, 11, 10))).toBe('clients-20261210.txt');
    expect(shareLinksFileName(new Date(2027, 0, 5))).toBe('clients-20270105.txt');
  });
});
