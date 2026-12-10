package service

import (
	"math"
	"path/filepath"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/testpg"
	"github.com/mhsanaei/3x-ui/v3/internal/xray"
)

func TestNodeOverviewWithoutNodesSkipsFleetReads(t *testing.T) {
	setupConflictDB(t)
	db := database.GetDB()
	if err := db.Create(&model.ClientRecord{Email: "standalone@example.test"}).Error; err != nil {
		t.Fatal(err)
	}
	queries := recordExecutedSQL(t, db)
	view, err := (&NodeService{}).GetNodeOverview(&Status{T: time.Now(), CpuCores: 4, LogicalPro: 8})
	if err != nil {
		t.Fatal(err)
	}
	if len(*queries) != 1 {
		t.Fatalf("standalone overview should only read the nodes table, queried %v", *queries)
	}
	if view.Nodes == nil || len(view.Nodes) != 0 ||
		view.Master != (NodeMasterView{}) || view.Fleet != (NodeFleetCounts{}) {
		t.Fatalf("standalone overview should be empty: %+v", view)
	}
}

func TestNodeFleetQuotaClassificationAtInt64Limits(t *testing.T) {
	cleanup, err := testpg.IsolatePackage("node_fleet_quota")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cleanup)
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "fleet-quota.db"))
	db := database.GetDB()
	node := model.Node{Name: "remote", Address: "192.0.2.1", Port: 2053, Guid: "remote"}
	inbound := model.Inbound{Tag: "remote", Port: 443, NodeID: &node.Id, Settings: `{"clients":[]}`}
	client := model.ClientRecord{Email: "quota@test", Enable: true}
	for _, row := range []any{&node, &inbound, &client} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	membership := model.ClientInbound{ClientId: client.Id, InboundId: inbound.Id}
	if err := db.Create(&membership).Error; err != nil {
		t.Fatal(err)
	}
	traffic := xray.ClientTraffic{Email: client.Email, InboundId: inbound.Id}
	if err := db.Create(&traffic).Error; err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name            string
		up, down, total int64
		depleted        int
		disabled        bool
	}{
		{"above limit", math.MaxInt64, 1, math.MaxInt64, 1, false},
		{"above limit while disabled", math.MaxInt64, 1, math.MaxInt64, 1, true},
		{"at limit", 1, math.MaxInt64 - 1, math.MaxInt64, 1, false},
		{"below limit", math.MaxInt64 - 1, 0, math.MaxInt64, 0, false},
		{"below limit while disabled", math.MaxInt64 - 1, 0, math.MaxInt64, 0, true},
		{"negative upload below limit", -1, math.MaxInt64, math.MaxInt64, 0, false},
		{"negative upload at limit", -1, math.MaxInt64, math.MaxInt64 - 1, 1, false},
		{"negative download", math.MaxInt64, -1, math.MaxInt64, 0, false},
		{"negative underflow", math.MinInt64, -1, 1, 0, false},
		{"unlimited", math.MaxInt64, 1, 0, 0, false},
		{"negative quota", math.MaxInt64, math.MaxInt64, math.MinInt64, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := db.Model(&traffic).Updates(map[string]any{"up": tc.up, "down": tc.down, "total": tc.total}).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Model(&client).UpdateColumn("enable", !tc.disabled).Error; err != nil {
				t.Fatal(err)
			}
			overview, err := (&NodeService{}).GetNodeOverview(nil)
			if err != nil {
				t.Fatal(err)
			}
			disabledCount := 0
			if tc.disabled && tc.depleted == 0 {
				disabledCount = 1
			}
			want := NodeFleetCounts{
				InboundCount: 1, ClientCount: 1, ActiveCount: 1 - tc.depleted - disabledCount,
				DisabledCount: disabledCount, DepletedCount: tc.depleted,
			}
			if overview.Fleet.OnlineComplete == nil || *overview.Fleet.OnlineComplete {
				t.Fatal("fleet claims online coverage before any samples")
			}
			overview.Fleet.OnlineComplete = nil
			if overview.Fleet != want || len(overview.Nodes) != 1 {
				t.Fatalf("fleet counts = %+v, nodes = %d, want %+v and one node", overview.Fleet, len(overview.Nodes), want)
			}
			got := overview.Nodes[0]
			if got.ClientCount != want.ClientCount || got.ActiveCount != want.ActiveCount ||
				got.DisabledCount != want.DisabledCount || got.DepletedCount != want.DepletedCount {
				t.Fatalf("unexpected remote client counts: %+v", got)
			}
		})
	}
}
