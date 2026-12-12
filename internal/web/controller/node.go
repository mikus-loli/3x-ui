package controller

import (
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"

	"github.com/mhsanaei/3x-ui/v3/internal/web/middleware"
	"github.com/mhsanaei/3x-ui/v3/internal/web/service"

	"github.com/gin-gonic/gin"
)

// NodeController exposes the agent-node API. Panel-to-panel node management is
// intentionally absent: this panel only aggregates push-only x-ui-agent nodes.
type NodeController struct {
	nodeService service.NodeService
	localStatus func() *service.Status
}

func NewNodeController(g *gin.RouterGroup) *NodeController {
	a := &NodeController{}
	a.initRouter(g)
	return a
}

func (a *NodeController) initRouter(g *gin.RouterGroup) {
	g.GET("/list", a.list)
	g.GET("/overview", a.overview)
	g.GET("/get/:id", a.get)

	g.POST("/groups", a.setGroups)
	g.POST("/del/:id", a.del)
	g.POST("/setEnable/:id", a.setEnable)
	g.POST("/:id/move", a.move)

	g.POST("/restartXray/:id", a.restartXray)
	g.GET("/history/:id/:metric/:bucket", a.history)

	g.POST("/agent", a.addAgent)
	g.POST("/agent/token/:id", a.issueAgentToken)
	g.POST("/agent/update/:id", a.updateAgent)
}

func (a *NodeController) addAgent(c *gin.Context) {
	body := struct {
		Name      string `json:"name" form:"name"`
		Remark    string `json:"remark" form:"remark"`
		GroupName string `json:"groupName" form:"groupName"`
	}{}
	if err := c.ShouldBind(&body); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.add"), err)
		return
	}
	node, token, err := a.nodeService.CreateAgentNode(body.Name, body.Remark, body.GroupName)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.add"), err)
		return
	}
	view, err := a.nodeService.GetViewById(node.Id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.add"), err)
		return
	}
	jsonObj(c, gin.H{
		"node":      view,
		"token":     token,
		"expiresAt": node.AgentEnrollExpiresAt,
	}, nil)
}

func (a *NodeController) issueAgentToken(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), fmt.Errorf("invalid node ID"))
		return
	}
	token, expiresAt, err := a.nodeService.IssueAgentEnrollToken(id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	jsonObj(c, gin.H{"token": token, "expiresAt": expiresAt}, nil)
}

func (a *NodeController) updateAgent(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), fmt.Errorf("invalid node ID"))
		return
	}
	body := struct {
		Name      string `json:"name" form:"name"`
		Remark    string `json:"remark" form:"remark"`
		GroupName string `json:"groupName" form:"groupName"`
		Address   string `json:"address" form:"address"`
		Enable    *bool  `json:"enable" form:"enable"`
	}{}
	if err := c.ShouldBind(&body); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	if err := a.nodeService.UpdateAgentMeta(id, body.Name, body.Remark, body.GroupName, body.Enable, body.Address); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), nil)
}

func (a *NodeController) list(c *gin.Context) {
	nodes, err := a.nodeService.GetNodeTreeView()
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.list"), err)
		return
	}
	jsonObj(c, nodes, nil)
}

func (a *NodeController) get(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "get"), err)
		return
	}
	n, err := a.nodeService.GetViewById(id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.obtain"), err)
		return
	}
	jsonObj(c, n, nil)
}

func (a *NodeController) overview(c *gin.Context) {
	var local *service.Status
	if a.localStatus != nil {
		local = a.localStatus()
	}
	view, err := a.nodeService.GetNodeOverview(local)
	jsonMsgObj(c, I18nWeb(c, "pages.nodes.toasts.list"), view, err)
}

func (a *NodeController) del(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "get"), err)
		return
	}
	if err := a.nodeService.Delete(id); err != nil {
		var blocked *service.NodeInboundsAttachedError
		if errors.As(err, &blocked) {
			pureJsonMsg(c, http.StatusOK, false, I18nWeb(c, "pages.nodes.deleteBlocked", "count=="+strconv.Itoa(blocked.Attached)))
			return
		}
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.delete"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.delete"), nil)
}

func (a *NodeController) setEnable(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "get"), err)
		return
	}
	body := struct {
		Enable bool `json:"enable" form:"enable"`
	}{}
	if err := c.ShouldBind(&body); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	if err := a.nodeService.SetEnable(id, body.Enable); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), nil)
}

func (a *NodeController) setGroups(c *gin.Context) {
	req, ok := middleware.BindAndValidate[service.NodeGroupAssignment](c)
	if !ok {
		return
	}
	if err := a.nodeService.SetNodeGroups(req); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.groups"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.groups"), nil)
}

// move reorders one node by swapping it with its neighbor; moving the first
// node up or the last node down is a no-op success.
func (a *NodeController) move(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), fmt.Errorf("invalid node ID"))
		return
	}
	var req struct {
		Direction string `json:"direction" form:"direction"`
	}
	if err := c.ShouldBind(&req); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	if err := a.nodeService.MoveNode(id, req.Direction); err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.update"), nil)
}

func (a *NodeController) restartXray(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		jsonMsg(c, I18nWeb(c, "pages.nodes.restartXray"), fmt.Errorf("invalid node ID"))
		return
	}
	err = a.nodeService.RestartXray(c.Request.Context(), id)
	if err != nil {
		jsonMsg(c, I18nWeb(c, "pages.nodes.restartXray"), err)
		return
	}
	jsonMsg(c, I18nWeb(c, "pages.nodes.toasts.xrayRestarted"), nil)
}

func (a *NodeController) history(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		jsonMsg(c, I18nWeb(c, "get"), err)
		return
	}
	metric := c.Param("metric")
	if !slices.Contains(service.NodeMetricKeys, metric) {
		jsonMsg(c, "invalid metric", fmt.Errorf("unknown metric"))
		return
	}
	bucket, err := strconv.Atoi(c.Param("bucket"))
	if err != nil || bucket <= 0 || !service.IsAllowedHistoryBucket(bucket) {
		jsonMsg(c, "invalid bucket", fmt.Errorf("unsupported bucket"))
		return
	}
	jsonObj(c, a.nodeService.AggregateNodeMetric(id, metric, bucket, 60), nil)
}
