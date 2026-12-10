package runtime

import (
	"errors"
	"sync"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

type Manager struct {
	local Runtime

	mu            sync.RWMutex
	agents        map[int]*Agent
	overrides     map[int]Runtime // test-only: forces RuntimeFor to return a stub
	localOverride Runtime         // test-only: forces RuntimeFor(nil) to return a stub
}

func NewManager(localDeps LocalDeps) *Manager {
	return &Manager{
		local:  NewLocal(localDeps),
		agents: make(map[int]*Agent),
	}
}

// SetRuntimeOverride makes RuntimeFor(nodeID) return rt instead of building a
// real Agent. Test seam for exercising node-dispatch paths; pass nil rt to clear.
func (m *Manager) SetRuntimeOverride(nodeID int, rt Runtime) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if rt == nil {
		delete(m.overrides, nodeID)
		return
	}
	if m.overrides == nil {
		m.overrides = make(map[int]Runtime)
	}
	m.overrides[nodeID] = rt
}

// SetLocalRuntimeOverride makes RuntimeFor(nil) return rt instead of the real
// local runtime. Test seam for exercising the local dispatch path; pass nil rt to clear.
func (m *Manager) SetLocalRuntimeOverride(rt Runtime) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.localOverride = rt
}

func (m *Manager) RuntimeFor(nodeID *int) (Runtime, error) {
	if nodeID == nil {
		m.mu.RLock()
		if m.localOverride != nil {
			rt := m.localOverride
			m.mu.RUnlock()
			return rt, nil
		}
		m.mu.RUnlock()
		return m.local, nil
	}
	m.mu.RLock()
	if rt, ok := m.overrides[*nodeID]; ok {
		m.mu.RUnlock()
		return rt, nil
	}
	if rt, ok := m.agents[*nodeID]; ok {
		m.mu.RUnlock()
		return rt, nil
	}
	m.mu.RUnlock()

	m.mu.Lock()
	defer m.mu.Unlock()
	if rt, ok := m.overrides[*nodeID]; ok {
		return rt, nil
	}
	if rt, ok := m.agents[*nodeID]; ok {
		return rt, nil
	}
	n, err := loadNode(*nodeID)
	if err != nil {
		return nil, err
	}
	if !n.Enable {
		return nil, errors.New("node " + n.Name + " is disabled")
	}
	if !n.IsAgent() {
		return nil, errors.New("only agent nodes are supported")
	}
	rt := NewAgent(n)
	m.agents[*nodeID] = rt
	return rt, nil
}

func (m *Manager) Local() Runtime { return m.local }

// InvalidateNode forgets the cached agent runtime for a node.
func (m *Manager) InvalidateNode(nodeID int) {
	m.mu.Lock()
	delete(m.agents, nodeID)
	m.mu.Unlock()
}

func loadNode(id int) (*model.Node, error) {
	db := database.GetDB()
	n := &model.Node{}
	if err := db.Model(model.Node{}).Where("id = ?", id).First(n).Error; err != nil {
		return nil, err
	}
	return n, nil
}

var (
	managerMu sync.RWMutex
	manager   *Manager
)

func SetManager(m *Manager) {
	managerMu.Lock()
	defer managerMu.Unlock()
	manager = m
}

func GetManager() *Manager {
	managerMu.RLock()
	defer managerMu.RUnlock()
	return manager
}
