package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/agentproto"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/eventbus"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

const (
	agentSyncIntervalSecs = 5
	agentCommandRetryMs   = 60_000
	agentSampleMaxItems   = 20_000
)

// AgentService implements the push-only agent protocol: enrollment exchanges
// a one-time token for a secret, and every later sync pulls config/commands
// and pushes telemetry in one request. The agent never listens for control.
var ErrAgentAuthentication = errors.New("agent authentication failed")

type AgentService struct {
	nodeService    NodeService
	inboundService InboundService
	xrayService    XrayService
}

// usableNodeAddress drops the source address when Docker/NAT rewrote it to a
// private interface: it describes the gateway, not the machine.
func usableNodeAddress(raw string) string {
	ip := net.ParseIP(strings.TrimSpace(raw))
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
		return ""
	}
	return ip.String()
}

func (s *AgentService) Enroll(req *AgentEnrollRequest, remoteIP string) (*AgentEnrollResponse, error) {
	token := strings.TrimSpace(req.Token)
	if token == "" {
		return nil, errors.New("invalid enrollment token")
	}
	db := database.GetDB()
	var n model.Node
	err := db.Where("agent_enroll_hash = ?", hashAgentCredential(token)).First(&n).Error
	if err != nil {
		return nil, errors.New("invalid enrollment token")
	}
	if !n.IsAgent() || !n.Enable {
		return nil, errors.New("invalid enrollment token")
	}
	now := time.Now().Unix()
	if n.AgentEnrollExpiresAt > 0 && n.AgentEnrollExpiresAt < now {
		return nil, errors.New("enrollment token expired; regenerate it in the panel")
	}

	secret, err := randomAgentCredential(32)
	if err != nil {
		return nil, err
	}
	guid := sanitizeAgentGuid(req.GUID)
	if n.Guid != "" {
		guid = n.Guid
	} else if guid == "" || guidInUse(db, guid, n.Id) {
		guid = uuid.NewString()
	}
	address := usableNodeAddress(remoteIP)
	if address == "" {
		address = strings.TrimSpace(req.Hostname)
	}
	updates := map[string]any{
		"agent_secret_hash":       hashAgentCredential(secret),
		"agent_enroll_hash":       "",
		"agent_enroll_expires_at": 0,
		"agent_enrolled_at":       now,
		"agent_sample_seq":        0,
		"agent_revision":          "",
		"agent_version":           truncateAgentField(req.Version, 64),
		"agent_commit":            truncateAgentField(req.Commit, 64),
		"agent_os":                truncateAgentField(req.OS, 32),
		"agent_arch":              truncateAgentField(req.Arch, 32),
		"guid":                    guid,
		"address":                 truncateAgentField(address, 255),
		"status":                  "online",
		"last_heartbeat":          now,
		"last_error":              "",
	}
	result := db.Model(&model.Node{}).
		Where("id = ? AND agent_enroll_hash = ? AND agent_enroll_expires_at = ?", n.Id, n.AgentEnrollHash, n.AgentEnrollExpiresAt).
		Updates(updates)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, errors.New("invalid enrollment token")
	}
	return &AgentEnrollResponse{
		NodeId:           n.Id,
		Name:             n.Name,
		Guid:             guid,
		Secret:           secret,
		SyncIntervalSecs: agentSyncIntervalSecs,
	}, nil
}

// publishAgentEvent reports an agent presence transition once, with the same
// payload shape subscribers already handle for panel-node health events.
func (s *AgentService) publishAgentEvent(kind eventbus.EventType, n model.Node, meta map[string]any) {
	if eventBus == nil {
		return
	}
	name := n.Name
	if name == "" {
		name = fmt.Sprintf("node-%d", n.Id)
	}
	eventBus.Publish(eventbus.Event{
		Type:   kind,
		Source: name,
		Data: &eventbus.NodeHealthData{
			NodeId:    n.Id,
			XrayState: metaString(meta, "xray_state"),
			XrayError: metaString(meta, "xray_error"),
		},
	})
	if kind == eventbus.EventNodeUp {
		if _, err := s.nodeService.SetDownNotified(context.Background(), &n, false); err != nil {
			logger.Warning("agent sync: clear down-notified for node", n.Id, "failed:", err)
		}
	}
}

func metaString(meta map[string]any, key string) string {
	if v, ok := meta[key].(string); ok {
		return v
	}
	return ""
}

// Authenticate checks one node's secret without touching its state, so the
// controller can reject a request before reading its body.
func (s *AgentService) Authenticate(nodeID int, secret string) error {
	if nodeID <= 0 || secret == "" {
		return ErrAgentAuthentication
	}
	var n model.Node
	if err := database.GetDB().Select("id", "kind", "agent_secret_hash").First(&n, nodeID).Error; err != nil {
		return ErrAgentAuthentication
	}
	if !n.IsAgent() || !agentCredentialMatches(n.AgentSecretHash, secret) {
		return ErrAgentAuthentication
	}
	return nil
}

func (s *AgentService) Sync(req *AgentSyncRequest, secret string) (*AgentSyncResponse, error) {
	if req.NodeId <= 0 {
		return nil, ErrAgentAuthentication
	}
	db := database.GetDB()
	var n model.Node
	if err := db.Where("id = ?", req.NodeId).First(&n).Error; err != nil {
		return nil, ErrAgentAuthentication
	}
	if !n.IsAgent() || !agentCredentialMatches(n.AgentSecretHash, secret) {
		return nil, ErrAgentAuthentication
	}

	now := time.Now()
	if err := s.ackCommands(n.Id, req.AckedCommandIds); err != nil {
		return nil, err
	}
	if !n.Enable {
		// A disabled node keeps its secret and process, so it must lose every
		// write path until an operator re-enables it. Acks above still land so
		// queued commands do not replay forever.
		if err := db.Model(&model.Node{}).Where("id = ?", n.Id).Updates(map[string]any{
			"status":         "offline",
			"last_heartbeat": now.Unix(),
			"xray_state":     "stopped",
			"last_error":     "agent disabled",
		}).Error; err != nil {
			return nil, err
		}
		s.xrayService.ClearAgentOnline(n.Id)
		return &AgentSyncResponse{
			NodeId:           n.Id,
			Guid:             n.Guid,
			Enabled:          false,
			SyncIntervalSecs: agentSyncIntervalSecs,
			AckedSampleId:    n.AgentSampleSeq,
			ServerTime:       now.Unix(),
		}, nil
	}
	cameOnline := n.Status != "online"

	appliedSampleId := n.AgentSampleSeq
	if req.Sample != nil && req.Sample.Id > n.AgentSampleSeq {
		if err := s.applySample(n, req.Sample, now); err != nil {
			return nil, err
		}
		appliedSampleId = req.Sample.Id
	}

	meta := map[string]any{
		"status":         "online",
		"last_heartbeat": now.Unix(),
		"latency_ms":     clampLatencyMs(req.LatencyMs),
		"agent_version":  truncateAgentField(req.Version, 64),
		"agent_commit":   truncateAgentField(req.Commit, 64),
		"agent_os":       truncateAgentField(req.OS, 32),
		"agent_arch":     truncateAgentField(req.Arch, 32),
		"agent_revision": truncateAgentField(req.AppliedRevision, 64),
		"xray_version":   truncateAgentField(req.XrayVersion, 64),
		"xray_state":     truncateAgentField(req.XrayState, 32),
		"xray_error":     truncateAgentField(req.XrayError, 2000),
		"cpu_pct":        clampPercent(req.CpuPct),
		"mem_pct":        clampPercent(req.MemPct),
		"uptime_secs":    req.UptimeSecs,
		"net_up":         req.NetUp,
		"net_down":       req.NetDown,
		"last_error":     "",
	}
	if err := db.Model(&model.Node{}).Where("id = ?", n.Id).Updates(meta).Error; err != nil {
		return nil, err
	}
	if cameOnline {
		s.publishAgentEvent(eventbus.EventNodeUp, n, meta)
	}

	resp := &AgentSyncResponse{
		NodeId:           n.Id,
		Guid:             n.Guid,
		Enabled:          n.Enable,
		SyncIntervalSecs: agentSyncIntervalSecs,
		AckedSampleId:    appliedSampleId,
		ServerTime:       now.Unix(),
	}
	cfg, err := s.xrayService.GetAgentConfig(n.Id)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(raw)
	revision := hex.EncodeToString(sum[:])
	resp.Revision = revision
	if req.AppliedRevision != revision {
		resp.Config = raw
	} else if err := s.nodeService.ClearNodeDirty(n.Id, n.ConfigDirtyAt); err != nil {
		return nil, err
	}
	resp.Commands, err = s.commandsFor(n.Id)
	if err != nil {
		return nil, err
	}
	return resp, nil
}

func (s *AgentService) applySample(n model.Node, sample *AgentSample, now time.Time) error {
	if len(sample.InboundTraffics) > agentSampleMaxItems || len(sample.ClientTraffics) > agentSampleMaxItems*4 {
		return errors.New("agent sample too large")
	}
	tags, emails, err := s.inboundService.AgentSampleScope(n.Id)
	if err != nil {
		return err
	}
	inboundTraffics := make([]*xray.Traffic, 0, len(sample.InboundTraffics))
	for _, t := range sample.InboundTraffics {
		if _, ok := tags[t.Tag]; !ok || t.Up < 0 || t.Down < 0 || (t.Up == 0 && t.Down == 0) {
			continue
		}
		inboundTraffics = append(inboundTraffics, &xray.Traffic{IsInbound: true, Tag: t.Tag, Up: t.Up, Down: t.Down})
	}
	clientTraffics := make([]*xray.ClientTraffic, 0, len(sample.ClientTraffics))
	for _, t := range sample.ClientTraffics {
		if _, ok := emails[strings.ToLower(strings.TrimSpace(t.Email))]; !ok ||
			t.Up < 0 || t.Down < 0 || (t.Up == 0 && t.Down == 0) {
			continue
		}
		clientTraffics = append(clientTraffics, &xray.ClientTraffic{Email: t.Email, Up: t.Up, Down: t.Down})
	}
	onlineEmails := make([]string, 0, len(sample.OnlineEmails))
	for _, email := range uniqueAgentStrings(sample.OnlineEmails) {
		if _, ok := emails[strings.ToLower(strings.TrimSpace(email))]; ok {
			onlineEmails = append(onlineEmails, email)
		}
	}
	if _, _, err := s.inboundService.AddAgentTraffic(n.Id, sample.Id, inboundTraffics, clientTraffics); err != nil {
		return err
	}
	if len(onlineEmails) > 0 {
		if err := s.inboundService.BumpClientsLastOnline(onlineEmails); err != nil {
			return err
		}
	}
	s.xrayService.PublishAgentOnline(n.Id, n.Guid,
		onlineEmails, sample.ActiveInboundTags, now)
	return nil
}

func (s *AgentService) QueueRestart(nodeID int) error {
	if nodeID <= 0 {
		return errors.New("invalid node id")
	}
	db := database.GetDB()
	var pending int64
	if err := db.Model(&model.AgentCommand{}).
		Where("node_id = ? AND kind = ? AND acked_at = 0", nodeID, model.AgentCommandRestartXray).
		Count(&pending).Error; err != nil {
		return err
	}
	if pending > 0 {
		return nil
	}
	return db.Create(&model.AgentCommand{
		NodeId:  nodeID,
		Kind:    model.AgentCommandRestartXray,
		Payload: "{}",
	}).Error
}

func (s *AgentService) takeCommands(nodeID int) ([]model.AgentCommand, error) {
	db := database.GetDB()
	var commands []model.AgentCommand
	cutoff := time.Now().UnixMilli() - agentCommandRetryMs
	if err := db.Where("node_id = ? AND acked_at = 0 AND (delivered_at = 0 OR delivered_at < ?)", nodeID, cutoff).
		Order("id").Limit(8).Find(&commands).Error; err != nil {
		return nil, err
	}
	if len(commands) == 0 {
		return nil, nil
	}
	ids := make([]int64, 0, len(commands))
	for _, cmd := range commands {
		ids = append(ids, cmd.Id)
	}
	if err := db.Model(&model.AgentCommand{}).Where("id IN ?", ids).
		Update("delivered_at", time.Now().UnixMilli()).Error; err != nil {
		return nil, err
	}
	return commands, nil
}

func (s *AgentService) commandsFor(nodeID int) ([]agentproto.Command, error) {
	commands, err := s.takeCommands(nodeID)
	if err != nil {
		return nil, err
	}
	out := make([]agentproto.Command, 0, len(commands))
	for _, cmd := range commands {
		out = append(out, agentproto.Command{Id: cmd.Id, Kind: cmd.Kind, Payload: cmd.Payload})
	}
	return out, nil
}

func (s *AgentService) ackCommands(nodeID int, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	return database.GetDB().Model(&model.AgentCommand{}).
		Where("node_id = ? AND id IN ?", nodeID, ids).
		Update("acked_at", time.Now().UnixMilli()).Error
}

func guidInUse(db *gorm.DB, guid string, nodeID int) bool {
	var count int64
	db.Model(&model.Node{}).Where("guid = ? AND id <> ?", guid, nodeID).Count(&count)
	return count > 0
}

func sanitizeAgentGuid(guid string) string {
	guid = strings.TrimSpace(guid)
	if guid == "" || len(guid) > 64 {
		return ""
	}
	for _, r := range guid {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return ""
	}
	return guid
}

func truncateAgentField(value string, maxLen int) string {
	value = strings.Map(func(r rune) rune {
		if r == 0 {
			return -1
		}
		return r
	}, strings.TrimSpace(value))
	value = strings.ToValidUTF8(value, "")
	if len(value) <= maxLen {
		return value
	}
	cut := maxLen
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}
	return value[:cut]
}

func clampPercent(value float64) float64 {
	if value < 0 {
		return 0
	}
	if value > 100 {
		return 100
	}
	return value
}

func clampLatencyMs(value int64) int64 {
	if value < 0 {
		return 0
	}
	if value > 60_000 {
		return 60_000
	}
	return value
}

func uniqueAgentStrings(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		out = append(out, value)
	}
	return out
}
