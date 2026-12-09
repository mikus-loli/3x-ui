package service

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func seedNodes(t *testing.T, count int) {
	t.Helper()
	db := database.GetDB()
	for i := 1; i <= count; i++ {
		n := &model.Node{Name: fmt.Sprintf("node-%d", i), Address: "10.0.0.1", Port: 2000 + i, ApiToken: "token"}
		if err := db.Create(n).Error; err != nil {
			t.Fatalf("seed node %d: %v", i, err)
		}
	}
}

func assertNodeOrder(t *testing.T, want ...int) {
	t.Helper()
	nodes, err := (&NodeService{}).ListOperational()
	if err != nil {
		t.Fatalf("ListOperational: %v", err)
	}
	got := make([]int, len(nodes))
	for i, n := range nodes {
		got[i] = n.Id
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("node order = %v, want %v", got, want)
	}
}

func assertNodeSortIndexes(t *testing.T, want map[int]int) {
	t.Helper()
	var nodes []model.Node
	if err := database.GetDB().Find(&nodes).Error; err != nil {
		t.Fatalf("load nodes: %v", err)
	}
	for _, n := range nodes {
		if want[n.Id] != n.SortIndex {
			t.Fatalf("node %d sort_index = %d, want %d", n.Id, n.SortIndex, want[n.Id])
		}
	}
}

func TestMoveNodeRewritesLegacyZeroIndexesDensely(t *testing.T) {
	setupConflictDB(t)
	seedNodes(t, 3)
	svc := NodeService{}

	assertNodeOrder(t, 1, 2, 3)
	if err := svc.MoveNode(3, nodeMoveUp); err != nil {
		t.Fatalf("move node 3 up: %v", err)
	}
	assertNodeOrder(t, 1, 3, 2)
	assertNodeSortIndexes(t, map[int]int{1: 0, 2: 2, 3: 1})

	if err := svc.MoveNode(1, nodeMoveUp); err != nil {
		t.Fatalf("move first node up: %v", err)
	}
	if err := svc.MoveNode(2, nodeMoveDown); err != nil {
		t.Fatalf("move last node down: %v", err)
	}
	assertNodeOrder(t, 1, 3, 2)

	if err := svc.MoveNode(3, nodeMoveUp); err != nil {
		t.Fatalf("move node 3 to first: %v", err)
	}
	assertNodeOrder(t, 3, 1, 2)
	assertNodeSortIndexes(t, map[int]int{1: 1, 2: 2, 3: 0})

	if err := svc.MoveNode(2, "sideways"); err == nil || strings.TrimSpace(err.Error()) != "direction must be up or down" {
		t.Fatalf("invalid direction error = %v", err)
	}
	if err := svc.MoveNode(99, nodeMoveUp); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("missing node error = %v, want ErrRecordNotFound", err)
	}
}

func TestCreateNodeAppendsAfterMovedOrder(t *testing.T) {
	setupConflictDB(t)
	seedNodes(t, 3)
	svc := NodeService{}
	if err := svc.MoveNode(3, nodeMoveUp); err != nil {
		t.Fatalf("move node 3 up: %v", err)
	}

	created := &model.Node{Name: "node-4", Address: "10.0.0.2", Port: 2099, ApiToken: "token"}
	if err := svc.Create(created); err != nil {
		t.Fatalf("create node: %v", err)
	}
	if created.SortIndex != 3 {
		t.Fatalf("created sort_index = %d, want 3", created.SortIndex)
	}
	assertNodeOrder(t, 1, 3, 2, created.Id)
}
