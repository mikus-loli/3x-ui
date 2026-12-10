import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Empty, Input, List, Modal, Popconfirm, Tag, Typography } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
} from '@ant-design/icons';

import type { NodeRecord } from '@/api/queries/useNodesQuery';

interface NodeGroupsModalProps {
  open: boolean;
  nodes: NodeRecord[];
  saving: boolean;
  onClose: () => void;
  onAssign: (ids: number[], group: string) => Promise<boolean>;
}

interface GroupSummary {
  name: string;
  ids: number[];
}

export default function NodeGroupsModal({
  open,
  nodes,
  saving,
  onClose,
  onAssign,
}: NodeGroupsModalProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);

  const groups = useMemo<GroupSummary[]>(() => {
    const byName = new Map<string, number[]>();
    for (const node of nodes) {
      if (node.transitive || !node.groupName) continue;
      const ids = byName.get(node.groupName) ?? [];
      ids.push(node.id);
      byName.set(node.groupName, ids);
    }
    return [...byName.entries()]
      .map(([name, ids]) => ({ name, ids }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [nodes]);

  const draftName = draft.trim();
  const duplicate = groups.some((group) => group.name === draftName && group.name !== editing);

  const nodeOptions = useMemo(
    () =>
      nodes
        .filter((node) => !node.transitive)
        .map((node) => ({ label: node.name || `#${node.id}`, value: node.id })),
    [nodes],
  );

  const close = () => {
    setEditing(null);
    setDraft('');
    setCreating(false);
    setPicked([]);
    onClose();
  };

  const submitCreate = async () => {
    if (!draftName || duplicate || picked.length === 0) return;
    if (await onAssign(picked, draftName)) {
      setCreating(false);
      setDraft('');
      setPicked([]);
    }
  };

  const startRename = (name: string) => {
    setEditing(name);
    setDraft(name);
  };

  const saveRename = async (group: GroupSummary) => {
    if (!draftName || duplicate) return;
    if (draftName === group.name) {
      setEditing(null);
      return;
    }
    if (await onAssign(group.ids, draftName)) {
      setEditing(null);
      setDraft('');
    }
  };

  return (
    <Modal
      open={open}
      title={t('pages.nodes.groups.title')}
      footer={null}
      width={520}
      destroyOnHidden
      onCancel={close}
      afterClose={() => setEditing(null)}
    >
      <div className="node-group-create">
        {creating ? (
          <>
            <Input
              autoFocus
              value={draft}
              aria-label={t('pages.nodes.groups.name')}
              placeholder={t('pages.nodes.groups.name')}
              status={duplicate ? 'error' : undefined}
              onChange={(event) => setDraft(event.target.value)}
            />
            {duplicate && (
              <Typography.Text type="danger">{t('pages.nodes.groups.duplicate')}</Typography.Text>
            )}
            <Checkbox.Group
              className="node-group-create-nodes"
              value={picked}
              onChange={(values) => setPicked(values as number[])}
              options={nodeOptions}
            />
            <div className="node-group-create-actions">
              <Button
                type="primary"
                size="small"
                loading={saving}
                disabled={!draftName || duplicate || picked.length === 0}
                onClick={() => void submitCreate()}
              >
                {t('pages.nodes.groups.assign')}
              </Button>
              <Button
                size="small"
                onClick={() => {
                  setCreating(false);
                  setDraft('');
                  setPicked([]);
                }}
              >
                {t('cancel')}
              </Button>
              <Typography.Text type="secondary">
                {t('pages.nodes.groups.assignHint', { count: picked.length })}
              </Typography.Text>
            </div>
          </>
        ) : (
          <Button
            type="dashed"
            block
            icon={<PlusOutlined aria-hidden />}
            onClick={() => {
              setDraft('');
              setPicked([]);
              setCreating(true);
            }}
          >
            {t('pages.nodes.groups.assign')}
          </Button>
        )}
      </div>
      {groups.length === 0 && !creating ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('pages.nodes.groups.empty')} />
      ) : (
        <List
          size="small"
          dataSource={groups}
          renderItem={(group) => {
            const renaming = editing === group.name;
            return (
              <List.Item
                actions={
                  renaming
                    ? [
                        <Button
                          key="save"
                          type="text"
                          size="small"
                          loading={saving}
                          disabled={!draftName || duplicate}
                          aria-label={t('pages.nodes.groups.save')}
                          icon={<CheckOutlined aria-hidden />}
                          onClick={() => void saveRename(group)}
                        />,
                        <Button
                          key="cancel"
                          type="text"
                          size="small"
                          aria-label={t('cancel')}
                          icon={<CloseOutlined aria-hidden />}
                          onClick={() => setEditing(null)}
                        />,
                      ]
                    : [
                        <Button
                          key="rename"
                          type="text"
                          size="small"
                          aria-label={t('pages.nodes.groups.rename')}
                          icon={<EditOutlined aria-hidden />}
                          onClick={() => startRename(group.name)}
                        />,
                        <Popconfirm
                          key="delete"
                          title={t('pages.nodes.groups.deleteConfirm', { name: group.name })}
                          okText={t('delete')}
                          cancelText={t('cancel')}
                          okButtonProps={{ danger: true }}
                          onConfirm={() => void onAssign(group.ids, '')}
                        >
                          <Button
                            type="text"
                            size="small"
                            danger
                            aria-label={t('pages.nodes.groups.delete')}
                            icon={<DeleteOutlined aria-hidden />}
                          />
                        </Popconfirm>,
                      ]
                }
              >
                {renaming ? (
                  <div className="node-group-rename">
                    <Input
                      autoFocus
                      value={draft}
                      aria-label={t('pages.nodes.groups.name')}
                      status={duplicate ? 'error' : undefined}
                      onChange={(event) => setDraft(event.target.value)}
                      onPressEnter={() => void saveRename(group)}
                    />
                    {duplicate && (
                      <Typography.Text type="danger">
                        {t('pages.nodes.groups.duplicate')}
                      </Typography.Text>
                    )}
                  </div>
                ) : (
                  <List.Item.Meta
                    title={<Tag color="blue">{group.name}</Tag>}
                    description={t('pages.nodes.groups.count', { count: group.ids.length })}
                  />
                )}
              </List.Item>
            );
          }}
        />
      )}
    </Modal>
  );
}
