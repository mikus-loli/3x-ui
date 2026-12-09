import { useTranslation } from 'react-i18next';
import type { MenuProps } from 'antd';
import { Button, Dropdown, Modal, Tag, Tooltip } from 'antd';
import {
  ApiOutlined,
  AreaChartOutlined,
  BarsOutlined,
  ClockCircleOutlined,
  CloudDownloadOutlined,
  CloudServerOutlined,
  ControlOutlined,
  FileTextOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  PoweroffOutlined,
  ReloadOutlined,
} from '@ant-design/icons';

import { formatPanelVersion } from '@/lib/panel-version';
import { activateOnKey } from '@/utils/a11y';
import type { Status } from '@/models/status';

interface OverviewActionBarProps {
  status: Status;
  isMobile: boolean;
  accessLogEnable: boolean;
  panelVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  onStopXray: () => void | Promise<void>;
  onRestartXray: () => void;
  onOpenLogs: () => void;
  onOpenXrayLogs: () => void;
  onOpenAmneziaWGLogs: () => void;
  onOpenConfig: () => void;
  onOpenBackup: () => void;
  onOpenSystemHistory: () => void;
  onOpenXrayMetrics: () => void;
  onOpenPanelUpdate: () => void;
  onOpenVersionSwitch: () => void;
}

const XRAY_STATE_KEYS: Record<string, string> = {
  running: 'pages.index.xrayStatusRunning',
  stop: 'pages.index.xrayStatusStop',
  error: 'pages.index.xrayStatusError',
};

export default function OverviewActionBar({
  status,
  isMobile,
  accessLogEnable,
  panelVersion,
  latestVersion,
  updateAvailable,
  onStopXray,
  onRestartXray,
  onOpenLogs,
  onOpenXrayLogs,
  onOpenAmneziaWGLogs,
  onOpenConfig,
  onOpenBackup,
  onOpenSystemHistory,
  onOpenXrayMetrics,
  onOpenPanelUpdate,
  onOpenVersionSwitch,
}: OverviewActionBarProps) {
  const { t } = useTranslation();
  const [modal, modalContextHolder] = Modal.useModal();
  const stateText = t(XRAY_STATE_KEYS[status.xray.state] ?? 'pages.index.xrayStatusUnknown');
  const hasVersion = !!status.xray.version && status.xray.version !== 'Unknown';
  const size = isMobile ? ('small' as const) : ('middle' as const);
  const isStopped = status.xray.state === 'stop';

  const confirmStop = () =>
    modal.confirm({
      title: t('pages.index.stopXrayConfirmTitle'),
      content: t('pages.index.stopXrayConfirmContent'),
      okText: t('pages.index.stopXrayConfirmOk'),
      okType: 'danger',
      cancelText: t('cancel'),
      focusable: { autoFocusButton: 'cancel' },
      onOk: onStopXray,
    });

  // Every header action lives behind one menu, so the bar stays a single row on phones.
  const actionItems: MenuProps['items'] = [
    {
      key: 'restart',
      icon: isStopped ? <PlayCircleOutlined aria-hidden /> : <ReloadOutlined aria-hidden />,
      label: t(isStopped ? 'pages.index.startXray' : 'pages.index.restartXray'),
      onClick: onRestartXray,
    },
    {
      key: 'stop',
      icon: <PoweroffOutlined aria-hidden />,
      label: t('pages.index.stopXray'),
      danger: true,
      disabled: isStopped,
      onClick: confirmStop,
    },
    { type: 'divider' as const },
    {
      key: 'logs',
      icon: <BarsOutlined aria-hidden />,
      label: t('pages.index.logs'),
      onClick: onOpenLogs,
    },
    ...(accessLogEnable
      ? [
          {
            key: 'accessLogs',
            icon: <FileTextOutlined aria-hidden />,
            label: t('pages.index.accessLogs'),
            onClick: onOpenXrayLogs,
          },
        ]
      : []),
    ...(status.amneziawg.configured
      ? [
          {
            key: 'amneziawgLogs',
            icon: <ApiOutlined aria-hidden />,
            label: t('pages.index.amneziawgLogs'),
            onClick: onOpenAmneziaWGLogs,
          },
        ]
      : []),
    { type: 'divider' as const },
    {
      key: 'config',
      icon: <ControlOutlined aria-hidden />,
      label: t('pages.index.config'),
      onClick: onOpenConfig,
    },
    {
      key: 'backup',
      icon: <CloudServerOutlined aria-hidden />,
      label: t('pages.index.backupTitle'),
      onClick: onOpenBackup,
    },
    {
      key: 'history',
      icon: <ClockCircleOutlined aria-hidden />,
      label: t('pages.index.systemHistoryTitle'),
      onClick: onOpenSystemHistory,
    },
    { type: 'divider' as const },
    {
      key: 'metrics',
      icon: <AreaChartOutlined aria-hidden />,
      label: t('pages.index.xrayMetricsTitle'),
      onClick: onOpenXrayMetrics,
    },
  ];

  const statePill = (
    <span className="ov-state" data-state={status.xray.state}>
      <span className="ov-state-dot" style={{ color: status.xray.color }} />
      <span>{`${t('pages.index.xrayStatus')} · ${stateText}`}</span>
      {hasVersion && (
        <Tooltip title={t('pages.index.xraySwitch')}>
          <button type="button" className="ov-state-version" onClick={onOpenVersionSwitch}>
            {`v${status.xray.version}`}
          </button>
        </Tooltip>
      )}
    </span>
  );

  return (
    <div className="ov-bar">
      {modalContextHolder}

      <div className="ov-bar-id">
        {status.xray.errorMsg ? (
          <Tooltip title={<span className="ov-error-detail">{status.xray.errorMsg}</span>}>
            {statePill}
          </Tooltip>
        ) : (
          statePill
        )}

        {status.xray.state === 'running' && status.xray.errorMsg ? (
          <Tooltip title={<span className="ov-error-detail">{status.xray.errorMsg}</span>}>
            <Tag color="error">{t('pages.index.xrayStatusError')}</Tag>
          </Tooltip>
        ) : null}

        {updateAvailable ? (
          <Tag
            className="ov-update-tag"
            color="warning"
            icon={<CloudDownloadOutlined aria-hidden />}
            role="button"
            tabIndex={0}
            onClick={onOpenPanelUpdate}
            onKeyDown={activateOnKey(onOpenPanelUpdate)}
          >
            {`${t('update')} ${formatPanelVersion(latestVersion)}`}
          </Tag>
        ) : (
          <Tooltip title={t('pages.index.updatePanel')}>
            <button type="button" className="ov-panel-version ov-mono" onClick={onOpenPanelUpdate}>
              {formatPanelVersion(panelVersion)}
            </button>
          </Tooltip>
        )}
      </div>

      <div className="ov-bar-tools">
        <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: actionItems }}>
          <Button
            type="text"
            size={size}
            icon={<MoreOutlined aria-hidden />}
            aria-haspopup="menu"
            aria-label={t('pages.clients.actions')}
          >
            {t('pages.clients.actions')}
          </Button>
        </Dropdown>
      </div>
    </div>
  );
}
