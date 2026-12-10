package service

import "time"

// PublishAgentOnline feeds one agent sample into the same per-node online tree
// panel nodes use, so quotas, "online" counts and IP limits see it unchanged.
func (s *XrayService) PublishAgentOnline(nodeID int, guid string, emails, activeTags []string, observedAt time.Time) {
	process := currentXrayProcess()
	if process == nil || nodeID <= 0 || guid == "" {
		return
	}
	poll := process.BeginNodeOnlinePoll(nodeID)
	tree := map[string][]string{guid: emails}
	active := map[string][]string{guid: activeTags}
	poll.Publish(process, tree, active, guid, len(emails), observedAt, "")
}

func (s *XrayService) ClearAgentOnline(nodeID int) {
	ClearAgentOnlineCache(nodeID)
}

// ClearAgentOnlineCache drops one agent's online tree when its heartbeat expires.
func ClearAgentOnlineCache(nodeID int) {
	process := currentXrayProcess()
	if process == nil || nodeID <= 0 {
		return
	}
	process.ClearNodeOnlineClients(nodeID)
}
