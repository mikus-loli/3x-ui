package job

import (
	"context"
	"sync"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
	"github.com/mhsanaei/3x-ui/v3/internal/util/common"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
	"github.com/mhsanaei/3x-ui/v3/internal/web/websocket"
)

// NodeTrafficSyncJob keeps agent-owned online state and the shared client
// depletion checks running without the panel-side node polling it used to do.
type NodeTrafficSyncJob struct {
	nodeService    service.NodeService
	inboundService service.InboundService
	xrayService    service.XrayService

	ctx    context.Context
	cancel context.CancelFunc

	dispatch sync.Mutex
	closed   bool
	workers  sync.WaitGroup

	maintaining bool
	publishing  bool
}

func NewNodeTrafficSyncJob() *NodeTrafficSyncJob {
	ctx, cancel := context.WithCancel(context.Background())
	return &NodeTrafficSyncJob{ctx: ctx, cancel: cancel}
}

// Close stops workers and waits for in-flight writes before the database closes.
func (j *NodeTrafficSyncJob) Close() {
	j.dispatch.Lock()
	if !j.closed {
		j.closed = true
		if j.cancel != nil {
			j.cancel()
		}
	}
	j.dispatch.Unlock()
	j.workers.Wait()
}

func (j *NodeTrafficSyncJob) Run() {
	if !j.dispatch.TryLock() {
		return
	}
	defer j.dispatch.Unlock()
	if j.closed {
		return
	}
	end, allowed := service.BeginDatabaseWork()
	if !allowed {
		return
	}
	defer end()

	nodes, err := j.nodeService.ListOperational()
	if err != nil {
		logger.Warning("node traffic sync: load nodes failed:", err)
		return
	}
	j.inboundService.RetainSyncedNodeOnlineClients(nodes)

	j.startPeriodicWorker("traffic-maintenance", &j.maintaining, func() {
		j.maintainTraffic(nodes)
	})
	if websocket.HasClients() && !j.inboundService.HasFreshXrayOnlineSample() {
		j.startPeriodicWorker("local-online-publish", &j.publishing, j.publishLocalOnline)
	}
}

func (j *NodeTrafficSyncJob) startWorker(name string, work func()) {
	j.workers.Add(1)
	common.GoRecover(name, func() {
		defer j.workers.Done()
		if j.ctx == nil || j.ctx.Err() != nil {
			return
		}
		work()
	})
}

func (j *NodeTrafficSyncJob) startPeriodicWorker(name string, busy *bool, work func()) {
	if *busy {
		return
	}
	*busy = true
	j.startWorker(name, func() {
		defer func() {
			j.dispatch.Lock()
			*busy = false
			j.dispatch.Unlock()
		}()
		if end, allowed := service.BeginDatabaseWork(); allowed {
			defer end()
			work()
		}
	})
}

func (j *NodeTrafficSyncJob) maintainTraffic(nodes []*model.Node) {
	if len(nodes) == 0 {
		return
	}
	_, clientsDisabled, err := j.inboundService.AddTraffic(nil, nil)
	if err != nil {
		logger.Warning("node traffic sync: depletion check failed:", err)
	}
	if clientsDisabled {
		j.xrayService.ApplyPendingDepletionRestart()
		websocket.BroadcastInvalidate(websocket.MessageTypeInbounds)
		websocket.BroadcastInvalidate(websocket.MessageTypeClients)
	}
}

// publishLocalOnline keeps dashboard presence ageing out when the local xray is
// not polled; the local traffic job owns this payload whenever it is running.
func (j *NodeTrafficSyncJob) publishLocalOnline() {
	j.inboundService.RefreshLocalOnlineClients(nil, nil)
	if !websocket.HasClients() {
		return
	}
	lastOnline := map[string]int64{}
	if stats, err := j.inboundService.GetAllClientTraffics(); err == nil {
		for _, ct := range stats {
			if ct != nil {
				lastOnline[ct.Email] = ct.LastOnline
			}
		}
	} else {
		logger.Warning("node traffic sync: get client traffics for websocket failed:", err)
	}
	online := j.inboundService.GetOnlineClients()
	if online == nil {
		online = []string{}
	}
	websocket.BroadcastTraffic(map[string]any{
		"onlineClients":  online,
		"onlineByGuid":   j.inboundService.GetOnlineClientsByGuid(),
		"activeInbounds": j.inboundService.GetActiveInboundsByGuid(),
		"lastOnlineMap":  lastOnline,
	})
}
