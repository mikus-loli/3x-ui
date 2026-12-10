package service

import "testing"

// The control plane must not touch a local core: a zero value survives the call
// only while the MasterOnly guard returns before any service dependency.
func TestRestartXraySkipsLocalCoreOnMasterOnly(t *testing.T) {
	t.Setenv("XUI_MASTER_ONLY", "true")
	if err := (&XrayService{}).RestartXrayFrom(true, XrayOriginPanelStartup); err != nil {
		t.Fatalf("RestartXrayFrom() error = %v, want nil", err)
	}
}
