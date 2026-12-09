import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ClientBulkBar from '@/pages/clients/ClientBulkBar';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function renderBar(overrides: Partial<Parameters<typeof ClientBulkBar>[0]> = {}) {
  const handlers = {
    onEnable: vi.fn(),
    onDisable: vi.fn(),
    onResetTraffic: vi.fn(),
    onDelete: vi.fn(),
    onClear: vi.fn(),
    onAttach: vi.fn(),
    onDetach: vi.fn(),
    onAddToGroup: vi.fn(),
    onUngroup: vi.fn(),
    onAdjust: vi.fn(),
    onSubLinks: vi.fn(),
    onExportLinks: vi.fn(),
  };
  render(<ClientBulkBar count={3} {...handlers} {...overrides} />);
  return handlers;
}

describe('ClientBulkBar', () => {
  it('routes each primary button to its own action', () => {
    const h = renderBar();

    fireEvent.click(screen.getByRole('button', { name: 'pages.clients.enable' }));
    fireEvent.click(screen.getByRole('button', { name: 'pages.clients.disable' }));
    fireEvent.click(screen.getByRole('button', { name: 'pages.inbounds.resetTraffic' }));
    fireEvent.click(screen.getByRole('button', { name: 'delete' }));

    expect(h.onEnable).toHaveBeenCalledTimes(1);
    expect(h.onDisable).toHaveBeenCalledTimes(1);
    expect(h.onResetTraffic).toHaveBeenCalledTimes(1);
    expect(h.onDelete).toHaveBeenCalledTimes(1);
    expect(h.onClear).not.toHaveBeenCalled();
  });

  it('keeps the secondary actions behind the more menu', async () => {
    const h = renderBar();

    fireEvent.click(screen.getByRole('button', { name: 'more' }));
    fireEvent.click(await screen.findByText('pages.clients.attach'));
    fireEvent.click(screen.getByRole('button', { name: 'more' }));
    fireEvent.click(await screen.findByText('pages.clients.adjust'));

    expect(h.onAttach).toHaveBeenCalledTimes(1);
    expect(h.onAdjust).toHaveBeenCalledTimes(1);
    expect(h.onResetTraffic).not.toHaveBeenCalled();
  });

  it('exports the selected share links from the more menu', async () => {
    const h = renderBar();

    fireEvent.click(screen.getByRole('button', { name: 'more' }));
    fireEvent.click(await screen.findByText('pages.clients.exportShareLinks'));

    expect(h.onExportLinks).toHaveBeenCalledTimes(1);
    expect(h.onSubLinks).not.toHaveBeenCalled();
  });

  it('clears the selection from the count tag', () => {
    const h = renderBar();

    fireEvent.click(screen.getByLabelText('Close'));

    expect(h.onClear).toHaveBeenCalledTimes(1);
  });
});
