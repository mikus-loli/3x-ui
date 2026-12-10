package service

import (
	"sort"
	"sync"
	"time"
)

const nodeProbeHistoryCapacity = 2000

// NodeProbeRecord is one completed probe attempt. The history is process-local
// and intentionally not persisted, so a panel restart clears it.
type NodeProbeRecord struct {
	Time  int64  `json:"time" example:"1700000000"`
	Ms    int    `json:"ms" example:"42"`
	Ok    bool   `json:"ok" example:"true"`
	Error string `json:"error,omitempty" example:"dial tcp: connection refused"`
}

// probeHistoryStore keeps the newest nodeProbeHistoryCapacity records per node
// in a process-local ring; no table is created.
type probeHistoryStore struct {
	mu    sync.Mutex
	limit int
	byID  map[int][]NodeProbeRecord
}

func newProbeHistoryStore(limit int) *probeHistoryStore {
	return &probeHistoryStore{limit: limit, byID: make(map[int][]NodeProbeRecord)}
}

var nodeProbeHistory = newProbeHistoryStore(nodeProbeHistoryCapacity)

func (s *probeHistoryStore) append(id int, record NodeProbeRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	records := append(s.byID[id], record)
	if len(records) > s.limit {
		records = records[len(records)-s.limit:]
	}
	s.byID[id] = records
}

// list returns the retained records at or after since, oldest first.
func (s *probeHistoryStore) list(id int, since time.Time) []NodeProbeRecord {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]NodeProbeRecord, 0, len(s.byID[id]))
	cutoff := since.Unix()
	for _, record := range s.byID[id] {
		if record.Time >= cutoff {
			out = append(out, record)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Time < out[j].Time })
	return out
}

func (s *probeHistoryStore) drop(id int) {
	s.mu.Lock()
	delete(s.byID, id)
	s.mu.Unlock()
}

func recordNodeProbe(id int, patch HeartbeatPatch, probeErr error) {
	if id <= 0 {
		return
	}
	record := NodeProbeRecord{Time: time.Now().Unix(), Ms: patch.LatencyMs, Ok: probeErr == nil}
	if probeErr != nil {
		record.Error = FriendlyProbeError(patch.LastError)
		if record.Error == "" {
			record.Error = probeErr.Error()
		}
	}
	nodeProbeHistory.append(id, record)
}

// ProbeHistory returns the recent probe results still retained for one node.
func (s *NodeService) ProbeHistory(id int, hours int) []NodeProbeRecord {
	if hours <= 0 {
		hours = 24
	}
	if hours > 24*7 {
		hours = 24 * 7
	}
	return nodeProbeHistory.list(id, time.Now().Add(-time.Duration(hours)*time.Hour))
}
