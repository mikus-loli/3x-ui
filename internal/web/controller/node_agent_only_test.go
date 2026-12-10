package controller

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/util/crypto"
	"github.com/mhsanaei/3x-ui/v3/internal/web/runtime"
	"github.com/mhsanaei/3x-ui/v3/internal/web/locale"
)

func initAgentNodeTestDB(t *testing.T) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	dbDir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dbDir)
	dbtest.InitDB(t, filepath.Join(dbDir, "x-ui.db"))
	if err := database.GetDB().Create(&model.Node{
		Name: "agent-a", Kind: model.NodeKindAgent, Enable: true,
		AgentSecretHash: "agent-secret-hash", Status: "online",
	}).Error; err != nil {
		t.Fatalf("seed agent node: %v", err)
	}
}

func TestAgentNodeListNeverLeaksSecret(t *testing.T) {
	initAgentNodeTestDB(t)
	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		c.Set("I18n", func(_ locale.I18nType, key string, _ ...string) string { return key })
		c.Next()
	})
	NewNodeController(engine.Group("/panel/api/nodes"))

	for _, path := range []string{"/panel/api/nodes/list", "/panel/api/nodes/get/1"} {
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s status=%d body=%s", path, w.Code, w.Body.String())
		}
		body := w.Body.String()
		if strings.Contains(body, "agent-secret-hash") || strings.Contains(body, "agentSecretHash") {
			t.Fatalf("%s leaked the agent secret: %s", path, body)
		}
	}
}

func TestAgentNodeRestartQueuesXrayCommand(t *testing.T) {
	engine, auth := newAPIAuthTestEngine(t)
	initAgentNodeTestDB(t)
	rtm := runtime.NewManager(runtime.LocalDeps{})
	runtime.SetManager(rtm)
	t.Cleanup(func() { runtime.SetManager(nil) })
	group := engine.Group("/panel/api/nodes", auth.checkAPIAuth, auth.enforceTokenScope)
	NewNodeController(group)

	const token = "agent-restart-token"
	if err := database.GetDB().Create(&model.ApiToken{
		Name: "restart", Token: crypto.HashTokenSHA256(token), Enabled: true, Scope: model.ApiScopeAdmin,
	}).Error; err != nil {
		t.Fatalf("seed token: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/panel/api/nodes/restartXray/1", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	engine.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("restart status=%d body=%s", w.Code, w.Body.String())
	}
	var count int64
	database.GetDB().Model(&model.AgentCommand{}).
		Where("node_id = ? AND kind = ?", 1, model.AgentCommandRestartXray).Count(&count)
	if count != 1 {
		t.Fatalf("queued restart commands = %d, want 1", count)
	}
}
