import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Empty, Spin } from 'antd';

import { formatFullTimestamp } from '@/lib/history-chart';
import { HttpUtil } from '@/utils';
import './NodeProbeHistory.css';

export interface NodeProbeRecord {
  time: number;
  ms: number;
  ok: boolean;
  error?: string;
}

interface NodeProbeHistoryProps {
  nodeId: number;
  hours: number;
}

interface ProbePoint {
  record: NodeProbeRecord;
  px: number;
  py: number;
}

interface ProbeLayout {
  points: ProbePoint[];
  path: string;
  yTicks: { value: number; y: number }[];
  xTicks: { time: number; x: number }[];
  span: number;
  bottom: number;
}

const CHART_HEIGHT = 220;
const PADDING = { top: 16, right: 16, bottom: 30, left: 48 };
const REFRESH_MS = 10000;

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function formatAxisTime(unixSec: number, spanSec: number) {
  const date = new Date(unixSec * 1000);
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return spanSec > 6 * 3600
    ? `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}`
    : clock;
}

function buildLayout(records: NodeProbeRecord[], width: number): ProbeLayout {
  const innerWidth = Math.max(1, width - PADDING.left - PADDING.right);
  const innerHeight = CHART_HEIGHT - PADDING.top - PADDING.bottom;
  const firstTime = records[0]?.time ?? 0;
  const lastTime = records[records.length - 1]?.time ?? 0;
  const span = Math.max(1, lastTime - firstTime);
  const succeeded = records.filter((record) => record.ok);
  const maxMs = Math.max(10, ...succeeded.map((record) => record.ms));
  const yMax = Math.ceil(maxMs * 1.15);
  const bottom = PADDING.top + innerHeight;
  const x = (time: number) =>
    records.length <= 1
      ? PADDING.left + innerWidth / 2
      : PADDING.left + ((time - firstTime) / span) * innerWidth;
  const y = (ms: number) => PADDING.top + innerHeight - (ms / yMax) * innerHeight;

  const points = records.map((record) => ({
    record,
    px: x(record.time),
    py: record.ok ? y(record.ms) : bottom,
  }));
  let path = '';
  let drawing = false;
  for (const point of points) {
    if (!point.record.ok) {
      drawing = false;
      continue;
    }
    path += `${drawing ? 'L' : 'M'}${point.px.toFixed(1)} ${point.py.toFixed(1)}`;
    drawing = true;
  }

  const yTicks = Array.from({ length: 3 }, (_, index) => {
    const value = Math.round((yMax * index) / 2);
    return { value, y: y(value) };
  });
  const xTicks =
    records.length <= 1
      ? [{ time: firstTime, x: x(firstTime) }]
      : Array.from({ length: 3 }, (_, index) => {
          const time = firstTime + (span * index) / 2;
          return { time, x: x(time) };
        });

  return { points, path, yTicks, xTicks, span, bottom };
}

export default function NodeProbeHistory({ nodeId, hours }: NodeProbeHistoryProps) {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [records, setRecords] = useState<NodeProbeRecord[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const requestKey = `${nodeId}:${hours}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    if (loading) return undefined;
    const element = wrapRef.current;
    if (!element) return undefined;
    const updateWidth = () => setWidth(Math.max(320, element.clientWidth));
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, [loading]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const response = await HttpUtil.get<NodeProbeRecord[]>(
        `/panel/api/nodes/probeHistory/${nodeId}?hours=${hours}`,
        undefined,
        { silent: true, silentSuccess: true },
      );
      if (cancelled) return;
      setLoadedKey(requestKey);
      if (response?.success) {
        setRecords(Array.isArray(response.obj) ? response.obj : []);
      }
    };
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [nodeId, hours, requestKey]);

  const stats = useMemo(() => {
    const succeeded = records.filter((record) => record.ok);
    const average = succeeded.length
      ? Math.round(succeeded.reduce((sum, record) => sum + record.ms, 0) / succeeded.length)
      : null;
    return {
      average,
      successRate: records.length ? Math.round((succeeded.length / records.length) * 100) : 0,
    };
  }, [records]);

  const layout = useMemo(() => buildLayout(records, width), [records, width]);
  const activePoint = active === null ? undefined : layout.points[active];

  if (loading) {
    return (
      <div className="probe-history-loading">
        <Spin />
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <div className="probe-history-empty">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('pages.nodes.probeHistory.empty')}
        />
      </div>
    );
  }

  const latest = records[records.length - 1];

  return (
    <div ref={wrapRef} className="probe-history">
      <div className="probe-history-stats">
        <div>
          <span>{t('pages.nodes.probeHistory.latest')}</span>
          <strong className={latest.ok ? undefined : 'is-failed'}>
            {latest.ok ? `${latest.ms} ms` : t('pages.nodes.probeHistory.failed')}
          </strong>
        </div>
        <div>
          <span>{t('pages.nodes.probeHistory.average')}</span>
          <strong>{stats.average === null ? '—' : `${stats.average} ms`}</strong>
        </div>
        <div>
          <span>{t('pages.nodes.probeHistory.successRate')}</span>
          <strong>{stats.successRate}%</strong>
        </div>
      </div>
      <p className="probe-history-note">{t('pages.nodes.probeHistory.retention')}</p>
      <div className="probe-history-chart" onMouseLeave={() => setActive(null)}>
        <svg
          className="probe-history-svg"
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          role="img"
          aria-label={t('pages.nodes.probeHistory.title')}
        >
          {layout.yTicks.map((tick) => (
            <g key={`y-${tick.value}`}>
              <line
                className="probe-history-grid"
                x1={PADDING.left}
                x2={width - PADDING.right}
                y1={tick.y}
                y2={tick.y}
              />
              <text
                className="probe-history-axis"
                x={PADDING.left - 8}
                y={tick.y + 4}
                textAnchor="end"
              >
                {tick.value}
              </text>
            </g>
          ))}
          {layout.xTicks.map((tick, index) => (
            <text
              key={`x-${index}`}
              className="probe-history-axis"
              x={tick.x}
              y={CHART_HEIGHT - 8}
              textAnchor={
                index === 0 ? 'start' : index === layout.xTicks.length - 1 ? 'end' : 'middle'
              }
            >
              {formatAxisTime(tick.time, layout.span)}
            </text>
          ))}
          {activePoint && (
            <line
              className="probe-history-cursor"
              x1={activePoint.px}
              x2={activePoint.px}
              y1={PADDING.top}
              y2={layout.bottom}
            />
          )}
          {layout.path && <path className="probe-history-line" d={layout.path} />}
          {layout.points.map((point, index) => (
            <g
              key={`point-${index}`}
              data-testid={`probe-point-${index}`}
              className={point.record.ok ? 'probe-history-point' : 'probe-history-failure'}
              onMouseEnter={() => setActive(index)}
            >
              <circle className="probe-history-hit" cx={point.px} cy={point.py} r={9} />
              {point.record.ok ? (
                <circle
                  className="probe-history-dot"
                  cx={point.px}
                  cy={point.py}
                  r={active === index ? 4.5 : 3}
                />
              ) : (
                <path
                  className="probe-history-cross"
                  d={`M${point.px - 4} ${point.py - 4} L${point.px + 4} ${point.py + 4} M${point.px + 4} ${point.py - 4} L${point.px - 4} ${point.py + 4}`}
                />
              )}
            </g>
          ))}
        </svg>
        {activePoint && (
          <div
            className={`probe-history-tooltip${activePoint.record.ok ? '' : ' is-failed'}`}
            data-testid="probe-tooltip"
            style={{
              left: Math.min(Math.max(activePoint.px, 96), Math.max(96, width - 96)),
              top: Math.max(activePoint.py, 84),
            }}
          >
            <span className="probe-history-tooltip-time">
              {formatFullTimestamp(activePoint.record.time)}
            </span>
            {activePoint.record.ok ? (
              <span className="probe-history-tooltip-value">{activePoint.record.ms} ms</span>
            ) : (
              <>
                <span className="probe-history-tooltip-value is-failed">
                  {t('pages.nodes.probeHistory.failed')}
                </span>
                {activePoint.record.error && (
                  <span className="probe-history-tooltip-error">
                    {t('pages.nodes.probeHistory.error')}: {activePoint.record.error}
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
