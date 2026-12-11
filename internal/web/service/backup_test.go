package service

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/database/dbtest"
)

func TestBackupNamePattern(t *testing.T) {
	valid := []string{
		"x-ui-20241209-120000.db",
		"x-ui-20241209-120000-3.db",
	}
	for _, name := range valid {
		if !backupNamePattern.MatchString(name) {
			t.Errorf("expected %q to be a valid backup name", name)
		}
	}

	invalid := []string{
		"../x-ui-20241209-120000.db",
		"backup/x-ui-20241209-120000.db",
		"/etc/passwd",
		"x-ui-2024.db",
		"x-ui-20241209-120000.db.bak",
		"x-ui-20241209-120000.db/",
		"",
	}
	for _, name := range invalid {
		if backupNamePattern.MatchString(name) {
			t.Errorf("expected %q to be rejected", name)
		}
	}
}

func TestNextBackupPathAvoidsSameSecondCollision(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2024, 12, 9, 12, 0, 0, 0, time.UTC)

	first, err := nextBackupPath(dir, now)
	if err != nil {
		t.Fatalf("first nextBackupPath: %v", err)
	}
	if filepath.Base(first) != "x-ui-20241209-120000.db" {
		t.Fatalf("first name = %q, want x-ui-20241209-120000.db", filepath.Base(first))
	}
	if err := os.WriteFile(first, []byte("snapshot"), 0o600); err != nil {
		t.Fatalf("write first backup: %v", err)
	}

	second, err := nextBackupPath(dir, now)
	if err != nil {
		t.Fatalf("second nextBackupPath: %v", err)
	}
	if filepath.Base(second) != "x-ui-20241209-120000-1.db" {
		t.Fatalf("second name = %q, want x-ui-20241209-120000-1.db", filepath.Base(second))
	}
}

func TestBackupPathRejectsTraversal(t *testing.T) {
	t.Setenv("XUI_DB_FOLDER", t.TempDir())
	s := &BackupService{}

	for _, name := range []string{"../x-ui-20241209-120000.db", "/etc/x-ui.db", "backup/x-ui-20241209-120000.db"} {
		if _, err := s.BackupPath(name); !errors.Is(err, ErrInvalidBackupName) {
			t.Errorf("BackupPath(%q) error = %v, want ErrInvalidBackupName", name, err)
		}
	}
}

func TestPruneBackupsKeepsNewest(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dir)
	backupDir := filepath.Join(dir, backupSubdirectory)
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		t.Fatalf("mkdir backup dir: %v", err)
	}

	base := time.Date(2024, 12, 9, 0, 0, 0, 0, time.UTC)
	names := []string{
		"x-ui-20241209-000000.db",
		"x-ui-20241209-010000.db",
		"x-ui-20241209-020000.db",
		"x-ui-20241209-030000.db",
	}
	for i, name := range names {
		path := filepath.Join(backupDir, name)
		if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
			t.Fatalf("write %s: %v", name, err)
		}
		stamp := base.Add(time.Duration(i) * time.Hour)
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatalf("chtimes %s: %v", name, err)
		}
	}
	// A stray file that was not produced by the scheduler must survive pruning.
	stray := filepath.Join(backupDir, "manual-dump.db")
	if err := os.WriteFile(stray, []byte("x"), 0o600); err != nil {
		t.Fatalf("write stray file: %v", err)
	}

	s := &BackupService{}
	if err := s.PruneBackups(2); err != nil {
		t.Fatalf("PruneBackups: %v", err)
	}

	for _, name := range names[:2] {
		if _, err := os.Stat(filepath.Join(backupDir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("old backup %s still exists, want pruned", name)
		}
	}
	for _, name := range names[2:] {
		if _, err := os.Stat(filepath.Join(backupDir, name)); err != nil {
			t.Errorf("new backup %s was pruned: %v", name, err)
		}
	}
	if _, err := os.Stat(stray); err != nil {
		t.Errorf("stray file %s was pruned: %v", filepath.Base(stray), err)
	}
}

func TestCreateBackupRestrictsPermissions(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("XUI_DB_FOLDER", dir)
	dbtest.InitDB(t, filepath.Join(dir, "x-ui.db"))

	file, err := (&BackupService{}).createBackupLocked()
	if err != nil {
		t.Fatalf("create backup: %v", err)
	}
	info, err := os.Stat(filepath.Join(backupDirectory(), file.Name))
	if err != nil {
		t.Fatalf("stat backup: %v", err)
	}
	if perm := info.Mode().Perm(); perm&0o077 != 0 {
		t.Fatalf("backup mode = %o, want no group/other access", perm)
	}
	dirInfo, err := os.Stat(backupDirectory())
	if err != nil {
		t.Fatalf("stat backup dir: %v", err)
	}
	if perm := dirInfo.Mode().Perm(); perm&0o077 != 0 {
		t.Fatalf("backup dir mode = %o, want no group/other access", perm)
	}
}
