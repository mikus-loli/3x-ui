import { HttpUtil } from '@/utils';

const LINKS_PATH = '/panel/api/clients/links';
const LINE_SEPARATOR = '\r\n';

// A cross-page selection can span thousands of clients; batching keeps the
// export from turning into a request storm the panel has to answer at once.
const BATCH_SIZE = 8;

export interface ShareLinksExport {
  text: string;
  exported: number;
  failed: string[];
}

export function shareLinksFileName(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `clients-${now.getFullYear()}${month}${day}.txt`;
}

export async function fetchShareLinks(email: string): Promise<string[] | null> {
  const msg = await HttpUtil.get<string[]>(
    `${LINKS_PATH}/${encodeURIComponent(email)}`,
    undefined,
    { silent: true },
  );
  if (!msg.success) return null;
  if (!Array.isArray(msg.obj)) return [];
  return msg.obj
    .filter((link): link is string => typeof link === 'string' && link.trim() !== '')
    .map((link) => link.trim());
}

export async function collectShareLinks(emails: string[]): Promise<ShareLinksExport> {
  const lines: string[] = [];
  const failed: string[] = [];
  let exported = 0;
  for (let start = 0; start < emails.length; start += BATCH_SIZE) {
    const batch = emails.slice(start, start + BATCH_SIZE);
    const linksPerClient = await Promise.all(batch.map((email) => fetchShareLinks(email)));
    linksPerClient.forEach((links, index) => {
      if (links === null) {
        failed.push(batch[index]);
        return;
      }
      if (links.length === 0) return;
      exported += 1;
      lines.push(...links);
    });
  }
  return { text: lines.join(LINE_SEPARATOR), exported, failed };
}
