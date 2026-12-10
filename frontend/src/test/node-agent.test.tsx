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

const panel: NodeRecord = {
  id: 3,
  name: 'panel-node',
  kind: 'panel',
  scheme: 'https',
  address: '10.0.0.3',
  port: 2053,
  enable: true,
  status: 'online',
};

function render(
  nodes: NodeRecord | NodeRecord[],
  handlers: Partial<Parameters<typeof NodeList>[0]> = {},
) {
  return renderWithProviders(
    <NodeList
      nodes={Array.isArray(nodes) ? nodes : [nodes]}
      selectedIds={[]}
      onSelectionChange={noop}
      onAdd={noop}
      onAddAgent={noop}
      onMtls={noop}
      onEdit={noop}
      onDelete={noop}
      onProbe={noop}
      onToggleEnable={noop}
      onUpdateNode={noop}
      onUpdateSelected={noop}
      onRestart={noop}
      onReenroll={noop}
      {...handlers}
    />,
  );
}

// An agent is push-only: every panel-only action would fail against it, so the
// row must not offer them at all (a disabled button still reads as an option).
describe('NodeList agent nodes', () => {
  it('labels the row and hides probe, panel update, restart and history', () => {
    render(agent);

    expect(screen.getByText('Agent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Probe Now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update Panel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  });

  it('keeps delete and edit, and offers a re-enrollment token', () => {
    const onReenroll = vi.fn();
    render(agent, { onReenroll });

    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reissue enrollment token' }));
    expect(onReenroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onReenroll).toHaveBeenCalledWith(agent);
  });

  it('does not select an agent for a panel update', () => {
    const onSelectionChange = vi.fn();
    render([agent, panel], { onSelectionChange });

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(1);
    expect(boxes[0].getAttribute('aria-label')).toBe('Actions · panel-node');
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(onSelectionChange).toHaveBeenCalledWith([panel.id]);
  });

  it('keeps the panel-only actions for a full panel node', () => {
    render(panel);

    expect(screen.getByRole('button', { name: 'Probe Now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update Panel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'more' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'History' })).toBeTruthy();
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
});
