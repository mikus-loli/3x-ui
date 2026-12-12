package service

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func initAgentTestDB(t *testing.T) {
	t.Helper()
	dbDir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dbDir)
	dbtest.InitDB(t, filepath.Join(dbDir, "x-ui.db"))
}

func createAgentNodeWithInbound(t *testing.T) (*model.Node, string, *model.Inbound) {
	t.Helper()
	node, token, err := (&NodeService{}).CreateAgentNode("edge-1", "", "")
	if err != nil {
		t.Fatalf("create agent node: %v", err)
	}
	nodeID := node.Id
	inbound := &model.Inbound{
		UserId:   1,
		NodeID:   &nodeID,
		Tag:      "edge-vless",
		Enable:   true,
		Port:     20001,
		Protocol: model.VLESS,
		Settings: `{"clients":[{"email":"edge-user@example.com","id":"ce8d33df-3a64-4f10-8f9b-91c3a8e0c003","enable":true}],"decryption":"none"}`,
	}
	if err := database.GetDB().Create(inbound).Error; err != nil {
		t.Fatalf("create agent inbound: %v", err)
	}
	clients, err := (&InboundService{}).GetClients(inbound)
	if err != nil {
		t.Fatalf("parse clients: %v", err)
	}
	if err := (&ClientService{}).SyncInbound(database.GetDB(), inbound.Id, clients); err != nil {
		t.Fatalf("sync clients: %v", err)
	}
	for i := range clients {
		if err := (&InboundService{}).AddClientStat(database.GetDB(), inbound.Id, &clients[i]); err != nil {
			t.Fatalf("add client stat: %v", err)
		}
	}
	return node, token, inbound
}

func enrollAgent(t *testing.T, node *model.Node, token string) *AgentEnrollResponse {
	t.Helper()
	response, err := (&AgentService{}).Enroll(&AgentEnrollRequest{
		Token: token, Hostname: "edge-host", Version: "test", OS: "linux", Arch: "amd64", GUID: "guid-1",
	}, "203.0.113.7")
	if err != nil {
		t.Fatalf("enroll: %v", err)
	}
	return response
}

func TestAgentEnrollIssuesOneTimeCredential(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)

	response := enrollAgent(t, node, token)
	if response.NodeId != node.Id {
		t.Fatalf("node id = %d, want %d", response.NodeId, node.Id)
	}
	if len(response.Secret) != 64 {
		t.Fatalf("secret length = %d, want 64", len(response.Secret))
	}
	if response.Guid == "" {
		t.Fatal("enroll returned an empty guid")
	}

	stored, err := (&NodeService{}).GetById(node.Id)
	if err != nil {
		t.Fatalf("load node: %v", err)
	}
	if stored.Address != "203.0.113.7" {
		t.Fatalf("address = %q, want enrolled remote ip", stored.Address)
	}
	if stored.AgentSecretHash == "" || strings.Contains(stored.AgentSecretHash, response.Secret) {
		t.Fatal("enrolled secret must be stored as a hash, not plaintext")
	}
	if stored.AgentEnrollHash != "" {
		t.Fatal("enrollment token must be consumed by the first enroll")
	}

	if _, err := (&AgentService{}).Enroll(&AgentEnrollRequest{Token: token, GUID: "guid-2"}, "203.0.113.8"); err == nil {
		t.Fatal("consumed enrollment token was accepted twice")
	}
}

// Behind Docker's NAT the enrolled source is the bridge gateway; storing it
// would show 172.18.0.1 as the node address forever.
func TestAgentEnrollIgnoresPrivateGatewayAddress(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)
	if _, err := (&AgentService{}).Enroll(&AgentEnrollRequest{
		Token: token, Hostname: "edge-host", GUID: "guid-nat",
	}, "172.18.0.1"); err != nil {
		t.Fatalf("enroll: %v", err)
	}
	stored, err := (&NodeService{}).GetById(node.Id)
	if err != nil {
		t.Fatalf("load node: %v", err)
	}
	if stored.Address != "edge-host" {
		t.Fatalf("address = %q, want the agent hostname", stored.Address)
	}
}

func TestAgentSyncRendersOnlyItsOwnInbounds(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)

	panelLocal := &model.Inbound{UserId: 1, Tag: "panel-local", Enable: true, Port: 20002, Protocol: model.VLESS}
	if err := database.GetDB().Create(panelLocal).Error; err != nil {
		t.Fatalf("create panel inbound: %v", err)
	}

	response, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync: %v", err)
	}
	if !response.Enabled {
		t.Fatal("agent node was created enabled but sync reports disabled")
	}
	if response.Revision == "" || len(response.Config) == 0 {
		t.Fatalf("first sync must carry a config (revision=%q, bytes=%d)", response.Revision, len(response.Config))
	}
	var config struct {
		Inbounds []map[string]any `json:"inbounds"`
	}
	if err := json.Unmarshal(response.Config, &config); err != nil {
		t.Fatalf("decode rendered config: %v", err)
	}
	tags := map[string]bool{}
	hasAPI := false
	for _, inbound := range config.Inbounds {
		tag, _ := inbound["tag"].(string)
		tags[tag] = true
		if tag == "api" {
			hasAPI = true
		}
	}
	if !tags["edge-vless"] {
		t.Fatal("rendered config is missing the node's own inbound")
	}
	if tags["panel-local"] {
		t.Fatal("rendered config leaked a panel-local inbound")
	}
	if !hasAPI {
		t.Fatal("rendered config is missing the api inbound the agent meters through")
	}
}

func TestAgentSyncAppliesTrafficOnceAndClearsDirty(t *testing.T) {
	initAgentTestDB(t)
	node, token, inbound := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)

	first, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("first sync: %v", err)
	}

	sample := &AgentSample{
		Id: 1,
		InboundTraffics: []AgentTrafficEntry{
			{Tag: "edge-vless", Up: 100, Down: 50},
			{Tag: "removed-inbound", Up: 7, Down: 3},
		},
		ClientTraffics: []AgentClientTraffic{
			{Email: "edge-user@example.com", Up: 100, Down: 50},
		},
		OnlineEmails: []string{"edge-user@example.com"},
	}
	second, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision, Sample: sample,
	}, enrolled.Secret)
	if err != nil {
		t.Fatalf("second sync: %v", err)
	}
	if len(second.Config) != 0 {
		t.Fatalf("config resent although agent already applies revision %s", first.Revision)
	}
	if second.AckedSampleId != 1 {
		t.Fatalf("acked sample = %d, want 1", second.AckedSampleId)
	}

	var refreshed model.Inbound
	if err := database.GetDB().First(&refreshed, inbound.Id).Error; err != nil {
		t.Fatalf("reload inbound: %v", err)
	}
	if refreshed.Up != 100 || refreshed.Down != 50 {
		t.Fatalf("inbound traffic = up %d down %d, want 100/50 (unknown tag must be ignored)", refreshed.Up, refreshed.Down)
	}
	var client xray.ClientTraffic
	if err := database.GetDB().Where("email = ?", "edge-user@example.com").First(&client).Error; err != nil {
		t.Fatalf("load client traffic: %v", err)
	}
	if client.Up != 100 || client.Down != 50 {
		t.Fatalf("client traffic = up %d down %d, want 100/50", client.Up, client.Down)
	}
	if client.Total != 0 {
		t.Fatalf("quota total = %d, want unchanged 0", client.Total)
	}

	replayed, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision, Sample: sample,
	}, enrolled.Secret)
	if err != nil {
		t.Fatalf("replay sync: %v", err)
	}
	if replayed.AckedSampleId != 1 {
		t.Fatalf("replayed acked sample = %d, want 1", replayed.AckedSampleId)
	}
	if err := database.GetDB().First(&refreshed, inbound.Id).Error; err != nil {
		t.Fatalf("reload inbound after replay: %v", err)
	}
	if refreshed.Up != 100 || refreshed.Down != 50 {
		t.Fatalf("replayed sample double counted: up %d down %d", refreshed.Up, refreshed.Down)
	}
}

func TestAgentSyncDeliversRestartCommandAndMarksDirty(t *testing.T) {
	initAgentTestDB(t)
	node, token, inbound := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)

	first, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("first sync: %v", err)
	}

	mgr := runtime.NewManager(runtime.LocalDeps{})
	agentRuntime, err := mgr.RuntimeFor(&node.Id)
	if err != nil {
		t.Fatalf("runtime for agent: %v", err)
	}
	if err := agentRuntime.RestartXray(t.Context()); err != nil {
		t.Fatalf("restart through agent runtime: %v", err)
	}

	dirty, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision,
	}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync after restart request: %v", err)
	}
	if len(dirty.Commands) != 1 || dirty.Commands[0].Kind != "restart_xray" {
		t.Fatalf("commands = %+v, want one restart_xray", dirty.Commands)
	}
	var wanted model.Inbound
	if err := database.GetDB().First(&wanted, inbound.Id).Error; err != nil {
		t.Fatalf("reload inbound: %v", err)
	}
	if !wanted.Enable {
		t.Fatal("test inbound should stay enabled")
	}

	acked, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision,
		AckedCommandIds: []int64{dirty.Commands[0].Id},
	}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync with ack: %v", err)
	}
	if len(acked.Commands) != 0 {
		t.Fatalf("acked command was redelivered: %+v", acked.Commands)
	}

	var stored model.Node
	if err := database.GetDB().First(&stored, node.Id).Error; err != nil {
		t.Fatalf("reload node: %v", err)
	}
	if stored.Status != "online" || stored.LastHeartbeat == 0 {
		t.Fatalf("sync did not record a heartbeat: status=%q last=%d", stored.Status, stored.LastHeartbeat)
	}
	if _, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid, LatencyMs: 37}, enrolled.Secret); err != nil {
		t.Fatalf("sync with latency: %v", err)
	}
	if err := database.GetDB().First(&stored, node.Id).Error; err != nil {
		t.Fatalf("reload node latency: %v", err)
	}
	if stored.LatencyMs != 37 {
		t.Fatalf("node latency = %d, want 37", stored.LatencyMs)
	}
}

func TestAgentSyncRejectsWrongSecret(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)

	if _, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, strings.Repeat("0", 64)); err == nil {
		t.Fatal("sync accepted a wrong secret")
	}
}

func TestAgentSyncStopsDisabledNodesWithoutCommands(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)

	if err := (&NodeService{}).SetEnable(node.Id, false); err != nil {
		t.Fatalf("disable node: %v", err)
	}
	if err := database.GetDB().Create(&model.AgentCommand{NodeId: node.Id, Kind: model.AgentCommandRestartXray, Payload: "{}"}).Error; err != nil {
		t.Fatalf("queue restart: %v", err)
	}

	disabled, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync disabled node: %v", err)
	}
	if disabled.Enabled {
		t.Fatal("disabled node still reports enabled")
	}
	if len(disabled.Config) != 0 {
		t.Fatal("disabled node was sent a config to run")
	}
	if len(disabled.Commands) != 0 {
		t.Fatalf("disabled node was sent commands %+v", disabled.Commands)
	}

	if err := (&NodeService{}).SetEnable(node.Id, true); err != nil {
		t.Fatalf("re-enable node: %v", err)
	}
	enabled, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync re-enabled node: %v", err)
	}
	if !enabled.Enabled || len(enabled.Config) == 0 {
		t.Fatalf("re-enabled node got enabled=%v configBytes=%d, want a fresh config", enabled.Enabled, len(enabled.Config))
	}
}

func TestPanelAndAgentConfigsSelectDisjointInbounds(t *testing.T) {
	initAgentTestDB(t)
	node, _, _ := createAgentNodeWithInbound(t)
	other, _, _ := (&NodeService{}).CreateAgentNode("edge-2", "", "")
	otherID := other.Id
	for _, inbound := range []*model.Inbound{
		{UserId: 1, Tag: "panel-local", Enable: true, Port: 20002, Protocol: model.VLESS, Settings: `{"clients":[]}`},
		{UserId: 1, NodeID: &otherID, Tag: "other-agent", Enable: true, Port: 20003, Protocol: model.VLESS, Settings: `{"clients":[]}`},
	} {
		if err := database.GetDB().Create(inbound).Error; err != nil {
			t.Fatalf("create inbound %s: %v", inbound.Tag, err)
		}
	}

	svc := &XrayService{}
	tags := func(cfg *xray.Config) map[string]bool {
		found := map[string]bool{}
		for _, inbound := range cfg.InboundConfigs {
			found[inbound.Tag] = true
		}
		return found
	}

	panelCfg, err := svc.GetXrayConfig()
	if err != nil {
		t.Fatalf("panel config: %v", err)
	}
	panelTags := tags(panelCfg)
	if !panelTags["panel-local"] || panelTags["edge-vless"] || panelTags["other-agent"] {
		t.Fatalf("panel config tags %v: want panel-local only", panelTags)
	}

	agentCfg, err := svc.GetAgentConfig(node.Id)
	if err != nil {
		t.Fatalf("agent config: %v", err)
	}
	agentTags := tags(agentCfg)
	if !agentTags["edge-vless"] || !agentTags["api"] {
		t.Fatalf("agent config tags %v: want edge-vless and api", agentTags)
	}
	if agentTags["panel-local"] || agentTags["other-agent"] {
		t.Fatalf("agent config leaked foreign inbounds: %v", agentTags)
	}
}

func createSecondAgentInbound(t *testing.T, name, tag, email string) (*model.Node, *model.Inbound) {
	t.Helper()
	node, _, err := (&NodeService{}).CreateAgentNode(name, "", "")
	if err != nil {
		t.Fatalf("create agent node %s: %v", name, err)
	}
	nodeID := node.Id
	inbound := &model.Inbound{
		UserId:   1,
		NodeID:   &nodeID,
		Tag:      tag,
		Enable:   true,
		Port:     20011,
		Protocol: model.VLESS,
		Settings: `{"clients":[{"email":"` + email + `","id":"e9d43c8d-2e0a-4d31-9b65-4f2a1c7d8e21","enable":true}],"decryption":"none"}`,
	}
	if err := database.GetDB().Create(inbound).Error; err != nil {
		t.Fatalf("create inbound %s: %v", tag, err)
	}
	clients, err := (&InboundService{}).GetClients(inbound)
	if err != nil {
		t.Fatalf("parse clients: %v", err)
	}
	if err := (&ClientService{}).SyncInbound(database.GetDB(), inbound.Id, clients); err != nil {
		t.Fatalf("sync clients: %v", err)
	}
	for i := range clients {
		if err := (&InboundService{}).AddClientStat(database.GetDB(), inbound.Id, &clients[i]); err != nil {
			t.Fatalf("add client stat: %v", err)
		}
	}
	return node, inbound
}

func TestAgentSyncRejectsForeignClientSamples(t *testing.T) {
	initAgentTestDB(t)
	node, token, _ := createAgentNodeWithInbound(t)
	createSecondAgentInbound(t, "edge-2", "edge-other", "foreign@example.com")
	enrolled := enrollAgent(t, node, token)
	first, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("first sync: %v", err)
	}

	sample := &AgentSample{
		Id: 1,
		ClientTraffics: []AgentClientTraffic{
			{Email: "foreign@example.com", Up: 5000000, Down: 7000000},
			{Email: "edge-user@example.com", Up: 100, Down: 50},
			{Email: "edge-user@example.com", Up: -100, Down: 200},
		},
		OnlineEmails: []string{"foreign@example.com", "edge-user@example.com"},
	}
	if _, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision, Sample: sample,
	}, enrolled.Secret); err != nil {
		t.Fatalf("second sync: %v", err)
	}

	var foreign xray.ClientTraffic
	if err := database.GetDB().Where("email = ?", "foreign@example.com").First(&foreign).Error; err != nil {
		t.Fatalf("load foreign client traffic: %v", err)
	}
	if foreign.Up != 0 || foreign.Down != 0 || foreign.LastOnline != 0 {
		t.Fatalf("foreign client was written: up=%d down=%d lastOnline=%d", foreign.Up, foreign.Down, foreign.LastOnline)
	}
	var own xray.ClientTraffic
	if err := database.GetDB().Where("email = ?", "edge-user@example.com").First(&own).Error; err != nil {
		t.Fatalf("load own client traffic: %v", err)
	}
	if own.Up != 100 || own.Down != 50 {
		t.Fatalf("own client traffic = up %d down %d, want 100/50 without the negative delta", own.Up, own.Down)
	}
}

func TestAgentSyncDisabledAppliesNoSample(t *testing.T) {
	initAgentTestDB(t)
	node, token, inbound := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)
	if _, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret); err != nil {
		t.Fatalf("first sync: %v", err)
	}
	if err := (&NodeService{}).SetEnable(node.Id, false); err != nil {
		t.Fatalf("disable node: %v", err)
	}

	sample := &AgentSample{Id: 1, InboundTraffics: []AgentTrafficEntry{{Tag: "edge-vless", Up: 900, Down: 100}}}
	disabled, err := (&AgentService{}).Sync(&AgentSyncRequest{
		NodeId: node.Id, Guid: enrolled.Guid, Sample: sample,
	}, enrolled.Secret)
	if err != nil {
		t.Fatalf("sync disabled node: %v", err)
	}
	if disabled.Enabled || disabled.AckedSampleId != 0 {
		t.Fatalf("disabled sync = enabled:%v acked:%d, want false/0", disabled.Enabled, disabled.AckedSampleId)
	}
	var refreshed model.Inbound
	if err := database.GetDB().First(&refreshed, inbound.Id).Error; err != nil {
		t.Fatalf("reload inbound: %v", err)
	}
	if refreshed.Up != 0 || refreshed.Down != 0 {
		t.Fatalf("disabled node wrote traffic: up=%d down=%d", refreshed.Up, refreshed.Down)
	}
	var n model.Node
	if err := database.GetDB().First(&n, node.Id).Error; err != nil {
		t.Fatalf("reload node: %v", err)
	}
	if n.Status != "offline" {
		t.Fatalf("disabled node status = %q, want offline", n.Status)
	}
}

func TestUpdateAgentMetaSavesEditableAddress(t *testing.T) {
	initAgentTestDB(t)
	node, _, _ := createAgentNodeWithInbound(t)
	if err := (&NodeService{}).UpdateAgentMeta(node.Id, "edge-1", "", "", nil, "107.151.233.95"); err != nil {
		t.Fatalf("update meta: %v", err)
	}
	stored, err := (&NodeService{}).GetById(node.Id)
	if err != nil {
		t.Fatalf("load node: %v", err)
	}
	if stored.Address != "107.151.233.95" {
		t.Fatalf("address = %q, want the edited address", stored.Address)
	}
	if err := (&NodeService{}).UpdateAgentMeta(node.Id, "edge-1", "", "", nil, "  "); err != nil {
		t.Fatalf("clear address: %v", err)
	}
	stored, err = (&NodeService{}).GetById(node.Id)
	if err != nil {
		t.Fatalf("load node: %v", err)
	}
	if stored.Address != "" {
		t.Fatalf("address = %q, want cleared", stored.Address)
	}
}

func TestUpdateAgentMetaWithoutEnableKeepsNodeDisabled(t *testing.T) {
	initAgentTestDB(t)
	node, _, _ := createAgentNodeWithInbound(t)
	if err := (&NodeService{}).SetEnable(node.Id, false); err != nil {
		t.Fatalf("disable node: %v", err)
	}
	if err := (&NodeService{}).UpdateAgentMeta(node.Id, "renamed-edge", "note", "", nil, ""); err != nil {
		t.Fatalf("update meta: %v", err)
	}
	var n model.Node
	if err := database.GetDB().First(&n, node.Id).Error; err != nil {
		t.Fatalf("reload node: %v", err)
	}
	if n.Enable {
		t.Fatal("editing a disabled agent node re-enabled it")
	}
	if n.Name != "renamed-edge" || n.Remark != "note" {
		t.Fatalf("meta not updated: name=%q remark=%q", n.Name, n.Remark)
	}

	enable := true
	if err := (&NodeService{}).UpdateAgentMeta(node.Id, "renamed-edge", "note", "", &enable, ""); err != nil {
		t.Fatalf("update meta with enable: %v", err)
	}
	if err := database.GetDB().First(&n, node.Id).Error; err != nil {
		t.Fatalf("reload node: %v", err)
	}
	if !n.Enable {
		t.Fatal("explicit enable=true was ignored")
	}
}

func TestAgentSyncConcurrentSameSampleBillsOnce(t *testing.T) {
	initAgentTestDB(t)
	node, token, inbound := createAgentNodeWithInbound(t)
	enrolled := enrollAgent(t, node, token)
	first, err := (&AgentService{}).Sync(&AgentSyncRequest{NodeId: node.Id, Guid: enrolled.Guid}, enrolled.Secret)
	if err != nil {
		t.Fatalf("first sync: %v", err)
	}

	sample := &AgentSample{
		Id:              2,
		InboundTraffics: []AgentTrafficEntry{{Tag: "edge-vless", Up: 100, Down: 50}},
		ClientTraffics:  []AgentClientTraffic{{Email: "edge-user@example.com", Up: 100, Down: 50}},
	}
	var wg sync.WaitGroup
	errs := make(chan error, 4)
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := (&AgentService{}).Sync(&AgentSyncRequest{
				NodeId: node.Id, Guid: enrolled.Guid, AppliedRevision: first.Revision, Sample: sample,
			}, enrolled.Secret)
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent sync: %v", err)
		}
	}

	var refreshed model.Inbound
	if err := database.GetDB().First(&refreshed, inbound.Id).Error; err != nil {
		t.Fatalf("reload inbound: %v", err)
	}
	if refreshed.Up != 100 || refreshed.Down != 50 {
		t.Fatalf("inbound traffic = up %d down %d, want one sample of 100/50", refreshed.Up, refreshed.Down)
	}
	var client xray.ClientTraffic
	if err := database.GetDB().Where("email = ?", "edge-user@example.com").First(&client).Error; err != nil {
		t.Fatalf("load client traffic: %v", err)
	}
	if client.Up != 100 || client.Down != 50 {
		t.Fatalf("client traffic = up %d down %d, want one sample of 100/50", client.Up, client.Down)
	}
	var n model.Node
	if err := database.GetDB().First(&n, node.Id).Error; err != nil {
		t.Fatalf("reload node: %v", err)
	}
	if n.AgentSampleSeq != 2 {
		t.Fatalf("sample seq = %d, want 2", n.AgentSampleSeq)
	}
}
