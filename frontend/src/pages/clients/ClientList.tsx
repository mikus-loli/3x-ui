import { memo, useCallback, useEffect, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Checkbox, Dropdown, Switch, Tag, Tooltip } from 'antd';
import {
  ClockCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  InfoCircleOutlined,
  LinkOutlined,
  MoreOutlined,
  QrcodeOutlined,
  RetweetOutlined,
} from '@ant-design/icons';

import { useDatepicker } from '@/hooks/useDatepicker';
import { activateOnKey } from '@/utils/a11y';
import type { ClientRecord, ClientSpeedEntry, InboundOption } from '@/hooks/useClients';
import { IntlUtil, SizeFormatter } from '@/utils';
import ClientTrafficCell from '@/components/clients/ClientTrafficCell';
import ClientSpeedTag, { isActiveSpeed } from '@/components/clients/ClientSpeedTag';
import ClientCardComment from '@/components/clients/ClientCardComment';
import { ClientInboundChips } from './RowCells';
import './ClientList.css';

export type ClientCardBucket = 'active' | 'deactive' | 'depleted' | 'expiring';

const EXPANDED_STORAGE_KEY = 'clientsExpandedCard';
const CARD_INBOUND_CHIP_LIMIT = 2;

function bucketBadgeStatus(
  bucket: ClientCardBucket | null,
): 'success' | 'warning' | 'error' | 'default' {
  switch (bucket) {
    case 'depleted':
      return 'error';
    case 'expiring':
      return 'warning';
    case 'active':
      return 'success';
    default:
      return 'default';
  }
}

function expiryRelative(row: ClientRecord): string {
  if (!row.expiryTime) return '∞';
  if (row.expiryTime < 0) {
    return `${Math.round(row.expiryTime / -86400000)}d`;
  }
  return IntlUtil.formatRelativeTime(row.expiryTime);
}

function expiryColor(row: ClientRecord): string {
  if (!row.expiryTime) return 'purple';
  if (row.expiryTime < 0) return 'blue';
  const now = Date.now();
  if (row.expiryTime <= now) return 'red';
  if (row.expiryTime - now < 86400 * 1000 * 3) return 'orange';
  return 'green';
}

function expiryTooltip(
  row: ClientRecord,
  datepicker: 'gregorian' | 'jalalian',
  delayedStartLabel: string,
): string {
  if (!row.expiryTime) return '∞';
  if (row.expiryTime < 0) {
    return `${delayedStartLabel}: ${Math.round(row.expiryTime / -86400000)}d`;
  }
  return IntlUtil.formatDate(row.expiryTime, datepicker);
}

interface ClientCardProps {
  row: ClientRecord;
  bucket: ClientCardBucket | null;
  selected: boolean;
  online: boolean;
  toggling: boolean;
  expanded: boolean;
  inboundsById: Record<number, InboundOption>;
  protocolColors: Record<string, string>;
  trafficDiff: number;
  speed?: ClientSpeedEntry;
  qrDisabled: boolean;
  datepicker: 'gregorian' | 'jalalian';
  onToggleExpand: (email: string) => void;
  onToggleSelect: (email: string, checked: boolean) => void;
  onToggleEnable: (row: ClientRecord, next: boolean) => void;
  onShowInfo: (email: string) => void;
  onShowQr: (email: string) => void;
  onResetTraffic: (email: string) => void;
  onEdit: (email: string) => void;
  onDelete: (email: string) => void;
}

const ClientCard = memo(function ClientCard({
  row,
  bucket,
  selected,
  online,
  toggling,
  expanded,
  inboundsById,
  protocolColors,
  trafficDiff,
  speed,
  qrDisabled,
  datepicker,
  onToggleExpand,
  onToggleSelect,
  onToggleEnable,
  onShowInfo,
  onShowQr,
  onResetTraffic,
  onEdit,
  onDelete,
}: ClientCardProps) {
  const { t } = useTranslation();

  const onCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    activateOnKey(() => onToggleExpand(row.email))(event);
  };

  const onCardClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      target.closest(
        'button, a, input, .ant-switch, .ant-checkbox-wrapper, .ant-dropdown-trigger, .ant-tag, .client-traffic-cell, .client-card-details',
      )
    ) {
      return;
    }
    onToggleExpand(row.email);
  };

  const trafficUsed = (row.traffic?.up || 0) + (row.traffic?.down || 0);
  const trafficTotal = row.totalGB || 0;
  const detailRows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: t('status'), value: online ? t('online') : t('offline') },
    { label: t('pages.clients.enabled'), value: row.enable ? t('enabled') : t('disabled') },
    { label: t('pages.clients.subId'), value: row.subId || '—', mono: true },
  ];
  if (row.uuid) detailRows.push({ label: t('pages.clients.uuid'), value: row.uuid, mono: true });
  if (row.password) {
    detailRows.push({ label: t('password'), value: row.password, mono: true });
  }
  if (row.auth) detailRows.push({ label: t('pages.clients.auth'), value: row.auth, mono: true });
  detailRows.push({
    label: t('pages.clients.expiryTime'),
    value: expiryTooltip(row, datepicker, t('pages.clients.delayedStart')),
  });
  detailRows.push({
    label: t('pages.clients.traffic'),
    value: `${SizeFormatter.sizeFormat(trafficUsed)} / ${
      trafficTotal > 0 ? SizeFormatter.sizeFormat(trafficTotal) : t('unlimited')
    }`,
  });
  detailRows.push({
    label: t('pages.clients.fieldLimitIp'),
    value: row.limitIp && row.limitIp > 0 ? String(row.limitIp) : t('unlimited'),
  });
  if (row.group) {
    detailRows.push({ label: t('pages.clients.group'), value: row.group });
  }

  return (
    <div
      className={[
        'client-card',
        selected ? 'is-selected' : '',
        bucket === 'depleted' || bucket === 'expiring' ? `is-${bucket}` : '',
        expanded ? 'is-expanded' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      onClick={onCardClick}
      onKeyDown={onCardKeyDown}
    >
      <div className="client-card-head">
        <Checkbox
          className="client-card-check"
          checked={selected}
          onChange={(e) => onToggleSelect(row.email, e.target.checked)}
        />
        {row.enable && bucket !== 'depleted' && online ? (
          <span className="online-dot client-card-status" />
        ) : (
          <Badge className="client-card-status" status={bucketBadgeStatus(bucket)} />
        )}
        <span className="client-card-name" title={row.email}>
          {row.email}
        </span>
        {bucket === 'depleted' && (
          <Tag color="red" className="client-card-tag">
            {t('depleted')}
          </Tag>
        )}
        {bucket === 'expiring' && (
          <Tag color="orange" className="client-card-tag">
            {t('depletingSoon')}
          </Tag>
        )}
        <div className="client-card-actions">
          <Switch
            checked={!!row.enable}
            size="small"
            loading={toggling}
            aria-label={t('pages.clients.enabled')}
            onChange={(next) => onToggleEnable(row, next)}
          />
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              items: [
                {
                  key: 'info',
                  label: (
                    <>
                      <InfoCircleOutlined aria-hidden /> {t('pages.clients.clientInfo')}
                    </>
                  ),
                  onClick: () => onShowInfo(row.email),
                },
                {
                  key: 'qr',
                  disabled: qrDisabled,
                  label: (
                    <>
                      <QrcodeOutlined aria-hidden /> {t('pages.clients.qrCode')}
                    </>
                  ),
                  onClick: () => onShowQr(row.email),
                },
                {
                  key: 'reset',
                  label: (
                    <>
                      <RetweetOutlined aria-hidden /> {t('pages.inbounds.resetTraffic')}
                    </>
                  ),
                  onClick: () => onResetTraffic(row.email),
                },
                {
                  key: 'edit',
                  label: (
                    <>
                      <EditOutlined aria-hidden /> {t('edit')}
                    </>
                  ),
                  onClick: () => onEdit(row.email),
                },
                {
                  key: 'delete',
                  danger: true,
                  label: (
                    <>
                      <DeleteOutlined aria-hidden /> {t('delete')}
                    </>
                  ),
                  onClick: () => onDelete(row.email),
                },
              ],
            }}
          >
            <Button
              type="text"
              size="small"
              className="row-action-trigger"
              icon={<MoreOutlined aria-hidden />}
              aria-label={t('more')}
            />
          </Dropdown>
        </div>
      </div>

      <div className="client-card-inbounds">
        <Tooltip title={t('pages.clients.attachedInbounds')}>
          <LinkOutlined
            className="client-card-inbounds-icon"
            aria-label={t('pages.clients.attachedInbounds')}
          />
        </Tooltip>
        {row.inboundIds && row.inboundIds.length > 0 ? (
          <ClientInboundChips
            ids={row.inboundIds}
            inboundsById={inboundsById}
            protocolColors={protocolColors}
            chipLimit={CARD_INBOUND_CHIP_LIMIT}
          />
        ) : (
          <span className="client-card-inbounds-empty">—</span>
        )}
      </div>

      <div className="client-card-meta">
        <ClientTrafficCell
          compact
          up={row.traffic?.up}
          down={row.traffic?.down}
          total={row.totalGB}
          enabled={row.enable}
          trafficDiff={trafficDiff}
        />
        <Tooltip title={expiryTooltip(row, datepicker, t('pages.clients.delayedStart'))}>
          <Tag color={expiryColor(row)} className="client-card-expiry">
            <ClockCircleOutlined aria-hidden /> {expiryRelative(row)}
          </Tag>
        </Tooltip>
        <Button
          type="text"
          size="small"
          className="client-card-expand"
          icon={<DownOutlined aria-hidden rotate={expanded ? 180 : 0} />}
          aria-label={t('info')}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand(row.email);
          }}
        />
      </div>

      <ClientCardComment comment={row.comment} />

      {isActiveSpeed(speed) && (
        <div className="client-card-speed">
          <ClientSpeedTag speed={speed} />
        </div>
      )}

      {expanded && (
        <div className="client-card-details">
          <dl>
            {detailRows.map((item) => (
              <div key={item.label} className="client-card-detail-row">
                <dt>{item.label}</dt>
                <dd className={item.mono ? 'is-mono' : undefined}>{item.value}</dd>
              </div>
            ))}
          </dl>
          <Button
            type="link"
            size="small"
            icon={<InfoCircleOutlined aria-hidden />}
            onClick={(e) => {
              e.stopPropagation();
              onShowInfo(row.email);
            }}
          >
            {t('pages.clients.clientInfo')}
          </Button>
        </div>
      )}
    </div>
  );
});

interface ClientListProps {
  rows: ClientRecord[];
  bucketOf: (row: ClientRecord) => ClientCardBucket | null;
  selectedEmails: string[];
  onlineOf: (email: string) => boolean;
  togglingEmail: string | null;
  inboundsById: Record<number, InboundOption>;
  protocolColors: Record<string, string>;
  trafficDiff: number;
  clientSpeed: Record<string, ClientSpeedEntry>;
  qrDisabledOf?: (row: ClientRecord) => boolean;
  onToggleSelect: (email: string, checked: boolean) => void;
  onToggleEnable: (row: ClientRecord, next: boolean) => void;
  onShowInfo: (email: string) => void;
  onShowQr: (email: string) => void;
  onResetTraffic: (email: string) => void;
  onEdit: (email: string) => void;
  onDelete: (email: string) => void;
}

export default function ClientList({
  rows,
  qrDisabledOf = () => false,
  bucketOf,
  selectedEmails,
  onlineOf,
  togglingEmail,
  inboundsById,
  protocolColors,
  trafficDiff,
  clientSpeed,
  onToggleSelect,
  onToggleEnable,
  onShowInfo,
  onShowQr,
  onResetTraffic,
  onEdit,
  onDelete,
}: ClientListProps) {
  const { datepicker } = useDatepicker();
  const [expandedEmail, setExpandedEmail] = useState<string | null>(() => {
    try {
      return localStorage.getItem(EXPANDED_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (expandedEmail) localStorage.setItem(EXPANDED_STORAGE_KEY, expandedEmail);
      else localStorage.removeItem(EXPANDED_STORAGE_KEY);
    } catch {
      // Private-mode storage failures must not break the list.
    }
  }, [expandedEmail]);

  const onToggleExpand = useCallback((email: string) => {
    setExpandedEmail((current) => (current === email ? null : email));
  }, []);

  return (
    <div className="client-cards">
      {rows.map((row) => (
        <ClientCard
          key={row.email}
          row={row}
          bucket={bucketOf(row)}
          selected={selectedEmails.includes(row.email)}
          online={onlineOf(row.email)}
          toggling={togglingEmail === row.email}
          expanded={expandedEmail === row.email}
          inboundsById={inboundsById}
          protocolColors={protocolColors}
          trafficDiff={trafficDiff}
          speed={clientSpeed[row.email]}
          qrDisabled={qrDisabledOf(row)}
          datepicker={datepicker}
          onToggleExpand={onToggleExpand}
          onToggleSelect={onToggleSelect}
          onToggleEnable={onToggleEnable}
          onShowInfo={onShowInfo}
          onShowQr={onShowQr}
          onResetTraffic={onResetTraffic}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
