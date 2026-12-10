import { ConfigProvider } from 'antd';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NodesPage from '@/pages/nodes/NodesPage';
import { HttpUtil, Msg } from '@/utils';
import type { NodeRecord } from '@/schemas/node';
import { renderWithProviders } from './test-utils';

const state = vi.hoisted(() => ({
  nodes: [] as NodeRecord[],
  refetch: vi.fn(),
}));

vi.mock('@/api/queries/useNodesQuery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/queries/useNodesQuery')>()),
  useNodeOverviewQuery: () => ({
    nodes: state.nodes,
    loading: false,
    fetched: true,
    fetchError: '',
    refetch: state.refetch,
  }),
}));
vi.mock('@/layouts/AppSidebar', () => ({ default: () => null }));

beforeEach(() => {
  state.nodes = [
    { id: 7, name: 'edge-seven', kind: 'agent', guid: 'seven', enable: true, status: 'online' },
  ];
  vi.spyOn(HttpUtil, 'get').mockResolvedValue(new Msg(true, '', {}));
});
afterEach(() => vi.restoreAllMocks());

async function openRestart() {
  fireEvent.click(screen.getByRole('button', { name: 'Restart Xray' }));
  return screen.findByRole('dialog');
}

describe('agent xray restart', () => {
  it('confirms before restarting and sends the restartXray request', async () => {
    const post = vi
      .spyOn(HttpUtil, 'post')
      .mockResolvedValue({ success: true, msg: '', obj: null });
    renderWithProviders(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NodesPage />
      </ConfigProvider>,
    );
    let dialog = await openRestart();
    expect(dialog.textContent).toContain('edge-seven');
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post).not.toHaveBeenCalled();

    dialog = await openRestart();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart Xray' }));
    await screen.findByText('Xray restarted on the node.');
    expect(post.mock.calls.at(-1)?.[0]).toBe('/panel/api/nodes/restartXray/7');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('disables the action while the request is pending and reports a node rejection without retrying', async () => {
    let finish!: (msg: Msg<never>) => void;
    const post = vi.spyOn(HttpUtil, 'post').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderWithProviders(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NodesPage />
      </ConfigProvider>,
    );
    const dialog = await openRestart();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart Xray' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Restart Xray' }).getAttribute('disabled')).not.toBe(
      null,
    );
    finish({ success: false, msg: 'remote permission denied', obj: null });
    await screen.findByText('remote permission denied');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('disables restart for a disabled node', () => {
    state.nodes = [{ id: 7, name: 'disabled', kind: 'agent', enable: false, status: 'online' }];
    renderWithProviders(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NodesPage />
      </ConfigProvider>,
    );
    expect(screen.getByRole('button', { name: 'Restart Xray' }).getAttribute('disabled')).not.toBe(
      null,
    );
  });
});
