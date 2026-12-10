import { useMutation, useQueryClient } from '@tanstack/react-query';

import { HttpUtil } from '@/utils';
import { keys } from '@/api/queryKeys';

export type NodeMoveDirection = 'up' | 'down';

export function useNodeMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
  };

  const removeMut = useMutation({
    mutationFn: (id: number) => HttpUtil.post(`/panel/api/nodes/del/${id}`),
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const setEnableMut = useMutation({
    mutationFn: ({ id, enable }: { id: number; enable: boolean }) =>
      HttpUtil.post(`/panel/api/nodes/setEnable/${id}`, { enable }),
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const setGroupsMut = useMutation({
    mutationFn: ({ ids, group }: { ids: number[]; group: string }) =>
      HttpUtil.post('/panel/api/nodes/groups', { ids, group }),
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const moveMut = useMutation({
    mutationFn: ({ id, direction }: { id: number; direction: NodeMoveDirection }) =>
      HttpUtil.post(`/panel/api/nodes/${id}/move`, { direction }),
    onSuccess: (msg) => {
      if (msg?.success) invalidate();
    },
  });

  const restartMut = useMutation({
    mutationFn: (id: number) =>
      HttpUtil.post(`/panel/api/nodes/restartXray/${id}`, undefined, {
        silent: true,
        timeout: 12000,
      }),
    retry: false,
    onSuccess: (msg) => {
      if (msg?.success) queryClient.invalidateQueries({ queryKey: keys.nodes.root() });
    },
  });

  return {
    remove: (id: number) => removeMut.mutateAsync(id),
    setEnable: (id: number, enable: boolean) => setEnableMut.mutateAsync({ id, enable }),
    setGroups: (ids: number[], group: string) => setGroupsMut.mutateAsync({ ids, group }),
    restart: (id: number) => restartMut.mutateAsync(id),
    move: (id: number, direction: NodeMoveDirection) => moveMut.mutateAsync({ id, direction }),
  };
}
