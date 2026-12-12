import { z } from 'zod';
import {
  NodeFleetCountsSchema,
  NodeMasterViewSchema,
  NodeOnlineObservationSchema,
  NodeTelemetrySchema,
} from '@/generated/zod';

export const NodeRecordSchema = z
  .object({
    id: z.number(),
    name: z.string().optional(),
    remark: z.string().optional(),
    groupName: z.string().optional(),
    scheme: z.string().optional(),
    address: z.string().optional(),
    port: z.number().optional(),
    basePath: z.string().optional(),
    apiToken: z.string().optional(),
    hasApiToken: z.boolean().optional(),
    enable: z.boolean().optional(),
    status: z.string().optional(),
    configDirty: z.boolean().optional(),
    latencyMs: z.number().optional(),
    cpuPct: z.number().optional(),
    memPct: z.number().optional(),
    netDown: z.number().optional(),
    heartbeatAgeMillis: z.number().nonnegative().optional(),
    netUp: z.number().optional(),
    xrayVersion: z.string().optional(),
    panelVersion: z.string().optional(),
    uptimeSecs: z.number().optional(),
    unavailableMetrics: z.array(z.string()).optional(),
    telemetry: NodeTelemetrySchema.optional(),
    inboundCount: z.number().optional(),
    clientCount: z.number().optional(),
    onlineCount: z.number().optional(),
    // Clients online on the node itself, including inbounds this panel does not sync.
    onlineTotalCount: z.number().optional(),
    onlineObservation: NodeOnlineObservationSchema.nullish(),
    activeCount: z.number().optional(),
    disabledCount: z.number().optional(),
    depletedCount: z.number().optional(),
    lastHeartbeat: z.number().optional(),
    lastError: z.string().optional(),
    // Xray state captured from the remote node's own /panel/api/server/status.
    // Lets the nodes list show a distinct indicator when the panel API is reachable
    // (status=online) but the Xray core on that node has failed.
    xrayState: z.string().optional(),
    xrayError: z.string().optional(),
    allowPrivateAddress: z.boolean().optional(),
    tlsVerifyMode: z.enum(['verify', 'skip', 'pin', 'mtls']).optional(),
    pinnedCertSha256: z.string().optional(),
    inboundSyncMode: z.enum(['all', 'selected']).optional(),
    // Backend serializes a nil []string as null for nodes saved before #5178.
    inboundTags: z.array(z.string()).nullish(),
    outboundTag: z.string().optional(),
    // Multi-hop node tree (#4983): a node's stable GUID, its parent's GUID, and
    // whether it's a read-only transitive sub-node surfaced from a downstream node.
    guid: z.string().optional(),
    parentGuid: z.string().optional(),
    transitive: z.boolean().optional(),
    // "panel" (default) or "agent": agents are push-only and expose no panel API.
    kind: z.enum(['panel', 'agent']).optional(),
    agentVersion: z.string().optional(),
    agentCommit: z.string().optional(),
    agentOs: z.string().optional(),
    agentArch: z.string().optional(),
    agentEnrolledAt: z.number().optional(),
    agentEnrollExpiresAt: z.number().optional(),
  })
  .loose();

export const NodeListSchema = z.array(NodeRecordSchema);
export const NodeOverviewSchema = z.object({
  nodes: NodeListSchema,
  master: NodeMasterViewSchema,
  fleet: NodeFleetCountsSchema,
});

export const AgentNodeSchema = z
  .object({
    node: NodeRecordSchema,
    token: z.string(),
    expiresAt: z.number(),
  })
  .loose();

export const AgentTokenSchema = z
  .object({
    token: z.string(),
    expiresAt: z.number(),
  })
  .loose();

export const AgentNodeFormSchema = z.object({
  name: z.string().trim().min(1, 'pages.nodes.toasts.fillRequired'),
  remark: z.string().optional().default(''),
  groupName: z.string().trim().max(64, 'pages.nodes.groups.tooLong').optional().default(''),
  address: z.string().trim().max(255, 'pages.nodes.addressTooLong').optional().default(''),
});

export type NodeRecord = z.infer<typeof NodeRecordSchema>;
export type AgentNodeFormValues = z.infer<typeof AgentNodeFormSchema>;
export type AgentNodeCreated = z.infer<typeof AgentNodeSchema>;
export type AgentToken = z.infer<typeof AgentTokenSchema>;
