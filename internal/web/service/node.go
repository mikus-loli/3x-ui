package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/mhsanaei/3x-ui/v3/internal/crypto/nodetoken"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
	"github.com/mhsanaei/3x-ui/v3/internal/util/common"
	"github.com/mhsanaei/3x-ui/v3/internal/util/netsafe"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type HeartbeatPatch struct {
	Online             *xray.NodeOnlineReport
	OnlineReportBytes  int
	SupportsOnline     bool
	Status             string
	LastHeartbeat      int64
	LatencyMs          int
	XrayVersion        string
	PanelVersion       string
	Guid               string
	CpuPct             float64
	MemPct             float64
	UptimeSecs         uint64
	UnavailableMetrics []string
	Telemetry          *model.NodeTelemetry
	// NetUp/NetDown are the node's current interface throughput (bytes/sec),
	// summed over non-virtual interfaces, read from its status response.
	NetUp     uint64
	NetDown   uint64
	LastError string
	// XrayState and XrayError come from the remote /panel/api/server/status when the
	// panel API is reachable. They allow distinguishing panel connectivity from
	// Xray core health on the node.
	XrayState string
	XrayError string
}

type NodeService struct{}

// decryptToken exposes plaintext to callers. Failures blank only this token
// and surface through LastError instead of dropping the node row.
func decryptToken(n *model.Node) {
	if n == nil || n.ApiToken == "" {
		return
	}
	pt, err := nodetoken.Decrypt(n.Id, n.ApiToken)
	if err != nil {
		n.ApiToken = ""
		if n.LastError == "" {
			n.LastError = "token decrypt failed: " + err.Error()
		}
		return
	}
	n.ApiToken = pt
}

// nodeOrderClause is the canonical order: operator sortIndex, then id for
// pre-feature rows (all sortIndex 0) that keep their historical order.
const nodeOrderClause = "sort_index asc, id asc"

// ListOperational returns nodes in the canonical order with decrypted API
// tokens, skipping dashboard inbound and client statistics queries.
func (s *NodeService) ListOperational() ([]*model.Node, error) {
	db := database.GetDB()
	var nodes []*model.Node
	err := db.Model(model.Node{}).Order(nodeOrderClause).Find(&nodes).Error
	if err != nil || len(nodes) == 0 {
		return nodes, err
	}
	for _, n := range nodes {
		decryptToken(n)
	}
	return nodes, nil
}

const (
	nodeMoveUp   = "up"
	nodeMoveDown = "down"
)

// MoveNode swaps one node with its adjacent neighbor in the canonical order.
// Moving the first node up or the last node down is a no-op success.
func (s *NodeService) MoveNode(id int, direction string) error {
	if direction != nodeMoveUp && direction != nodeMoveDown {
		return common.NewError("direction must be up or down")
	}
	return database.GetDB().Transaction(func(tx *gorm.DB) error {
		var nodes []*model.Node
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Order(nodeOrderClause).Find(&nodes).Error; err != nil {
			return err
		}
		at := slices.IndexFunc(nodes, func(n *model.Node) bool { return n.Id == id })
		if at < 0 {
			return gorm.ErrRecordNotFound
		}
		to := at - 1
		if direction == nodeMoveDown {
			to = at + 1
		}
		if to < 0 || to >= len(nodes) {
			return nil
		}
		nodes[at], nodes[to] = nodes[to], nodes[at]
		// Rewrite the column as a dense 0..N-1 sequence: legacy rows all sit at
		// 0, so swapping a pair of raw values would not reorder them.
		for i, n := range nodes {
			if n.SortIndex == i {
				continue
			}
			if err := tx.Model(&model.Node{}).Where("id = ?", n.Id).Update("sort_index", i).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *NodeService) onlineEmailsByGuid() map[string]map[string]struct{} {
	svc := InboundService{}
	byGuid := svc.GetOnlineClientsByGuid()
	out := make(map[string]map[string]struct{}, len(byGuid))
	for guid, emails := range byGuid {
		set := make(map[string]struct{}, len(emails))
		for _, email := range emails {
			set[email] = struct{}{}
		}
		out[guid] = set
	}
	return out
}

// effectiveNodeGuid is a node's stable online/inbound attribution key: its
// reported panelGuid, or a master-local synthetic node-id fallback when the node
// has no GUID yet (old build) or its GUID is ambiguous. ambiguous comes from
// ambiguousNodeGuids.
func effectiveNodeGuid(n *model.Node, ambiguous map[string]struct{}) string {
	if n.Guid == "" {
		return synthNodeGuid(n.Id)
	}
	if n.Id > 0 {
		if _, bad := ambiguous[n.Guid]; bad {
			return synthNodeGuid(n.Id)
		}
	}
	return n.Guid
}

// ambiguousNodeGuids returns the panelGuids a node must not be attributed under
// directly, because doing so would merge two distinct identities: a GUID
// reported by more than one of this master's direct nodes (cloned node servers
// ship the same panelGuid in their copied settings), or a GUID equal to the
// master's own panelGuid (a node cloned from the master). A node holding such a
// GUID falls back to its node-unique synthNodeGuid. Transitive sub-nodes (Id 0)
// carry distinct descendant GUIDs by construction and are excluded.
func ambiguousNodeGuids(nodes []*model.Node, selfGuid string) map[string]struct{} {
	counts := make(map[string]int, len(nodes))
	for _, n := range nodes {
		if n.Id > 0 && n.Guid != "" {
			counts[n.Guid]++
		}
	}
	ambiguous := make(map[string]struct{})
	for guid, c := range counts {
		if c > 1 {
			ambiguous[guid] = struct{}{}
		}
	}
	if selfGuid != "" {
		if _, ok := counts[selfGuid]; ok {
			ambiguous[selfGuid] = struct{}{}
		}
	}
	return ambiguous
}

// effectiveNodeKey returns one node's attribution key without a preloaded node
// list — its panelGuid when that GUID uniquely identifies it among the master's
// nodes and differs from the master's own, otherwise its node-unique
// synthNodeGuid. Same rule as effectiveNodeGuid + ambiguousNodeGuids, for the
// write paths that handle a single node (online tree, IP attribution).
func effectiveNodeKey(node *model.Node) string {
	if node == nil {
		return ""
	}
	masterGuid, _ := (&SettingService{}).GetPanelGuid()
	key, _ := effectiveNodeKeyWithDB(database.GetDB(), node, masterGuid)
	return key
}

func effectiveNodeKeyWithDB(db *gorm.DB, node *model.Node, masterGuid string) (string, error) {
	if node.Guid == "" || node.Guid == masterGuid {
		return synthNodeGuid(node.Id), nil
	}
	var sameGuid int64
	err := db.Model(&model.Node{}).Where("guid = ?", node.Guid).Count(&sameGuid).Error
	if sameGuid > 1 {
		return synthNodeGuid(node.Id), err
	}
	return node.Guid, err
}

func (s *NodeService) GetById(id int) (*model.Node, error) {
	db := database.GetDB()
	n := &model.Node{}
	if err := db.Model(model.Node{}).Where("id = ?", id).First(n).Error; err != nil {
		return nil, err
	}
	decryptToken(n)
	return n, nil
}

func (s *NodeService) GetViewById(id int) (*NodeView, error) {
	n, err := s.GetById(id)
	if err != nil {
		return nil, err
	}
	return toNodeView(n), nil
}

// NodeExists reports whether a node with the given id exists on this panel.
// Used to drop stale, cross-panel node references on inbound import. A Count
// query distinguishes "no such node" (count 0, no error) from a real DB error.
func (s *NodeService) NodeExists(id int) (bool, error) {
	if id <= 0 {
		return false, nil
	}
	var count int64
	if err := database.GetDB().Model(model.Node{}).Where("id = ?", id).Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func normalizeBasePath(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return "/"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	if !strings.HasSuffix(p, "/") {
		p = p + "/"
	}
	return p
}

const maxNodeGroupNameLen = 64

func normalizeNodeGroupName(name string) (string, error) {
	group := strings.TrimSpace(name)
	if utf8.RuneCountInString(group) > maxNodeGroupNameLen {
		return "", common.NewError("node group name must be at most 64 characters")
	}
	return group, nil
}

// SetNodeGroups assigns one group to every listed node; an empty group clears it.
func (s *NodeService) SetNodeGroups(req *NodeGroupAssignment) error {
	group, err := normalizeNodeGroupName(req.Group)
	if err != nil {
		return err
	}
	if len(req.Ids) == 0 {
		return common.NewError("at least one node id is required")
	}
	seen := make(map[int]struct{}, len(req.Ids))
	ids := make([]int, 0, len(req.Ids))
	for _, id := range req.Ids {
		if id <= 0 {
			return common.NewError("node id must be positive")
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	db := database.GetDB()
	var existing int64
	if err := db.Model(&model.Node{}).Where("id IN ?", ids).Count(&existing).Error; err != nil {
		return err
	}
	if int(existing) != len(ids) {
		return common.NewError("node not found")
	}
	return db.Model(&model.Node{}).Where("id IN ?", ids).Update("group_name", group).Error
}

func (s *NodeService) normalize(n *model.Node) error {
	n.Name = strings.TrimSpace(n.Name)
	group, err := normalizeNodeGroupName(n.GroupName)
	if err != nil {
		return err
	}
	n.GroupName = group
	if n.Name == "" {
		return common.NewError("node name is required")
	}
	if n.IsAgent() {
		n.Kind = model.NodeKindAgent
		n.Scheme = ""
		n.Address = ""
		n.Port = 0
		n.BasePath = ""
		n.ApiToken = ""
		n.TlsVerifyMode = ""
		n.PinnedCertSha256 = ""
		n.InboundSyncMode = "all"
		n.InboundTags = nil
		return nil
	}
	n.Kind = model.NodeKindPanel
	n.ApiToken = strings.TrimSpace(n.ApiToken)
	addr, err := netsafe.NormalizeHost(n.Address)
	if err != nil {
		return common.NewError(err.Error())
	}
	n.Address = addr
	if n.Port <= 0 || n.Port > 65535 {
		return common.NewError("node port must be 1-65535")
	}
	if n.Scheme != "http" && n.Scheme != "https" {
		n.Scheme = "https"
	}
	if n.TlsVerifyMode != "skip" && n.TlsVerifyMode != "pin" && n.TlsVerifyMode != "mtls" {
		n.TlsVerifyMode = "verify"
	}
	if n.TlsVerifyMode == "mtls" && n.Scheme != "https" {
		return common.NewError("mtls requires the node scheme to be https")
	}
	n.PinnedCertSha256 = strings.TrimSpace(n.PinnedCertSha256)
	if n.InboundSyncMode != "selected" {
		n.InboundSyncMode = "all"
		n.InboundTags = nil
	} else {
		seen := make(map[string]struct{}, len(n.InboundTags))
		tags := make([]string, 0, len(n.InboundTags))
		for _, tag := range n.InboundTags {
			tag = strings.TrimSpace(tag)
			if tag == "" {
				continue
			}
			if _, ok := seen[tag]; ok {
				continue
			}
			seen[tag] = struct{}{}
			tags = append(tags, tag)
		}
		n.InboundTags = tags
	}
	n.BasePath = normalizeBasePath(n.BasePath)
	return nil
}

func (s *NodeService) Create(n *model.Node) error {
	if err := s.normalize(n); err != nil {
		return err
	}
	db := database.GetDB()
	// Append after the existing order; legacy rows all sit at 0, so only an
	// already-reordered list (max > 0) needs a non-zero index here.
	var maxIndex int
	if err := db.Model(model.Node{}).Select("COALESCE(MAX(sort_index), 0)").Scan(&maxIndex).Error; err != nil {
		return err
	}
	n.SortIndex = 0
	if maxIndex > 0 {
		n.SortIndex = maxIndex + 1
	}
	if n.IsAgent() {
		return db.Create(n).Error
	}
	if !nodetoken.Enabled() {
		return db.Create(n).Error
	}
	plaintext := n.ApiToken
	return db.Transaction(func(tx *gorm.DB) error {
		// The id-bound ciphertext can only be produced after insertion. Never put
		// plaintext in the initial tuple: PostgreSQL WAL would retain it.
		n.ApiToken = ""
		defer func() { n.ApiToken = plaintext }()
		if err := tx.Create(n).Error; err != nil {
			return err
		}
		enc, err := nodetoken.Encrypt(n.Id, plaintext)
		if err != nil {
			return err
		}
		if enc == plaintext {
			return nil // off-mode / empty token: nothing to rewrite
		}
		// DB column gets ciphertext; the in-memory struct keeps plaintext so the
		// create response echoes the same usable value GetById would return.
		return tx.Model(model.Node{}).Where("id = ?", n.Id).Update("api_token", enc).Error
	})
}

func (s *NodeService) CreateFromRequest(req *NodeMutationRequest) (*NodeView, error) {
	if err := req.validateCredentials(true); err != nil {
		return nil, err
	}
	n := req.toNode()
	if err := s.Create(n); err != nil {
		return nil, err
	}
	return toNodeView(n), nil
}

// CreateAgentNode registers a push-only node and returns its one-time
// enrollment token. The node row stays addressless until the agent enrolls.
func (s *NodeService) CreateAgentNode(name, remark, groupName string) (*model.Node, string, error) {
	token, err := newAgentEnrollToken()
	if err != nil {
		return nil, "", err
	}
	n := &model.Node{
		Name:                 name,
		Remark:               remark,
		GroupName:            groupName,
		Kind:                 model.NodeKindAgent,
		Enable:               true,
		Status:               "unknown",
		InboundSyncMode:      "all",
		AgentEnrollHash:      hashAgentCredential(token),
		AgentEnrollExpiresAt: time.Now().Add(24 * time.Hour).Unix(),
	}
	if err := s.Create(n); err != nil {
		return nil, "", err
	}
	return n, token, nil
}

// IssueAgentEnrollToken rotates the one-time enrollment token. The previously
// enrolled agent keeps working with its existing secret until it re-enrolls.
func (s *NodeService) IssueAgentEnrollToken(id int) (string, int64, error) {
	n, err := s.GetById(id)
	if err != nil {
		return "", 0, err
	}
	if !n.IsAgent() {
		return "", 0, common.NewError("node is not an agent node")
	}
	token, err := newAgentEnrollToken()
	if err != nil {
		return "", 0, err
	}
	expiresAt := time.Now().Add(24 * time.Hour).Unix()
	updates := map[string]any{
		"agent_enroll_hash":       hashAgentCredential(token),
		"agent_enroll_expires_at": expiresAt,
	}
	if err := database.GetDB().Model(&model.Node{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return "", 0, err
	}
	return token, expiresAt, nil
}

// UpdateAgentMeta updates the fields an agent node exposes for editing; its
// address and credentials are owned by the enrollment/sync protocol.
func (s *NodeService) UpdateAgentMeta(id int, name, remark, groupName string, enable *bool) error {
	n, err := s.GetById(id)
	if err != nil {
		return err
	}
	if !n.IsAgent() {
		return common.NewError("node is not an agent node")
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return common.NewError("node name is required")
	}
	group, err := normalizeNodeGroupName(groupName)
	if err != nil {
		return err
	}
	updates := map[string]any{
		"name":       name,
		"remark":     remark,
		"group_name": group,
	}
	if enable != nil {
		updates["enable"] = *enable
	}
	if err := database.GetDB().Model(&model.Node{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return err
	}
	if mgr := runtime.GetManager(); mgr != nil {
		mgr.InvalidateNode(id)
	}
	invalidateNodeOnlinePolls(id)
	return nil
}

// nodeSelectionGrew reports a save that starts managing inbounds the panel has
// not imported yet; the sweep must wait for the next clean sync to adopt them.
func nodeSelectionGrew(existing, in *model.Node) bool {
	if in.InboundSyncMode != "selected" {
		return existing.InboundSyncMode == "selected"
	}
	old := make(map[string]struct{}, len(existing.InboundTags))
	for _, tag := range existing.InboundTags {
		old[tag] = struct{}{}
	}
	for _, tag := range in.InboundTags {
		if _, ok := old[tag]; !ok {
			return true
		}
	}
	return false
}

func (s *NodeService) Update(id int, in *model.Node) error {
	if err := s.normalize(in); err != nil {
		return err
	}
	inboundTagsJSON, err := json.Marshal(in.InboundTags)
	if err != nil {
		return err
	}
	db := database.GetDB()
	existing := &model.Node{}
	if err := db.Where("id = ?", id).First(existing).Error; err != nil {
		return err
	}
	// Blank means keep the hidden stored token; non-blank values are encrypted.
	apiToken := existing.ApiToken
	if in.ApiToken != "" {
		enc, eerr := nodetoken.Encrypt(id, in.ApiToken)
		if eerr != nil {
			return eerr
		}
		apiToken = enc
	}
	updates := map[string]any{
		"name":                  in.Name,
		"remark":                in.Remark,
		"scheme":                in.Scheme,
		"address":               in.Address,
		"port":                  in.Port,
		"base_path":             in.BasePath,
		"api_token":             apiToken,
		"allow_private_address": in.AllowPrivateAddress,
		"tls_verify_mode":       in.TlsVerifyMode,
		"pinned_cert_sha256":    in.PinnedCertSha256,
		"inbound_sync_mode":     in.InboundSyncMode,
		"inbound_tags":          string(inboundTagsJSON),
		"outbound_tag":          in.OutboundTag,
		"group_name":            in.GroupName,
	}
	if nodeSelectionGrew(existing, in) {
		updates["inbounds_adopted_at"] = 0
	}
	if err := s.saveNodeUpdate(db, id, updates, in.Enable); err != nil {
		return err
	}
	if mgr := runtime.GetManager(); mgr != nil {
		mgr.InvalidateNode(id)
	}
	invalidateNodeOnlinePolls(id)
	return nil
}

func (s *NodeService) UpdateFromRequest(id int, req *NodeMutationRequest) error {
	if err := req.validateCredentials(false); err != nil {
		return err
	}
	in := req.toNode()
	if err := s.normalize(in); err != nil {
		return err
	}
	inboundTagsJSON, err := json.Marshal(in.InboundTags)
	if err != nil {
		return err
	}
	db := database.GetDB()
	existing := &model.Node{}
	if err := db.Where("id = ?", id).First(existing).Error; err != nil {
		return err
	}
	apiToken := existing.ApiToken
	switch {
	case req.ClearApiToken:
		apiToken = ""
	case req.ApiToken != nil:
		apiToken, err = nodetoken.Encrypt(id, *req.ApiToken)
		if err != nil {
			return err
		}
	}
	if apiToken == "" && in.Enable && in.TlsVerifyMode != "mtls" {
		return common.NewError("apiToken is required unless mtls is enabled")
	}
	updates := map[string]any{
		"name":                  in.Name,
		"remark":                in.Remark,
		"scheme":                in.Scheme,
		"address":               in.Address,
		"port":                  in.Port,
		"base_path":             in.BasePath,
		"api_token":             apiToken,
		"allow_private_address": in.AllowPrivateAddress,
		"tls_verify_mode":       in.TlsVerifyMode,
		"pinned_cert_sha256":    in.PinnedCertSha256,
		"inbound_sync_mode":     in.InboundSyncMode,
		"inbound_tags":          string(inboundTagsJSON),
		"outbound_tag":          in.OutboundTag,
		"group_name":            in.GroupName,
	}
	if nodeSelectionGrew(existing, in) {
		updates["inbounds_adopted_at"] = 0
	}
	if err := s.saveNodeUpdate(db, id, updates, in.Enable); err != nil {
		return err
	}
	if mgr := runtime.GetManager(); mgr != nil {
		mgr.InvalidateNode(id)
	}
	return nil
}

func (s *NodeService) saveNodeUpdate(db *gorm.DB, id int, updates map[string]any, enable bool) error {
	var enabledChanged bool
	if err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(model.Node{}).Where("id = ?", id).Updates(updates).Error; err != nil {
			return err
		}
		changed, err := updateNodeEnable(tx, id, enable)
		if err != nil {
			return err
		}
		enabledChanged = changed
		return s.MarkNodeDirtyTx(tx, id)
	}); err != nil {
		return err
	}
	if enabledChanged {
		invalidateNodeHealthEnrollment(id)
	}
	return nil
}

// EnsureInboundTagAllowed adds a panel-managed inbound's tag to the node's
// selection when the node syncs in "selected" mode. Without it, the next
// traffic sync would filter the tag out of the snapshot and the orphan sweep
// would silently delete the central row the panel just created or renamed.
// Tags are only ever added (never removed): on a rename the node may keep
// reporting the old tag until the remote update lands, and a leftover entry
// that matches nothing is harmless.
func (s *NodeService) EnsureInboundTagAllowed(nodeID int, tag string) error {
	return s.EnsureInboundTagAllowedTx(database.GetDB(), nodeID, tag)
}

func (s *NodeService) EnsureInboundTagAllowedTx(tx *gorm.DB, nodeID int, tag string) error {
	tag = strings.TrimSpace(tag)
	if nodeID <= 0 || tag == "" {
		return nil
	}
	if tx == nil {
		tx = database.GetDB()
	}
	node := &model.Node{}
	if err := tx.Where("id = ?", nodeID).First(node).Error; err != nil {
		return err
	}
	if node.InboundSyncMode != "selected" {
		return nil
	}
	if slices.Contains(node.InboundTags, tag) {
		return nil
	}
	buf, err := json.Marshal(append(node.InboundTags, tag))
	if err != nil {
		return err
	}
	return tx.Model(model.Node{}).Where("id = ?", nodeID).
		Updates(map[string]any{"inbound_tags": string(buf)}).Error
}

func nodeSelectedTagSet(n *model.Node) map[string]struct{} {
	if n == nil || n.InboundSyncMode != "selected" {
		return nil
	}
	prefix := nodeTagPrefix(&n.Id)
	allowed := make(map[string]struct{}, len(n.InboundTags)*2)
	for _, tag := range n.InboundTags {
		allowed[tag] = struct{}{}
		if prefix != "" {
			if stripped, found := strings.CutPrefix(tag, prefix); found {
				allowed[stripped] = struct{}{}
			} else {
				allowed[prefix+tag] = struct{}{}
			}
		}
	}
	return allowed
}

// A deselected tag is still served by the node — FilterNodeSnapshot just stops
// reporting it — so its absence must never be read as "the node deleted it".
func unmanagedTagPredicate(n *model.Node) func(string) bool {
	managed := nodeSelectedTagSet(n)
	if managed == nil {
		return func(string) bool { return false }
	}
	return func(tag string) bool {
		_, ok := managed[tag]
		return !ok
	}
}

func FilterNodeSnapshot(n *model.Node, snap *runtime.TrafficSnapshot) {
	if n == nil || snap == nil || n.InboundSyncMode != "selected" {
		return
	}
	allowed := nodeSelectedTagSet(n)
	for _, tag := range snap.ManagedAliases {
		allowed[tag] = struct{}{}
	}
	filtered := make([]*model.Inbound, 0, len(snap.Inbounds))
	for _, inbound := range snap.Inbounds {
		if inbound == nil {
			continue
		}
		if _, ok := allowed[inbound.Tag]; ok {
			filtered = append(filtered, inbound)
		}
	}
	snap.Inbounds = filtered
}

func (s *NodeService) Delete(id int) error {
	// Order the attachment check with snapshot adoption on the shared writer.
	if err := runSerializedTx(func(tx *gorm.DB) error {
		var attached int64
		if err := tx.Model(&model.Inbound{}).Where("node_id = ?", id).Count(&attached).Error; err != nil {
			return err
		}
		if attached > 0 {
			return common.NewError(fmt.Sprintf("cannot delete node: %d inbound(s) still attached to it; detach or delete them first", attached))
		}
		var n model.Node
		// Match the attribution reporter's node-before-attribution order.
		reporter := tx.Select("guid").Where("id = ?", id)
		if tx.Name() == database.DialectPostgres {
			reporter = reporter.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		if err := reporter.First(&n).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&model.NodeClientTraffic{}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&model.NodePendingDepletion{}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&model.NodePendingClientDelete{}).Error; err != nil {
			return err
		}
		if err := tx.Where("node_id = ?", id).Delete(&model.AgentCommand{}).Error; err != nil {
			return err
		}
		guids := []string{synthNodeGuid(id)}
		if n.Guid != "" {
			guids = append(guids, n.Guid)
		}
		if err := tx.Where("node_guid IN ?", guids).Delete(&model.NodeClientIp{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", id).Delete(&model.Node{}).Error
	}); err != nil {
		return err
	}
	invalidateNodeHealthEnrollment(id)
	if mgr := runtime.GetManager(); mgr != nil {
		mgr.InvalidateNode(id)
	}
	invalidateNodeOnlinePolls(id)
	for _, metric := range NodeMetricKeys {
		nodeMetrics.drop(nodeMetricKey(id, metric))
	}
	return nil
}

func (s *NodeService) SetEnable(id int, enable bool) error {
	var changed bool
	if err := runSerializedTx(func(tx *gorm.DB) error {
		var err error
		changed, err = updateNodeEnable(tx, id, enable)
		return err
	}); err != nil {
		return err
	}
	if changed {
		invalidateNodeHealthEnrollment(id)
		if !enable {
			var n model.Node
			if err := database.GetDB().Select("id", "kind", "last_heartbeat").First(&n, id).Error; err == nil && n.IsAgent() {
				_ = s.UpdateHeartbeat(id, HeartbeatPatch{
					Status:        "offline",
					LastHeartbeat: n.LastHeartbeat,
					LastError:     "agent disabled",
				})
				ClearAgentOnlineCache(id)
			}
		}
	}
	if mgr := runtime.GetManager(); mgr != nil {
		mgr.InvalidateNode(id)
	}
	invalidateNodeOnlinePolls(id)
	return nil
}

func updateNodeEnable(tx *gorm.DB, id int, enable bool) (bool, error) {
	result := tx.Model(model.Node{}).
		Where("id = ? AND (enable <> ? OR enable IS NULL)", id, enable).
		Update("enable", enable)
	return result.RowsAffected != 0, result.Error
}

func invalidateNodeOnlinePolls(id int) {
	if process := currentXrayProcess(); process != nil {
		process.InvalidateNodeOnlinePolls(id)
	}
}

func (s *NodeService) UpdateHeartbeat(id int, p HeartbeatPatch) error {
	db := database.GetDB()
	var old model.Node
	if p.Guid != "" {
		if err := db.Select("guid", "uptime_secs").First(&old, id).Error; err != nil {
			return err
		}
	}
	// Map updates bypass GORM field serializers. Encode the availability list
	// explicitly so it survives list requests and panel restarts.
	unavailable, err := json.Marshal(p.UnavailableMetrics)
	if err != nil {
		return err
	}
	telemetry, err := json.Marshal(p.Telemetry)
	if err != nil {
		return err
	}
	updates := map[string]any{
		"unavailable_metrics": string(unavailable),
		"telemetry":           string(telemetry),
		"status":              p.Status,
		"last_heartbeat":      p.LastHeartbeat,
		"latency_ms":          p.LatencyMs,
		"xray_version":        p.XrayVersion,
		"panel_version":       p.PanelVersion,
		"cpu_pct":             p.CpuPct,
		"mem_pct":             p.MemPct,
		"uptime_secs":         p.UptimeSecs,
		"net_up":              p.NetUp,
		"net_down":            p.NetDown,
		"last_error":          p.LastError,
		"xray_state":          p.XrayState,
		"xray_error":          p.XrayError,
	}
	// Only learn the GUID; never clear a known one if an old-build node (or a
	// failed probe) reports none, so the stable identity survives blips.
	if p.Guid != "" {
		updates["guid"] = p.Guid
		s.warnOnDuplicateGuid(id, p.Guid)
	}
	if err := db.Model(model.Node{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return err
	}
	peerChanged := p.Guid != "" && (old.Guid != p.Guid || (p.UptimeSecs > 0 && p.UptimeSecs < old.UptimeSecs))
	if p.Status != "online" || peerChanged {
		invalidateNodeOnlinePolls(id)
	}
	if mgr := runtime.GetManager(); mgr != nil && peerChanged {
		mgr.InvalidateNode(id)
	}
	if p.Status == "online" {
		now := time.Unix(p.LastHeartbeat, 0)
		if !slices.Contains(p.UnavailableMetrics, "cpu") && (p.Telemetry == nil || p.Telemetry.CpuPct != nil) {
			nodeMetrics.append(nodeMetricKey(id, "cpu"), now, p.CpuPct)
		}
		nodeMetrics.append(nodeMetricKey(id, "mem"), now, p.MemPct)
		if !slices.Contains(p.UnavailableMetrics, "netUp") {
			nodeMetrics.append(nodeMetricKey(id, "netUp"), now, float64(p.NetUp))
		}
		if !slices.Contains(p.UnavailableMetrics, "netDown") {
			nodeMetrics.append(nodeMetricKey(id, "netDown"), now, float64(p.NetDown))
		}
	}
	return nil
}

// warnedDupGuid remembers the (nodeID -> guid) pairs already warned about so a
// cloned-server collision is logged once, not every heartbeat.
var warnedDupGuid sync.Map

// warnOnDuplicateGuid logs once when a node reports a panelGuid already held by
// another node or by the master itself (the cloned-server footgun). Attribution
// still works — it falls back to node-unique keys — but the operator should
// regenerate the duplicate panelGuid to restore real identity and per-node IP
// attribution. Re-arms if the collision later clears.
func (s *NodeService) warnOnDuplicateGuid(id int, guid string) {
	var clash int64
	database.GetDB().Model(&model.Node{}).Where("guid = ? AND id <> ?", guid, id).Count(&clash)
	masterGuid, _ := (&SettingService{}).GetPanelGuid()
	if clash == 0 && guid != masterGuid {
		warnedDupGuid.Delete(id)
		return
	}
	if prev, ok := warnedDupGuid.Load(id); ok && prev == guid {
		return
	}
	warnedDupGuid.Store(id, guid)
	logger.Warningf("node %d reports panelGuid %s already used by another node or the master (cloned server?) — regenerate it on that node so online and IP attribution stay per-node", id, guid)
}

func (s *NodeService) MarkNodeDirty(id int) error {
	return s.MarkNodeDirtyTx(database.GetDB(), id)
}

func (s *NodeService) MarkNodeDirtyTx(tx *gorm.DB, id int) error {
	if id <= 0 {
		return nil
	}
	if tx == nil {
		return errors.New("nil db transaction")
	}
	now := time.Now().UnixMilli()
	return tx.Model(model.Node{}).
		Where("id = ?", id).
		Updates(map[string]any{
			"config_dirty":    true,
			"config_dirty_at": gorm.Expr(database.GreatestExpr("COALESCE(config_dirty_at, 0) + 1", "?"), now),
		}).Error
}

func (s *NodeService) ClearNodeDirty(id int, dirtyAt int64) error {
	if id <= 0 {
		return nil
	}
	return database.GetDB().Model(model.Node{}).
		Where("id = ? AND config_dirty_at = ?", id, dirtyAt).
		Update("config_dirty", false).Error
}

// SetDownNotified flips the persisted down-notification flag and reports whether it changed.
func (s *NodeService) SetDownNotified(ctx context.Context, sampled *model.Node, notified bool) (bool, error) {
	db := database.GetDB().WithContext(ctx)
	var current model.Node
	if err := db.Take(&current, sampled.Id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		return false, err
	}
	storedToken := current.ApiToken
	decryptToken(&current)
	if !runtime.SameNodeEnrollment(sampled, &current) {
		return false, nil
	}
	// Compare the stored binding at write time. Heartbeat telemetry can change concurrently.
	result := db.Model(&model.Node{}).
		Where("id = ? AND created_at = ? AND enable = ? AND down_notified = ?", current.Id, current.CreatedAt, true, !notified).
		Where("COALESCE(scheme, '') = ? AND COALESCE(address, '') = ? AND port = ? AND COALESCE(base_path, '') = ?",
			current.Scheme, current.Address, current.Port, current.BasePath).
		Where("COALESCE(api_token, '') = ? AND COALESCE(allow_private_address, false) = ?", storedToken, current.AllowPrivateAddress).
		Where("COALESCE(tls_verify_mode, '') = ? AND COALESCE(pinned_cert_sha256, '') = ? AND COALESCE(outbound_tag, '') = ?",
			current.TlsVerifyMode, current.PinnedCertSha256, current.OutboundTag).
		Update("down_notified", notified)
	return result.RowsAffected != 0, result.Error
}

func (s *NodeService) MarkNodeInboundsAdopted(id int) error {
	if id <= 0 {
		return nil
	}
	return database.GetDB().Model(model.Node{}).
		Where("id = ? AND inbounds_adopted_at = 0", id).
		Update("inbounds_adopted_at", time.Now().Unix()).Error
}

func (s *NodeService) NodeSyncState(id int) (enabled bool, status string, dirty bool, dirtyAt int64, err error) {
	return s.NodeSyncStateContext(context.Background(), id)
}

func (s *NodeService) NodeSyncStateContext(ctx context.Context, id int) (enabled bool, status string, dirty bool, dirtyAt int64, err error) {
	if id <= 0 {
		return false, "", false, 0, errors.New("invalid node id")
	}
	var row model.Node
	err = database.GetDB().WithContext(ctx).Model(model.Node{}).
		Select("enable", "status", "config_dirty", "config_dirty_at").
		Where("id = ?", id).
		First(&row).Error
	if err != nil {
		return false, "", false, 0, err
	}
	return row.Enable, row.Status, row.ConfigDirty, row.ConfigDirtyAt, nil
}

// IsNodePending reports whether a save targeting this node was deferred because
// the node is unreachable right now — offline or disabled — so the edit only
// reaches it on the next reconcile. It deliberately ignores config_dirty: that
// flag is set on EVERY node-backed edit as the reconcile self-heal marker,
// including edits pushed live to an online node, so keying the user-facing
// "saved, node offline, will sync" toast off it fired the warning on every save
// to a perfectly healthy online node.
func (s *NodeService) IsNodePending(id int) bool {
	enabled, status, _, _, err := s.NodeSyncState(id)
	if err != nil {
		return false
	}
	return !enabled || status != "online"
}

func nodeMetricKey(id int, metric string) string {
	return "node:" + strconv.Itoa(id) + ":" + metric
}

func (s *NodeService) AggregateNodeMetric(id int, metric string, bucketSeconds int, maxPoints int) []map[string]any {
	return nodeMetrics.aggregate(nodeMetricKey(id, metric), bucketSeconds, maxPoints)
}

// maxPanelGuidLen bounds a GUID a peer reports: panels mint 36-character UUIDs, and the
// value is copied into every inbound row and indexed columns.
const maxPanelGuidLen = 64
