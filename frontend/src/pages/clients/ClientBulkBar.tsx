import { Button, Dropdown, Tag } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  ExportOutlined,
  LinkOutlined,
  MoreOutlined,
  RetweetOutlined,
  StopOutlined,
  TagsOutlined,
  UsergroupAddOutlined,
  UsergroupDeleteOutlined,
} from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import UngroupIcon from './UngroupIcon';

interface ClientBulkBarProps {
  count: number;
  onEnable: () => void;
  onDisable: () => void;
  onResetTraffic: () => void;
  onDelete: () => void;
  onClear: () => void;
  onAttach: () => void;
  onDetach: () => void;
  onAddToGroup: () => void;
  onUngroup: () => void;
  onAdjust: () => void;
  onSubLinks: () => void;
  onExportLinks: () => void;
}

export default function ClientBulkBar({
  count,
  onEnable,
  onDisable,
  onResetTraffic,
  onDelete,
  onClear,
  onAttach,
  onDetach,
  onAddToGroup,
  onUngroup,
  onAdjust,
  onSubLinks,
  onExportLinks,
}: ClientBulkBarProps) {
  const { t } = useTranslation();
  const label = t('pages.clients.selectedCount', { count });
  return (
    <div className="client-bulk-bar" role="region" aria-label={label}>
      <Tag color="blue" closable onClose={onClear} className="bulk-count-tag">
        {label}
      </Tag>
      <div className="client-bulk-actions">
        <Button size="small" icon={<CheckCircleOutlined aria-hidden />} onClick={onEnable}>
          {t('pages.clients.enable')}
        </Button>
        <Button size="small" icon={<StopOutlined aria-hidden />} onClick={onDisable}>
          {t('pages.clients.disable')}
        </Button>
        <Button size="small" icon={<RetweetOutlined aria-hidden />} onClick={onResetTraffic}>
          {t('pages.inbounds.resetTraffic')}
        </Button>
        <Button size="small" danger icon={<DeleteOutlined aria-hidden />} onClick={onDelete}>
          {t('delete')}
        </Button>
        <Dropdown
          trigger={['click']}
          placement="bottomLeft"
          menu={{
            items: [
              {
                key: 'attach',
                icon: <UsergroupAddOutlined aria-hidden />,
                label: t('pages.clients.attach'),
                onClick: onAttach,
              },
              {
                key: 'detach',
                icon: <UsergroupDeleteOutlined aria-hidden />,
                label: t('pages.clients.detach'),
                danger: true,
                onClick: onDetach,
              },
              {
                key: 'addToGroup',
                icon: <TagsOutlined aria-hidden />,
                label: t('pages.clients.addToGroup'),
                onClick: onAddToGroup,
              },
              {
                key: 'ungroup',
                icon: <UngroupIcon />,
                label: t('pages.clients.ungroup'),
                danger: true,
                onClick: onUngroup,
              },
              { type: 'divider' as const },
              {
                key: 'adjust',
                icon: <ClockCircleOutlined aria-hidden />,
                label: t('pages.clients.adjust'),
                onClick: onAdjust,
              },
              {
                key: 'subLinks',
                icon: <LinkOutlined aria-hidden />,
                label: t('pages.clients.subLinks'),
                onClick: onSubLinks,
              },
              {
                key: 'exportLinks',
                icon: <ExportOutlined aria-hidden />,
                label: t('pages.clients.exportShareLinks'),
                onClick: onExportLinks,
              },
            ],
          }}
        >
          <Button size="small" icon={<MoreOutlined aria-hidden />} aria-label={t('more')}>
            {t('more')}
          </Button>
        </Dropdown>
      </div>
    </div>
  );
}
