package job

import (
	"context"
	"sync"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/eventbus"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

const agentHeartbeatTimeoutSecs = 45

// NodeHeartbeatJob expires agent nodes that stopped reporting. Agents push their
// own heartbeat, so the panel never probes a node.
type NodeHeartbeatJob struct {
	nodeService service.NodeService
	dispatch    sync.Mutex
	closed      bool
}

func NewNodeHeartbeatJob() *NodeHeartbeatJob {
	return &NodeHeartbeatJob{}
}

// Close prevents a tick from starting after the panel stops its database writers.
func (j *NodeHeartbeatJob) Close() {
	j.dispatch.Lock()
	j.closed = true
	j.dispatch.Unlock()
}

func (j *NodeHeartbeatJob) Run() {
	j.dispatch.Lock()
	defer j.dispatch.Unlock()
	if j.closed {
		return
	}
	end, ok := service.BeginDatabaseWork()
	if !ok {
		return
	}
	defer end()
	nodes, err := j.nodeService.ListOperational()
	if err != nil {
		logger.Warning("node heartbeat: load nodes failed:", err)
		return
	}
	j.expireAgentHeartbeats(nodes)
}

func (j *NodeHeartbeatJob) expireAgentHeartbeats(nodes []*model.Node) {
	now := time.Now().Unix()
	for _, n := range nodes {
		if n == nil || !n.Enable || !n.IsAgent() || n.Status != "online" {
			continue
		}
		if now-n.LastHeartbeat <= agentHeartbeatTimeoutSecs {
			continue
		}
		patch := service.HeartbeatPatch{
			Status:        "offline",
			LastHeartbeat: n.LastHeartbeat,
			LastError:     "agent heartbeat timed out",
		}
		if err := j.nodeService.UpdateHeartbeat(n.Id, patch); err != nil {
			logger.Warning("node heartbeat: mark agent offline failed:", err)
			continue
		}
		service.ClearAgentOnlineCache(n.Id)
		changed, err := j.nodeService.SetDownNotified(context.Background(), n, true)
		if err != nil {
			logger.Warning("node heartbeat: record down notification failed:", err)
			continue
		}
		if changed && EventBus != nil {
			EventBus.Publish(eventbus.Event{
				Type:   eventbus.EventNodeDown,
				Source: n.Name,
				Data: &eventbus.NodeHealthData{
					NodeId:    n.Id,
					XrayState: "offline",
					XrayError: patch.LastError,
				},
			})
		}
	}
}
