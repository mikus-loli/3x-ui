import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import NodeList from '@/pages/nodes/NodeList';
import AgentNodeModal from '@/pages/nodes/AgentNodeModal';
import type { NodeRecord } from '@/schemas/node';
import { Msg } from '@/utils';

import { renderWithProviders } from './test-utils';

const noop = () => {};

const agent: NodeRecord = {
  id: 2,
  name: 'edge-agent',
  kind: 'agent',
  enable: true,
  status: 'online',
  xrayVersion: '25.1.1',
  lastHeartbeat: 1_700_000_000,
};

function render(
  nodes: NodeRecord | NodeRecord[],
  handlers: Partial<Parameters<typeof NodeList>[0]> = {},
) {
  return renderWithProviders(
    <NodeList
      nodes={Array.isArray(nodes) ? nodes : [nodes]}
      onAddAgent={noop}
      onEdit={noop}
      onDelete={noop}
      onToggleEnable={noop}
      onRestart={noop}
      onReenroll={noop}
      {...handlers}
    />,
  );
}

// The panel only manages Agent nodes now: every panel-node action (probe, panel
// update, panel restart, mTLS, bulk update) was removed from the product.
describe('NodeList agent rows', () => {
  it('offers no panel-node action or bulk selection', () => {
    render(agent);

    expect(screen.queryByRole('button', { name: 'Probe Now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update Panel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add Node' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Node mTLS' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Update Selected/ })).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('keeps history, restart, edit, delete and re-enrollment', () => {
    render(agent);

    expect(screen.getByRole('button', { name: 'History' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Restart Xray' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reissue enrollment token' })).toBeTruthy();
  });

  it('restarts the agent Xray from the row', () => {
    const onRestart = vi.fn();
    render(agent, { onRestart });

    fireEvent.click(screen.getByRole('button', { name: 'Restart Xray' }));
    expect(onRestart).toHaveBeenCalledWith(agent);
  });

  it('confirms before reissuing an enrollment token', () => {
    const onReenroll = vi.fn();
    render(agent, { onReenroll });

    fireEvent.click(screen.getByRole('button', { name: 'Reissue enrollment token' }));
    expect(onReenroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onReenroll).toHaveBeenCalledWith(agent);
  });

  it('opens the agent registration form from the toolbar', () => {
    const onAddAgent = vi.fn();
    render(agent, { onAddAgent });

    fireEvent.click(screen.getByRole('button', { name: 'Add Agent Node' }));
    expect(onAddAgent).toHaveBeenCalledTimes(1);
  });
});

describe('AgentNodeModal', () => {
  it('creates an agent and hands the one-time token to the enrollment view', async () => {
    const create = vi.fn().mockResolvedValue(
      new Msg(true, '', {
        node: agent,
        token: 'enroll-abc',
        expiresAt: 1_700_003_600,
      }),
    );
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();
    renderWithProviders(
      <AgentNodeModal
        open
        node={null}
        create={create}
        update={vi.fn()}
        onCreated={onCreated}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /Name/ }), {
      target: { value: 'edge-2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(create.mock.calls[0][0]).toMatchObject({ name: 'edge-2' });
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ token: 'enroll-abc' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('submits an edited address for an existing agent', async () => {
    const update = vi.fn().mockResolvedValue(new Msg(true, '', null));
    renderWithProviders(
      <AgentNodeModal
        open
        node={agent}
        create={vi.fn()}
        update={update}
        onCreated={noop}
        onOpenChange={noop}
      />,
    );

    fireEvent.change(screen.getByRole('textbox', { name: /Address/ }), {
      target: { value: '203.0.113.7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).toMatchObject({ address: '203.0.113.7' });
  });
});
