package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/amneziawgkern"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"

	"gorm.io/gorm"
)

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

// onlineGracePeriodMs must comfortably exceed the 5s traffic-poll interval —
// Xray's stats counters often report a zero delta for an active session across
// a single poll, so a 5s grace would still drop the client on the next tick.
// ~4 polls of slack keeps idle-but-connected clients visible without lingering
// long after a real disconnect.
const onlineGracePeriodMs int64 = 20000

// mergeActivationExpiry: master absolute wins; node may only activate when
// master is unset/duration. Node auto-renew goes through nodeClientRenewed.
func mergeActivationExpiry(existing, node int64) int64 {
	if existing > 0 {
		return existing
	}
	return node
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

func (*InboundService) BeginNodeOnlinePoll(nodeID int) xray.NodeOnlinePoll {
	return currentXrayProcess().BeginNodeOnlinePoll(nodeID)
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
