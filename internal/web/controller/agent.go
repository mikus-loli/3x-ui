package controller

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/mhsanaei/3x-ui/v3/internal/logger"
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
	nodeID, err := strconv.Atoi(strings.TrimSpace(c.GetHeader("X-Agent-Node")))
	var body io.Reader = c.Request.Body
	if err != nil || nodeID <= 0 {
		// Agents older than the header still authenticate from the body's
		// leading nodeId; only a bounded prefix is read before that check.
		nodeID, body = sniffAgentNodeID(c.Request.Body)
		if nodeID <= 0 {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "agent authentication failed"})
			return
		}
	}
	// Authenticate before decoding the rest of the body: an anonymous caller
	// must not be able to make the panel allocate an 8 MiB sample.
	if err := a.agentService.Authenticate(nodeID, secret); err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "agent authentication failed"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, io.NopCloser(body), agentBodyLimit)
	var req service.AgentSyncRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	if req.NodeId != nodeID {
		c.JSON(http.StatusBadRequest, gin.H{"error": "node id mismatch"})
		return
	}
	resp, err := a.agentService.Sync(&req, secret)
	if err != nil {
		if errors.Is(err, service.ErrAgentAuthentication) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "agent authentication failed"})
			return
		}
		logger.Warning("agent sync failed:", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "agent sync failed"})
		return
	}
	c.JSON(http.StatusOK, resp)
}

const agentNodeIDPeekLimit = 4 << 10

// sniffAgentNodeID reads at most one small prefix to find the nodeId, and
// returns a reader that still replays the prefix for the JSON decoder.
func sniffAgentNodeID(r io.Reader) (int, io.Reader) {
	prefix := make([]byte, agentNodeIDPeekLimit)
	n, _ := io.ReadFull(r, prefix)
	prefix = prefix[:n]
	rest := io.MultiReader(bytes.NewReader(prefix), r)
	i := bytes.Index(prefix, []byte(`"nodeId"`))
	if i < 0 {
		return 0, rest
	}
	digits := bytes.TrimLeft(prefix[i+len(`"nodeId"`):], " \t\r\n:")
	end := 0
	for end < len(digits) && digits[end] >= '0' && digits[end] <= '9' {
		end++
	}
	if end == 0 {
		return 0, rest
	}
	id, err := strconv.Atoi(string(digits[:end]))
	if err != nil || id <= 0 {
		return 0, rest
	}
	return id, rest
}

func bearerSecret(header string) string {
	const prefix = "Bearer "
	if len(header) <= len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return ""
	}
	return strings.TrimSpace(header[len(prefix):])
}
