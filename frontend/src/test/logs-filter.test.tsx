import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LogFilterBar from '@/pages/index/LogFilterBar';
import LogModal from '@/pages/index/LogModal';
import {
  classifyLogLevel,
  effectiveLevel,
  filterLogLines,
  matchesLogFilter,
  splitHighlight,
} from '@/pages/index/logFilter';
import { HttpUtil, Msg } from '@/utils';

const LINES = [
  '2026/12/10 10:00:00 ERROR - dial tcp 10.0.0.1:443: connection refused',
  '2026/12/10 10:00:01 WARNING - slow response from upstream',
  '2026/12/10 10:00:02 INFO - connection accepted',
  '2026/12/10 10:00:03 DEBUG - payload bytes written',
];

afterEach(() => {
  vi.restoreAllMocks();
});

function mockLogs(lines: string[] = LINES) {
  return vi
    .spyOn(HttpUtil, 'post')
    .mockImplementation(() => Promise.resolve(new Msg(true, '', lines)));
}

describe('log filters', () => {
  it('classifies the app-log level and common prefix aliases', () => {
    expect(classifyLogLevel(LINES[0])).toBe('error');
    expect(classifyLogLevel(LINES[1])).toBe('warning');
    expect(classifyLogLevel(LINES[2])).toBe('info');
    expect(classifyLogLevel(LINES[3])).toBe('debug');
    expect(classifyLogLevel('[WARN] upstream timeout')).toBe('warning');
    expect(classifyLogLevel('panic: runtime error')).toBe('error');
    expect(classifyLogLevel('starting panel service')).toBeNull();
  });

  it('matches the query case-insensitively and keeps source order', () => {
    expect(filterLogLines(LINES, { query: 'CONNECTION' })).toEqual([LINES[0], LINES[2]]);
    expect(matchesLogFilter(LINES[3], { query: 'payload' })).toBe(true);
    expect(matchesLogFilter(LINES[3], { query: 'missing' })).toBe(false);
  });

  it('lets the errors-only toggle override the level select', () => {
    expect(effectiveLevel('warning', true)).toBe('error');
    expect(effectiveLevel('warning', false)).toBe('warning');
    expect(filterLogLines(LINES, { level: 'warning', onlyErrors: true })).toEqual([LINES[0]]);
    expect(filterLogLines(LINES, { level: 'warning' })).toEqual([LINES[1]]);
  });

  it('splits every literal match into highlight segments', () => {
    expect(splitHighlight('error and ERROR', 'error')).toEqual([
      { text: 'error', match: true },
      { text: ' and ', match: false },
      { text: 'ERROR', match: true },
    ]);
    expect(splitHighlight('untouched', '')).toEqual([{ text: 'untouched', match: false }]);
  });
});

describe('LogModal filtering', () => {
  it('filters by keyword, highlights it and reports shown vs total', async () => {
    mockLogs();
    const user = userEvent.setup();

    render(<LogModal open onClose={vi.fn()} />);
    await screen.findByText(/connection refused/);
    expect(screen.getByRole('status').textContent).toBe('Showing 4 / 4 lines');

    await user.type(screen.getByPlaceholderText('Search logs…'), 'DIAL');
    await waitFor(
      () => expect(screen.getByRole('status').textContent).toBe('Showing 1 / 4 lines'),
      { timeout: 5000 },
    );

    expect(screen.queryByText(/slow response/)).toBeNull();
    const marks = Array.from(document.querySelectorAll('mark.log-match'));
    expect(marks.map((mark) => mark.textContent)).toEqual(['dial']);
  });

  it('filters by level and honours the errors-only shortcut', async () => {
    mockLogs();
    const user = userEvent.setup();

    render(<LogModal open onClose={vi.fn()} />);
    await screen.findByText(/slow response/);

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Level' }));
    await user.click(await screen.findByTitle('Warning'));
    await waitFor(
      () => expect(screen.getByRole('status').textContent).toBe('Showing 1 / 4 lines'),
      { timeout: 5000 },
    );
    expect(screen.queryByText(/connection refused/)).toBeNull();
    expect(screen.getByText(/slow response/)).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: 'Errors only' }));
    await waitFor(
      () => expect(screen.getByRole('status').textContent).toBe('Showing 1 / 4 lines'),
      { timeout: 5000 },
    );
    expect(screen.queryByText(/slow response/)).toBeNull();
    expect(screen.getByText(/connection refused/)).toBeTruthy();
  });

  it('jumps back to the newest line when the logs refresh', async () => {
    const post = mockLogs();
    const user = userEvent.setup();

    render(<LogModal open onClose={vi.fn()} />);
    await screen.findByText(/connection refused/);
    const container = document.querySelector('.log-container') as HTMLDivElement;
    container.scrollTop = 120;

    post.mockImplementation(() => Promise.resolve(new Msg(true, '', [...LINES])));
    await user.click(screen.getByRole('checkbox', { name: 'SysLog' }));
    await waitFor(() => expect(container.scrollTop).toBe(0), { timeout: 5000 });
  });
});

describe('LogFilterBar mobile layout', () => {
  it('keeps the filters collapsed until the filter button expands them', async () => {
    const user = userEvent.setup();

    render(
      <LogFilterBar
        query=""
        onQueryChange={vi.fn()}
        level="all"
        onLevelChange={vi.fn()}
        onlyErrors={false}
        onOnlyErrorsChange={vi.fn()}
        shown={2}
        total={8}
        isMobile
      />,
    );

    expect(screen.getByRole('status').textContent).toBe('Showing 2 / 8 lines');
    expect(screen.queryByPlaceholderText('Search logs…')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Filter' }));
    expect(screen.getByPlaceholderText('Search logs…')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Level' })).toBeTruthy();
  });
});
