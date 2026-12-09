import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { CopyOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  Alert,
  AutoComplete,
  Button,
  Checkbox,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Steps,
  Switch,
  message,
} from 'antd';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import type { Path } from 'react-hook-form';
import { selectTagRender } from '@/components/form';
import type { NodeRecord } from '@/api/queries/useNodesQuery';
import type { RemoteInboundOption } from '@/api/queries/useNodeMutations';
import { ClipboardManager, RandomUtil, type Msg } from '@/utils';
import { NodeFormSchema, type NodeFormValues, type ProbeResult } from '@/schemas/node';
import { FormField, rhfZodValidate } from '@/components/form/rhf';
import { useOutboundTagGroups } from '@/api/queries/useOutboundTags';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  buildNodeAccessUrl,
  buildNodeInstallCommand,
  accessPath,
  isDomainName,
  isIpv4Address,
  type InstallTlsMode,
  type NodeInstallSpec,
} from './nodeInstall';
import './NodeFormModal.css';

type Mode = 'add' | 'edit';

interface NodeFormModalProps {
  open: boolean;
  mode: Mode;
  node: NodeRecord | null;
  testConnection: (payload: Partial<NodeRecord>) => Promise<Msg<ProbeResult>>;
  fetchFingerprint: (payload: Partial<NodeRecord>) => Promise<Msg<string>>;
  fetchInbounds: (payload: Partial<NodeRecord>) => Promise<Msg<RemoteInboundOption[]>>;
  groupOptions?: string[];
  save: (payload: Partial<NodeRecord>) => Promise<Msg<unknown>>;
  onOpenChange: (open: boolean) => void;
}

function initialFormValues(node: NodeRecord | null): NodeFormValues {
  const defaults: NodeFormValues = {
    id: 0,
    name: '',
    remark: '',
    groupName: '',
    scheme: 'https',
    address: '',
    port: 2053,
    basePath: '/',
    apiToken: '',
    hasStoredToken: false,
    enable: true,
    allowPrivateAddress: false,
    tlsVerifyMode: 'verify',
    pinnedCertSha256: '',
    inboundSyncMode: 'all',
    inboundTags: [],
    outboundTag: '',
  };
  if (!node) return defaults;
  return {
    ...defaults,
    ...(node as unknown as Partial<NodeFormValues>),
    id: node.id,
    scheme: node.scheme === 'http' ? 'http' : 'https',
    tlsVerifyMode: node.scheme === 'http' ? 'skip' : (node.tlsVerifyMode ?? 'verify'),
    inboundSyncMode: node.inboundSyncMode === 'selected' ? 'selected' : 'all',
    inboundTags: node.inboundTags ?? [],
    apiToken: '',
    hasStoredToken: node.hasApiToken ?? false,
  };
}

function supportsTlsMode(mode: InstallTlsMode, address: string): boolean {
  if (mode === 'domain') return isDomainName(address);
  if (mode === 'ip') return isIpv4Address(address);
  return true;
}

function randomAdminPassword(): string {
  return RandomUtil.randomSeq(16, { hasUppercase: true, hasLowercase: true, hasNumbers: true });
}

function NodeTokenInput({ value, onChange, ...props }: ComponentProps<typeof Input.Password>) {
  const text = String(value ?? '');
  const restore = (input: HTMLInputElement) => {
    if (input.value !== text) input.value = text;
  };

  return (
    <Input.Password
      {...props}
      value={text}
      autoComplete="new-password"
      spellCheck={false}
      onFocus={(event) => restore(event.currentTarget)}
      onKeyDown={(event) => restore(event.currentTarget)}
      onPaste={(event) => restore(event.currentTarget)}
      onBeforeInput={(event) => restore(event.currentTarget)}
      onChange={(event) => {
        // Ignore autofill replacements and generic change events. Only explicit
        // input edits can change the credential held by the form.
        const inputType = (event.nativeEvent as InputEvent).inputType;
        if (
          inputType === 'insertText' ||
          inputType === 'insertFromPaste' ||
          inputType === 'insertCompositionText' ||
          inputType === 'insertFromComposition' ||
          inputType === 'historyUndo' ||
          inputType === 'historyRedo' ||
          inputType?.startsWith('delete')
        ) {
          onChange?.(event);
        } else {
          restore(event.currentTarget);
        }
      }}
    />
  );
}

export default function NodeFormModal(props: NodeFormModalProps) {
  if (!props.open) return null;
  return <NodeFormSession key={`${props.mode}:${props.node?.id ?? 0}`} {...props} />;
}

function NodeFormSession({
  open,
  mode,
  node,
  testConnection,
  fetchFingerprint,
  fetchInbounds,
  groupOptions = [],
  save,
  onOpenChange,
}: NodeFormModalProps) {
  const { t } = useTranslation();
  const [initialValues] = useState(() => initialFormValues(mode === 'edit' ? node : null));
  const methods = useForm<NodeFormValues>({ defaultValues: initialValues });
  const [messageApi, messageContextHolder] = message.useMessage();
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const wizard = mode === 'add';
  const { isMobile } = useMediaQuery();
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [fetchingPin, setFetchingPin] = useState(false);
  const [fetchingInbounds, setFetchingInbounds] = useState(false);
  const [inboundOptions, setInboundOptions] = useState<RemoteInboundOption[]>(() =>
    initialValues.inboundTags.map((tag) => ({ tag })),
  );
  const [testResult, setTestResult] = useState<ProbeResult | null>(null);
  const [replacingToken, setReplacingToken] = useState(false);
  const [tlsMode, setTlsMode] = useState<InstallTlsMode>('none');
  const [install, setInstall] = useState(() => ({
    sshPort: 22,
    adminUser: 'admin',
    adminPassword: randomAdminPassword(),
  }));
  const scheme = useWatch({ control: methods.control, name: 'scheme' }) ?? 'https';
  const tlsVerifyMode = useWatch({ control: methods.control, name: 'tlsVerifyMode' }) ?? 'verify';
  const inboundSyncMode = useWatch({ control: methods.control, name: 'inboundSyncMode' }) ?? 'all';
  const address = useWatch({ control: methods.control, name: 'address' }) ?? '';
  const name = useWatch({ control: methods.control, name: 'name' }) ?? '';
  const port = useWatch({ control: methods.control, name: 'port' }) ?? 2053;
  const basePath = useWatch({ control: methods.control, name: 'basePath' }) ?? '/';
  const { data: outboundGroups } = useOutboundTagGroups({ excludeBlackhole: true });

  // Outbounds and balancers share one picker (like the panel-outbound selector);
  // when balancers exist they get a labeled group so it's clear the selection
  // routes through a balancer. Empty falls back to the placeholder ("Direct
  // connection") rather than a synthetic option, so it can't read as a second
  // "direct" next to a real freedom outbound.
  const outboundOptions = useMemo<
    (
      | { label: string; value: string }
      | { label: string; options: { label: string; value: string }[] }
    )[]
  >(() => {
    const outOpts = (outboundGroups?.outbounds ?? []).map((tag) => ({ label: tag, value: tag }));
    if (!outboundGroups?.balancers.length) return outOpts;
    return [
      { label: t('pages.xray.Outbounds'), options: outOpts },
      {
        label: t('pages.xray.Balancers'),
        options: outboundGroups.balancers.map((tag) => ({ label: tag, value: tag })),
      },
    ];
  }, [outboundGroups, t]);

  const title = useMemo(
    () => (mode === 'edit' ? t('pages.nodes.editNode') : t('pages.nodes.addNode')),
    [mode, t],
  );

  const installSpec = useMemo<NodeInstallSpec>(
    () => ({
      address,
      panelPort: Number(port) || 2053,
      basePath,
      adminUser: install.adminUser,
      adminPassword: install.adminPassword,
      tlsMode,
    }),
    [address, port, basePath, install.adminUser, install.adminPassword, tlsMode],
  );
  const installCommand = useMemo(() => buildNodeInstallCommand(installSpec), [installSpec]);
  const accessUrl = useMemo(() => buildNodeAccessUrl(installSpec), [installSpec]);

  // The domain/IP certificate options only exist for addresses the installer can
  // prove control of, so the generated command never asks for an impossible cert.
  const tlsOptions = useMemo<{ value: InstallTlsMode; label: string }[]>(() => {
    const options: { value: InstallTlsMode; label: string }[] = [
      { value: 'none', label: t('pages.nodes.wizard.tlsNone') },
    ];
    if (isDomainName(address)) {
      options.push({ value: 'domain', label: t('pages.nodes.wizard.tlsDomain') });
    }
    if (isIpv4Address(address)) {
      options.push({ value: 'ip', label: t('pages.nodes.wizard.tlsIp') });
    }
    return options;
  }, [address, t]);

  const apiUrl = useMemo(() => {
    if (!address) return '';
    const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
    return `${scheme}://${host}:${Number(port) || 2053}${accessPath(basePath)}`;
  }, [address, scheme, port, basePath]);

  const editingWithToken = initialValues.hasStoredToken;
  const canEnterToken = !editingWithToken || replacingToken;

  function buildPayload(values: NodeFormValues): Partial<NodeRecord> {
    const token = canEnterToken ? values.apiToken.trim() : '';
    const payload: Partial<NodeRecord> = {
      id: values.id || 0,
      name: values.name.trim(),
      remark: values.remark?.trim() || '',
      groupName: values.groupName?.trim() || '',
      scheme: values.scheme,
      address: values.address.trim(),
      port: values.port,
      basePath: values.basePath.trim() || '/',
      enable: values.enable,
      allowPrivateAddress: values.allowPrivateAddress,
      tlsVerifyMode: values.tlsVerifyMode,
      pinnedCertSha256: values.tlsVerifyMode === 'pin' ? values.pinnedCertSha256.trim() : '',
      inboundSyncMode: values.inboundSyncMode,
      inboundTags: values.inboundSyncMode === 'selected' ? values.inboundTags : [],
      outboundTag: values.outboundTag || '',
    };
    if (token) payload.apiToken = token;
    return payload;
  }

  async function onTest() {
    if (!(await methods.trigger(['name', 'address', 'port']))) return;
    setTesting(true);
    setTestResult(null);
    try {
      const payload = buildPayload(methods.getValues());
      const msg = await testConnection(payload);
      if (msg?.success && msg.obj) {
        setTestResult(msg.obj);
      } else {
        setTestResult({ status: 'offline', error: msg?.msg || 'unknown error' });
      }
    } finally {
      setTesting(false);
    }
  }

  async function onFetchPin() {
    if (!(await methods.trigger(['name', 'address', 'port']))) return;
    setFetchingPin(true);
    try {
      const payload = buildPayload(methods.getValues());
      const msg = await fetchFingerprint(payload);
      if (msg?.success && msg.obj) {
        methods.setValue('pinnedCertSha256', msg.obj);
        messageApi.success(t('pages.nodes.pinFetched'));
      } else {
        messageApi.error(msg?.msg || t('pages.nodes.pinFetchFailed'));
      }
    } finally {
      setFetchingPin(false);
    }
  }

  async function onFetchInbounds() {
    if (!(await methods.trigger(['name', 'address', 'port', 'apiToken']))) return;
    setFetchingInbounds(true);
    try {
      const msg = await fetchInbounds(buildPayload(methods.getValues()));
      if (msg?.success && Array.isArray(msg.obj)) {
        setInboundOptions(msg.obj);
        messageApi.success(t('pages.nodes.inboundsLoaded', { count: msg.obj.length }));
      } else {
        messageApi.error(msg?.msg || t('pages.nodes.inboundsLoadFailed'));
      }
    } finally {
      setFetchingInbounds(false);
    }
  }

  async function onFinish(values: NodeFormValues) {
    const result = NodeFormSchema.safeParse(values);
    if (!result.success) {
      messageApi.error(t(result.error.issues[0]?.message ?? 'pages.nodes.toasts.fillRequired'));
      return;
    }
    setSubmitting(true);
    try {
      const payload = buildPayload(result.data);
      const test = await testConnection(payload);
      if (!active.current) return;
      const probe = test?.success ? test.obj : null;
      if (!probe || probe.status !== 'online') {
        setTestResult(
          probe ?? { status: 'offline', error: test?.msg || t('pages.nodes.connectionFailed') },
        );
        return;
      }
      setTestResult(probe);
      const msg = await save(payload);
      if (msg?.success && active.current) {
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function onCopyCommand() {
    const ok = await ClipboardManager.copyText(installCommand);
    if (ok) {
      messageApi.success(t('copied'));
    } else {
      messageApi.error(t('pages.nodes.wizard.copyFailed'));
    }
  }

  function regeneratePassword() {
    setInstall((prev) => ({ ...prev, adminPassword: randomAdminPassword() }));
  }

  async function goNext() {
    if (step === 0) {
      if (!(await methods.trigger(['address', 'port']))) return;
      if (!install.adminUser.trim()) {
        messageApi.error(t('pages.nodes.wizard.usernameRequired'));
        return;
      }
      if (install.adminPassword.length < 8) {
        messageApi.error(t('pages.nodes.wizard.passwordTooShort'));
        return;
      }
      methods.setValue('scheme', tlsMode === 'none' ? 'http' : 'https');
      setStep(1);
      return;
    }
    if (step === 1) {
      const parsed = NodeFormSchema.safeParse(methods.getValues());
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = issue.path[0];
          if (typeof field === 'string') {
            methods.setError(field as Path<NodeFormValues>, {
              message: issue.message || 'pages.nodes.toasts.fillRequired',
            });
          }
        }
        return;
      }
      setTestResult(null);
      setStep(2);
    }
  }

  function goBack() {
    setTestResult(null);
    setStep((current) => Math.max(0, current - 1));
  }

  function close() {
    if (!submitting) onOpenChange(false);
  }

  const testResultAlert = testResult ? (
    <div className="test-result">
      {testResult.status === 'online' ? (
        <Alert
          type="success"
          showIcon
          title={t('pages.nodes.connectionOk', { ms: testResult.latencyMs })}
          description={testResult.xrayVersion ? `Xray ${testResult.xrayVersion}` : undefined}
        />
      ) : (
        <Alert
          type="error"
          showIcon
          title={t('pages.nodes.connectionFailed')}
          description={testResult.error}
        />
      )}
    </div>
  ) : null;

  const wizardFooter = (
    <div className="node-wizard-footer">
      <Button onClick={close}>{t('cancel')}</Button>
      <div className="node-wizard-footer-main">
        {step > 0 && <Button onClick={goBack}>{t('pages.nodes.wizard.back')}</Button>}
        {step < 2 ? (
          <Button type="primary" onClick={() => void goNext()}>
            {t('pages.nodes.wizard.next')}
          </Button>
        ) : (
          <Button
            type="primary"
            loading={submitting}
            onClick={() => void methods.handleSubmit(onFinish)()}
          >
            {t('save')}
          </Button>
        )}
      </div>
    </div>
  );

  const groupField = (
    <FormField
      label={t('pages.nodes.groupName')}
      name="groupName"
      rules={{ validate: rhfZodValidate(NodeFormSchema.shape.groupName) }}
    >
      <AutoComplete
        allowClear
        options={groupOptions.map((value) => ({ value }))}
        placeholder={t('pages.nodes.groupNamePlaceholder')}
      />
    </FormField>
  );

  const editFields = (
    <>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <FormField
            label={t('pages.nodes.name')}
            name="name"
            rules={{ validate: rhfZodValidate(NodeFormSchema.shape.name) }}
          >
            <Input placeholder={t('pages.nodes.namePlaceholder')} />
          </FormField>
        </Col>
        <Col xs={24} md={12}>
          <FormField label={t('pages.nodes.remark')} name="remark">
            <Input />
          </FormField>
        </Col>
      </Row>
      {groupField}

      <Row gutter={16}>
        <Col xs={24} md={6}>
          <FormField
            label={t('pages.nodes.scheme')}
            name="scheme"
            onAfterChange={(value) => {
              if (value === 'http') methods.setValue('tlsVerifyMode', 'skip');
            }}
          >
            <Select
              options={[
                { value: 'https', label: 'https' },
                { value: 'http', label: 'http' },
              ]}
            />
          </FormField>
        </Col>
        <Col xs={24} md={12}>
          <FormField
            label={t('pages.nodes.address')}
            name="address"
            rules={{ validate: rhfZodValidate(NodeFormSchema.shape.address) }}
          >
            <Input placeholder={t('pages.nodes.addressPlaceholder')} />
          </FormField>
        </Col>
        <Col xs={24} md={6}>
          <FormField
            label={t('pages.nodes.port')}
            name="port"
            rules={{ validate: rhfZodValidate(NodeFormSchema.shape.port) }}
          >
            <InputNumber min={1} max={65535} style={{ width: '100%' }} />
          </FormField>
        </Col>
      </Row>

      <Row gutter={16}>
        <Col xs={24} md={12}>
          <FormField label={t('pages.nodes.basePath')} name="basePath">
            <Input placeholder="/" />
          </FormField>
        </Col>
        <Col xs={24} md={12}>
          <FormField label={t('pages.nodes.enable')} name="enable" valueProp="checked">
            <Switch />
          </FormField>
        </Col>
      </Row>

      <FormField
        label={t('pages.nodes.allowPrivateAddress')}
        name="allowPrivateAddress"
        valueProp="checked"
        tooltip={t('pages.nodes.allowPrivateAddressHint')}
      >
        <Switch />
      </FormField>

      <FormField
        label={t('pages.nodes.tlsVerifyMode')}
        name="tlsVerifyMode"
        tooltip={t('pages.nodes.tlsVerifyModeHint')}
      >
        <Select
          disabled={scheme === 'http'}
          options={[
            { value: 'verify', label: t('pages.nodes.tlsVerify') },
            { value: 'pin', label: t('pages.nodes.tlsPin') },
            { value: 'skip', label: t('pages.nodes.tlsSkip') },
            { value: 'mtls', label: t('pages.nodes.tlsMtls') },
          ]}
        />
      </FormField>

      {tlsVerifyMode === 'skip' && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          title={t('pages.nodes.tlsSkipWarning')}
        />
      )}

      {tlsVerifyMode === 'mtls' && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          title={t('pages.nodes.mtlsFormHint')}
        />
      )}

      {tlsVerifyMode === 'pin' && (
        <FormField
          label={t('pages.nodes.pinnedCert')}
          name="pinnedCertSha256"
          tooltip={t('pages.nodes.pinnedCertHint')}
        >
          <Input.Search
            placeholder={t('pages.nodes.pinnedCertPlaceholder')}
            enterButton={t('pages.nodes.fetchPin')}
            loading={fetchingPin}
            onSearch={onFetchPin}
          />
        </FormField>
      )}

      {editingWithToken && (
        <Form.Item extra={t('pages.nodes.apiTokenKeepHint')}>
          <Checkbox
            checked={replacingToken}
            onChange={(event) => {
              methods.setValue('apiToken', '');
              setReplacingToken(event.target.checked);
              setTestResult(null);
            }}
          >
            {t('pages.nodes.apiTokenReplace')}
          </Checkbox>
        </Form.Item>
      )}
      {canEnterToken && (
        <FormField
          label={t('pages.nodes.apiToken')}
          name="apiToken"
          rules={{ validate: rhfZodValidate(NodeFormSchema.shape.apiToken) }}
          tooltip={t('pages.nodes.apiTokenHint')}
        >
          <NodeTokenInput placeholder={t('pages.nodes.apiTokenPlaceholder')} />
        </FormField>
      )}

      <FormField
        label={t('pages.nodes.outboundTag')}
        name="outboundTag"
        tooltip={t('pages.nodes.outboundTagHint')}
        transform={{ input: (v) => (v as string) || undefined }}
      >
        <Select
          allowClear
          showSearch
          placeholder={t('pages.nodes.outboundTagPlaceholder')}
          options={outboundOptions}
        />
      </FormField>

      <FormField
        label={t('pages.nodes.inboundSyncMode')}
        name="inboundSyncMode"
        tooltip={t('pages.nodes.inboundSyncModeHint')}
      >
        <Select
          options={[
            { value: 'all', label: t('pages.nodes.allInbounds') },
            { value: 'selected', label: t('pages.nodes.selectedInbounds') },
          ]}
        />
      </FormField>

      {inboundSyncMode === 'selected' && (
        <FormField
          label={t('pages.nodes.inboundTags')}
          name="inboundTags"
          tooltip={t('pages.nodes.inboundTagsHint')}
        >
          <Select
            mode="multiple"
            tagRender={selectTagRender}
            allowClear
            loading={fetchingInbounds}
            placeholder={t('pages.nodes.inboundTagsPlaceholder')}
            popupRender={(menu) => (
              <>
                <Button type="text" block loading={fetchingInbounds} onClick={onFetchInbounds}>
                  {t('pages.nodes.loadInbounds')}
                </Button>
                {menu}
              </>
            )}
            options={inboundOptions.map((inbound) => ({
              value: inbound.tag,
              label: `${inbound.remark || inbound.tag}${inbound.protocol ? ` (${inbound.protocol}:${inbound.port || 0})` : ''}`,
            }))}
          />
        </FormField>
      )}

      <div className="test-row">
        <Button type="default" loading={testing} onClick={onTest}>
          {t('pages.nodes.testConnection')}
        </Button>
        {testResultAlert}
      </div>
    </>
  );

  const wizardFields = (
    <>
      <Steps
        size="small"
        current={step}
        className="node-wizard-steps"
        items={[
          { title: t('pages.nodes.wizard.stepInstall') },
          { title: t('pages.nodes.wizard.stepAccess') },
          { title: t('pages.nodes.wizard.stepTest') },
        ]}
      />

      {step === 0 && (
        <>
          <div className="node-wizard-intro">{t('pages.nodes.wizard.installIntro')}</div>
          <Row gutter={16}>
            <Col xs={24} md={14}>
              <FormField
                label={t('pages.nodes.address')}
                name="address"
                onAfterChange={(value) => {
                  const next = String(value ?? '');
                  setTlsMode((current) => (supportsTlsMode(current, next) ? current : 'none'));
                }}
                rules={{
                  validate: (value: unknown) =>
                    Boolean(String(value ?? '').trim()) ||
                    'pages.nodes.wizard.addressRequired',
                }}
              >
                <Input placeholder={t('pages.nodes.addressPlaceholder')} />
              </FormField>
            </Col>
            <Col xs={24} md={10}>
              <FormField
                label={t('pages.nodes.port')}
                name="port"
                rules={{ validate: rhfZodValidate(NodeFormSchema.shape.port) }}
              >
                <InputNumber min={1} max={65535} style={{ width: '100%' }} />
              </FormField>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <FormField label={t('pages.nodes.basePath')} name="basePath">
                <Input placeholder="/" />
              </FormField>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                label={t('pages.nodes.wizard.panelTls')}
                extra={
                  tlsMode === 'domain'
                    ? t('pages.nodes.wizard.tlsDomainHint')
                    : tlsMode === 'ip'
                      ? t('pages.nodes.wizard.tlsIpHint')
                      : undefined
                }
              >
                <Select<InstallTlsMode>
                  id="node-wizard-panel-tls"
                  aria-label={t('pages.nodes.wizard.panelTls')}
                  value={tlsMode}
                  onChange={setTlsMode}
                  options={tlsOptions}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item label={t('pages.nodes.wizard.sshPort')}>
                <InputNumber
                  aria-label={t('pages.nodes.wizard.sshPort')}
                  min={1}
                  max={65535}
                  style={{ width: '100%' }}
                  value={install.sshPort}
                  onChange={(value) =>
                    setInstall((prev) => ({ ...prev, sshPort: Number(value) || 22 }))
                  }
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item label={t('pages.nodes.wizard.adminUser')}>
                <Input
                  aria-label={t('pages.nodes.wizard.adminUser')}
                  value={install.adminUser}
                  onChange={(event) =>
                    setInstall((prev) => ({ ...prev, adminUser: event.target.value }))
                  }
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item
                label={t('pages.nodes.wizard.adminPassword')}
                extra={
                  <Button
                    type="link"
                    size="small"
                    icon={<ReloadOutlined aria-hidden />}
                    onClick={regeneratePassword}
                  >
                    {t('pages.nodes.wizard.regenerate')}
                  </Button>
                }
              >
                <Input.Password
                  aria-label={t('pages.nodes.wizard.adminPassword')}
                  value={install.adminPassword}
                  onChange={(event) =>
                    setInstall((prev) => ({ ...prev, adminPassword: event.target.value }))
                  }
                />
              </Form.Item>
            </Col>
          </Row>

          {address && (
            <div className="node-install-ssh">
              <span>{t('pages.nodes.wizard.sshHint')}</span>
              <code>
                ssh -p {install.sshPort} root@{address}
              </code>
            </div>
          )}

          <div className="node-install-block">
            <div className="node-install-toolbar">
              <span className="node-install-label">
                {t('pages.nodes.wizard.installCommand')}
              </span>
              <Button size="small" icon={<CopyOutlined aria-hidden />} onClick={() => void onCopyCommand()}>
                {t('pages.nodes.wizard.copyCommand')}
              </Button>
            </div>
            <pre className="node-install-command">{installCommand}</pre>
          </div>

          <div className="node-install-url">
            <span>{t('pages.nodes.wizard.accessUrl')}</span>
            <code>{accessUrl || '—'}</code>
          </div>

          <Alert
            type="info"
            showIcon
            style={{ marginTop: 12 }}
            title={t('pages.nodes.wizard.afterInstall')}
          />
        </>
      )}

      {step === 1 && (
        <>
          <Row gutter={16}>
            <Col xs={24} md={12}>
              <FormField
                label={t('pages.nodes.name')}
                name="name"
                rules={{ validate: rhfZodValidate(NodeFormSchema.shape.name) }}
              >
                <Input placeholder={t('pages.nodes.namePlaceholder')} />
              </FormField>
            </Col>
            <Col xs={24} md={12}>
              <FormField label={t('pages.nodes.remark')} name="remark">
                <Input />
              </FormField>
            </Col>
          </Row>
          {groupField}

          {apiUrl && (
            <div className="node-wizard-target">
              <span>{t('pages.nodes.wizard.apiAddress')}</span>
              <code>{apiUrl}</code>
            </div>
          )}

          <FormField
            label={t('pages.nodes.tlsVerifyMode')}
            name="tlsVerifyMode"
            tooltip={t('pages.nodes.tlsVerifyModeHint')}
          >
            <Select
              disabled={scheme === 'http'}
              options={[
                { value: 'verify', label: t('pages.nodes.tlsVerify') },
                { value: 'pin', label: t('pages.nodes.tlsPin') },
                { value: 'skip', label: t('pages.nodes.tlsSkip') },
                { value: 'mtls', label: t('pages.nodes.tlsMtls') },
              ]}
            />
          </FormField>

          {tlsVerifyMode === 'skip' && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              title={t('pages.nodes.tlsSkipWarning')}
            />
          )}

          {tlsVerifyMode === 'mtls' && (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              title={t('pages.nodes.mtlsFormHint')}
            />
          )}

          {tlsVerifyMode === 'pin' && (
            <FormField
              label={t('pages.nodes.pinnedCert')}
              name="pinnedCertSha256"
              tooltip={t('pages.nodes.pinnedCertHint')}
            >
              <Input.Search
                placeholder={t('pages.nodes.pinnedCertPlaceholder')}
                enterButton={t('pages.nodes.fetchPin')}
                loading={fetchingPin}
                onSearch={onFetchPin}
              />
            </FormField>
          )}

          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            title={t('pages.nodes.wizard.tokenIntro')}
            description={t('pages.nodes.wizard.tokenScope')}
          />

          <FormField
            label={t('pages.nodes.apiToken')}
            name="apiToken"
            rules={{ validate: rhfZodValidate(NodeFormSchema.shape.apiToken) }}
            tooltip={t('pages.nodes.apiTokenHint')}
          >
            <NodeTokenInput placeholder={t('pages.nodes.apiTokenPlaceholder')} />
          </FormField>

          <Row gutter={16}>
            <Col xs={24} md={12}>
              <FormField label={t('pages.nodes.enable')} name="enable" valueProp="checked">
                <Switch />
              </FormField>
            </Col>
            <Col xs={24} md={12}>
              <FormField
                label={t('pages.nodes.allowPrivateAddress')}
                name="allowPrivateAddress"
                valueProp="checked"
                tooltip={t('pages.nodes.allowPrivateAddressHint')}
              >
                <Switch />
              </FormField>
            </Col>
          </Row>

          <FormField
            label={t('pages.nodes.outboundTag')}
            name="outboundTag"
            tooltip={t('pages.nodes.outboundTagHint')}
            transform={{ input: (v) => (v as string) || undefined }}
          >
            <Select
              allowClear
              showSearch
              placeholder={t('pages.nodes.outboundTagPlaceholder')}
              options={outboundOptions}
            />
          </FormField>

          <FormField
            label={t('pages.nodes.inboundSyncMode')}
            name="inboundSyncMode"
            tooltip={t('pages.nodes.inboundSyncModeHint')}
          >
            <Select
              options={[
                { value: 'all', label: t('pages.nodes.allInbounds') },
                { value: 'selected', label: t('pages.nodes.selectedInbounds') },
              ]}
            />
          </FormField>

          {inboundSyncMode === 'selected' && (
            <FormField
              label={t('pages.nodes.inboundTags')}
              name="inboundTags"
              tooltip={t('pages.nodes.inboundTagsHint')}
            >
              <Select
                mode="multiple"
                tagRender={selectTagRender}
                allowClear
                loading={fetchingInbounds}
                placeholder={t('pages.nodes.inboundTagsPlaceholder')}
                popupRender={(menu) => (
                  <>
                    <Button
                      type="text"
                      block
                      loading={fetchingInbounds}
                      onClick={onFetchInbounds}
                    >
                      {t('pages.nodes.loadInbounds')}
                    </Button>
                    {menu}
                  </>
                )}
                options={inboundOptions.map((inbound) => ({
                  value: inbound.tag,
                  label: `${inbound.remark || inbound.tag}${inbound.protocol ? ` (${inbound.protocol}:${inbound.port || 0})` : ''}`,
                }))}
              />
            </FormField>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <Alert type="info" showIcon title={t('pages.nodes.wizard.testIntro')} />
          <div className="node-wizard-summary">
            <div>
              <span>{t('pages.nodes.name')}</span>
              <strong>{name.trim() || '—'}</strong>
            </div>
            <div>
              <span>{t('pages.nodes.wizard.target')}</span>
              <code>{apiUrl || '—'}</code>
            </div>
          </div>
          <div className="test-row">
            <Button type="default" loading={testing} onClick={onTest}>
              {t('pages.nodes.testConnection')}
            </Button>
            {testResultAlert}
          </div>
        </>
      )}
    </>
  );

  return (
    <>
      {messageContextHolder}
      <Modal
        open={open}
        title={title}
        confirmLoading={wizard ? false : submitting}
        okText={t('save')}
        cancelText={t('cancel')}
        mask={{ closable: false }}
        width={wizard ? (isMobile ? '100%' : 720) : 640}
        footer={wizard ? wizardFooter : undefined}
        rootClassName={wizard ? 'node-wizard-modal' : undefined}
        onOk={wizard ? undefined : () => void methods.handleSubmit(onFinish)()}
        onCancel={close}
      >
        <FormProvider {...methods}>
          <Form layout="vertical">{wizard ? wizardFields : editFields}</Form>
        </FormProvider>
      </Modal>
    </>
  );
}
