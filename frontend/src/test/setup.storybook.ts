import { beforeEach } from 'vitest';
import { configure } from '@testing-library/react';

configure({ asyncUtilTimeout: 3000 });

// Storybook stories share a browser context per worker, so a collapsed-sidebar
// toggle in an earlier story leaks 'sidebar-collapsed' into later ones; reset it.
beforeEach(() => {
  localStorage.removeItem('sidebar-collapsed');
  localStorage.removeItem('sidebar-pinned');
});
