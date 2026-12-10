package service

import (
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func (s *NodeService) GetNodeTree() ([]*model.Node, error) {
	nodes, _, _, err := s.getNodeTreeWithCounts(false)
	return nodes, err
}

func (s *NodeService) getNodeTreeWithCounts(overview bool) ([]*model.Node, NodeFleetCounts, NodeFleetCounts, error) {
	nodes, err := s.ListOperational()
	if err != nil || len(nodes) == 0 {
		return nodes, NodeFleetCounts{}, NodeFleetCounts{}, err
	}
	selfGuid, _ := (&SettingService{}).GetPanelGuid()
	for _, n := range nodes {
		n.ParentGuid = selfGuid
	}
	master, fleet, err := s.countNodeFleet(nodes, selfGuid, overview)
	return nodes, master, fleet, err
}

func (s *NodeService) GetNodeTreeView() ([]*NodeView, error) {
	nodes, err := s.GetNodeTree()
	if err != nil {
		return nil, err
	}
	return nodeTreeViews(nodes), nil
}

func nodeTreeViews(nodes []*model.Node) []*NodeView {
	views := toNodeViews(nodes)
	now := time.Now()
	for _, view := range views {
		if view.LastHeartbeat > 0 {
			view.HeartbeatAgeMillis = new(max(0, now.Sub(time.Unix(view.LastHeartbeat, 0)).Milliseconds()))
		}
	}
	return views
}
