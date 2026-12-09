import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Form, message, Modal, Select, Space } from 'antd';
import { CopyOutlined, DownloadOutlined, SyncOutlined } from '@ant-design/icons';

import { ClipboardManager, HttpUtil, FileManager, PromiseUtil } from '@/utils';
import { activateOnKey } from '@/utils/a11y';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { parseLogLine } from './logParse';
import { filterLogLines, splitHighlight } from './logFilter';
import type { LogLevelFilter } from './logFilter';
import LogFilterBar from './LogFilterBar';
import './LogModal.css';

interface LogModalProps {
  open: boolean;
  onClose: () => void;
}

const AUTO_UPDATE_INTERVAL = 5000;
const FILTER_DEBOUNCE_MS = 200;
const LINE_OPTIONS = ['100', '200', '500'];

async function loadLogs(rows: string, syslog: boolean): Promise<string[] | null> {
  const msg = await HttpUtil.post<string[]>(`/panel/api/server/logs/${rows}`, {
    level: 'debug',
    syslog,
  });
  return msg?.success ? msg.obj || [] : null;
}

function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitHighlight(text, query).map((segment, index) =>
        segment.match ? (
          <mark key={index} className="log-match">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export default function LogModal({ open, onClose }: LogModalProps) {
  const { t } = useTranslation();
  const { isMobile } = useMediaQuery();
  const [messageApi, messageContextHolder] = message.useMessage();
  const [rows, setRows] = useState('200');
  const [syslog, setSyslog] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [loading, setLoading] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('all');
  const [onlyErrors, setOnlyErrors] = useState(false);
  const debouncedQuery = useDebouncedValue(query, FILTER_DEBOUNCE_MS);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await loadLogs(rows, syslog);
      if (next) setLogs(next);
      await PromiseUtil.sleep(300);
    } finally {
      setLoading(false);
    }
  }, [rows, syslog]);

  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });

  // The spinner is raised during render so the fetch effect stays side-effect
  // free until its response lands.
  const refreshKey = open ? `${rows}\u0000${syslog}` : null;
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  if (refreshKey !== loadingKey) {
    setLoadingKey(refreshKey);
    if (refreshKey) setLoading(true);
  }

  useEffect(() => {
    if (!open) return;
    let superseded = false;
    void (async () => {
      try {
        const next = await loadLogs(rows, syslog);
        if (superseded) return;
        if (next) setLogs(next);
        await PromiseUtil.sleep(300);
      } finally {
        if (!superseded) setLoading(false);
      }
    })();
    return () => {
      superseded = true;
    };
  }, [open, rows, syslog]);

  useEffect(() => {
    if (!open || !autoUpdate) return;
    const id = setInterval(() => refreshRef.current(), AUTO_UPDATE_INTERVAL);
    return () => clearInterval(id);
  }, [open, autoUpdate]);

  const visibleLogs = useMemo(
    () => filterLogLines(logs, { query: debouncedQuery, level: levelFilter, onlyErrors }),
    [logs, debouncedQuery, levelFilter, onlyErrors],
  );
  const parsedLogs = useMemo(() => visibleLogs.map(parseLogLine), [visibleLogs]);

  // The buffer is newest-first, so following new entries means staying at the top.
  const logContainerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoScroll) return;
    const container = logContainerRef.current;
    if (container) container.scrollTop = 0;
  }, [autoScroll, logs]);

  function changeLevel(next: LogLevelFilter) {
    setLevelFilter(next);
    if (next !== 'all') setOnlyErrors(false);
  }

  function changeOnlyErrors(checked: boolean) {
    setOnlyErrors(checked);
    if (checked) setLevelFilter('all');
  }

  function download() {
    FileManager.downloadTextFile(logs.join('\n'), 'x-ui.log');
  }

  async function copyVisible() {
    const ok = await ClipboardManager.copyText(visibleLogs.join('\n'));
    if (ok) messageApi.success(t('copied'));
    else messageApi.error(t('copyFail'));
  }

  const titleNode = (
    <>
      {t('pages.index.logs')}
      <SyncOutlined
        spin={loading}
        className="reload-icon"
        role="button"
        tabIndex={0}
        aria-label={t('refresh')}
        onClick={refresh}
        onKeyDown={activateOnKey(refresh)}
      />
    </>
  );

  return (
    <Modal
      open={open}
      footer={null}
      width={isMobile ? '100vw' : 800}
      style={isMobile ? { top: 0, paddingBottom: 0, maxWidth: '100vw' } : undefined}
      className={isMobile ? 'logmodal-mobile' : undefined}
      onCancel={onClose}
      title={titleNode}
    >
      {messageContextHolder}
      <Form layout="inline" className="log-toolbar">
        <Form.Item>
          <Select
            aria-label={t('pages.index.logLines')}
            value={rows}
            size="small"
            style={{ width: 100 }}
            onChange={setRows}
            options={LINE_OPTIONS.map((value) => ({ value, label: value }))}
          />
        </Form.Item>
        <Form.Item>
          <Checkbox checked={syslog} onChange={(e) => setSyslog(e.target.checked)}>
            SysLog
          </Checkbox>
          <Checkbox checked={autoUpdate} onChange={(e) => setAutoUpdate(e.target.checked)}>
            {t('pages.index.autoUpdate')}
          </Checkbox>
          <Checkbox checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)}>
            {t('pages.index.logAutoScroll')}
          </Checkbox>
        </Form.Item>
        <Form.Item className="download-item">
          <Space>
            <Button
              onClick={copyVisible}
              icon={<CopyOutlined aria-hidden />}
              aria-label={t('copy')}
            />
            <Button
              type="primary"
              onClick={download}
              icon={<DownloadOutlined aria-hidden />}
              aria-label={t('download')}
            />
          </Space>
        </Form.Item>
      </Form>

      <LogFilterBar
        query={query}
        onQueryChange={setQuery}
        level={levelFilter}
        onLevelChange={changeLevel}
        onlyErrors={onlyErrors}
        onOnlyErrorsChange={changeOnlyErrors}
        shown={visibleLogs.length}
        total={logs.length}
        isMobile={isMobile}
      />

      <div
        ref={logContainerRef}
        className={`log-container ${isMobile ? 'log-container-mobile' : ''}`}
      >
        {logs.length === 0 ? (
          <div className="log-empty">No Record...</div>
        ) : parsedLogs.length === 0 ? (
          <div className="log-empty">{t('pages.index.logNoMatch')}</div>
        ) : isMobile ? (
          parsedLogs.map((log, idx) => (
            <div key={idx} className="log-card">
              <div className="log-card-head">
                {log.stamp && (
                  <span className="log-time">
                    {log.time && (
                      <span>
                        <Highlight text={log.time} query={debouncedQuery} />
                      </span>
                    )}
                    {log.time && log.date ? ' ' : ''}
                    {log.date && (
                      <span className="log-date">
                        <Highlight text={log.date} query={debouncedQuery} />
                      </span>
                    )}
                  </span>
                )}
                {log.levelText && (
                  <span className={`log-level-badge ${log.levelClass}`}>
                    <Highlight text={log.levelText} query={debouncedQuery} />
                  </span>
                )}
              </div>
              {(log.body || log.service) && (
                <div className="log-body">
                  {log.service && (
                    <b>
                      <Highlight text={log.service} query={debouncedQuery} />
                    </b>
                  )}
                  {log.service && log.body ? ' ' : ''}
                  {log.body && (
                    <span className="log-body-text">
                      <Highlight text={log.body} query={debouncedQuery} />
                    </span>
                  )}
                </div>
              )}
            </div>
          ))
        ) : (
          parsedLogs.map((log, idx) => (
            <div key={idx} className="log-line">
              {log.stamp && (
                <span className="log-stamp">
                  <Highlight text={log.stamp} query={debouncedQuery} />
                </span>
              )}
              {log.stamp && log.levelText ? ' ' : ''}
              {log.levelText && (
                <span className={`log-level ${log.levelClass}`}>
                  <Highlight text={log.levelText} query={debouncedQuery} />
                </span>
              )}
              {(log.body || log.service) && (
                <>
                  {(log.stamp || log.levelText) && <span> - </span>}
                  {log.service && (
                    <b>
                      <Highlight text={log.service} query={debouncedQuery} />
                    </b>
                  )}
                  {log.service && log.body ? ' ' : ''}
                  <span>
                    <Highlight text={log.body} query={debouncedQuery} />
                  </span>
                </>
              )}
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
