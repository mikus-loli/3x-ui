package service

import (
	"errors"
	"strings"
	"testing"

	"gorm.io/gorm"

	"github.com/mhsanaei/3x-ui/v3/internal/crypto/nodetoken"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/database/model"
)

// enableNodeTokenEncryption installs a test keyring and restores off mode so
// the package-global codec cannot leak between tests.
func enableNodeTokenEncryption(t *testing.T) {
	t.Helper()
	var k [32]byte
	for i := range k {
		k[i] = byte(i + 1)
	}
	ring := &nodetoken.Keyring{ActiveID: "t1", Keys: map[string][32]byte{"t1": k}}
	codec, err := nodetoken.NewCodec(nodetoken.ModeRequired, ring)
	if err != nil {
		t.Fatalf("new codec: %v", err)
	}
	nodetoken.Init(codec)
	t.Cleanup(func() {
		off, _ := nodetoken.NewCodec(nodetoken.ModeOff, nil)
		nodetoken.Init(off)
	})
}

func TestNodeToken_CreateNeverInsertsPlaintextTuple(t *testing.T) {
	setupConflictDB(t)
	enableNodeTokenEncryption(t)
	db := database.GetDB()
	const callback = "test:no-plaintext-node-insert"
	if err := db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if node, ok := tx.Statement.Dest.(*model.Node); ok && node.ApiToken != "" {
			tx.AddError(errors.New("plaintext token reached node INSERT"))
		}
	}); err != nil {
		t.Fatalf("register callback: %v", err)
	}
	t.Cleanup(func() { _ = db.Callback().Create().Remove(callback) })

	n := &model.Node{Name: "no-plain", Address: "127.0.0.1", Port: 2096, ApiToken: "secret", Enable: true}
	if err := (&NodeService{}).Create(n); err != nil {
		t.Fatalf("Create: %v", err)
	}
	if n.ApiToken != "secret" {
		t.Fatalf("in-memory token = %q, want plaintext response value", n.ApiToken)
	}
}

func rawStoredToken(t *testing.T, id int) string {
	t.Helper()
	var n model.Node
	if err := database.GetDB().Model(model.Node{}).Where("id = ?", id).First(&n).Error; err != nil {
		t.Fatalf("raw load: %v", err)
	}
	return n.ApiToken
}

// Create stores the token encrypted at rest; GetById returns it decrypted.
func TestNodeToken_EncryptedAtRest_PlaintextInMemory(t *testing.T) {
	setupConflictDB(t)
	enableNodeTokenEncryption(t)
	svc := &NodeService{}

	n := &model.Node{Name: "enc1", Address: "127.0.0.1", Port: 2096, ApiToken: "super-secret", Enable: true}
	if err := svc.Create(n); err != nil {
		t.Fatalf("create: %v", err)
	}

	stored := rawStoredToken(t, n.Id)
	if !nodetoken.IsEncrypted(stored) {
		t.Fatalf("token at rest is not encrypted: %q", stored)
	}
	if strings.Contains(stored, "super-secret") {
		t.Fatalf("plaintext leaked into stored column: %q", stored)
	}

	got, err := svc.GetById(n.Id)
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got.ApiToken != "super-secret" {
		t.Fatalf("GetById should return plaintext, got %q", got.ApiToken)
	}
}

// A blank token on Update keeps the stored one (the UI doesn't echo secrets).
func TestNodeToken_UpdateBlankKeepsExisting(t *testing.T) {
	setupConflictDB(t)
	enableNodeTokenEncryption(t)
	svc := &NodeService{}

	n := &model.Node{Name: "enc2", Address: "127.0.0.1", Port: 2096, ApiToken: "keep-me", Enable: true}
	if err := svc.Create(n); err != nil {
		t.Fatalf("create: %v", err)
	}
	before := rawStoredToken(t, n.Id)

	// Update with empty token must not wipe or change the stored ciphertext.
	upd := &model.Node{Name: "enc2-renamed", Address: "127.0.0.1", Port: 2096, ApiToken: "", Enable: true}
	if err := svc.Update(n.Id, upd); err != nil {
		t.Fatalf("update: %v", err)
	}
	if after := rawStoredToken(t, n.Id); after != before {
		t.Fatalf("blank-token update changed stored token: %q -> %q", before, after)
	}
	got, _ := svc.GetById(n.Id)
	if got.ApiToken != "keep-me" {
		t.Fatalf("token lost after blank update, got %q", got.ApiToken)
	}
	if got.Name != "enc2-renamed" {
		t.Fatalf("other fields should still update, got name %q", got.Name)
	}
}
