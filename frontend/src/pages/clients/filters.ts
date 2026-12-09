export interface ClientFilters {
  buckets: string[];
  protocols: string[];
  inboundIds: number[];
  // Node ids to filter by; 0 is the "local panel" sentinel (inbounds with
  // no nodeId). Mapped onto inbound ids client-side — see ClientsPage.
  nodeIds: number[];
  groups: string[];
  expiryFrom?: number;
  expiryTo?: number;
  usageFromGB?: number;
  usageToGB?: number;
  autoRenew: '' | 'on' | 'off';
  hasTgId: '' | 'yes' | 'no';
  hasComment: '' | 'yes' | 'no';
}

export function emptyFilters(): ClientFilters {
  return {
    buckets: [],
    protocols: [],
    inboundIds: [],
    nodeIds: [],
    groups: [],
    autoRenew: '',
    hasTgId: '',
    hasComment: '',
  };
}

export function activeFilterCount(f: ClientFilters): number {
  let n = 0;
  if (f.buckets.length) n++;
  if (f.protocols.length) n++;
  if (f.inboundIds.length) n++;
  if (f.nodeIds.length) n++;
  if (f.groups.length) n++;
  if (f.expiryFrom || f.expiryTo) n++;
  if (f.usageFromGB || f.usageToGB) n++;
  if (f.autoRenew) n++;
  if (f.hasTgId) n++;
  if (f.hasComment) n++;
  return n;
}

// The status chips own the buckets + expiry window only; protocol, inbound,
// usage and tag filters stay untouched when a chip is clicked.
export type StatusPreset = 'all' | 'active' | 'deactive' | 'expired' | 'depleted';

interface StatusPresetDef {
  id: StatusPreset;
  labelKey: string;
}

export const STATUS_PRESETS: readonly StatusPresetDef[] = [
  { id: 'all', labelKey: 'all' },
  { id: 'active', labelKey: 'subscription.active' },
  { id: 'deactive', labelKey: 'disabled' },
  { id: 'expired', labelKey: 'subscription.expired' },
  { id: 'depleted', labelKey: 'depleted' },
];

// `expired` is the time-expired subset the backend can express as
// expiry_time <= now; the `depleted` bucket additionally counts used-up quota.
export function applyStatusPreset(
  f: ClientFilters,
  preset: StatusPreset,
  now: number = Date.now(),
): ClientFilters {
  const statusCleared = {
    ...f,
    buckets: [] as string[],
    expiryFrom: undefined,
    expiryTo: undefined,
  };
  if (preset === 'expired') return { ...statusCleared, expiryTo: now };
  if (preset === 'all') return statusCleared;
  return { ...statusCleared, buckets: [preset] };
}

// null means a drawer filter (several buckets or an expiry range) is active,
// so none of the chips can be highlighted without misrepresenting the query.
export function activeStatusPreset(f: ClientFilters): StatusPreset | null {
  if (!f.buckets.length && !f.expiryFrom && !f.expiryTo) return 'all';
  if (!f.buckets.length && !f.expiryFrom && f.expiryTo) return 'expired';
  if (f.buckets.length === 1 && !f.expiryFrom && !f.expiryTo) {
    const bucket = f.buckets[0];
    if (bucket === 'active' || bucket === 'deactive' || bucket === 'depleted') return bucket;
  }
  return null;
}
