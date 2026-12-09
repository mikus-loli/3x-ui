import { useId, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Card, theme } from 'antd';

import { Sparkline } from '@/components/viz';
import { mean, peak } from './useOverviewHistory';

interface VitalTileProps {
  available?: boolean;
  icon: ReactNode;
  label: string;
  percent: number;
  statusColor: string;
  detail: string;
  /** Single secondary figure — the window peak, or free space on the disk tile. */
  foot: ReactNode;
  data: number[];
  isMobile: boolean;
}

export default function VitalTile({
  available = true,
  icon,
  label,
  percent,
  statusColor,
  detail,
  foot,
  data,
  isMobile,
}: VitalTileProps) {
  const { token } = theme.useToken();
  const labelId = useId();
  const meanColor = token.colorTextTertiary;

  const referenceLines = useMemo(
    () => (data.length > 1 ? [{ y: mean(data), dash: '3 4', color: meanColor }] : []),
    [data, meanColor],
  );

  return (
    <Card
      hoverable
      className="ov-tile"
      styles={{
        body: { padding: 0, flex: 1, display: 'flex', flexDirection: 'column' },
      }}
      role="group"
      aria-labelledby={labelId}
    >
      <div className="ov-tile-head">
        <span className="ov-tile-icon">{icon}</span>
        <span className="ov-kicker" id={labelId}>
          {label}
        </span>
      </div>

      <div className="ov-tile-value">
        <span className="ov-tile-number">{available ? percent.toFixed(1) : '—'}</span>
        {available && <span className="ov-tile-unit">%</span>}
      </div>

      <div className="ov-tile-detail">
        <span>{available ? detail : '—'}</span>
        {available && foot ? (
          <span className="ov-tile-note" dir="auto">
            {foot}
          </span>
        ) : null}
      </div>

      <div className="ov-tile-chart">
        <Sparkline
          data={data}
          height={isMobile ? 44 : 58}
          strokeWidth={1.1}
          fillOpacity={0.14}
          showGrid={false}
          showMarker={false}
          valueMax={peak(data) > 0 ? null : 100}
          stroke={statusColor}
          referenceLines={referenceLines}
          yFormatter={(v) => `${v.toFixed(0)}%`}
          name1={label}
        />
      </div>
    </Card>
  );
}
