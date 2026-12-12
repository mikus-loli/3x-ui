import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Descriptions, Modal, Typography, message } from 'antd';
import { CopyOutlined } from '@ant-design/icons';

import { ClipboardManager } from '@/utils';
import {
  AGENT_COMMAND,
  AGENT_CONFIG_PATH,
  AGENT_DATA_DIR,
  agentInstallCommand,
  agentServerUrl,
  buildAgentConfig,
} from './agentEnroll';
import './AgentNodeModal.css';

interface AgentEnrollModalProps {
  open: boolean;
  nodeName?: string;
  token: string;
  expiresAt: number;
  onClose: () => void;
}

export function formatEnrollExpiry(expiresAt: number, language?: string): string {
  if (!expiresAt) return '—';
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date(expiresAt * 1000));
}

export default function AgentEnrollModal({
  open,
  nodeName,
  token,
  expiresAt,
  onClose,
}: AgentEnrollModalProps) {
  const { t, i18n } = useTranslation();
  const [messageApi, messageContextHolder] = message.useMessage();
  const server = useMemo(() => agentServerUrl(window.location.origin, window.X_UI_BASE_PATH), []);
  const config = useMemo(() => buildAgentConfig(server, token), [server, token]);
  const installCommand = useMemo(() => agentInstallCommand(server, token), [server, token]);

  const copy = async (text: string) => {
    if (await ClipboardManager.copyText(text)) {
      messageApi.success(t('pages.nodes.agentEnroll.copied'));
    } else {
      messageApi.error(t('somethingWentWrong'));
    }
  };

  return (
    <Modal
      open={open}
      title={t('pages.nodes.agentEnroll.title')}
      footer={
        <Button type="primary" onClick={onClose}>
          {t('close')}
        </Button>
      }
      onCancel={onClose}
      destroyOnHidden
      width={620}
    >
      {messageContextHolder}
      <Alert type="info" showIcon title={t('pages.nodes.agentEnroll.intro')} />
      <Descriptions
        size="small"
        column={1}
        className="agent-enroll-meta"
        items={[
          ...(nodeName ? [{ key: 'node', label: t('pages.nodes.name'), children: nodeName }] : []),
          {
            key: 'server',
            label: t('pages.nodes.agentEnroll.server'),
            children: <bdi>{server}</bdi>,
          },
          {
            key: 'expires',
            label: t('pages.nodes.agentEnroll.expires'),
            children: <bdi>{formatEnrollExpiry(expiresAt, i18n.language)}</bdi>,
          },
        ]}
      />

      <div className="agent-enroll-block">
        <div className="agent-enroll-block-head">
          <Typography.Text strong>{t('pages.nodes.agentEnroll.install')}</Typography.Text>
          <Button
            size="small"
            icon={<CopyOutlined aria-hidden />}
            onClick={() => copy(installCommand)}
          >
            {t('pages.nodes.agentEnroll.copyInstall')}
          </Button>
        </div>
        <div className="agent-enroll-hint">
          <Typography.Text type="secondary">
            {t('pages.nodes.agentEnroll.installHint')}
          </Typography.Text>
        </div>
        <pre className="agent-enroll-code">{installCommand}</pre>
      </div>

      <div className="agent-enroll-block">
        <div className="agent-enroll-block-head">
          <Typography.Text strong>{t('pages.nodes.agentEnroll.dataDir')}</Typography.Text>
        </div>
        <Typography.Paragraph code copyable={{ text: AGENT_DATA_DIR }}>
          {AGENT_DATA_DIR}
        </Typography.Paragraph>
      </div>

      <div className="agent-enroll-block">
        <div className="agent-enroll-block-head">
          <Typography.Text strong>
            {t('pages.nodes.agentEnroll.config', { path: AGENT_CONFIG_PATH })}
          </Typography.Text>
          <Button size="small" icon={<CopyOutlined aria-hidden />} onClick={() => copy(config)}>
            {t('pages.nodes.agentEnroll.copyConfig')}
          </Button>
        </div>
        <pre className="agent-enroll-code">{config}</pre>
      </div>

      <div className="agent-enroll-block">
        <div className="agent-enroll-block-head">
          <Typography.Text strong>{t('pages.nodes.agentEnroll.command')}</Typography.Text>
          <Button
            size="small"
            icon={<CopyOutlined aria-hidden />}
            onClick={() => copy(AGENT_COMMAND)}
          >
            {t('pages.nodes.agentEnroll.copyCommand')}
          </Button>
        </div>
        <pre className="agent-enroll-code">{AGENT_COMMAND}</pre>
      </div>

      <Alert
        className="agent-enroll-once"
        type="warning"
        showIcon
        title={t('pages.nodes.agentEnroll.tokenOnce')}
      />
    </Modal>
  );
}
