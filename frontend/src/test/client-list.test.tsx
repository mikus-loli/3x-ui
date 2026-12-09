import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ClientList from '@/pages/clients/ClientList';
import type { ClientRecord } from '@/hooks/useClients';
import { setDatepicker } from '@/hooks/useDatepicker';
import { ThemeProvider } from '@/hooks/useTheme';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

setDatepicker('gregorian');

const alice: ClientRecord = {
  email: 'alice@example.com',
  subId: 'sub-alice',
  inboundIds: [1, 2],
  totalGB: 0,
  expiryTime: 0,
  enable: true,
  traffic: { up: 0, down: 0 },
  comment: 'Primary line',
};

const bob: ClientRecord = {
  email: 'bob@example.com',
  subId: 'sub-bob',
  inboundIds: [1],
  totalGB: 10 * 1024 ** 3,
  expiryTime: Date.now() + 86400_000 * 30,
  enable: true,
  traffic: { up: 0, down: 0 },
};

const inboundsById = {
  1: { id: 1, tag: 'in-1', remark: 'Test VLESS', protocol: 'vless' },
  2: { id: 2, tag: 'in-2', remark: 'Second', protocol: 'trojan' },
};

function renderList(overrides: Partial<Parameters<typeof ClientList>[0]> = {}) {
  const handlers = {
    onToggleSelect: vi.fn(),
    onToggleEnable: vi.fn(),
    onShowInfo: vi.fn(),
    onShowQr: vi.fn(),
    onResetTraffic: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
  };
  const rows = [alice, bob];
  const { container } = render(
    <ThemeProvider>
      <ClientList
        rows={rows}
        bucketOf={(row) => (row.email === alice.email ? 'active' : 'expiring')}
        selectedEmails={[]}
        onlineOf={() => false}
        togglingEmail={null}
        inboundsById={inboundsById}
        protocolColors={{ vless: 'blue', trojan: 'purple' }}
        trafficDiff={0}
        clientSpeed={{}}
        {...handlers}
        {...overrides}
      />
    </ThemeProvider>,
  );
  return { container, handlers };
}

describe('ClientList mobile cards', () => {
  it('expands a card on tap and collapses it on the next tap', () => {
    const { container } = renderList();

    const firstCard = container.querySelectorAll('.client-card')[0];
    expect(container.querySelector('.client-card-details')).toBeNull();

    fireEvent.click(screen.getByText('alice@example.com'));
    expect(firstCard.classList.contains('is-expanded')).toBe(true);
    expect(screen.getByText('sub-alice')).toBeTruthy();
    expect(screen.getByText('pages.clients.expiryTime')).toBeTruthy();

    fireEvent.click(screen.getByText('sub-alice'));
    expect(firstCard.classList.contains('is-expanded')).toBe(true);

    fireEvent.click(screen.getByText('alice@example.com'));
    expect(container.querySelector('.client-card-details')).toBeNull();
  });

  it('keeps the card collapsed when its checkbox is used for selection', () => {
    const { container, handlers } = renderList();

    fireEvent.click(screen.getAllByRole('checkbox')[0]);

    expect(handlers.onToggleSelect).toHaveBeenCalledWith('alice@example.com', true);
    expect(container.querySelector('.client-card.is-expanded')).toBeNull();
  });

  it('renders every attached inbound as a chip', () => {
    const { container } = renderList();

    const chips = container.querySelectorAll('.client-card .ant-tag');
    const labels = Array.from(chips).map((chip) => chip.textContent);
    expect(labels).toContain('Test VLESS');
    expect(labels).toContain('Second');
  });

  it('routes the switch to the enable toggle without expanding the card', () => {
    const { container, handlers } = renderList();

    fireEvent.click(screen.getAllByRole('switch')[0]);

    expect(handlers.onToggleEnable).toHaveBeenCalledWith(alice, false);
    expect(container.querySelector('.client-card.is-expanded')).toBeNull();
  });
});
