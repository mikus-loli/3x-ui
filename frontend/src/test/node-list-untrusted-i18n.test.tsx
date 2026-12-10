import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';

import NodeList from '@/pages/nodes/NodeList';
import { renderWithProviders } from './test-utils';

const noop = () => {};

// A closed reference: an unclosed "$t(" would hang a regressed run instead of failing it.
const reported = '$t(pages.nodes.subNode)';

describe('NodeList untrusted agent values', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows a node-reported status it does not know as Unknown, not as an i18next key', () => {
    renderWithProviders(
      <NodeList
        nodes={[{ id: 1, name: 'edge', guid: 'e1', enable: true, status: reported }]}
        onAddAgent={noop}
        onEdit={noop}
        onDelete={noop}
        onToggleEnable={noop}
        onRestart={noop}
        onReenroll={noop}
      />,
    );

    const row = screen.getByText('edge').closest('tr') as HTMLElement;
    expect(row.textContent).toContain('Unknown');
    expect(row.textContent).not.toContain('statusValues');
  });
});

describe('i18next nesting', () => {
  afterEach(() => vi.restoreAllMocks());

  // Closed references only: an unclosed "$t(" would hang a regressed run instead of failing it.
  it('is off, so "$t(...)" in a missing key or an interpolated value stays plain text', async () => {
    const utils = await import('@/utils');
    vi.spyOn(utils.LanguageManager, 'getLanguage').mockReturnValue('en-US');
    const { readyI18n } = await import('@/i18n/react');
    const i18n = await readyI18n();

    expect(i18n.t('$t(pages.nodes.subNode)')).toBe('$t(pages.nodes.subNode)');
    expect(i18n.t('pages.nodes.deleteConfirmTitle', { name: '$t(pages.nodes.subNode)' })).toBe(
      'Delete node "$t(pages.nodes.subNode)"?',
    );
  });
});
