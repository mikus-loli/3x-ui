package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func TestProbeHistoryStoreKeepsNewestRecords(t *testing.T) {
	store := newProbeHistoryStore(3)
	start := time.Now().Add(-time.Hour)
	for i := 1; i <= 5; i++ {
		store.append(7, NodeProbeRecord{Time: start.Add(time.Duration(i) * time.Second).Unix(), Ms: i, Ok: true})
	}

	got := store.list(7, start)
	if len(got) != 3 || got[0].Ms != 3 || got[2].Ms != 5 {
		t.Fatalf("ring must keep the newest 3 records, got %+v", got)
	}
	if filtered := store.list(7, start.Add(4*time.Second)); len(filtered) != 2 || filtered[0].Ms != 4 {
		t.Fatalf("history window must drop older records, got %+v", filtered)
	}
	store.drop(7)
	if kept := store.list(7, start); len(kept) != 0 {
		t.Fatalf("drop must clear the node's records, got %+v", kept)
	}
}

func TestProbeRecordsBothOutcomesAndSkipsPresence(t *testing.T) {
	const id = 90210
	nodeProbeHistory.drop(id)
	t.Cleanup(func() { nodeProbeHistory.drop(id) })

	okServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success":true,"obj":{"cpu":5,"mem":{"current":1,"total":2},"panelGuid":"g"}}`))
	}))
	defer okServer.Close()

	svc := &NodeService{}
	node := nodeForProbeTest(t, okServer.URL, id)
	if _, err := svc.probe(context.Background(), node, "", false); err != nil {
		t.Fatalf("probe: %v", err)
	}
	if _, err := svc.probe(context.Background(), node, "", true); err != nil {
		t.Fatalf("presence probe: %v", err)
	}
	records := svc.ProbeHistory(id, 24)
	if len(records) != 1 || !records[0].Ok {
		t.Fatalf("presence polling must not add a second record, got %+v", records)
	}

	failServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer failServer.Close()
	failingNode := nodeForProbeTest(t, failServer.URL, id)
	if _, err := svc.probe(context.Background(), failingNode, "", false); err == nil {
		t.Fatal("probe of a 500 response must fail")
	}
	records = svc.ProbeHistory(id, 24)
	if len(records) != 2 || records[1].Ok || records[1].Error == "" {
		t.Fatalf("failed probe must be recorded with its error, got %+v", records)
	}
}

func nodeForProbeTest(t *testing.T, rawURL string, id int) *model.Node {
	t.Helper()
	u, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse url: %v", err)
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil {
		t.Fatalf("parse port: %v", err)
	}
	return &model.Node{
		Id:                  id,
		Scheme:              "http",
		Address:             u.Hostname(),
		Port:                port,
		BasePath:            "/",
		AllowPrivateAddress: true,
	}
}
