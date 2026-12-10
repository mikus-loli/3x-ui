package service

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/amneziawgkern"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var reportedRemoteTagConflict sync.Map

// nodeBulkPushThreshold caps how many per-client RPCs a single operation will
// stream to an agent node. Above it, the panel marks the node dirty and lets
// its next config sync converge the inbound instead of M round-trips.
const nodeBulkPushThreshold = 32

// nodeClientPushTimeout bounds the synchronous per-client push: the change is
// committed and the node flagged dirty, so a slow node defers to the reconcile.
const nodeClientPushTimeout = 4 * time.Second

// nodeFanoutConcurrency bounds an operation that calls every node, as the heartbeat
// does: one at a time, a few hanging nodes outlast the request's write timeout.
const nodeFanoutConcurrency = 32

func nodePushContext() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), nodeClientPushTimeout)
}

func (s *InboundService) runtimeFor(ib *model.Inbound) (runtime.Runtime, error) {
	mgr := runtime.GetManager()
	if mgr == nil {
		return nil, fmt.Errorf("runtime manager not initialised")
	}
	return mgr.RuntimeFor(ib.NodeID)
}

// Check before the write transaction: a setting an older node cannot apply
// would otherwise leave the whole node pending reconciliation.
func (s *InboundService) validateNodeTrafficReset(ib, stored *model.Inbound) error {
	if ib.NodeID == nil {
		return nil
	}
	preserve := ib.PreserveClientTraffic
	if preserve == nil && stored != nil {
		preserve = stored.PreserveClientTraffic
	}
	if preserve == nil || !*preserve {
		return nil
	}
	// Only opting in or reactivating a dormant schedule needs a live node.
	if stored != nil && stored.PreservesClientTraffic() && (stored.HasTrafficResetSchedule() || !ib.HasTrafficResetSchedule()) {
		return nil
	}
	// Agent nodes run this panel version, so the flag needs no capability probe.
	return nil
}

func (s *InboundService) nodePushPlan(ib *model.Inbound) (runtime.Runtime, bool, bool, error) {
	if ib.NodeID == nil {
		rt, err := s.runtimeFor(ib)
		if err != nil {
			return nil, false, false, nil
		}
		return rt, true, false, nil
	}
	nodeSvc := NodeService{}
	enabled, status, _, _, err := nodeSvc.NodeSyncState(*ib.NodeID)
	if err != nil {
		return nil, false, false, err
	}
	if !enabled || status == "offline" {
		return nil, false, true, nil
	}
	rt, err := s.runtimeFor(ib)
	if err != nil {
		return nil, false, true, nil
	}
	return rt, true, false, nil
}

func (s *InboundService) NodeIsPending(nodeID *int) bool {
	if nodeID == nil {
		return false
	}
	return (&NodeService{}).IsNodePending(*nodeID)
}

const resetGracePeriodMs int64 = 30000

// onlineGracePeriodMs must comfortably exceed the 5s traffic-poll interval —
// Xray's stats counters often report a zero delta for an active session across
// a single poll, so a 5s grace would still drop the client on the next tick.
// ~4 polls of slack keeps idle-but-connected clients visible without lingering
// long after a real disconnect.
const onlineGracePeriodMs int64 = 20000

type nodeTrafficCounter struct {
	Up   int64
	Down int64
}

func upsertNodeBaselines(tx *gorm.DB, changes map[string]model.NodeClientTraffic) error {
	if len(changes) == 0 {
		return nil
	}
	rows := make([]model.NodeClientTraffic, 0, len(changes))
	for _, email := range slices.Sorted(maps.Keys(changes)) {
		rows = append(rows, changes[email])
	}
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "node_id"}, {Name: "email"}},
		DoUpdates: clause.AssignmentColumns([]string{"up", "down", "dipped_while_frozen"}),
	}).CreateInBatches(rows, sqliteMaxVars/6).Error
}

type nodeClientTrafficWrite struct {
	stats              xray.ClientTraffic
	canon              nodeTrafficCounter
	deltaUp, deltaDown int64
	frozen, renewed    bool
}

// apply folds a planned change into the existing counter row without touching last_sub_fetch.
func (write nodeClientTrafficWrite) apply(tx *gorm.DB, now int64) error {
	cs, canon := write.stats, write.canon
	if write.renewed {
		if err := tx.Exec(
			fmt.Sprintf(
				`UPDATE client_traffics
				 SET up = ?, down = ?, enable = ?, total = ?,
				     expiry_time = ?, reset = ?, reset_day = ?, reset_weekday = ?, reset_count = ?, last_online = %s
				 WHERE email = ?`,
				database.GreatestExpr("last_online", "?"),
			),
			canon.Up, canon.Down, cs.Enable, cs.Total,
			cs.ExpiryTime, cs.Reset, cs.ResetDay, cs.ResetWeekday, cs.ResetCount,
			cs.LastOnline, cs.Email,
		).Error; err != nil {
			return err
		}
		return clearGlobalTraffic(tx, cs.Email)
	}
	if write.frozen {
		return tx.Exec(
			fmt.Sprintf(
				`UPDATE client_traffics
				 SET up = %s, down = %s, last_online = %s
				 WHERE email = ?`,
				database.ClampedAddExpr("up"),
				database.ClampedAddExpr("down"),
				database.GreatestExpr("last_online", "?"),
			),
			write.deltaUp, write.deltaDown, cs.LastOnline, cs.Email,
		).Error
	}
	return tx.Exec(
		fmt.Sprintf(
			`UPDATE client_traffics
			 SET up = %s, down = %s, enable = %s, total = ?,
			     expiry_time = %s,
			     reset = ?, reset_day = ?, reset_weekday = ?, last_online = %s
			 WHERE email = ?`,
			database.ClampedAddExpr("up"),
			database.ClampedAddExpr("down"),
			database.ClientTrafficEnableMergeExpr(),
			database.ClientTrafficExpiryMergeExpr(),
			database.GreatestExpr("last_online", "?"),
		),
		write.deltaUp, write.deltaDown,
		cs.Enable, now, write.deltaUp, write.deltaDown, canon.Up, canon.Down,
		cs.Total,
		cs.ExpiryTime, cs.Reset, cs.ResetDay, cs.ResetWeekday,
		cs.LastOnline, cs.Email,
	).Error
}

// mergeActivationExpiry: master absolute wins; node may only activate when
// master is unset/duration. Node auto-renew goes through nodeClientRenewed.
func mergeActivationExpiry(existing, node int64) int64 {
	if existing > 0 {
		return existing
	}
	return node
}

// masterLimitsAllowClient reports whether the master's own deadline and quota
// (including this tick's deltas) still permit the client.
func masterLimitsAllowClient(master *xray.ClientTraffic, now, deltaUp, deltaDown int64) bool {
	if master == nil {
		return false
	}
	if master.ExpiryTime > 0 && master.ExpiryTime <= now {
		return false
	}
	if master.Total > 0 && master.Up+deltaUp+master.Down+deltaDown >= master.Total {
		return false
	}
	return true
}

// nodeDisableIsStale reports a node-reported enable=false the master's limits no
// longer justify, so it must not latch back (#6228 / #4917 / #6870).
func nodeDisableIsStale(master *xray.ClientTraffic, nodeUsed, now, deltaUp, deltaDown int64) bool {
	if master == nil {
		return false
	}
	// A master seeded at zero on adoption undercounts; the node's own usage still binds (#4917).
	if master.Total > 0 && nodeUsed >= master.Total {
		return false
	}
	return masterLimitsAllowClient(master, now, deltaUp, deltaDown)
}

func clampTrafficCounter(v int64) int64 {
	if v > database.TrafficMax {
		return database.TrafficMax
	}
	if v < 0 {
		return 0
	}
	return v
}

// applyMasterClientLifecycle overlays the already-merged master row onto a
// node-reported client for SyncInbound (#6228).
func applyMasterClientLifecycle(c *model.Client, master *xray.ClientTraffic, cs *xray.ClientTraffic) {
	if master == nil {
		// No central row to speak for the client: the node's own latch is all
		// there is, and it may only disable.
		if cs != nil && !cs.Enable {
			c.Enable = false
		}
		return
	}
	c.ExpiryTime = mergeActivationExpiry(master.ExpiryTime, c.ExpiryTime)
	c.Enable = master.Enable
}

// nodeClientRenewed reports a node-side auto-renew: an absolute deadline moved
// forward, evidenced by a renewal-count bump or a counter that fell below its baseline.
func nodeClientRenewed(existing *xray.ClientTraffic, cs xray.ClientTraffic, counterDipped bool) bool {
	if (cs.Reset <= 0 && cs.ResetDay <= 0 && cs.ResetWeekday <= 0) || cs.ExpiryTime <= 0 || existing.ExpiryTime <= 0 {
		return false
	}
	if cs.ExpiryTime <= existing.ExpiryTime {
		return false
	}
	// A client that used no traffic in the period never dips, so the renewal
	// counter is the only evidence autoRenewClients leaves behind (#6228).
	if cs.ResetCount > existing.ResetCount {
		return true
	}
	return counterDipped
}

// liftActivatedClientRecordExpiries copies a node-activated deadline from
// client_traffics onto client records still holding the negative duration (#5714).
func liftActivatedClientRecordExpiries(scope *gorm.DB) error {
	const deadline = "SELECT ct.expiry_time FROM client_traffics ct WHERE ct.email = clients.email AND ct.expiry_time > 0 LIMIT 1"
	return scope.Where("clients.expiry_time < 0 AND EXISTS ("+deadline+")").
		UpdateColumn("expiry_time", gorm.Expr("("+deadline+")")).Error
}

// RepairClientActivationExpiries visits a bounded primary-key window for legacy drift.
func (s *ClientService) RepairClientActivationExpiries(afterID int) (int, error) {
	var upperID int
	err := runSerializedTx(func(tx *gorm.DB) error {
		window := tx.Model(&model.ClientRecord{}).Select("id").Where("id > ?", afterID).Order("id").Limit(4000)
		if err := tx.Table("(?) AS window_ids", window).Select("COALESCE(MAX(id), 0)").Scan(&upperID).Error; err != nil || upperID == 0 {
			return err
		}
		return liftActivatedClientRecordExpiries(tx.Model(&model.ClientRecord{}).Where("id > ? AND id <= ?", afterID, upperID))
	})
	return upperID, err
}

// SnapshotHasUnadoptedInbounds reports whether the snapshot carries a tag with
// no central row yet, i.e. the next merge would adopt a new inbound.
func (s *InboundService) SnapshotHasUnadoptedInbounds(nodeID int, snap *runtime.TrafficSnapshot) (bool, error) {
	if snap == nil || len(snap.Inbounds) == 0 {
		return false, nil
	}
	var tags []string
	if err := database.GetDB().Model(model.Inbound{}).
		Where("node_id = ?", nodeID).
		Pluck("tag", &tags).Error; err != nil {
		return false, err
	}
	prefix := nodeTagPrefix(&nodeID)
	known := make(map[string]struct{}, len(tags)*2)
	for _, tag := range tags {
		known[tag] = struct{}{}
		if prefix != "" {
			if stripped, found := strings.CutPrefix(tag, prefix); found {
				known[stripped] = struct{}{}
			} else {
				known[prefix+tag] = struct{}{}
			}
		}
	}
	for _, ib := range snap.Inbounds {
		if ib == nil {
			continue
		}
		if _, ok := known[ib.Tag]; !ok {
			return true, nil
		}
	}
	return false, nil
}

// GetNodeInboundTrafficTotals returns the current cumulative up/down for every
// node-hosted inbound, keyed by tag. The node sync diffs successive snapshots of
// this to derive per-inbound speed for the dashboard — node inbounds have no
// local Xray poll to produce live deltas the way local inbounds do.
func (s *InboundService) GetNodeInboundTrafficTotals() (map[string][2]int64, error) {
	var rows []struct {
		Tag  string
		Up   int64
		Down int64
	}
	if err := database.GetDB().Table("inbounds").
		Select("tag, up, down").
		Where("node_id IS NOT NULL").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[string][2]int64, len(rows))
	for _, r := range rows {
		out[r.Tag] = [2]int64{r.Up, r.Down}
	}
	return out, nil
}

func adoptedWireConfigChanged(c, snapIb *model.Inbound) bool {
	return c.Enable != snapIb.Enable ||
		c.Remark != snapIb.Remark ||
		c.SubSortIndex != normalizeSubSortIndex(snapIb.SubSortIndex) ||
		c.Listen != snapIb.Listen ||
		c.Port != snapIb.Port ||
		c.Protocol != snapIb.Protocol ||
		c.Total != snapIb.Total ||
		c.ExpiryTime != snapIb.ExpiryTime ||
		c.StreamSettings != snapIb.StreamSettings ||
		c.Sniffing != snapIb.Sniffing ||
		c.TrafficReset != snapIb.TrafficReset ||
		c.TrafficResetDay != normalizeTrafficResetDay(snapIb.TrafficResetDay) ||
		(snapIb.PreserveClientTraffic != nil && c.PreservesClientTraffic() != snapIb.PreservesClientTraffic())
}

func nodeInboundConfigUpdates(c, snapIb *model.Inbound) map[string]any {
	if !adoptedWireConfigChanged(c, snapIb) && c.LastTrafficResetTime == snapIb.LastTrafficResetTime {
		return nil
	}
	updates := map[string]any{
		"enable":                  snapIb.Enable,
		"remark":                  snapIb.Remark,
		"sub_sort_index":          normalizeSubSortIndex(snapIb.SubSortIndex),
		"listen":                  snapIb.Listen,
		"port":                    snapIb.Port,
		"protocol":                snapIb.Protocol,
		"total":                   snapIb.Total,
		"expiry_time":             snapIb.ExpiryTime,
		"stream_settings":         snapIb.StreamSettings,
		"sniffing":                snapIb.Sniffing,
		"traffic_reset":           snapIb.TrafficReset,
		"traffic_reset_day":       normalizeTrafficResetDay(snapIb.TrafficResetDay),
		"last_traffic_reset_time": snapIb.LastTrafficResetTime,
	}
	if snapIb.PreserveClientTraffic != nil && c.PreservesClientTraffic() != snapIb.PreservesClientTraffic() {
		updates["preserve_client_traffic"] = snapIb.PreservesClientTraffic()
	}
	return updates
}

// adoptedWireInbound is the central inbound as it reads after adopting the
// node-reported wire fields — the payload the reconcile fingerprint must track.
func adoptedWireInbound(c, snapIb *model.Inbound, adoptedSettings string) *model.Inbound {
	a := *c
	a.Enable = snapIb.Enable
	a.Remark = snapIb.Remark
	a.SubSortIndex = normalizeSubSortIndex(snapIb.SubSortIndex)
	// ExcludeFromSub stays master-authored: older nodes omit the field and
	// would otherwise reset it to false on every heartbeat mirror.
	a.Listen = snapIb.Listen
	a.Port = snapIb.Port
	a.Protocol = snapIb.Protocol
	a.Total = snapIb.Total
	a.ExpiryTime = snapIb.ExpiryTime
	a.Settings = adoptedSettings
	a.StreamSettings = snapIb.StreamSettings
	a.Sniffing = snapIb.Sniffing
	a.TrafficReset = snapIb.TrafficReset
	a.TrafficResetDay = normalizeTrafficResetDay(snapIb.TrafficResetDay)
	if snapIb.PreserveClientTraffic != nil {
		a.PreserveClientTraffic = snapIb.PreserveClientTraffic
	}
	return &a
}

// snapshotDropsEveryHubClient reports a node that lists no clients where the hub
// still links some: a reset or half-started node, never an authoritative removal.
func snapshotDropsEveryHubClient(tx *gorm.DB, inboundID int, wireSettings string) bool {
	clients, err := ParseInboundSettingsClients(wireSettings)
	// Settings that do not parse list no client the hub could keep either; storing them
	// would only hand every later reader of the row a blob it cannot use.
	if err == nil && len(clients) > 0 {
		return false
	}
	var links int64
	if err := tx.Table("client_inbounds").Where("inbound_id = ?", inboundID).Count(&links).Error; err != nil {
		return false
	}
	return links > 0
}

// snapshotAttachedEmails lowercases the emails a snapshot inbound's settings list;
// ok is false when the settings cannot be parsed, so membership is unknown.
func snapshotAttachedEmails(settings string) (map[string]struct{}, bool) {
	clients, err := ParseInboundSettingsClients(settings)
	if err != nil {
		return nil, false
	}
	emails := make(map[string]struct{}, len(clients))
	for i := range clients {
		emails[strings.ToLower(clients[i].Email)] = struct{}{}
	}
	return emails, true
}

func nodeSnapshotOriginKey(ib *model.Inbound, nodeGuid, selfKey string) string {
	if ib.OriginNodeGuid != "" && ib.OriginNodeGuid != nodeGuid && len(ib.OriginNodeGuid) <= maxPanelGuidLen {
		return ib.OriginNodeGuid
	}
	return selfKey
}

func publishNodeSnapshotOnline(ctx context.Context, poll *xray.NodeOnlinePoll, snap *runtime.TrafficSnapshot, nodeRow model.Node,
	tagToCentral map[string]*model.Inbound, observedAt time.Time, ownOnlineTotal int, missingOnlineReason string,
) {
	nodeID := nodeRow.Id
	selfKey := effectiveNodeKey(&nodeRow)
	guidShared := nodeRow.Guid != "" && selfKey != nodeRow.Guid
	originGuidFor := func(ib *model.Inbound) string { return nodeSnapshotOriginKey(ib, nodeRow.Guid, selfKey) }
	_, ownOnlineReported := snap.OnlineTree[nodeRow.Guid]
	available := ownOnlineReported || len(snap.OnlineTree) == 0 && snap.OnlineEmails != nil
	if missingOnlineReason == "" && (!available || slices.Contains(snap.ActiveInboundTree[nodeRow.Guid], xray.PartialInboundActivityTag)) {
		missingOnlineReason = "unavailable"
	}
	if process := currentXrayProcess(); process != nil {
		hostedGuids := activeInboundGuidKeys(snap.Inbounds, tagToCentral, originGuidFor)
		tree := snap.OnlineTree
		switch {
		case tree == nil && snap.OnlineEmails != nil:
			// Old-build node (no GUID tree): key its flat online list under its
			// own effective identity so attribution still works for that branch.
			tree = map[string][]string{selfKey: snap.OnlineEmails}
		case guidShared && len(tree) > 0:
			// Newer cloned node: its own clients arrive keyed under the shared
			// panelGuid. Remap just that entry to the node-unique key so the
			// clones don't merge; descendant subtrees keep their distinct GUIDs.
			if _, ok := tree[nodeRow.Guid]; ok {
				tree = remapGuidTreeKey(tree, nodeRow.Guid, selfKey)
			}
		}
		tree = filterGuidTreeKeys(tree, hostedGuids)

		activeTree := normalizeActiveInboundTreeTags(snap.ActiveInboundTree, tagToCentral)
		if guidShared && len(activeTree) > 0 {
			if _, ok := activeTree[nodeRow.Guid]; ok {
				activeTree = remapGuidTreeKey(activeTree, nodeRow.Guid, selfKey)
			}
		}
		if len(activeTree) > 0 {
			activeTree = filterGuidTreeKeys(activeTree, hostedGuids)
		}
		if _, hosted := hostedGuids[selfKey]; hosted && snap.LegacyInboundActivity {
			if activeTree == nil {
				activeTree = make(map[string][]string)
			}
			activeTree[selfKey] = nil
		}
		switch {
		case poll == nil:
			process.SetNodeOnlineTree(nodeID, tree)
			process.SetNodeOnlineTotal(nodeID, ownOnlineTotal)
			process.SetNodeActiveInboundTree(nodeID, activeTree)
		case ctx.Err() != nil:
			poll.Fail(process, "canceled")
		default:
			poll.Publish(process, tree, activeTree, selfKey, ownOnlineTotal, observedAt, missingOnlineReason)
		}
	}
}

func (*InboundService) BeginNodeOnlinePoll(nodeID int) xray.NodeOnlinePoll {
	return currentXrayProcess().BeginNodeOnlinePoll(nodeID)
}

func (*InboundService) FailNodeOnlinePoll(poll xray.NodeOnlinePoll, reason string) {
	poll.Fail(currentXrayProcess(), reason)
}

func (s *InboundService) GetOnlineClients() []string {
	// Kernel-mode AmneziaWG peers are invisible to Xray's online-users set;
	// their handshakes are the equivalent signal, unioned in once here.
	kernelOnline := amneziawgkern.GetCollector().OnlineEmails(time.Now())

	process := currentXrayProcess()
	if process == nil {
		return kernelOnline
	}
	xrayOnline := process.GetOnlineClients()
	if len(kernelOnline) == 0 {
		return xrayOnline
	}

	seen := make(map[string]struct{}, len(xrayOnline)+len(kernelOnline))
	out := make([]string, 0, len(xrayOnline)+len(kernelOnline))
	for _, email := range append(append([]string{}, xrayOnline...), kernelOnline...) {
		if _, dup := seen[email]; dup {
			continue
		}
		seen[email] = struct{}{}
		out = append(out, email)
	}
	return out
}

// GetOnlineClientsByGuid returns online emails keyed by the panelGuid of the
// node that physically hosts each set: this panel's own clients under its own
// GUID, plus every node in the tree under its GUID (#4983). Replaces the old
// node-id keying so a client three hops down is attributed to its real node,
// not the intermediate one it was synced through.
func (s *InboundService) GetOnlineClientsByGuid() map[string][]string {
	process := currentXrayProcess()
	if process == nil {
		return map[string][]string{}
	}
	out := process.GetMergedNodeTrees()
	if local, _ := process.LocalOnlineSnapshot(time.Now().UnixMilli(), onlineGracePeriodMs); local != nil {
		if guid := s.panelGuid(); guid != "" {
			out[guid] = mergeEmails(out[guid], local)
		}
	}
	return out
}

// GetActiveInboundsByGuid returns the inbound tags that carried traffic within
// the grace window, keyed by the panelGuid of the node that physically hosts
// each inbound. An absent GUID means the node did not supply usable activity
// data; an empty slice means idle and nil denotes a confirmed legacy node.
// The reserved NUL tag marks a partial report: unlisted inbounds remain unknown.
func (s *InboundService) GetActiveInboundsByGuid() map[string][]string {
	process := currentXrayProcess()
	if process == nil {
		return map[string][]string{}
	}
	out := process.GetMergedActiveInboundTrees()
	_, active := process.LocalOnlineSnapshot(time.Now().UnixMilli(), onlineGracePeriodMs)
	if active == nil {
		return out
	}
	guid := s.panelGuid()
	if guid == "" {
		return out
	}
	out[guid] = mergeEmails(out[guid], active)
	return out
}

func (s *InboundService) SetNodeOnlineTree(nodeID int, tree map[string][]string) {
	if process := currentXrayProcess(); process != nil {
		process.SetNodeOnlineTree(nodeID, tree)
	}
}

// GetNodeOnlineTotals returns, per direct node id, how many clients that node reported
// online on its own core, including those on inbounds this panel does not sync.
func (s *InboundService) GetNodeOnlineTotals() map[int]int {
	process := currentXrayProcess()
	if process == nil {
		return map[int]int{}
	}
	return process.GetNodeOnlineTotals()
}

func (s *InboundService) ClearNodeOnlineClients(nodeID int) {
	if process := currentXrayProcess(); process != nil {
		process.ClearNodeOnlineClients(nodeID)
	}
}

// RetainSyncedNodeOnlineClients keeps online clients only for nodes the traffic
// sync still fetches; a node missing from nodes was deleted.
func (s *InboundService) RetainSyncedNodeOnlineClients(nodes []*model.Node) {
	process := currentXrayProcess()
	if process == nil {
		return
	}
	synced := make(map[int]bool, len(nodes))
	for _, n := range nodes {
		synced[n.Id] = n.Enable && n.Status == "online"
	}
	process.RetainNodeOnlineClients(func(nodeID int) bool { return synced[nodeID] })
}

// panelGuid returns this panel's stable self-identifier, used to key the local
// panel's own clients in the per-node online maps (#4983).
func (s *InboundService) panelGuid() string {
	guid, _ := (&SettingService{}).GetPanelGuid()
	return guid
}

// synthNodeGuid is the stable per-node fallback identity for a directly-attached
// node whose panel hasn't reported a panelGuid yet (old build). Node ids are
// master-local, so this only composes for direct nodes — exactly the pre-#4983
// flat-topology case where an old-build node appears.
func synthNodeGuid(nodeID int) string {
	return fmt.Sprintf("node:%d", nodeID)
}

// mergeEmails returns the deduped union of two email slices.
func mergeEmails(a, b []string) []string {
	if len(a) == 0 {
		return b
	}
	seen := make(map[string]struct{}, len(a)+len(b))
	out := make([]string, 0, len(a)+len(b))
	for _, e := range a {
		if _, ok := seen[e]; !ok {
			seen[e] = struct{}{}
			out = append(out, e)
		}
	}
	for _, e := range b {
		if _, ok := seen[e]; !ok {
			seen[e] = struct{}{}
			out = append(out, e)
		}
	}
	return out
}

func remapGuidTreeKey(tree map[string][]string, from, to string) map[string][]string {
	if from == "" || to == "" || from == to {
		return tree
	}
	remapped := make(map[string][]string, len(tree))
	for guid, values := range tree {
		if guid == from {
			guid = to
		}
		if prior, exists := remapped[guid]; !exists || values != nil {
			remapped[guid] = mergeEmails(prior, values)
		}
	}
	return remapped
}

// reportedOwnOnlineTotal counts the clients a node reports online on its own core, synced
// here or not. An old build's flat list is all it sends, so its sub-nodes' clients count too.
func reportedOwnOnlineTotal(snap *runtime.TrafficSnapshot, nodeGuid string) int {
	emails := snap.OnlineEmails
	if len(snap.OnlineTree) > 0 {
		emails = snap.OnlineTree[nodeGuid]
	}
	distinct := make(map[string]struct{}, len(emails))
	for _, email := range emails {
		distinct[email] = struct{}{}
	}
	return len(distinct)
}

// keepAttachedOnlineEmails cuts a node's online report to the clients linked to its inbounds,
// once each per GUID, into fresh slices so the reported ones are not pinned.
func keepAttachedOnlineEmails(snap *runtime.TrafficSnapshot, attached map[string]struct{}) {
	keep := func(emails []string) []string {
		var kept []string
		seen := make(map[string]struct{})
		for _, email := range emails {
			if _, ok := attached[email]; !ok {
				continue
			}
			if _, dup := seen[email]; dup {
				continue
			}
			seen[email] = struct{}{}
			kept = append(kept, email)
		}
		return kept
	}
	if snap.OnlineEmails != nil {
		snap.OnlineEmails = keep(snap.OnlineEmails)
		if snap.OnlineEmails == nil {
			snap.OnlineEmails = []string{}
		}
	}
	if snap.OnlineTree == nil {
		return
	}
	tree := make(map[string][]string, len(snap.OnlineTree))
	for guid, emails := range snap.OnlineTree {
		if emails == nil {
			continue
		}
		kept := keep(emails)
		if kept == nil {
			kept = []string{}
		}
		tree[guid] = kept
	}
	snap.OnlineTree = tree
}

func normalizeActiveInboundTreeTags(tree map[string][]string, tagToCentral map[string]*model.Inbound) map[string][]string {
	if len(tree) == 0 {
		return nil
	}
	out := make(map[string][]string, len(tree))
	for guid, tags := range tree {
		if guid == "" {
			continue
		}
		if tags == nil {
			out[guid] = nil
			continue
		}
		out[guid] = []string{}
		seen := make(map[string]struct{}, len(tags))
		for _, tag := range tags {
			if tag == "" {
				continue
			}
			if central, ok := tagToCentral[tag]; tag != xray.PartialInboundActivityTag && ok && central != nil && central.Tag != "" {
				tag = central.Tag
			}
			if _, dup := seen[tag]; dup {
				continue
			}
			seen[tag] = struct{}{}
			out[guid] = append(out[guid], tag)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func activeInboundGuidKeys(inbounds []*model.Inbound, tagToCentral map[string]*model.Inbound, originGuidFor func(*model.Inbound) string) map[string]struct{} {
	allowed := make(map[string]struct{})
	for _, ib := range inbounds {
		if ib == nil {
			continue
		}
		if _, ok := tagToCentral[ib.Tag]; !ok {
			continue
		}
		if guid := originGuidFor(ib); guid != "" {
			allowed[guid] = struct{}{}
		}
	}
	return allowed
}

func filterGuidTreeKeys(tree map[string][]string, allowed map[string]struct{}) map[string][]string {
	if len(tree) == 0 || len(allowed) == 0 {
		return nil
	}
	out := make(map[string][]string, len(tree))
	for guid, values := range tree {
		if _, ok := allowed[guid]; !ok {
			continue
		}
		out[guid] = values
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func (s *InboundService) GetClientsLastOnline() (map[string]int64, error) {
	return clientsLastOnline(database.GetDB())
}

func clientsLastOnline(db *gorm.DB) (map[string]int64, error) {
	var rows []xray.ClientTraffic
	err := db.Model(&xray.ClientTraffic{}).Select("email, last_online").Find(&rows).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	result := make(map[string]int64, len(rows))
	for _, r := range rows {
		result[r.Email] = r.LastOnline
	}
	return result, nil
}

// HasFreshXrayOnlineSample reports freshness independently of sidecar observations.
func (*InboundService) HasFreshXrayOnlineSample() bool {
	process := currentXrayProcess()
	return process != nil && process.HasFreshXrayOnlineSample(time.Now().UnixMilli(), onlineGracePeriodMs)
}

// RefreshLocalOnlineClients adds sidecar activity or prunes the local window
// without treating it as a successful Xray poll. Pass nil slices to only prune.
func (s *InboundService) RefreshLocalOnlineClients(activeEmails, activeInboundTags []string) {
	if process := currentXrayProcess(); process != nil {
		process.RefreshLocalOnline(activeEmails, activeInboundTags, time.Now().UnixMilli(), onlineGracePeriodMs)
	}
}

// PublishXrayOnlineClients records a successful poll on the current running core.
func (s *InboundService) PublishXrayOnlineClients(process *xray.Process, activeEmails, activeInboundTags []string) {
	if process != nil && process == currentXrayProcess() && process.IsRunning() {
		process.RecordXrayOnlineSample(activeEmails, activeInboundTags, time.Now().UnixMilli(), onlineGracePeriodMs)
	}
}

func (s *InboundService) FilterAndSortClientEmails(emails []string) ([]string, []string, error) {
	db := database.GetDB()

	// Step 1: Get ClientTraffic records for emails in the input list.
	// Chunked to stay under SQLite's bind-variable limit on huge inputs.
	uniqEmails := uniqueNonEmptyStrings(emails)
	clients := make([]xray.ClientTraffic, 0, len(uniqEmails))
	for _, batch := range chunkStrings(uniqEmails, sqliteMaxVars) {
		var page []xray.ClientTraffic
		if err := db.Where("email IN ?", batch).Find(&page).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, err
		}
		clients = append(clients, page...)
	}

	// Step 2: Sort clients by (Up + Down) descending
	sort.Slice(clients, func(i, j int) bool {
		return (clients[i].Up + clients[i].Down) > (clients[j].Up + clients[j].Down)
	})

	// Step 3: Extract sorted valid emails and track found ones
	validEmails := make([]string, 0, len(clients))
	found := make(map[string]bool)
	for _, client := range clients {
		validEmails = append(validEmails, client.Email)
		found[client.Email] = true
	}

	// Step 4: Identify emails that were not found in the database
	extraEmails := make([]string, 0)
	for _, email := range emails {
		if !found[email] {
			extraEmails = append(extraEmails, email)
		}
	}

	return validEmails, extraEmails, nil
}
