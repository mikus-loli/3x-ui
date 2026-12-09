import { useState } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import NodeFormModal from '@/pages/nodes/NodeFormModal';
import type { NodeRecord, ProbeResult } from '@/schemas/node';
import { Msg } from '@/utils';
import { renderWithProviders } from './test-utils';

const stored: NodeRecord = {
  id: 11,
  name: 'Primary',
  address: 'primary.example.test',
  port: 2053,
  status: 'online',
  enable: true,
  hasApiToken: true,
};

function setup() {
  const probe = vi.fn(
    async (_payload: Partial<NodeRecord>) =>
      new Msg<ProbeResult>(true, '', { status: 'online', latencyMs: 1 }),
  );
  const save = vi.fn(async (_payload: Partial<NodeRecord>) => new Msg(true));
  const fingerprint = vi.fn(async (_payload: Partial<NodeRecord>) => new Msg(true, '', ''));
  const inbounds = vi.fn(async (_payload: Partial<NodeRecord>) => new Msg(true, '', []));

  function Page() {
    const [node, setNode] = useState<NodeRecord | null>(null);
    const [open, setOpen] = useState(false);
    return (
      <>
        <button
          onClick={() => {
            setNode(stored);
            setOpen(true);
          }}
        >
          Edit node
        </button>
        <button
          onClick={() => {
            setNode(null);
            setOpen(true);
          }}
        >
          Add node
        </button>
        <NodeFormModal
          open={open}
          mode={node ? 'edit' : 'add'}
          node={node}
          testConnection={probe}
          fetchFingerprint={fingerprint}
          fetchInbounds={inbounds}
          save={save}
          onOpenChange={setOpen}
        />
      </>
    );
  }

  const view = renderWithProviders(<Page />);
  return { ...view, probe, save };
}

function openAdd() {
  fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
  return within(screen.getByRole('dialog'));
}

function installCommand(dialog: ReturnType<typeof within>): string {
  return dialog.getByText(/^XUI_NONINTERACTIVE=1/).textContent ?? '';
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(window, 'isSecureContext');
});

it('generates the install command and panel URL from the fields on the first step', () => {
  setup();
  const dialog = openAdd();

  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: 'node.example.test' },
  });
  fireEvent.change(dialog.getByLabelText('Port'), { target: { value: '8443' } });
  fireEvent.change(dialog.getByLabelText('Base Path'), { target: { value: 'panel' } });
  fireEvent.change(dialog.getByLabelText('Panel admin username'), {
    target: { value: 'root' },
  });
  fireEvent.change(dialog.getByLabelText('Panel admin password'), {
    target: { value: 'PanelPass123' },
  });

  expect(installCommand(dialog)).toBe(
    'XUI_NONINTERACTIVE=1 XUI_PANEL_PORT=8443 XUI_WEB_BASE_PATH=panel XUI_USERNAME=root XUI_PASSWORD=PanelPass123 XUI_SSL_MODE=none bash <(curl -Ls https://raw.githubusercontent.com/mhsanaei/3x-ui/master/install.sh)',
  );
  expect(dialog.getByText('http://node.example.test:8443/panel/')).toBeTruthy();
});

function pickPanelTls(dialog: ReturnType<typeof within>, optionText: string): string[] {
  const root = dialog
    .getByRole('combobox', { name: 'Panel TLS' })
    .closest('.ant-select') as HTMLElement;
  fireEvent.mouseDown(root);
  const options = Array.from(
    document.querySelectorAll(
      '.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option',
    ),
  );
  const labels = options.map((option) => (option.getAttribute('title') ?? option.textContent ?? '').trim());
  const option = options.find((item) => (item.getAttribute('title') ?? item.textContent ?? '').trim() === optionText);
  if (!option) throw new Error(`Panel TLS option '${optionText}' is missing: ${labels.join(', ')}`);
  fireEvent.click(option);
  return labels;
}

it('offers an IP certificate for an IPv4 address', () => {
  setup();
  const dialog = openAdd();
  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: '203.0.113.9' },
  });

  expect(pickPanelTls(dialog, 'IP certificate (ACME)')).toEqual([
    'None (HTTP)',
    'IP certificate (ACME)',
  ]);
  expect(installCommand(dialog)).toContain('XUI_SSL_MODE=ip');
  expect(dialog.getByText('https://203.0.113.9:2053/')).toBeTruthy();
});

it('offers a domain certificate and drops it when the address stops being a domain', () => {
  setup();
  const dialog = openAdd();
  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: 'node.example.test' },
  });

  expect(pickPanelTls(dialog, 'Domain certificate (ACME)')).toEqual([
    'None (HTTP)',
    'Domain certificate (ACME)',
  ]);
  expect(installCommand(dialog)).toContain(
    'XUI_SSL_MODE=domain XUI_DOMAIN=node.example.test bash',
  );
  expect(dialog.getByText('https://node.example.test:2053/')).toBeTruthy();

  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: '203.0.113.9' },
  });
  expect(installCommand(dialog)).toContain('XUI_SSL_MODE=none');
  expect(dialog.getByText('http://203.0.113.9:2053/')).toBeTruthy();
});

it('copies the exact command and reports when the clipboard is unavailable', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  setup();
  const dialog = openAdd();
  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: 'node.example.test' },
  });
  const expected = installCommand(dialog);

  fireEvent.click(dialog.getByRole('button', { name: /Copy command/ }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expected));
  await screen.findByText('Copied');

  Reflect.deleteProperty(navigator, 'clipboard');
  fireEvent.click(dialog.getByRole('button', { name: /Copy command/ }));
  await screen.findByText('Could not copy the command.');
});

it('blocks the first step until the address is filled in', async () => {
  setup();
  const dialog = openAdd();

  fireEvent.click(dialog.getByRole('button', { name: /Next/ }));
  await dialog.findByText("Enter the node's domain or IP.");
  expect(dialog.queryByLabelText('Name')).toBeNull();
});

it('keeps the entered values when stepping back and never probes before the last step', async () => {
  const { probe, save } = setup();
  const dialog = openAdd();

  fireEvent.change(dialog.getByLabelText('Address'), {
    target: { value: 'new.example.test' },
  });
  fireEvent.click(dialog.getByRole('button', { name: /Next/ }));
  await dialog.findByLabelText('Name');

  fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'New node' } });
  const token = dialog.getByLabelText<HTMLInputElement>('API Token');
  fireEvent.input(token, {
    target: { value: 'token-fixture' },
    inputType: 'insertFromPaste',
  });
  fireEvent.click(dialog.getByRole('button', { name: /Next/ }));
  await dialog.findByText('New node');

  fireEvent.click(dialog.getByRole('button', { name: /Back/ }));
  await dialog.findByLabelText('Name');
  expect((dialog.getByLabelText('Name') as HTMLInputElement).value).toBe('New node');
  expect((dialog.getByLabelText('API Token') as HTMLInputElement).value).toBe('token-fixture');
  expect(probe).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it('keeps the single-page form when editing an existing node', () => {
  setup();
  fireEvent.click(screen.getByRole('button', { name: 'Edit node' }));
  const dialog = within(screen.getByRole('dialog'));

  expect(dialog.queryByText('Install 3x-ui')).toBeNull();
  expect(dialog.queryByRole('button', { name: /Next/ })).toBeNull();
  expect(dialog.getByRole('combobox', { name: 'Scheme' })).toBeTruthy();
});
