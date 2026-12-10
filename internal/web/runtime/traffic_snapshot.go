package runtime

import (
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
	"github.com/mhsanaei/3x-ui/v3/internal/web/entity"
)

// TrafficSnapshot is the traffic and presence view reported for one node poll.
type TrafficSnapshot struct {
	StructuralRevision string
	Inbounds           []*model.Inbound
	OnlineEmails       []string
	ManagedAliases     []string
	// OnlineTree is the GUID-keyed online subtree, preferred over OnlineEmails.
	OnlineTree map[string][]string
	// ActiveInboundTree is the GUID-keyed subtree of inbounds active in the grace window.
	ActiveInboundTree     map[string][]string
	LegacyInboundActivity bool
	LastOnlineMap         map[string]int64
	// HostGroups carries the node's per-inbound host overrides for adopted inbounds.
	HostGroups []*entity.HostGroup
}
