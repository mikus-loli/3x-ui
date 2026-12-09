import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { Status } from '@/models/status';
import OverviewActionBar from '@/pages/index/OverviewActionBar';

import { renderWithProviders } from './test-utils';

const noop = () => {};

function renderBar(
  state: string,
  {
    onStopXray = noop,
    onRestartXray = noop,
  }: { onStopXray?: () => void; onRestartXray?: () => void } = {},
) {
  const status = new Status();
  status.xray.state = state;
  renderWithProviders(
    <OverviewActionBar
      status={status}
      isMobile={false}
      accessLogEnable={false}
      panelVersion="v3.10.1"
      latestVersion="v3.10.1"
      updateAvailable={false}
      historyRange={2}
      onHistoryRangeChange={() => undefined}
      onStopXray={onStopXray}
      onRestartXray={onRestartXray}
      onOpenLogs={noop}
      onOpenXrayLogs={noop}
      onOpenAmneziaWGLogs={noop}
      onOpenConfig={noop}
      onOpenBackup={noop}
      onOpenSystemHistory={noop}
      onOpenXrayMetrics={noop}
      onOpenPanelUpdate={noop}
      onOpenVersionSwitch={noop}
    />,
  );
}

// The leaving overlay stays mounted under jsdom, so pick the newest menu item.
async function clickActionsItem(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
  const items = await screen.findAllByRole('menuitem', { name });
  fireEvent.click(items.at(-1)!);
}

// Stop used to fire on the first click, so a mis-click killed every proxy connection (#7103).
describe('OverviewActionBar stop confirmation', () => {
  it('does not stop Xray until the dialog is confirmed', async () => {
    const onStopXray = vi.fn();
    renderBar('running', { onStopXray });

    await clickActionsItem('Stop');
    expect(await screen.findAllByText('Stop Xray?')).not.toHaveLength(0);
    expect(onStopXray).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onStopXray).not.toHaveBeenCalled();

    await clickActionsItem('Stop');
    const confirm = await screen.findAllByRole('button', { name: 'Stop Xray' });
    fireEvent.click(confirm.at(-1)!);
    await waitFor(() => expect(onStopXray).toHaveBeenCalledOnce());
  });
});

// Stop on a stopped core only errors and sets the manual-stop flag. In the crash
// state Stop is the one dashboard control that halts the restart loop.
describe('OverviewActionBar start / disabled stop', () => {
  it('offers Start and disables Stop when the core is stopped', async () => {
    const onRestartXray = vi.fn();
    renderBar('stop', { onRestartXray });

    expect(screen.queryByRole('button', { name: 'Restart' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const stops = await screen.findAllByRole('menuitem', { name: 'Stop' });
    expect(stops.at(-1)!.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onRestartXray).toHaveBeenCalledOnce();
  });

  it('keeps Restart and leaves Stop usable when the core errored', async () => {
    const onStopXray = vi.fn();
    renderBar('error', { onStopXray });

    expect(screen.getByRole('button', { name: 'Restart' })).toBeTruthy();
    await clickActionsItem('Stop');
    const confirm = await screen.findAllByRole('button', { name: 'Stop Xray' });
    fireEvent.click(confirm.at(-1)!);
    await waitFor(() => expect(onStopXray).toHaveBeenCalledOnce());
  });
});
