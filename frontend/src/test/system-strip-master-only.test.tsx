import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Status } from '@/models/status';
import SystemStrip from '@/pages/index/SystemStrip';

import { renderWithProviders } from './test-utils';

function renderStrip(masterOnly: boolean) {
  const status = new Status();
  status.masterOnly = masterOnly;
  status.appStats.uptime = 123;
  renderWithProviders(<SystemStrip status={status} showIp={false} onToggleIp={() => {}} />);
}

// appStats.uptime is the local Xray process uptime; a control-plane panel has no
// such process, and a "Xray 0s" tile reads as a broken core.
describe('SystemStrip master-only panel', () => {
  it('drops the local Xray uptime tile', () => {
    renderStrip(true);
    expect(screen.queryByText('Xray')).toBeNull();
    expect(screen.getByText('OS')).toBeTruthy();
  });

  it('keeps the Xray uptime tile for a panel with a local core', () => {
    renderStrip(false);
    expect(screen.getByText('Xray')).toBeTruthy();
  });
});
