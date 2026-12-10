package controller

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/web/service"
)

const agentBodyLimit = 8 << 20

// AgentController serves the push-only agent protocol. It deliberately lives
// outside /panel/api: agents carry no panel credentials and are not part of the
// panel API surface or its OpenAPI contract.
type AgentController struct {
	agentService service.AgentService
}

func NewAgentController(g *gin.RouterGroup) *AgentController {
	a := &AgentController{}
	a.initRouter(g)
	return a
}

func (a *AgentController) initRouter(g *gin.RouterGroup) {
	g.POST("/enroll", a.enroll)
	g.POST("/sync", a.sync)
}

func (a *AgentController) enroll(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	var req service.AgentEnrollRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	resp, err := a.agentService.Enroll(&req, getRemoteIp(c))
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, resp)
}

func (a *AgentController) sync(c *gin.Context) {
	secret := bearerSecret(c.GetHeader("Authorization"))
	if secret == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "agent authentication failed"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, agentBodyLimit)
	var req service.AgentSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	resp, err := a.agentService.Sync(&req, secret)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, resp)
}

func bearerSecret(header string) string {
	const prefix = "Bearer "
	if len(header) <= len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(header[len(prefix):])
}
