import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import NodeHistoryModal from '@/pages/nodes/NodeHistoryModal';
import NodeList from '@/pages/nodes/NodeList';
import { HttpUtil, Msg } from '@/utils';
import { renderWithProviders } from './test-utils';

const plots = vi.hoisted(() => [] as { scales: { y: { range: () => [number, number] } } }[]);

vi.mock('uplot', () => ({
  default: class {
    static paths = { spline: () => undefined };
    static pxRatio = 1;
    constructor(opts: (typeof plots)[number]) {
      plots.push(opts);
    }
    setData() {}
    setSize() {}
    redraw() {}
    destroy() {}
  },
}));

const noop = () => {};
const samples: Record<string, number> = {
  cpu: 40,
  mem: 60,
  netUp: 512 * 1024,
  netDown: 200 * 1024,
};

const probeRecords = [
  { time: 1_700_000_000, ms: 42, ok: true },
  { time: 1_700_000_010, ms: 0, ok: false, error: 'dial tcp: connection refused' },
];

function mockHistory(probePayload: unknown[] = probeRecords) {
  return vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
    if (url.includes('/probeHistory/')) return new Msg(true, '', probePayload);
    const metric = url.split('/').at(-2) ?? '';
    return new Msg(true, '', [{ t: 1_700_000_000, v: samples[metric] }]);
  });
}

describe('NodeHistoryModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    plots.length = 0;
  });

  // The net series once fell through to the percentage defaults: 512 KB/s drew as "512%".
  it('charts CPU on a 0-100 scale and bandwidth on its own byte scale, one tab at a time', async () => {
    const get = mockHistory();
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);

    await waitFor(() => expect(plots.at(-1)?.scales.y.range()).toEqual([0, 100]));
    expect(get).toHaveBeenCalledWith('/panel/api/nodes/history/7/cpu/30');
    expect(get).not.toHaveBeenCalledWith('/panel/api/nodes/history/7/netUp/30');

    await userEvent.click(screen.getByRole('tab', { name: 'Bandwidth' }));
    await waitFor(() => expect(plots.at(-1)?.scales.y.range()).toEqual([0, 512 * 1024 * 1.1]));
    expect(get).toHaveBeenCalledWith('/panel/api/nodes/history/7/netDown/30');
  });

  it('reloads the open tab when the time range changes', async () => {
    const get = mockHistory();
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/panel/api/nodes/history/7/cpu/30'));

    await userEvent.click(screen.getByRole('combobox', { name: 'Time range' }));
    await userEvent.click(await screen.findByTitle('24h'));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/panel/api/nodes/history/7/cpu/1440'));
  });

  it('opens from the row action with the node name, instead of expanding the row', async () => {
    mockHistory();
    renderWithProviders(
      <NodeList
        nodes={[{ id: 7, name: 'edge', enable: true, status: 'online', latencyMs: 42 }]}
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
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('edge');
    expect(dialog.textContent).toContain('42 ms');
    const table = within(document.querySelector('.nodes-table') as HTMLElement);
    expect(table.getAllByRole('row')).toHaveLength(2);
  });

  it('charts probe results on their own tab without loading metric history', async () => {
    const get = mockHistory();
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/panel/api/nodes/history/7/cpu/30'));

    await userEvent.click(screen.getByRole('tab', { name: 'Latency history' }));
    await screen.findByRole('img', { name: 'Latency history' });
    expect(get).toHaveBeenCalledWith(
      '/panel/api/nodes/probeHistory/7?hours=1',
      undefined,
      expect.objectContaining({ silent: true }),
    );
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(screen.getByText('Probe failed')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getAllByTestId(/probe-point-/)).toHaveLength(2);
  });

  it('shows time, latency and failure details when a probe point is hovered', async () => {
    mockHistory();
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Latency history' }));
    await screen.findByRole('img', { name: 'Latency history' });

    fireEvent.mouseEnter(screen.getByTestId('probe-point-0'));
    const tooltip = screen.getByTestId('probe-tooltip');
    expect(within(tooltip).getByText('42 ms')).toBeTruthy();
    fireEvent.mouseEnter(screen.getByTestId('probe-point-1'));
    expect(within(tooltip).getByText('Probe failed')).toBeTruthy();
    expect(within(tooltip).getByText(/dial tcp: connection refused/)).toBeTruthy();
  });

  it('asks for a wider history window when the time range changes on the probe tab', async () => {
    const get = mockHistory();
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Latency history' }));
    await screen.findByRole('img', { name: 'Latency history' });

    await userEvent.click(screen.getByRole('combobox', { name: 'Time range' }));
    await userEvent.click(await screen.findByTitle('24h'));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/panel/api/nodes/probeHistory/7?hours=24',
        undefined,
        expect.objectContaining({ silent: true }),
      ),
    );
  });

  it('shows the empty state when no probe results are retained', async () => {
    mockHistory([]);
    renderWithProviders(<NodeHistoryModal node={{ id: 7, name: 'edge' }} onClose={noop} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Latency history' }));
    expect(await screen.findByText('No speed test records yet')).toBeTruthy();
  });
});
