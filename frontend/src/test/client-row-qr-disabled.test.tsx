import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ClientRowActions } from '@/pages/clients/RowCells';
import enUS from '../../../internal/web/translation/en-US.json';

function renderQrAction(overrides: { qrDisabled?: boolean } = {}) {
  const onShowQr = vi.fn();
  const noop = vi.fn();
  render(
    <ClientRowActions
      email="alice@x"
      onShowQr={onShowQr}
      onShowInfo={noop}
      onResetTraffic={noop}
      onEdit={noop}
      onDelete={noop}
      {...overrides}
    />,
  );
  return { onShowQr };
}

describe('client row QR action', () => {
  it('opens the share-link modal for a client that has an inbound', () => {
    const { onShowQr } = renderQrAction();

    const qr = screen.getByRole('button', { name: enUS.pages.clients.qrCode });
    expect(qr).toBeEnabled();
    fireEvent.click(qr);

    expect(onShowQr).toHaveBeenCalledExactlyOnceWith('alice@x');
  });

  it('disables the QR action and names the reason when the client has no inbound', () => {
    const { onShowQr } = renderQrAction({ qrDisabled: true });

    const qr = screen.getByRole('button', { name: enUS.pages.clients.noLinks });
    expect(qr).toBeDisabled();
    fireEvent.click(qr);

    expect(onShowQr).not.toHaveBeenCalled();
  });
});
