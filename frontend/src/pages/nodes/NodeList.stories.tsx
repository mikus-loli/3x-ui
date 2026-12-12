import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { ConfigProvider } from 'antd';
import { useState } from 'react';
import type { NodeRecord } from '@/schemas/node';
import NodeList from './NodeList';
import NodeSummary from './NodeSummary';

const counts = {
  clientCount: 7100,
  inboundCount: 40,
  activeCount: 6050,
  disabledCount: 50,
  depletedCount: 1000,
  onlineCount: 210,
};
const noop = () => {};

function Fixture({ rtl }: { rtl?: boolean }) {
  const [now] = useState(Date.now);
  const nodes: NodeRecord[] = [
    {
      id: 1,
      name: 'Finland edge',
      status: 'online',
      enable: true,
      xrayVersion: '26.1.1',
      agentVersion: '0.8.3',
      agentCommit: '469c78e',
      groupName: 'EU',
      latencyMs: 42,
      lastHeartbeat: Math.floor(now / 1000) - 2,
      scheme: 'https',
      address: '2001:db8::3',
      port: 2053,
      basePath: '/edge/',
      telemetry: {
        sampledAt: now,
        cpuPct: 0,
        logicalCores: 8,
        memUsedBytes: 4 * 2 ** 30,
        memTotalBytes: 16 * 2 ** 30,
        netUp: 1024,
        netDown: 2048,
        tcpCount: 0,
        udpCount: 21,
        load1: 0.25,
        load5: 0.15,
        load15: 0.1,
        uptimeSecs: 5000,
      },
      clientCount: 3077,
      onlineCount: 31,
      onlineTotalCount: 53,
    },
    {
      id: 2,
      name: 'Frankfurt',
      status: 'online',
      enable: true,
      agentVersion: '0.8.3',
      agentCommit: '469c78e',
      groupName: 'EU',
      scheme: 'https',
      address: 'frankfurt-with-a-very-long-hostname.example.test',
      port: 443,
      telemetry: { sampledAt: now, cpuPct: 40, logicalCores: 4, tcpCount: 4, load1: 0.75 },
    },
    {
      id: 3,
      name: 'This-is-an-intentionally-long-node-name-without-spaces',
      status: 'offline',
      enable: true,
      lastError: 'Agent did not respond',
    },
    {
      id: 4,
      name: 'Standby',
      status: 'online',
      enable: false,
      telemetry: { sampledAt: now, cpuPct: 100, tcpCount: 9 },
    },
  ];
  return (
    <ConfigProvider direction={rtl ? 'rtl' : 'ltr'}>
      <div dir={rtl ? 'rtl' : 'ltr'} className="nodes-story">
        <NodeSummary nodes={nodes} fleet={counts} nodesUpdatedAt={now} />
        <NodeList
          nodes={nodes}
          onAddAgent={noop}
          onEdit={noop}
          onDelete={noop}
          onToggleEnable={noop}
          onRestart={noop}
          onReenroll={noop}
        />
      </div>
    </ConfigProvider>
  );
}

const meta = { title: 'Nodes/Fleet Monitoring', component: Fixture } satisfies Meta<typeof Fixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('7,100')).toBeVisible();
    await expect(canvas.getByRole('img', { name: '210 Online' })).toBeVisible();
    const edge = canvas.getByRole('row', { name: /Finland edge/ });
    const status = within(edge).getByRole('button', { name: 'Online' });
    await userEvent.click(status);
    const tooltip = await within(canvasElement.ownerDocument.body).findByRole('tooltip');
    await expect(within(tooltip).getByText('42 ms')).toBeVisible();
    const input = canvas.getByRole('searchbox', { name: 'Search' });
    await userEvent.click(input);
    for (const viewport of [1280, 1440, 1664, 1920]) {
      const container = canvas.getByRole('region', { name: 'Nodes' });
      container.style.width = `${viewport - 260}px`;
      await expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth + 1);
      const table = container.querySelector('.ant-table-content') as HTMLElement;
      if (viewport >= 1920) {
        await expect(table.scrollWidth).toBeLessThanOrEqual(table.clientWidth + 1);
      }
      container.style.width = '';
    }
    await userEvent.type(input, 'Frankfurt');
    await expect(canvas.queryByText('Finland edge')).toBeNull();
    await expect(canvas.getByRole('rowheader', { name: 'Frankfurt' })).toBeVisible();
    await userEvent.clear(input);
  },
};

export const RTL: Story = { args: { rtl: true }, globals: { theme: 'light' } };
