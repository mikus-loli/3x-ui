// Client-side filtering for the panel log viewer: the backend caps the fetched
// line count, then these helpers narrow that snapshot on every keystroke.
import { parseLogLine } from './logParse';

export type LogLevel = 'error' | 'warning' | 'info' | 'debug';
export type LogLevelFilter = 'all' | LogLevel;

export interface LogFilter {
  query: string;
  level: LogLevelFilter;
  onlyErrors: boolean;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

const LEVEL_ALIASES: Record<string, LogLevel> = {
  ERROR: 'error',
  ERR: 'error',
  FATAL: 'error',
  PANIC: 'error',
  CRITICAL: 'error',
  CRIT: 'error',
  EMERG: 'error',
  ALERT: 'error',
  WARNING: 'warning',
  WARN: 'warning',
  NOTICE: 'info',
  INFO: 'info',
  DEBUG: 'debug',
  TRACE: 'debug',
};

// Fallback for lines parseLogLine keeps as a bare body: "[ERROR] ...",
// "ERROR: ..." and "warning - ..." all carry the level in the prefix.
const LEADING_LEVEL = /^\s*\[?([A-Za-z]+)\]?\s*(?:[:-]\s*|\s+)/;

function normaliseLevel(token: string | undefined): LogLevel | null {
  return token ? (LEVEL_ALIASES[token.toUpperCase()] ?? null) : null;
}

/** Severity of a raw log line, or null when it carries no recognisable level. */
export function classifyLogLevel(line: string): LogLevel | null {
  const parsed = parseLogLine(line);
  const fromParser = normaliseLevel(parsed.levelText);
  if (fromParser) return fromParser;

  const prefix = LEADING_LEVEL.exec(line);
  return normaliseLevel(prefix?.[1]);
}

/** The level a line filter actually applies; the quick toggle wins. */
export function effectiveLevel(level: LogLevelFilter, onlyErrors: boolean): LogLevelFilter {
  return onlyErrors ? 'error' : level;
}

export function matchesLogFilter(line: string, filter: Partial<LogFilter>): boolean {
  const query = (filter.query ?? '').trim().toLowerCase();
  if (query && !line.toLowerCase().includes(query)) return false;
  const level = effectiveLevel(filter.level ?? 'all', filter.onlyErrors ?? false);
  return level === 'all' || classifyLogLevel(line) === level;
}

/** Applies the query and severity filters while preserving the source order. */
export function filterLogLines(lines: readonly string[], filter: Partial<LogFilter>): string[] {
  return lines.filter((line) => matchesLogFilter(line, filter));
}

// Literal, case-insensitive match segments: the query is text, not a regex.
export function splitHighlight(text: string, query: string): HighlightSegment[] {
  if (!text) return [];
  const needle = query.trim();
  if (!needle) return [{ text, match: false }];

  const haystack = text.toLowerCase();
  const lower = needle.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let hit = haystack.indexOf(lower);

  while (hit >= 0) {
    if (hit > cursor) segments.push({ text: text.slice(cursor, hit), match: false });
    segments.push({ text: text.slice(hit, hit + needle.length), match: true });
    cursor = hit + needle.length;
    hit = haystack.indexOf(lower, cursor);
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}
