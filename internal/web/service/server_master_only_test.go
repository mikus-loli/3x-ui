package service

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
)

func TestStatusReportsMasterOnlySoTheUISkipsLocalCoreControls(t *testing.T) {
	dbDir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dbDir)
	t.Setenv("XUI_MASTER_ONLY", "true")
	dbtest.InitDB(t, filepath.Join(dbDir, "x-ui.db"))

	// A settled IP cache keeps GetStatus from starting a public-IP resolver that
	// outlives this test and races http.DefaultTransport in later ones.
	svc := &ServerService{cachedIPv4: "192.0.2.1", cachedIPv6: "N/A", nextIPv4Lookup: time.Now().Add(time.Hour), nextIPv6Lookup: time.Now().Add(time.Hour)}
	got := svc.GetStatus(&Status{T: time.Now().Add(-time.Second)})
	if !got.MasterOnly {
		t.Fatal("master-only panel reported masterOnly=false")
	}
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"masterOnly":true`) {
		t.Fatalf("status JSON lost masterOnly: %s", raw)
	}
}
