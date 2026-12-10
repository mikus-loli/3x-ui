import { useState } from 'react';
import { ConfigProvider } from 'antd';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NodesPage from '@/pages/nodes/NodesPage';
import { HttpUtil, Msg } from '@/utils';
import type { NodeRecord } from '@/schemas/node';
import { renderWithProviders } from './test-utils';

const state = vi.hoisted(() => ({ nodes: [] as NodeRecord[] }));

vi.mock('@/api/queries/useNodesQuery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/queries/useNodesQuery')>()),
  useNodeOverviewQuery: () => ({
    nodes: state.nodes,
    loading: false,
    fetched: true,
    fetchError: '',
    refetch: vi.fn(),
  }),
}));
vi.mock('@/pages/nodes/NodeFormModal', () => ({ default: () => null }));
vi.mock('@/layouts/AppSidebar', () => ({ default: () => null }));

beforeEach(() => {
  state.nodes = [
    {
      id: 11,
      name: 'edge-agent',
      kind: 'agent',
      enable: true,
      status: 'online',
    },
    {
      id: 12,
      name: 'edge-panel',
      kind: 'panel',
      scheme: 'https',
      address: '10.0.0.12',
      port: 2053,
      enable: true,
      status: 'online',
    },
  ];
  vi.spyOn(HttpUtil, 'get').mockResolvedValue(new Msg(true, '', {}));
});
afterEach(() => vi.restoreAllMocks());

// Agents are push-only, so a bulk panel update that included one would be
// silently rejected by the backend while the operator believed it succeeded.
describe('NodesPage bulk update', () => {
  const ui = (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <NodesPage />
    </ConfigProvider>
  );

  it('selects only panel nodes and sends only their ids', async () => {
    const post = vi
      .spyOn(HttpUtil, 'post')
      .mockResolvedValue(new Msg(true, '', [{ id: 12, name: 'edge-panel', ok: true }]));
    renderWithProviders(ui);

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    fireEvent.click(screen.getByRole('button', { name: /Update Selected/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls.at(-1)?.[0]).toBe('/panel/api/nodes/updatePanel');
    expect(post.mock.calls.at(-1)?.[1]).toEqual({ ids: [12], dev: false });
  });

  it('drops a node that became an agent after it was selected', async () => {
    const post = vi.spyOn(HttpUtil, 'post').mockResolvedValue(new Msg(true, '', []));
    function Harness() {
      const [nodes, setNodes] = useState(state.nodes);
      state.nodes = nodes;
      return (
        <>
          <button type="button" onClick={() => setNodes([{ ...nodes[1], kind: 'agent' }])}>
            convert to agent
          </button>
          <NodesPage />
        </>
      );
    }
    renderWithProviders(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <Harness />
      </ConfigProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: /Update Selected/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'convert to agent' }));
    fireEvent.click(screen.getByRole('button', { name: /Update Selected/ }));

    expect(await screen.findByText('Select at least one online, enabled node')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
});
