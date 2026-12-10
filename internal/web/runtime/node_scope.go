package runtime

import (
	"slices"

	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

func sameNodeIdentity(a, b *model.Node) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Id == b.Id &&
		a.Guid == b.Guid &&
		a.Scheme == b.Scheme &&
		a.Address == b.Address &&
		a.Port == b.Port &&
		a.BasePath == b.BasePath &&
		a.ApiToken == b.ApiToken &&
		a.AllowPrivateAddress == b.AllowPrivateAddress &&
		a.TlsVerifyMode == b.TlsVerifyMode &&
		a.PinnedCertSha256 == b.PinnedCertSha256 &&
		a.OutboundTag == b.OutboundTag
}

// SameNodeEnrollment compares the configured peer binding across heartbeat observations.
func SameNodeEnrollment(a, b *model.Node) bool {
	if a == nil || b == nil || !b.Enable || a.CreatedAt != b.CreatedAt {
		return false
	}
	sampled := *a
	sampled.Guid = b.Guid // A heartbeat can learn the GUID without changing the enrollment.
	return sameNodeIdentity(&sampled, b)
}

// SameNodeSnapshotScope checks the peer identity and inbound selection sampled by a poll.
func SameNodeSnapshotScope(a, b *model.Node) bool {
	return a != nil && b != nil && sameNodeIdentity(a, b) && a.Guid == b.Guid &&
		(b.UptimeSecs == 0 || b.UptimeSecs >= a.UptimeSecs) &&
		a.InboundSyncMode == b.InboundSyncMode && slices.Equal(a.InboundTags, b.InboundTags)
}
