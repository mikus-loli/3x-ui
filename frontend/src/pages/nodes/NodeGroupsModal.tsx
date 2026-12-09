import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Empty, Input, List, Modal, Popconfirm, Tag, Typography } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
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

  const close = () => {
    setEditing(null);
    setDraft('');
    onClose();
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
      {groups.length === 0 ? (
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
