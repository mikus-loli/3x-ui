import { describe, expect, it } from 'vitest';

import { activeStatusPreset, applyStatusPreset, emptyFilters } from '@/pages/clients/filters';

describe('client status presets', () => {
  it('maps the enable-state chips onto the bucket the API filters by', () => {
    const active = applyStatusPreset(emptyFilters(), 'active');
    const deactive = applyStatusPreset(emptyFilters(), 'deactive');
    const depleted = applyStatusPreset(emptyFilters(), 'depleted');

    expect(active.buckets).toEqual(['active']);
    expect(deactive.buckets).toEqual(['deactive']);
    expect(depleted.buckets).toEqual(['depleted']);
  });

  it('keeps non-status filters (protocol, group) untouched', () => {
    const base = { ...emptyFilters(), protocols: ['vless'], groups: ['eu'] };

    expect(applyStatusPreset(base, 'active')).toMatchObject({
      protocols: ['vless'],
      groups: ['eu'],
    });
  });

  it('sends the expired chip as an expiry_to bound with no bucket', () => {
    const now = 1_700_000_000_000;
    const next = applyStatusPreset({ ...emptyFilters(), buckets: ['depleted'] }, 'expired', now);

    expect(next.buckets).toEqual([]);
    expect(next.expiryTo).toBe(now);
    expect(next.expiryFrom).toBeUndefined();
  });

  it('replaces the previous chip instead of stacking buckets', () => {
    const expired = applyStatusPreset(emptyFilters(), 'expired', 123);
    const depleted = applyStatusPreset(expired, 'depleted', 456);

    expect(depleted.buckets).toEqual(['depleted']);
    expect(depleted.expiryTo).toBeUndefined();
  });

  it('returns to an unfiltered state on "all"', () => {
    const cleared = applyStatusPreset(
      { ...emptyFilters(), buckets: ['active'], expiryFrom: 1, expiryTo: 2 },
      'all',
    );

    expect(cleared.buckets).toEqual([]);
    expect(cleared.expiryFrom).toBeUndefined();
    expect(cleared.expiryTo).toBeUndefined();
  });

  it('highlights the chip that describes the current filters', () => {
    expect(activeStatusPreset(emptyFilters())).toBe('all');
    expect(activeStatusPreset(applyStatusPreset(emptyFilters(), 'deactive'))).toBe('deactive');
    expect(activeStatusPreset(applyStatusPreset(emptyFilters(), 'depleted'))).toBe('depleted');
    expect(activeStatusPreset(applyStatusPreset(emptyFilters(), 'expired', 999))).toBe('expired');
  });

  it('leaves drawer-only filters unclaimed so no chip lies about them', () => {
    expect(activeStatusPreset({ ...emptyFilters(), buckets: ['online'] })).toBeNull();
    expect(activeStatusPreset({ ...emptyFilters(), buckets: ['active', 'deactive'] })).toBeNull();
    expect(activeStatusPreset({ ...emptyFilters(), expiryFrom: 5 })).toBeNull();
    expect(activeStatusPreset({ ...emptyFilters(), buckets: ['active'], expiryTo: 5 })).toBeNull();
  });
});
