package service

import (
	"errors"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

// Delete tombstones up front and keeps the record when an inbound fails. A
// surviving tombstone lets the next node merge finish the refused deletion.
func TestFailedDeleteWithdrawsTombstone(t *testing.T) {
	setupBulkDB(t)
	svc := &ClientService{}
	inboundSvc := &InboundService{}
	db := database.GetDB()

	const email = "retry@x"
	broken := mkInbound(t, 30401, model.VLESS, `{"clients": [ THIS IS NOT JSON`)
	rec := &model.ClientRecord{Email: email, Enable: true, UUID: "33333333-3333-3333-3333-333333333333"}
	if err := db.Create(rec).Error; err != nil {
		t.Fatalf("create client record: %v", err)
	}
	if err := db.Create(&model.ClientInbound{ClientId: rec.Id, InboundId: broken.Id}).Error; err != nil {
		t.Fatalf("attach client: %v", err)
	}

	t.Cleanup(func() { withdrawClientTombstones(email) })

	if _, err := svc.Delete(inboundSvc, rec.Id, false); err == nil {
		t.Fatal("setup: delete was expected to fail on the unparseable inbound settings")
	}

	var surviving int64
	if err := db.Model(&model.ClientRecord{}).Where("email = ?", email).Count(&surviving).Error; err != nil {
		t.Fatalf("count clients: %v", err)
	}
	if surviving != 1 {
		t.Fatalf("failed delete must keep the record for a retry, got %d rows", surviving)
	}
	if isClientEmailTombstoned(email) {
		t.Fatal("delete kept the record but left a live tombstone: the next node sync would finish the deletion it refused")
	}
}

// A client re-created under a just-deleted email is a live identity again. If
// the tombstone outlives it, the node merge prunes the new client's link.
func TestRolledBackCreateKeepsTombstone(t *testing.T) {
	setupBulkDB(t)
	const email = "rolled-back@x"
	ib := mkInbound(t, 30451, model.VLESS, `{"clients": []}`)
	tombstoneClientEmail(email)
	t.Cleanup(func() { withdrawClientTombstones(email) })

	errAbort := errors.New("abort after the client was created")
	err := runSerializedTx(func(tx *gorm.DB) error {
		created := []model.Client{{Email: email, ID: "77777777-7777-4777-8777-777777777777", Enable: true}}
		if err := (&ClientService{}).SyncInbound(tx, ib.Id, created); err != nil {
			return err
		}
		return errAbort
	})
	if !errors.Is(err, errAbort) {
		t.Fatalf("runSerializedTx error = %v, want the injected abort", err)
	}
	if !isClientEmailTombstoned(email) {
		t.Fatal("a create that rolled back withdrew the delete tombstone, so a stale node snapshot can resurrect the deleted client")
	}
}

// The email reaches a LIKE pre-filter: a long near-miss costs SQLite text times pattern
// length while holding the database, and wildcards must not match either.
func TestFindInboundIdsByClientEmailTreatsTheEmailLiterally(t *testing.T) {
	setupConflictDB(t)
	settings := `{"clients":[{"email":"real@x"}],"pad":"` + strings.Repeat("a", 1<<20) + `"}`
	if err := database.GetDB().Create(&model.Inbound{UserId: 1, Tag: "big", Port: 41601, Protocol: model.VLESS, Settings: settings}).Error; err != nil {
		t.Fatalf("seed inbound: %v", err)
	}
	done := make(chan []int, 1)
	go func() {
		ids, _ := (&ClientService{}).findInboundIdsByClientEmail(database.GetDB(), strings.Repeat("a", 10000)+"b")
		done <- ids
	}()
	select {
	case ids := <-done:
		if len(ids) != 0 {
			t.Fatalf("a wildcard email matched inbounds %v", ids)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the email lookup is still running after 5 s")
	}
	if ids, err := (&ClientService{}).findInboundIdsByClientEmail(database.GetDB(), "real@x"); err != nil || len(ids) != 1 {
		t.Fatalf("lookup of a real email = %v, %v", ids, err)
	}
}
