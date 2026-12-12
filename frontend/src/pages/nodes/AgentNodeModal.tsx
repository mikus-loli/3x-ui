import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, AutoComplete, Col, Input, Modal, Row, Typography, message } from 'antd';
import { FormProvider, useForm } from 'react-hook-form';

import { FormField, rhfZodValidate } from '@/components/form/rhf';
import type { NodeRecord } from '@/api/queries/useNodesQuery';
import {
  AgentNodeFormSchema,
  type AgentNodeCreated,
  type AgentNodeFormValues,
} from '@/schemas/node';
import type { Msg } from '@/utils';
import './AgentNodeModal.css';

interface AgentNodeModalProps {
  open: boolean;
  node: NodeRecord | null;
  groupOptions?: string[];
  create: (values: AgentNodeFormValues) => Promise<Msg<AgentNodeCreated>>;
  update: (id: number, values: AgentNodeFormValues) => Promise<Msg<unknown>>;
  onCreated: (created: AgentNodeCreated) => void;
  onOpenChange: (open: boolean) => void;
}

export default function AgentNodeModal(props: AgentNodeModalProps) {
  if (!props.open) return null;
  return <AgentNodeSession key={props.node?.id ?? 'new'} {...props} />;
}

function AgentNodeSession({
  node,
  groupOptions = [],
  create,
  update,
  onCreated,
  onOpenChange,
}: AgentNodeModalProps) {
  const { t } = useTranslation();
  const [messageApi, messageContextHolder] = message.useMessage();
  const methods = useForm<AgentNodeFormValues>({
    defaultValues: {
      name: node?.name || '',
      remark: node?.remark || '',
      groupName: node?.groupName || '',
      address: node?.address || '',
    },
  });
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(values: AgentNodeFormValues) {
    setSubmitting(true);
    try {
      if (node) {
        const msg = await update(node.id, values);
        if (msg?.success) onOpenChange(false);
      } else {
        const msg = await create(values);
        if (msg?.success && msg.obj) {
          onCreated(msg.obj);
          onOpenChange(false);
        } else if (msg?.success) {
          messageApi.error(t('somethingWentWrong'));
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FormProvider {...methods}>
      <Modal
        open
        title={node ? t('pages.nodes.editAgentNode') : t('pages.nodes.addAgentNode')}
        okText={node ? t('save') : t('create')}
        cancelText={t('cancel')}
        confirmLoading={submitting}
        onOk={() => methods.handleSubmit(onSubmit)()}
        onCancel={() => onOpenChange(false)}
        destroyOnHidden
        width={520}
      >
        {messageContextHolder}
        <Typography.Paragraph type="secondary" className="agent-node-intro">
          {t('pages.nodes.agentFormIntro')}
        </Typography.Paragraph>
        <Row gutter={16}>
          <Col xs={24} sm={12}>
            <FormField
              label={t('pages.nodes.name')}
              name="name"
              required
              rules={{ validate: rhfZodValidate(AgentNodeFormSchema.shape.name) }}
            >
              <Input placeholder={t('pages.nodes.namePlaceholder')} />
            </FormField>
          </Col>
          <Col xs={24} sm={12}>
            <FormField
              label={t('pages.nodes.groupName')}
              name="groupName"
              rules={{ validate: rhfZodValidate(AgentNodeFormSchema.shape.groupName) }}
            >
              <AutoComplete
                allowClear
                options={groupOptions.map((value) => ({ value }))}
                placeholder={t('pages.nodes.groupNamePlaceholder')}
              />
            </FormField>
          </Col>
          {node && (
            <Col xs={24} sm={12}>
              <FormField
                label={t('pages.nodes.address')}
                name="address"
                rules={{ validate: rhfZodValidate(AgentNodeFormSchema.shape.address) }}
              >
                <Input allowClear />
              </FormField>
            </Col>
          )}
          <Col span={24}>
            <FormField label={t('pages.nodes.remark')} name="remark">
              <Input.TextArea rows={2} placeholder={t('pages.nodes.remarkPlaceholder')} />
            </FormField>
          </Col>
        </Row>
        {!node && <Alert type="info" showIcon title={t('pages.nodes.agentTokenOnce')} />}
      </Modal>
    </FormProvider>
  );
}
