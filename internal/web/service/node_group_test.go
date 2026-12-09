package service

import (
	"strings"
	"testing"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func seedGroupNodes(t *testing.T, count int) []int {
	t.Helper()
	db := database.GetDB()
	ids := make([]int, 0, count)
	for i := 1; i <= count; i++ {
		node := &model.Node{
			Name:     "group-node-" + string(rune('a'+i-1)),
			Address:  "10.0.0.1",
			Port:     2053 + i,
			ApiToken: "token",
		}
		if err := db.Create(node).Error; err != nil {
			t.Fatalf("seed node %d: %v", i, err)
		}
		ids = append(ids, node.Id)
	}
	return ids
}

func nodeViewsByName(t *testing.T) map[string]*NodeView {
	t.Helper()
	views, err := (&NodeService{}).GetNodeTreeView()
	if err != nil {
		t.Fatalf("GetNodeTreeView: %v", err)
	}
	byName := make(map[string]*NodeView, len(views))
	for _, view := range views {
		byName[view.Name] = view
	}
	return byName
}

func TestSetNodeGroupsAssignsAndClearsGroup(t *testing.T) {
	setupConflictDB(t)
	ids := seedGroupNodes(t, 3)
	svc := NodeService{}

	if err := svc.SetNodeGroups(&NodeGroupAssignment{Ids: ids[:2], Group: "  HK  "}); err != nil {
		t.Fatalf("SetNodeGroups: %v", err)
	}
	views := nodeViewsByName(t)
	if got := views["group-node-a"].GroupName; got != "HK" {
		t.Fatalf("node a groupName = %q, want HK", got)
	}
	if got := views["group-node-b"].GroupName; got != "HK" {
		t.Fatalf("node b groupName = %q, want HK", got)
	}
	if got := views["group-node-c"].GroupName; got != "" {
		t.Fatalf("node c groupName = %q, want empty", got)
	}
	var hk int
	for _, view := range views {
		if view.GroupName == "HK" {
			hk++
		}
	}
	if hk != 2 {
		t.Fatalf("nodes filtered by HK = %d, want 2", hk)
	}

	if err := svc.SetNodeGroups(&NodeGroupAssignment{Ids: ids[:1], Group: ""}); err != nil {
		t.Fatalf("clear group: %v", err)
	}
	views = nodeViewsByName(t)
	if got := views["group-node-a"].GroupName; got != "" {
		t.Fatalf("cleared node a groupName = %q, want empty", got)
	}
	if got := views["group-node-b"].GroupName; got != "HK" {
		t.Fatalf("node b groupName after clear = %q, want HK", got)
	}
}

func TestSetNodeGroupsRejectsUnknownNodeAndLongName(t *testing.T) {
	setupConflictDB(t)
	ids := seedGroupNodes(t, 1)
	svc := NodeService{}

	err := svc.SetNodeGroups(&NodeGroupAssignment{Ids: []int{ids[0], 9999}, Group: "HK"})
	if err == nil || !strings.Contains(err.Error(), "node not found") {
		t.Fatalf("unknown node error = %v, want node not found", err)
	}
	if got := nodeViewsByName(t)["group-node-a"].GroupName; got != "" {
		t.Fatalf("group changed on failed batch, got %q", got)
	}

	err = svc.SetNodeGroups(&NodeGroupAssignment{Ids: ids, Group: strings.Repeat("g", 65)})
	if err == nil || !strings.Contains(err.Error(), "at most 64") {
		t.Fatalf("long group error = %v, want length error", err)
	}
}
