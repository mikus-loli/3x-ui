import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Empty, Segmented, theme } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, LinkOutlined } from '@ant-design/icons';

import { SizeFormatter } from '@/utils';
import { Sparkline } from '@/components/viz';
import { setSpeedUnit, useSpeedFormatter, useSpeedUnit } from '@/hooks/useSpeedUnit';
import type { Status } from '@/models/status';
import OverviewRangeSelect from './OverviewRangeSelect';
import type { OverviewRange } from './OverviewRangeSelect';

interface NetworkCardProps {
  status: Status;
  up: number[];
  down: number[];
  labels: string[];
  isMobile: boolean;
  range: OverviewRange;
  onRangeChange: (range: OverviewRange) => void;
}

export default function NetworkCard({
  status,
  up,
  down,
  labels,
  isMobile,
  range,
  onRangeChange,
}: NetworkCardProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const accent = token.colorPrimary;
  const downColor = token.colorTextTertiary;
  const available = status.metricAvailable('netTraffic');
  const formatSpeed = useSpeedFormatter();
  const speedUnit = useSpeedUnit();
  const interfaceName = status.networkInterface?.name;
  const hasSeries = up.length > 0 || down.length > 0;

  const referenceLines = useMemo(
    () => [
      { y: status.netIO.down, color: downColor, dash: '2 4' },
      { y: status.netIO.up, color: accent, dash: '2 4' },
    ],
    [status.netIO.up, status.netIO.down, accent, downColor],
  );

  return (
    <Card hoverable className="ov-net" styles={{ body: { padding: 0 } }}>
      <div className="ov-net-head">
        <div className="ov-net-title">
          <div className="ov-kicker">{t('pages.index.overallSpeed')}</div>
          <div className="ov-sub">
            {interfaceName ? `${interfaceName} · ` : ''}
            {t('pages.index.throughputSub')}
          </div>
        </div>
        <div className="ov-net-toggle">
          <Segmented
            size="small"
            aria-label={t('pages.index.speedUnit')}
            value={speedUnit}
            options={[
              { value: 'bytes', label: 'B/s' },
              { value: 'bits', label: 'bit/s' },
            ]}
            onChange={setSpeedUnit}
          />
          <OverviewRangeSelect value={range} onChange={onRangeChange} />
        </div>
      </div>

      <div className="ov-net-stats">
        <div className="ov-net-stat">
          <div className="ov-kicker">
            <ArrowUpOutlined aria-hidden style={{ color: accent }} />
            {t('pages.index.upload')}
          </div>
          <div className="ov-net-value">{available ? formatSpeed(status.netIO.up) : '—'}</div>
          <div className="ov-net-note">
            {`${t('pages.index.sent')} `}
            <bdi>{available ? SizeFormatter.sizeFormat(status.netTraffic.sent) : '—'}</bdi>
          </div>
        </div>

        <div className="ov-net-stat">
          <div className="ov-kicker">
            <ArrowDownOutlined aria-hidden style={{ color: downColor }} />
            {t('pages.index.download')}
          </div>
          <div className="ov-net-value">{available ? formatSpeed(status.netIO.down) : '—'}</div>
          <div className="ov-net-note">
            {`${t('pages.index.received')} `}
            <bdi>{available ? SizeFormatter.sizeFormat(status.netTraffic.recv) : '—'}</bdi>
          </div>
        </div>

        <div className="ov-net-stat">
          <div className="ov-kicker">
            <LinkOutlined aria-hidden />
            {t('pages.index.connectionCount')}
          </div>
          <div className="ov-net-value">
            {(status.tcpCount + status.udpCount).toLocaleString()}
            <span className="ov-net-unit">{t('pages.index.openSockets')}</span>
          </div>
          <div className="ov-net-note">
            <span>{`TCP ${status.tcpCount.toLocaleString()}`}</span>
            <span>{`UDP ${status.udpCount.toLocaleString()}`}</span>
          </div>
        </div>
      </div>

      {!available ? (
        <div className="ov-net-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <div>
                <div>{t('pages.settings.networkTrafficUnavailable')}</div>
                {status.networkInterface?.error ? (
                  <div className="ov-sub">{status.networkInterface.error}</div>
                ) : null}
              </div>
            }
          />
        </div>
      ) : !hasSeries ? (
        <div className="ov-net-empty">
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('noData')} />
        </div>
      ) : (
        <div className="ov-net-chart">
          <Sparkline
            data={up}
            data2={down}
            labels={labels}
            height={isMobile ? 128 : 176}
            strokeWidth={1.75}
            fillOpacity={0.24}
            showTooltip
            showLegend={false}
            valueMax={null}
            stroke={accent}
            stroke2={downColor}
            name1={t('pages.index.upload')}
            name2={t('pages.index.download')}
            yFormatter={formatSpeed}
            referenceLines={referenceLines}
          />
        </div>
      )}
    </Card>
  );
}
