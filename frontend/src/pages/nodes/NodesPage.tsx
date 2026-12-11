import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Col,
  ConfigProvider,
  Layout,
  Modal,
  Result,
  Row,
  Spin,
  message,
} from 'antd';
import { useTheme } from '@/hooks/useTheme';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useNodeOverviewQuery } from '@/api/queries/useNodesQuery';
import type { NodeRecord } from '@/api/queries/useNodesQuery';
import { useNodeMutations, type NodeMoveDirection } from '@/api/queries/useNodeMutations';
import { useAgentNodeMutations } from '@/api/queries/useAgentNodeMutations';
import AppSidebar from '@/layouts/AppSidebar';
import NodeList from './NodeList';
import NodeSummary from './NodeSummary';
import AgentNodeModal from './AgentNodeModal';
import AgentEnrollModal from './AgentEnrollModal';
import { setMessageInstance } from '@/utils/messageBus';
import type { AgentNodeCreated } from '@/schemas/node';

export default function NodesPage() {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const { isMobile } = useMediaQuery();
  const [modal, modalContextHolder] = Modal.useModal();
  const [messageApi, messageContextHolder] = message.useMessage();
  useEffect(() => {
    setMessageInstance(messageApi);
  }, [messageApi]);

  const { nodes, fleet, nodesUpdatedAt, loading, fetched, fetchError, refreshError, refetch } =
    useNodeOverviewQuery();
  const { remove, setEnable, setGroups, restart, move } = useNodeMutations();
  const { createAgent, updateAgent, issueAgentToken, resetAgentToken } = useAgentNodeMutations();

  const [agentFormOpen, setAgentFormOpen] = useState(false);
  const [agentFormNode, setAgentFormNode] = useState<NodeRecord | null>(null);
  const [enroll, setEnroll] = useState<AgentNodeCreated | null>(null);
  const [restartingIds, setRestartingIds] = useState<ReadonlySet<number>>(new Set());
  const restartLocks = useRef(new Set<number>());
  const [movingNode, setMovingNode] = useState<{
    id: number;
    direction: NodeMoveDirection;
  } | null>(null);
  const movingRef = useRef(false);

  const onEdit = useCallback((node: NodeRecord) => {
    setAgentFormNode({ ...node });
    setAgentFormOpen(true);
  }, []);

  const onAddAgent = useCallback(() => {
    setAgentFormNode(null);
    setAgentFormOpen(true);
  }, []);

  const onReenroll = useCallback(
    async (node: NodeRecord) => {
      const msg = await issueAgentToken(node.id);
      if (msg?.success && msg.obj) {
        setEnroll({ node, token: msg.obj.token, expiresAt: msg.obj.expiresAt });
      }
    },
    [issueAgentToken],
  );

  const onDelete = useCallback(
    (node: NodeRecord) => {
      modal.confirm({
        title: t('pages.nodes.deleteConfirmTitle', { name: node.name }),
        content: t('pages.nodes.deleteConfirmContent'),
        okText: t('delete'),
        okType: 'danger',
        cancelText: t('cancel'),
        onOk: async () => {
          const msg = await remove(node.id);
          if (msg?.success) messageApi.success(t('pages.nodes.toasts.deleted'));
        },
      });
    },
    [modal, t, remove, messageApi],
  );

  const onMove = useCallback(
    async (node: NodeRecord, direction: NodeMoveDirection) => {
      if (movingRef.current || node.transitive || node.id <= 0) return;
      movingRef.current = true;
      setMovingNode({ id: node.id, direction });
      try {
        const msg = await move(node.id, direction);
        if (!msg?.success) messageApi.error(msg?.msg || t('somethingWentWrong'));
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : t('somethingWentWrong'));
      } finally {
        movingRef.current = false;
        setMovingNode(null);
      }
    },
    [move, messageApi, t],
  );

  const onRestart = useCallback(
    (node: NodeRecord) => {
      if (!node.enable || node.transitive || node.id <= 0 || restartLocks.current.has(node.id))
        return;
      restartLocks.current.add(node.id);
      let started = false;
      modal.confirm({
        title: t('pages.nodes.restartConfirmTitle', { name: node.name || String(node.id) }),
        content: t('pages.nodes.restartXrayContent'),
        okText: t('pages.nodes.restartXray'),
        cancelText: t('cancel'),
        onCancel: () => {
          restartLocks.current.delete(node.id);
        },
        onOk: async () => {
          if (started) return;
          started = true;
          setRestartingIds((ids) => new Set(ids).add(node.id));
          try {
            const msg = await restart(node.id);
            if (msg?.success) {
              messageApi.success(t('pages.nodes.toasts.xrayRestarted'));
            } else {
              messageApi.error(msg?.msg || t('somethingWentWrong'));
            }
          } catch (error) {
            messageApi.error(error instanceof Error ? error.message : t('somethingWentWrong'));
          } finally {
            restartLocks.current.delete(node.id);
            setRestartingIds((ids) => {
              const next = new Set(ids);
              next.delete(node.id);
              return next;
            });
          }
        },
      });
    },
    [modal, t, restart, messageApi],
  );

  const onToggleEnable = useCallback(
    async (node: NodeRecord, next: boolean) => {
      await setEnable(node.id, next);
    },
    [setEnable],
  );

  const onAssignGroups = useCallback(
    async (ids: number[], group: string) => {
      const msg = await setGroups(ids, group);
      if (msg?.success) {
        messageApi.success(t('pages.nodes.toasts.groups'));
        return true;
      }
      messageApi.error(msg?.msg || t('pages.nodes.groups.failed'));
      return false;
    },
    [setGroups, messageApi, t],
  );

  const groupOptions = useMemo(
    () =>
      [...new Set(nodes.map((node) => node.groupName))]
        .filter((name): name is string => !!name)
        .sort((a, b) => a.localeCompare(b)),
    [nodes],
  );

  const pageClass = useMemo(() => {
    const classes = ['nodes-page'];
    if (isDark) classes.push('is-dark');
    if (isUltra) classes.push('is-ultra');
    return classes.join(' ');
  }, [isDark, isUltra]);

  return (
    <ConfigProvider theme={antdThemeConfig}>
      {messageContextHolder}
      {modalContextHolder}
      <Layout className={pageClass}>
        <AppSidebar />

        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <Spin
              aria-live="off"
              spinning={!fetched}
              delay={200}
              description={t('loading')}
              size="large"
            >
              {!fetched ? (
                <div className="loading-spacer" />
              ) : fetchError ? (
                <Result
                  status="error"
                  title={t('somethingWentWrong')}
                  subTitle={fetchError}
                  extra={
                    <Button type="primary" loading={loading} onClick={() => refetch()}>
                      {t('refresh')}
                    </Button>
                  }
                />
              ) : (
                <>
                  {refreshError && <Alert type="warning" showIcon title={refreshError} />}
                  <Row gutter={[isMobile ? 8 : 16, isMobile ? 8 : 12]}>
                    <Col span={24}>
                      <NodeSummary nodes={nodes} fleet={fleet} nodesUpdatedAt={nodesUpdatedAt} />
                    </Col>
                    <Col span={24}>
                      <NodeList
                        nodes={nodes}
                        nodesUpdatedAt={nodesUpdatedAt}
                        loading={loading}
                        onAddAgent={onAddAgent}
                        onEdit={onEdit}
                        onDelete={onDelete}
                        onToggleEnable={onToggleEnable}
                        onRestart={onRestart}
                        onReenroll={onReenroll}
                        restartingIds={restartingIds}
                        onMove={onMove}
                        movingNode={movingNode}
                        onAssignGroups={onAssignGroups}
                      />
                    </Col>
                  </Row>
                </>
              )}
            </Spin>
          </Layout.Content>
        </Layout>

        <AgentNodeModal
          open={agentFormOpen}
          node={agentFormNode}
          groupOptions={groupOptions}
          create={createAgent}
          update={updateAgent}
          onCreated={setEnroll}
          onOpenChange={setAgentFormOpen}
        />

        <AgentEnrollModal
          open={enroll !== null}
          nodeName={enroll?.node.name}
          token={enroll?.token ?? ''}
          expiresAt={enroll?.expiresAt ?? 0}
          onClose={() => {
            setEnroll(null);
            resetAgentToken();
          }}
        />
      </Layout>
    </ConfigProvider>
  );
}
