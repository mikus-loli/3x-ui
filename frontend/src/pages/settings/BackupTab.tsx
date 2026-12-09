import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Empty,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Spin,
  Switch,
  message,
} from 'antd';
import { DeleteOutlined, DownloadOutlined, ReloadOutlined } from '@ant-design/icons';

import { HttpUtil, IntlUtil, SizeFormatter } from '@/utils';
import { onNumber } from '@/utils/onNumber';
import { SettingListItem } from '@/components/ui';
import './BackupTab.css';

interface BackupSettings {
  enabled: boolean;
  intervalHours: number;
  keep: number;
  supported: boolean;
  lastBackupAt: number;
}

interface BackupFile {
  name: string;
  size: number;
  createdAt: number;
}

const intervalChoices = [6, 12, 24, 48];

function downloadUrl(name: string): string {
  return (
    (window.X_UI_BASE_PATH || '') +
    'panel/api/server/backupDownload?name=' +
    encodeURIComponent(name)
  );
}

export default function BackupTab() {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = message.useMessage();
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async (showSpinner: boolean) => {
    if (showSpinner) setLoading(true);
    const settingsMsg = await HttpUtil.get<BackupSettings>(
      '/panel/api/server/backupSettings',
      undefined,
      { silent: true },
    );
    if (!settingsMsg.success || !settingsMsg.obj) {
      setLoadFailed(true);
      setLoading(false);
      return;
    }
    setSettings(settingsMsg.obj);
    setLoadFailed(false);
    const listMsg = await HttpUtil.get<BackupFile[]>('/panel/api/server/backupList', undefined, {
      silent: true,
    });
    setFiles(listMsg.success && Array.isArray(listMsg.obj) ? listMsg.obj : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // 首屏必须拉一次备份设置；交互触发的刷新走按钮，effect 只在挂载时执行。
    // oxlint-disable-next-line react/set-state-in-effect
    void load(false);
  }, [load]);

  const intervalOptions = useMemo(() => {
    const values = intervalChoices.slice();
    const current = settings?.intervalHours;
    if (current && !values.includes(current)) values.push(current);
    values.sort((a, b) => a - b);
    return values.map((hours) => ({
      value: hours,
      label: t('pages.settings.backup.hours', { count: hours }),
    }));
  }, [settings?.intervalHours, t]);

  async function save() {
    if (!settings) return;
    setSaving(true);
    const msg = await HttpUtil.post<BackupSettings>(
      '/panel/api/server/backupSettings',
      {
        enabled: settings.enabled,
        intervalHours: settings.intervalHours,
        keep: settings.keep,
      },
      { silent: true },
    );
    setSaving(false);
    if (!msg.success || !msg.obj) {
      messageApi.error(msg.msg || t('somethingWentWrong'));
      return;
    }
    setSettings(msg.obj);
    messageApi.success(t('pages.settings.backup.saved'));
    await load(false);
  }

  async function remove(name: string) {
    const msg = await HttpUtil.delete(
      `/panel/api/server/backupDelete?name=${encodeURIComponent(name)}`,
      { silent: true },
    );
    if (!msg.success) {
      messageApi.error(msg.msg || t('somethingWentWrong'));
      return;
    }
    setFiles((prev) => prev.filter((file) => file.name !== name));
    messageApi.success(t('pages.settings.backup.deleted'));
  }

  if (loading && !settings) {
    return (
      <div className="backup-loading">
        {messageContextHolder}
        <Spin description={t('loading')} size="large" />
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="backup-loading">
        {messageContextHolder}
        <Alert
          type="error"
          showIcon
          title={t('pages.settings.backup.loadError')}
          action={
            <Button size="small" icon={<ReloadOutlined aria-hidden />} onClick={() => load(true)}>
              {t('refresh')}
            </Button>
          }
        />
      </div>
    );
  }

  if (!settings.supported) {
    return (
      <div className="backup-unsupported">
        {messageContextHolder}
        <Alert type="warning" showIcon title={t('pages.settings.backup.unsupported')} />
      </div>
    );
  }

  return (
    <div className="backup-tab">
      {messageContextHolder}
      {loadFailed && (
        <Alert
          type="warning"
          showIcon
          title={t('pages.settings.backup.loadError')}
          className="backup-load-warning"
        />
      )}

      <SettingListItem
        paddings="small"
        title={t('pages.settings.backup.enabled')}
        description={t('pages.settings.backup.enabledDesc')}
      >
        <Switch
          checked={settings.enabled}
          onChange={(checked) =>
            setSettings((prev) => (prev ? { ...prev, enabled: checked } : prev))
          }
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.backup.intervalHours')}
        description={t('pages.settings.backup.intervalHoursDesc')}
      >
        <Select<number>
          style={{ width: '100%' }}
          value={settings.intervalHours}
          disabled={!settings.enabled}
          options={intervalOptions}
          onChange={(value) =>
            setSettings((prev) => (prev ? { ...prev, intervalHours: value } : prev))
          }
        />
      </SettingListItem>

      <SettingListItem
        paddings="small"
        title={t('pages.settings.backup.keep')}
        description={t('pages.settings.backup.keepDesc')}
      >
        <InputNumber
          style={{ width: '100%' }}
          min={1}
          max={100}
          precision={0}
          value={settings.keep}
          disabled={!settings.enabled}
          onChange={onNumber((value) =>
            setSettings((prev) => (prev ? { ...prev, keep: value } : prev)),
          )}
        />
      </SettingListItem>

      <div className="backup-save-row">
        <Button type="primary" loading={saving} onClick={save}>
          {t('pages.settings.save')}
        </Button>
      </div>

      <div className="backup-files">
        <div className="backup-files-header">
          <span className="backup-files-title">{t('pages.settings.backup.files')}</span>
          <Button
            size="small"
            icon={<ReloadOutlined aria-hidden />}
            aria-label={t('refresh')}
            title={t('refresh')}
            onClick={() => load(false)}
          />
        </div>

        {files.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('pages.settings.backup.empty')}
            className="backup-empty"
          />
        ) : (
          files.map((file) => (
            <div className="backup-file-row" key={file.name}>
              <div className="backup-file-meta">
                <span className="backup-file-name">{file.name}</span>
                <span className="backup-file-sub">
                  {IntlUtil.formatDate(file.createdAt * 1000)}
                  {' · '}
                  {SizeFormatter.sizeFormat(file.size)}
                </span>
              </div>
              <Space size={4}>
                <Button
                  size="small"
                  icon={<DownloadOutlined aria-hidden />}
                  aria-label={t('download')}
                  title={t('download')}
                  href={downloadUrl(file.name)}
                />
                <Popconfirm
                  title={t('pages.settings.backup.deleteConfirm')}
                  okText={t('delete')}
                  cancelText={t('cancel')}
                  onConfirm={() => remove(file.name)}
                >
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined aria-hidden />}
                    aria-label={t('delete')}
                    title={t('delete')}
                  />
                </Popconfirm>
              </Space>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
