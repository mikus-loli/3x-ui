import { useMutation, useQueryClient } from '@tanstack/react-query';

import { HttpUtil, type Msg } from '@/utils';
import { parseMsg } from '@/utils/zodValidate';
import { keys } from '@/api/queryKeys';
import {
  AgentNodeSchema,
  AgentTokenSchema,
  type AgentNodeCreated,
  type AgentNodeFormValues,
  type AgentToken,
} from '@/schemas/node';

export function useAgentNodeMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.nodes.root() });

  const createMut = useMutation({
    mutationFn: async (values: AgentNodeFormValues): Promise<Msg<AgentNodeCreated>> => {
      const raw = await HttpUtil.post('/panel/api/nodes/agent', {
        name: values.name.trim(),
        remark: values.remark?.trim() || '',
        groupName: values.groupName?.trim() || '',
      });
      return parseMsg(raw, AgentNodeSchema, 'nodes/agent');
    },
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const updateMut = useMutation({
    mutationFn: ({
      id,
      values,
    }: {
      id: number;
      values: AgentNodeFormValues;
    }): Promise<Msg<unknown>> =>
      HttpUtil.post(`/panel/api/nodes/agent/update/${id}`, {
        name: values.name.trim(),
        remark: values.remark?.trim() || '',
        groupName: values.groupName?.trim() || '',
        address: values.address?.trim() || '',
      }),
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const tokenMut = useMutation({
    mutationFn: async (id: number): Promise<Msg<AgentToken>> => {
      const raw = await HttpUtil.post(`/panel/api/nodes/agent/token/${id}`);
      return parseMsg(raw, AgentTokenSchema, 'nodes/agent/token');
    },
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  return {
    createAgent: (values: AgentNodeFormValues) => createMut.mutateAsync(values),
    updateAgent: (id: number, values: AgentNodeFormValues) => updateMut.mutateAsync({ id, values }),
    issueAgentToken: (id: number) => tokenMut.mutateAsync(id),
    resetAgentToken: () => tokenMut.reset(),
  };
}
