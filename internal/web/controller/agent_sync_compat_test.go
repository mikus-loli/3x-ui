package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

// newAgentSyncEngine seeds an enrolled agent node and returns the router plus
// the secret the agent would carry.
func newAgentSyncEngine(t *testing.T) (*gin.Engine, *model.Node, string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dbDir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dbDir)
	dbtest.InitDB(t, filepath.Join(dbDir, "x-ui.db"))

	node, token, err := (&service.NodeService{}).CreateAgentNode("legacy-edge", "", "")
	if err != nil {
		t.Fatalf("create agent node: %v", err)
	}
	enrolled, err := (&service.AgentService{}).Enroll(&service.AgentEnrollRequest{
		Token: token, Hostname: "legacy-host", Version: "v1", OS: "linux", Arch: "amd64", GUID: "guid-legacy",
	}, "203.0.113.9")
	if err != nil {
		t.Fatalf("enroll: %v", err)
	}

	engine := gin.New()
	NewAgentController(engine.Group("/agent"))
	return engine, node, enrolled.Secret
}

func postSync(t *testing.T, engine *gin.Engine, secret string, headerNodeID string, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal sync body: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/agent/sync", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if secret != "" {
		req.Header.Set("Authorization", "Bearer "+secret)
	}
	if headerNodeID != "" {
		req.Header.Set("X-Agent-Node", headerNodeID)
	}
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, req)
	return recorder
}

// An agent built before the X-Agent-Node header existed must keep working: the
// controller may authenticate from the body's leading nodeId instead.
func TestAgentSyncAcceptsBodyNodeIdWithoutHeader(t *testing.T) {
	engine, node, secret := newAgentSyncEngine(t)
	recorder := postSync(t, engine, secret, "", service.AgentSyncRequest{
		NodeId: node.Id, Guid: node.Guid, Version: "legacy",
	})
	if recorder.Code != http.StatusOK {
		t.Fatalf("legacy sync status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
}

func TestAgentSyncStillRejectsWrongSecretWithoutHeader(t *testing.T) {
	engine, node, _ := newAgentSyncEngine(t)
	recorder := postSync(t, engine, "wrong-secret", "", service.AgentSyncRequest{
		NodeId: node.Id, Guid: node.Guid,
	})
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("wrong secret status = %d, want 401", recorder.Code)
	}
}

func TestAgentSyncRejectsHeaderBodyNodeMismatch(t *testing.T) {
	engine, node, _ := newAgentSyncEngine(t)
	other, otherToken, err := (&service.NodeService{}).CreateAgentNode("other-edge", "", "")
	if err != nil {
		t.Fatalf("create second agent node: %v", err)
	}
	enrolled, err := (&service.AgentService{}).Enroll(&service.AgentEnrollRequest{
		Token: otherToken, Hostname: "other-host", GUID: "guid-other",
	}, "203.0.113.10")
	if err != nil {
		t.Fatalf("enroll second agent: %v", err)
	}
	recorder := postSync(t, engine, enrolled.Secret, nodeIDString(other.Id), service.AgentSyncRequest{
		NodeId: node.Id, Guid: node.Guid,
	})
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("mismatch status = %d, want 400", recorder.Code)
	}
}

func TestAgentSyncAcceptsMatchingHeaderAndBody(t *testing.T) {
	engine, node, secret := newAgentSyncEngine(t)
	recorder := postSync(t, engine, secret, nodeIDString(node.Id), service.AgentSyncRequest{
		NodeId: node.Id, Guid: node.Guid,
	})
	if recorder.Code != http.StatusOK {
		t.Fatalf("header sync status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
}

func nodeIDString(id int) string {
	return strconv.Itoa(id)
}
