import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import NodeList from '@/pages/nodes/NodeList';
import type { NodeRecord } from '@/schemas/node';

import { renderWithProviders } from './test-utils';

const noop = () => {};

const nodes: NodeRecord[] = [
  { id: 1, name: 'hongkong-1', groupName: 'HK', enable: true, status: 'online' },
  { id: 2, name: 'hongkong-2', groupName: 'HK', enable: true, status: 'online' },
  { id: 3, name: 'frankfurt', enable: true, status: 'online' },
];

function renderGroups(onAssign = vi.fn(async () => true)) {
  renderWithProviders(
    <NodeList
      nodes={nodes}
      selectedIds={[]}
      onSelectionChange={noop}
      onAdd={noop}
      onMtls={noop}
      onEdit={noop}
      onDelete={noop}
      onProbe={noop}
      onToggleEnable={noop}
      onUpdateNode={noop}
      onUpdateSelected={noop}
      onRestart={noop}
      onAssignGroups={onAssign}
    />,
  );
  return onAssign;
}

describe('NodeList groups', () => {
  it('shows only nodes in the selected group', async () => {
    renderGroups();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Group' }));
    const content = await screen.findByText('HK', { selector: '.ant-select-item-option-content' });
    fireEvent.mouseDown(content);
    fireEvent.click(content);

    await waitFor(() => expect(screen.queryByText('frankfurt')).not.toBeTruthy());
    expect(screen.getByText('hongkong-1')).toBeTruthy();
    expect(screen.getByText('hongkong-2')).toBeTruthy();
  }, 15000);

  it('renames a group for every node in it', async () => {
    const onAssign = renderGroups();

    await userEvent.click(screen.getByRole('button', { name: 'Manage groups' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rename group' }));

    const input = within(dialog).getByRole('textbox', { name: 'Group name' });
    await userEvent.clear(input);
    await userEvent.type(input, 'Hong Kong');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save group name' }));

    await waitFor(() => expect(onAssign).toHaveBeenCalledWith([1, 2], 'Hong Kong'));
  });
});
