package model

// AgentCommand is a one-off instruction queued for an agent node's next sync
// (for example restart_xray). Delivered commands stay visible until the agent
// acknowledges them, so a lost response is retried by the next sync.
type AgentCommand struct {
	Id          int64  `json:"id" gorm:"primaryKey;autoIncrement"`
	NodeId      int    `json:"nodeId" gorm:"column:node_id;index:idx_agent_commands_node,priority:1"`
	Kind        string `json:"kind" gorm:"column:kind;not null"`
	Payload     string `json:"payload,omitempty" gorm:"column:payload"`
	CreatedAt   int64  `json:"createdAt" gorm:"autoCreateTime:milli"`
	DeliveredAt int64  `json:"deliveredAt,omitempty" gorm:"column:delivered_at;index:idx_agent_commands_node,priority:2"`
	AckedAt     int64  `json:"ackedAt,omitempty" gorm:"column:acked_at"`
}

func (AgentCommand) TableName() string {
	return "agent_commands"
}

const (
	AgentCommandRestartXray = "restart_xray"
)
