import { useMemo, useState, type ReactNode, type TdHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Descriptions,
  Input,
  Popconfirm,
  Select,
  Switch,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import type { BadgeProps } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  ApiOutlined,
  AppstoreOutlined,
  ArrowDownOutlined,
  ArrowUpOutlined,
  ClusterOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LineChartOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';

import NodeHistoryModal from './NodeHistoryModal';
import NodeGroupsModal from './NodeGroupsModal';
import { NetworkSpeedValues } from './NodeNetworkSpeed';
import { liveTelemetry, useTelemetryClock } from './fleetTelemetry';
import type { NodeTelemetry } from '@/generated/types';
import { SizeFormatter } from '@/utils';
import type { NodeRecord } from '@/api/queries/useNodesQuery';
import type { NodeMoveDirection } from '@/api/queries/useNodeMutations';
import './NodeList.css';

interface NodeListProps {
  nodes: NodeRecord[];
  nodesUpdatedAt?: number;
  loading?: boolean;
  onAddAgent?: () => void;
  onEdit: (node: NodeRecord) => void;
  onDelete: (node: NodeRecord) => void;
  onToggleEnable: (node: NodeRecord, next: boolean) => void;
  onRestart: (node: NodeRecord) => void;
  onReenroll?: (node: NodeRecord) => void;
  restartingIds?: ReadonlySet<number>;
  // Optional so presentational stories/tests that do not reorder still type-check;
  // NodesPage always wires it.
  onMove?: (node: NodeRecord, direction: NodeMoveDirection) => void;
  movingNode?: { id: number; direction: NodeMoveDirection } | null;
  onAssignGroups?: (ids: number[], group: string) => Promise<boolean>;
}

const noRestarts: ReadonlySet<number> = new Set();
const ungroupedValue = '__ungrouped';

function badgeStatus(status?: string): BadgeProps['status'] {
  switch (status) {
    case 'online':
      return 'success';
    case 'offline':
      return 'error';
    default:
      return 'default';
  }
}

interface HealthProps {
  status?: string;
  xrayState?: string;
  xrayError?: string;
}

// Purple: the agent is reachable (status=online) but its Xray core has failed or
// been stopped. Distinct from a normal offline/unknown node.
const XRAY_ERROR_COLOR = '#722ED1';

// True when the agent is online but Xray itself reports error/stop.
function hasXrayProblem(status?: string, xrayState?: string): boolean {
  if (status !== 'online') return false;
  const xs = (xrayState || '').toLowerCase().trim();
  return xs === 'error' || xs === 'stop';
}

// Tooltip text + icon color for the status cell. A heartbeat error (lastError)
// is a warning and takes precedence; otherwise an Xray-core problem shows purple.
function statusIssue(record: Pick<NodeRecord, 'status' | 'xrayState' | 'xrayError' | 'lastError'>) {
  const tip =
    record.lastError ||
    (hasXrayProblem(record.status, record.xrayState) ? record.xrayError : '') ||
    '';
  const iconColor =
    !record.lastError && hasXrayProblem(record.status, record.xrayState)
      ? XRAY_ERROR_COLOR
      : 'var(--ant-color-warning)';
  return { tip, iconColor };
}

function StatusDot({ status, xrayState }: HealthProps) {
  if (status === 'online') {
    return hasXrayProblem(status, xrayState) ? (
      <span className="xray-error-dot" />
    ) : (
      <span className="online-dot" />
    );
  }
  return <Badge status={badgeStatus(status)} />;
}

function StatusLabel({ status, xrayState }: HealthProps) {
  const { t } = useTranslation();
  if (status === 'online') {
    const xs = (xrayState || '').toLowerCase().trim();
    if (xs === 'error' || xs === 'stop') {
      const detail =
        xs === 'error'
          ? t('pages.nodes.statusValues.xrayError')
          : t('pages.nodes.statusValues.xrayStopped');
      return (
        <span>
          {t('pages.nodes.statusValues.online')} ({detail})
        </span>
      );
    }
    return <span>{t('pages.nodes.statusValues.online')}</span>;
  }
  return (
    <span>
      {t(`pages.nodes.statusValues.${status || 'unknown'}`, {
        defaultValue: t('pages.nodes.statusValues.unknown'),
      })}
    </span>
  );
}

function formatPct(p?: number | null, available = true): string {
  if (!available) return '—';
  if (typeof p !== 'number' || Number.isNaN(p)) return '-';
  return `${p.toFixed(1)}%`;
}

function formatUptime(secs?: number | null, available = true): string {
  if (!available) return '—';
  if (!secs) return '-';
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  if (days > 0) return `${days}d ${hours}h`;
  const mins = Math.floor((secs % 3600) / 60);
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

// Stable per language: the columns memo depends on it, and a fresh function each
// render rebuilt every column, re-rendering all rows on each heartbeat push.
function useRelativeTime() {
  const { t } = useTranslation();
  return useMemo(
    () => (unixSeconds?: number) => {
      if (!unixSeconds) return t('pages.nodes.never');
      const diffSec = Math.max(0, Math.floor(Date.now() / 1000 - unixSeconds));
      if (diffSec < 5) return t('pages.nodes.justNow');
      if (diffSec < 60) return `${diffSec}s`;
      if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
      if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
      return `${Math.floor(diffSec / 86400)}d`;
    },
    [t],
  );
}

interface NodeRow {
  key: string | number;
  node: NodeRecord;
  telemetry?: NodeTelemetry;
  heartbeatMetrics?: { cpuPct?: number; netUp?: number; netDown?: number; uptimeSecs?: number };
  heartbeatMemPct?: number;
}

type StatusFields = Pick<NodeRecord, 'status' | 'xrayState' | 'enable'>;

function effectiveStatus(node: StatusFields) {
  return node.enable === false && node.status !== 'offline' ? 'disabled' : node.status;
}

function StatusText({ node }: { node: StatusFields }) {
  const { t } = useTranslation();
  const status = effectiveStatus(node);
  return (
    <>
      <StatusDot status={status} xrayState={node.xrayState} />
      {status === 'disabled' ? (
        t('disabled')
      ) : (
        <StatusLabel status={status} xrayState={node.xrayState} />
      )}
    </>
  );
}

function HealthStatus({
  node,
  relativeTime,
}: {
  node: Pick<
    NodeRecord,
    'status' | 'xrayState' | 'xrayError' | 'enable' | 'lastError' | 'lastHeartbeat' | 'latencyMs'
  >;
  relativeTime: (ts?: number) => string;
}) {
  const { t } = useTranslation();
  const status = effectiveStatus(node);
  const { tip, iconColor } = statusIssue(node);
  return (
    <Tooltip
      trigger={['hover', 'focus', 'click']}
      title={
        <div className="node-status-tooltip">
          <h3>{t('pages.nodes.fleet.connectionDetails')}</h3>
          <dl>
            <div>
              <dt>{t('pages.nodes.latency')}</dt>
              <dd>{node.latencyMs ? node.latencyMs + ' ms' : '—'}</dd>
            </div>
            <div>
              <dt>{t('pages.nodes.lastHeartbeat')}</dt>
              <dd>{relativeTime(node.lastHeartbeat)}</dd>
            </div>
          </dl>
          {node.xrayState && (
            <div>
              {t('pages.nodes.xrayVersion')} · {node.xrayState}
            </div>
          )}
          {tip && <div>{tip}</div>}
        </div>
      }
    >
      <button
        type="button"
        className={
          'node-status-button' +
          (status === 'online' && !hasXrayProblem(status, node.xrayState)
            ? ' node-status-healthy'
            : '')
        }
        data-status={status}
        aria-label={
          status === 'online' && !hasXrayProblem(status, node.xrayState)
            ? t('pages.nodes.statusValues.online')
            : undefined
        }
      >
        <StatusText node={node} />
        {tip ? (
          <ExclamationCircleOutlined style={{ color: iconColor }} aria-label={tip} />
        ) : (
          <InfoCircleOutlined className="node-status-info" aria-hidden />
        )}
      </button>
    </Tooltip>
  );
}

function CpuCell({ sample, fallbackPct }: { sample?: NodeTelemetry; fallbackPct?: number }) {
  const { t } = useTranslation();
  const pct = sample?.cpuPct ?? fallbackPct;
  return (
    <div className="node-cell-stack node-metric">
      <bdi>{formatPct(pct, pct != null)}</bdi>
      {sample?.logicalCores != null && (
        <small>{t('pages.nodes.fleet.logicalCores', { cores: sample.logicalCores })}</small>
      )}
    </div>
  );
}

function MemoryCell({ sample, fallbackPct }: { sample?: NodeTelemetry; fallbackPct?: number }) {
  const { i18n } = useTranslation();
  const total = sample?.memTotalBytes;
  const used = sample?.memUsedBytes;
  if (used == null || total == null || total <= 0 || used > total) {
    return fallbackPct != null ? <bdi>{formatPct(fallbackPct)}</bdi> : '—';
  }
  const memorySize = (value: number) => {
    if (total < SizeFormatter.ONE_GB) return SizeFormatter.sizeFormat(value);
    const useTB = total >= SizeFormatter.ONE_TB;
    return new Intl.NumberFormat(i18n.language, {
      maximumFractionDigits: 1,
      style: 'unit',
      unit: useTB ? 'terabyte' : 'gigabyte',
      unitDisplay: 'short',
    }).format(value / (useTB ? SizeFormatter.ONE_TB : SizeFormatter.ONE_GB));
  };
  return (
    <div className="node-cell-stack node-metric">
      <bdi>{formatPct((100 * used) / total)}</bdi>
      <small>
        <bdi>
          {memorySize(used)} / {memorySize(total)}
        </bdi>
      </small>
    </div>
  );
}

function RowAction({
  label,
  icon,
  disabled,
  danger,
  loading,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip title={label}>
      <Button
        type="text"
        size="small"
        danger={danger}
        disabled={disabled}
        loading={loading}
        aria-label={label}
        icon={icon}
        onClick={onClick}
      />
    </Tooltip>
  );
}

// The stacked narrow layout prints each cell's column title from this attribute.
type LabelledCell = TdHTMLAttributes<HTMLTableCellElement> & { 'data-label': string };

export default function NodeList({
  nodes,
  nodesUpdatedAt,
  loading = false,
  onAddAgent,
  onEdit,
  onDelete,
  onToggleEnable,
  onRestart,
  onReenroll,
  restartingIds = noRestarts,
  onMove,
  movingNode = null,
  onAssignGroups,
}: NodeListProps) {
  const { t } = useTranslation();
  const relativeTime = useRelativeTime();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [assigningGroups, setAssigningGroups] = useState(false);
  const [historyId, setHistoryId] = useState<number>();
  const hasNodes = nodes.length > 0;
  const groupNames = useMemo(
    () =>
      [...new Set(nodes.map((node) => node.groupName))]
        .filter((name): name is string => !!name)
        .sort((a, b) => a.localeCompare(b)),
    [nodes],
  );
  const activeGroupFilter =
    groupFilter === 'all' || groupFilter === ungroupedValue || groupNames.includes(groupFilter)
      ? groupFilter
      : 'all';
  const samples = useMemo(() => nodes.map((node) => node.telemetry), [nodes]);
  const now = useTelemetryClock(samples, nodesUpdatedAt);

  const rows = useMemo<NodeRow[]>(() => {
    const word = search.trim().toLocaleLowerCase();
    const matchedGroup = (node: NodeRecord) =>
      activeGroupFilter === 'all' ||
      (activeGroupFilter === ungroupedValue
        ? !node.groupName
        : node.groupName === activeGroupFilter);
    return nodes
      .filter(
        (node) =>
          (filter === 'all' ||
            (node.enable === false ? 'disabled' : (node.status ?? 'unknown')) === filter) &&
          matchedGroup(node) &&
          (!word ||
            [node.name, node.remark, node.groupName].some((value) =>
              value?.toLocaleLowerCase().includes(word),
            )),
      )
      .map((node): NodeRow => ({
        key: node.id,
        node,
        telemetry: liveTelemetry(node, now, nodesUpdatedAt),
        heartbeatMetrics:
          node.kind === 'agent' && node.enable !== false && node.status === 'online'
            ? {
                cpuPct: node.cpuPct ?? undefined,
                netUp: node.netUp ?? undefined,
                netDown: node.netDown ?? undefined,
                uptimeSecs: node.uptimeSecs ?? undefined,
              }
            : undefined,
        heartbeatMemPct:
          node.kind === 'agent' && node.enable !== false && node.status === 'online'
            ? (node.memPct ?? undefined)
            : undefined,
      }));
  }, [nodes, nodesUpdatedAt, now, search, filter, activeGroupFilter]);

  const moveOrder = useMemo(() => {
    const order = new Map<number, number>();
    for (const node of nodes) order.set(node.id, order.size);
    return order;
  }, [nodes]);

  const table = useMemo(() => {
    const labelled = (title: string) => (): LabelledCell => ({ 'data-label': title });
    const rowName = (row: NodeRow) => row.node.name || t('pages.nodes.statusValues.unknown');
    const actionsTitle = t('pages.nodes.actions');

    const columns: ColumnsType<NodeRow> = [
      {
        key: 'actions',
        title: actionsTitle,
        render: (_value, row) => {
          const node = row.node;
          const order = moveOrder.get(node.id);
          return (
            <div className="node-actions">
              <RowAction
                label={t('pages.nodes.fleet.history')}
                icon={<LineChartOutlined aria-hidden />}
                onClick={() => setHistoryId(node.id)}
              />
              {onMove && (
                <>
                  <RowAction
                    label={t('pages.hosts.moveUp')}
                    icon={<ArrowUpOutlined aria-hidden />}
                    disabled={movingNode !== null || order === undefined || order === 0}
                    loading={movingNode?.id === node.id && movingNode.direction === 'up'}
                    onClick={() => onMove(node, 'up')}
                  />
                  <RowAction
                    label={t('pages.hosts.moveDown')}
                    icon={<ArrowDownOutlined aria-hidden />}
                    disabled={
                      movingNode !== null || order === undefined || order === moveOrder.size - 1
                    }
                    loading={movingNode?.id === node.id && movingNode.direction === 'down'}
                    onClick={() => onMove(node, 'down')}
                  />
                </>
              )}
              <RowAction
                label={t('edit')}
                icon={<EditOutlined aria-hidden />}
                onClick={() => onEdit(node)}
              />
              {onReenroll && (
                <Popconfirm
                  title={t('pages.nodes.agentReenrollConfirm')}
                  okText={t('confirm')}
                  cancelText={t('cancel')}
                  onConfirm={() => onReenroll(node)}
                >
                  <span>
                    <RowAction
                      label={t('pages.nodes.agentReenroll')}
                      icon={<ApiOutlined aria-hidden />}
                      onClick={() => {}}
                    />
                  </span>
                </Popconfirm>
              )}
              <RowAction
                label={t('pages.nodes.restartXray')}
                icon={<ReloadOutlined aria-hidden />}
                disabled={!node.enable || restartingIds.has(node.id)}
                loading={restartingIds.has(node.id)}
                onClick={() => onRestart(node)}
              />
              <RowAction
                label={t('delete')}
                icon={<DeleteOutlined aria-hidden />}
                danger
                onClick={() => onDelete(node)}
              />
            </div>
          );
        },
      },
      {
        key: 'enabled',
        title: t('pages.nodes.enable'),
        className: 'node-enabled',
        onCell: labelled(t('pages.nodes.enable')),
        render: (_value, row) => (
          <Switch
            size="small"
            checked={!!row.node.enable}
            aria-label={t('pages.nodes.enable')}
            onChange={(enable) => onToggleEnable(row.node, enable)}
          />
        ),
      },
      {
        key: 'node',
        title: t('pages.nodes.fleet.node'),
        rowScope: 'row',
        className: 'node-name-cell',
        onCell: (row) => ({ 'aria-label': rowName(row) }),
        render: (_value, row) => (
          <div className="node-name">
            <span title={row.node.name}>{rowName(row)}</span>
            <small className="node-address" title={row.node.address}>
              {row.node.address || '—'}
            </small>
            <small title={row.node.remark}>{row.node.remark}</small>
          </div>
        ),
      },
      {
        key: 'group',
        title: t('pages.nodes.groupName'),
        onCell: labelled(t('pages.nodes.groupName')),
        render: (_value, row) => (
          <bdi>
            {row.node.groupName || (
              <span className="node-muted">{t('pages.nodes.groups.ungrouped')}</span>
            )}
          </bdi>
        ),
      },
      {
        key: 'status',
        title: t('pages.nodes.status'),
        onCell: labelled(t('pages.nodes.status')),
        render: (_value, row) => (
          <>
            <HealthStatus node={row.node} relativeTime={relativeTime} />
            {row.node.configDirty && (
              <Tag color="warning">{t('pages.nodes.configSyncPending')}</Tag>
            )}
          </>
        ),
      },
      {
        key: 'cpu',
        title: t('pages.nodes.cpu'),
        onCell: labelled(t('pages.nodes.cpu')),
        render: (_value, row) => (
          <CpuCell
            sample={row.telemetry}
            fallbackPct={
              row.node.unavailableMetrics?.includes('cpu')
                ? undefined
                : (row.telemetry?.cpuPct ?? row.heartbeatMetrics?.cpuPct)
            }
          />
        ),
      },
      {
        key: 'memory',
        title: t('pages.nodes.mem'),
        onCell: labelled(t('pages.nodes.mem')),
        render: (_value, row) => (
          <MemoryCell
            sample={row.telemetry}
            fallbackPct={
              row.node.unavailableMetrics?.includes('mem') ? undefined : row.heartbeatMemPct
            }
          />
        ),
      },
      {
        key: 'traffic',
        title: t('pages.inbounds.traffic'),
        onHeaderCell: () => ({ title: t('pages.nodes.networkSpeed') }),
        onCell: labelled(t('pages.inbounds.traffic')),
        render: (_value, row) => (
          <NetworkSpeedValues
            up={
              row.node.unavailableMetrics?.includes('netUp')
                ? undefined
                : (row.telemetry?.netUp ?? row.heartbeatMetrics?.netUp)
            }
            down={
              row.node.unavailableMetrics?.includes('netDown')
                ? undefined
                : (row.telemetry?.netDown ?? row.heartbeatMetrics?.netDown)
            }
            uploadFirst
          />
        ),
      },
      {
        key: 'xray',
        title: t('pages.nodes.xrayVersion'),
        onCell: labelled(t('pages.nodes.xrayVersion')),
        render: (_value, row) => <bdi>{row.node.xrayVersion || '—'}</bdi>,
      },
      {
        key: 'agentVersion',
        title: t('pages.nodes.agentVersion'),
        onCell: labelled(t('pages.nodes.agentVersion')),
        render: (_value, row) => (
          <bdi>
            {[row.node.agentVersion, row.node.agentCommit].filter(Boolean).join(' @ ') || '—'}
          </bdi>
        ),
      },
      {
        key: 'heartbeat',
        title: t('pages.nodes.lastHeartbeat'),
        onCell: labelled(t('pages.nodes.lastHeartbeat')),
        render: (_value, row) => <bdi>{relativeTime(row.node.lastHeartbeat)}</bdi>,
      },
      {
        key: 'uptime',
        title: t('pages.nodes.uptime'),
        onCell: labelled(t('pages.nodes.uptime')),
        render: (_value, row) => (
          <bdi>
            {formatUptime(
              row.telemetry?.uptimeSecs ?? row.heartbeatMetrics?.uptimeSecs,
              (row.telemetry?.uptimeSecs ?? row.heartbeatMetrics?.uptimeSecs) != null &&
                !row.node.unavailableMetrics?.includes('uptime'),
            )}
          </bdi>
        ),
      },
      {
        key: 'clients',
        title: t('clients'),
        onCell: labelled(t('clients')),
        render: (_value, row) => (
          <bdi className="node-metric">
            {row.node.clientCount != null ? row.node.clientCount.toLocaleString() : '—'}
            {row.node.onlineCount ? (
              <span className="node-online-count">
                {row.node.onlineCount.toLocaleString()} {t('online')}
              </span>
            ) : null}
          </bdi>
        ),
      },
    ];

    return (
      <Table<NodeRow>
        className="nodes-table"
        rowKey="key"
        size="small"
        pagination={false}
        columns={columns}
        dataSource={rows}
        locale={{
          emptyText: (
            <div className="card-empty">
              <ClusterOutlined aria-hidden style={{ fontSize: 32, marginBottom: 8 }} />
              <div>{t('noData')}</div>
            </div>
          ),
        }}
      />
    );
  }, [
    moveOrder,
    movingNode,
    onDelete,
    onEdit,
    onMove,
    onReenroll,
    onRestart,
    onToggleEnable,
    relativeTime,
    restartingIds,
    rows,
    t,
  ]);

  const historyNode = nodes.find((node) => node.id === historyId);
  const filterOptions = [
    { value: 'all', label: t('pages.nodes.fleet.allStatuses') },
    { value: 'online', label: t('pages.nodes.statusValues.online') },
    { value: 'offline', label: t('pages.nodes.statusValues.offline') },
    { value: 'disabled', label: t('disabled') },
    { value: 'unknown', label: t('pages.nodes.statusValues.unknown') },
  ];

  const groupOptions = [
    { value: 'all', label: t('pages.nodes.groups.all') },
    { value: ungroupedValue, label: t('pages.nodes.groups.ungrouped') },
    ...groupNames.map((name) => ({ value: name, label: name })),
  ];

  const assignGroups = async (ids: number[], group: string) => {
    if (!onAssignGroups) return false;
    setAssigningGroups(true);
    try {
      return await onAssignGroups(ids, group);
    } finally {
      setAssigningGroups(false);
    }
  };

  const toolbar = (
    <div className="card-toolbar">
      {onAddAgent && (
        <Button type="primary" icon={<ApiOutlined aria-hidden />} onClick={onAddAgent}>
          {t('pages.nodes.addAgentNode')}
        </Button>
      )}
      {hasNodes && (
        <>
          <Input
            type="search"
            className="nodes-search"
            prefix={<SearchOutlined aria-hidden />}
            aria-label={t('search')}
            placeholder={t('pages.nodes.fleet.searchNodes')}
            allowClear
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            className="nodes-status-filter"
            aria-label={t('pages.nodes.status')}
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
          <Select
            className="nodes-group-filter"
            aria-label={t('pages.nodes.groupName')}
            options={groupOptions}
            value={activeGroupFilter}
            onChange={setGroupFilter}
          />
          {onAssignGroups && (
            <Button icon={<AppstoreOutlined aria-hidden />} onClick={() => setGroupsOpen(true)}>
              {t('pages.nodes.groups.manage')}
            </Button>
          )}
        </>
      )}
    </div>
  );

  return (
    <section className="nodes-overview" aria-label={t('menu.nodes')}>
      <Card size="small" hoverable title={toolbar} className="nodes-card">
        <div className="nodes-table-scroll" aria-busy={loading}>
          {table}
        </div>
      </Card>
      <NodeHistoryModal
        node={historyNode}
        onClose={() => setHistoryId(undefined)}
        summary={
          historyNode && (
            <Descriptions
              size="small"
              className="node-history-summary"
              column={{ xs: 2, sm: 3, md: 5 }}
              items={[
                {
                  key: 'status',
                  label: t('pages.nodes.status'),
                  children: (
                    <span className="node-status-text">
                      <StatusText node={historyNode} />
                    </span>
                  ),
                },
                {
                  key: 'latency',
                  label: t('pages.nodes.latency'),
                  children: historyNode.latencyMs ? historyNode.latencyMs + ' ms' : '—',
                },
                {
                  key: 'heartbeat',
                  label: t('pages.nodes.lastHeartbeat'),
                  children: relativeTime(historyNode.lastHeartbeat),
                },
                {
                  key: 'xray',
                  label: t('pages.nodes.xrayVersion'),
                  children: <bdi>{historyNode.xrayVersion || '—'}</bdi>,
                },
                {
                  key: 'agent',
                  label: t('pages.nodes.agentVersion'),
                  children: (
                    <bdi>
                      {[historyNode.agentVersion, historyNode.agentCommit]
                        .filter(Boolean)
                        .join(' @ ') || '—'}
                    </bdi>
                  ),
                },
              ]}
            />
          )
        }
      />
      <NodeGroupsModal
        open={groupsOpen}
        nodes={nodes}
        saving={assigningGroups}
        onClose={() => setGroupsOpen(false)}
        onAssign={assignGroups}
      />
    </section>
  );
}
