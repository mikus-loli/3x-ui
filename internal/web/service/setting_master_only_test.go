package service

import (
	"testing"
)

func TestGetAccessLogEnableOnMasterOnlyDoesNotReadLocalConfig(t *testing.T) {
	t.Setenv("XUI_MASTER_ONLY", "true")

	enabled, err := (&SettingService{}).GetAccessLogEnable()
	if err != nil {
		t.Fatalf("GetAccessLogEnable on master-only: %v", err)
	}
	if enabled {
		t.Fatal("master-only panel has no local access log")
	}
}
