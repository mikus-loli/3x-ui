package runtime

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

// Agent is the runtime for a push-only x-ui-agent node. Master-side edits do
// not travel over an API call: they only mark the node's config dirty, and the
// agent's next sync pulls the freshly rendered configuration.
type Agent struct {
	node *model.Node
}

func NewAgent(node *model.Node) *Agent {
	return &Agent{node: node}
}

func (a *Agent) Name() string { return "agent" }

func (a *Agent) markDirty() error {
	if a.node == nil || a.node.Id <= 0 {
		return errors.New("agent node is not persisted")
	}
	return MarkAgentConfigDirty(a.node.Id)
}

// MarkAgentConfigDirty bumps the generation counter the sync clears with a
// compare-and-swap, so a save racing a sync cannot lose its dirty flag.
func MarkAgentConfigDirty(nodeID int) error {
	if nodeID <= 0 {
		return errors.New("invalid node id")
	}
	now := time.Now().UnixMilli()
	return database.GetDB().Model(&model.Node{}).Where("id = ?", nodeID).
		Updates(map[string]any{
			"config_dirty":    true,
			"config_dirty_at": gorm.Expr(database.GreatestExpr("COALESCE(config_dirty_at, 0) + 1", "?"), now),
		}).Error
}

// QueueAgentRestart asks the next sync to restart the node's Xray. Repeated
// requests coalesce into one pending command.
func QueueAgentRestart(nodeID int) error {
	if nodeID <= 0 {
		return errors.New("invalid node id")
	}
	db := database.GetDB()
	var pending int64
	if err := db.Model(&model.AgentCommand{}).
		Where("node_id = ? AND kind = ? AND acked_at = 0", nodeID, model.AgentCommandRestartXray).
		Count(&pending).Error; err != nil {
		return err
	}
	if pending > 0 {
		return nil
	}
	return db.Create(&model.AgentCommand{
		NodeId:  nodeID,
		Kind:    model.AgentCommandRestartXray,
		Payload: "{}",
	}).Error
}

func (a *Agent) AddInbound(ctx context.Context, ib *model.Inbound) error { return a.markDirty() }

func (a *Agent) DelInbound(ctx context.Context, ib *model.Inbound) error { return a.markDirty() }

func (a *Agent) UpdateInbound(ctx context.Context, oldIb, newIb *model.Inbound) error {
	return a.markDirty()
}

func (a *Agent) AddUser(ctx context.Context, ib *model.Inbound, userMap map[string]any) error {
	return a.markDirty()
}

func (a *Agent) RemoveUser(ctx context.Context, ib *model.Inbound, email string) error {
	return a.markDirty()
}

func (a *Agent) UpdateUser(ctx context.Context, ib *model.Inbound, email string, payload model.Client) (ClientApplyResult, error) {
	return ClientApplyResult{}, a.markDirty()
}

func (a *Agent) DeleteUser(ctx context.Context, ib *model.Inbound, email string) (ClientApplyResult, error) {
	return ClientApplyResult{}, a.markDirty()
}

func (a *Agent) AddClient(ctx context.Context, ib *model.Inbound, client model.Client) (ClientApplyResult, error) {
	return ClientApplyResult{}, a.markDirty()
}

func (a *Agent) DeleteClient(ctx context.Context, email string) (ClientApplyResult, error) {
	return ClientApplyResult{}, a.markDirty()
}

func (a *Agent) RestartXray(ctx context.Context) error {
	if err := QueueAgentRestart(a.node.Id); err != nil {
		return err
	}
	return a.markDirty()
}

func (a *Agent) ResetClientTraffic(ctx context.Context, ib *model.Inbound, email string) error {
	return a.markDirty()
}

func (a *Agent) ResetInboundTraffic(ctx context.Context, ib *model.Inbound) error {
	return a.markDirty()
}

func (a *Agent) ResetAllTraffics(ctx context.Context) error { return a.markDirty() }
