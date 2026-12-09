import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Input, Select } from 'antd';
import { FilterOutlined, SearchOutlined } from '@ant-design/icons';

import type { LogLevelFilter } from './logFilter';
import './LogFilterBar.css';

interface LogFilterBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  level: LogLevelFilter;
  onLevelChange: (value: LogLevelFilter) => void;
  onlyErrors: boolean;
  onOnlyErrorsChange: (value: boolean) => void;
  shown: number;
  total: number;
  isMobile: boolean;
}

const LEVEL_OPTIONS: Array<{ value: LogLevelFilter; key: string }> = [
  { value: 'all', key: 'pages.index.logLevelAll' },
  { value: 'error', key: 'pages.index.logLevelError' },
  { value: 'warning', key: 'pages.index.logLevelWarning' },
  { value: 'info', key: 'pages.index.logLevelInfo' },
  { value: 'debug', key: 'pages.index.logLevelDebug' },
];

export default function LogFilterBar({
  query,
  onQueryChange,
  level,
  onLevelChange,
  onlyErrors,
  onOnlyErrorsChange,
  shown,
  total,
  isMobile,
}: LogFilterBarProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const count = (
    <span className="log-filter-count" role="status" aria-live="polite">
      {t('pages.index.logFilterCount', { shown, total })}
    </span>
  );

  const fields = (
    <div className="log-filter-fields">
      <Input
        className="log-filter-input"
        size="small"
        allowClear
        value={query}
        prefix={<SearchOutlined aria-hidden />}
        placeholder={t('pages.index.logSearchPlaceholder')}
        aria-label={t('pages.index.logSearchPlaceholder')}
        onChange={(e) => onQueryChange(e.target.value)}
      />
      <Select
        className="log-filter-level"
        size="small"
        value={level}
        aria-label={t('pages.index.logFilterLevel')}
        onChange={onLevelChange}
        options={LEVEL_OPTIONS.map((option) => ({
          value: option.value,
          label: t(option.key),
        }))}
      />
      <Checkbox checked={onlyErrors} onChange={(e) => onOnlyErrorsChange(e.target.checked)}>
        {t('pages.index.logOnlyErrors')}
      </Checkbox>
    </div>
  );

  if (!isMobile) {
    return (
      <div className="log-filter-bar">
        {fields}
        {count}
      </div>
    );
  }

  return (
    <div className="log-filter-bar log-filter-bar-mobile">
      <div className="log-filter-summary">
        <Button
          size="small"
          type={expanded ? 'primary' : 'default'}
          icon={<FilterOutlined aria-hidden />}
          aria-expanded={expanded}
          aria-label={t('filter')}
          onClick={() => setExpanded((value) => !value)}
        >
          {t('filter')}
        </Button>
        {count}
      </div>
      {expanded && fields}
    </div>
  );
}
