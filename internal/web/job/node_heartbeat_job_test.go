package job

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/eventbus"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

// An expired agent is published once: the stored flag makes later ticks silent.
func TestHeartbeatExpiresAgentOnceAndPublishesNodeDown(t *testing.T) {
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "x-ui.db"))
	prev := EventBus
	bus := eventbus.New(0)
	EventBus = bus
	t.Cleanup(func() { EventBus = prev })

	seen := make(chan eventbus.Event, 8)
	bus.Subscribe("heartbeat-test", func(e eventbus.Event) { seen <- e })

	node := &model.Node{
		Name: "agent-1", Kind: model.NodeKindAgent, Enable: true, Status: "online",
		Scheme: "https", Address: "10.0.0.2", Port: 2053, ApiToken: "tok",
		LastHeartbeat: time.Now().Add(-time.Minute).Unix(),
	}
	if err := database.GetDB().Create(node).Error; err != nil {
		t.Fatal(err)
	}

	job := NewNodeHeartbeatJob()
	job.Run()
	job.Run()

	var stored model.Node
	if err := database.GetDB().First(&stored, node.Id).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != "offline" || !stored.DownNotified || stored.LastError != "agent heartbeat timed out" {
		t.Fatalf("stored node = status %q notified %v error %q", stored.Status, stored.DownNotified, stored.LastError)
	}

	var events []eventbus.Event
	deadline := time.After(2 * time.Second)
	for len(events) == 0 {
		select {
		case e := <-seen:
			events = append(events, e)
		case <-deadline:
			t.Fatal("no node.down event published")
		}
	}
	select {
	case e := <-seen:
		events = append(events, e)
	case <-time.After(100 * time.Millisecond):
	}
	if len(events) != 1 {
		t.Fatalf("published %d events, want exactly one: %+v", len(events), events)
	}
	got := events[0]
	if got.Type != eventbus.EventNodeDown || got.Source != "agent-1" {
		t.Fatalf("event = %+v", got)
	}
	data, ok := got.Data.(*eventbus.NodeHealthData)
	if !ok || data.NodeId != node.Id || data.XrayState != "offline" || data.XrayError != "agent heartbeat timed out" {
		t.Fatalf("event data = %+v", got.Data)
	}

	// Dedup: the flag already says notified, so forcing it again changes nothing.
	changed, err := (&service.NodeService{}).SetDownNotified(context.Background(), node, true)
	if err != nil || changed {
		t.Fatalf("second SetDownNotified = %v, %v; want false, nil", changed, err)
	}
}
