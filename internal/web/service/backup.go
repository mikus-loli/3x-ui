package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"sync"
	"time"

	"github.com/mhsanaei/3x-ui/v3/internal/config"
	"github.com/mhsanaei/3x-ui/v3/internal/database"
	"github.com/mhsanaei/3x-ui/v3/internal/logger"
)

const (
	backupEnabledKey       = "backupEnabled"
	backupIntervalHoursKey = "backupIntervalHours"
	backupKeepKey          = "backupKeep"

	defaultBackupIntervalHours = 24
	defaultBackupKeep          = 7
	minBackupIntervalHours     = 1
	maxBackupIntervalHours     = 24 * 7
	minBackupKeep              = 1
	maxBackupKeep              = 100
	backupSubdirectory         = "backup"
	backupCheckInterval        = time.Hour
)

var (
	// ErrBackupUnsupported reports that scheduled file backups need a SQLite DB.
	ErrBackupUnsupported = errors.New("scheduled backups are available for SQLite panels only")
	// ErrInvalidBackupName reports a backup name outside the panel-owned set.
	ErrInvalidBackupName = errors.New("invalid backup file name")
	// ErrBackupBusy reports that a restore holds the database maintenance lock.
	ErrBackupBusy = errors.New("database is busy; try again later")

	// backupNamePattern both whitelists generated names and rules out any path
	// separator, so a request can never address a file outside the backup folder.
	backupNamePattern = regexp.MustCompile(`^x-ui-[0-9]{8}-[0-9]{6}(-[0-9]{1,6})?\.db$`)
)

// BackupSettings is the API and UI view of the scheduled backup configuration.
type BackupSettings struct {
	Enabled       bool  `json:"enabled" example:"true"`
	IntervalHours int   `json:"intervalHours" example:"24"`
	Keep          int   `json:"keep" example:"7"`
	Supported     bool  `json:"supported" example:"true"`
	LastBackupAt  int64 `json:"lastBackupAt" example:"1733745600"`
}

// BackupFile describes one backup file ready for download or deletion.
type BackupFile struct {
	Name      string `json:"name" example:"x-ui-20241209-120000.db"`
	Size      int64  `json:"size" example:"262144"`
	CreatedAt int64  `json:"createdAt" example:"1733745600"`
}

// BackupService copies the SQLite database into a rolling backup folder and
// serves the files it produced. The zero value is ready to use.
type BackupService struct {
	settingService SettingService

	// mu serializes scheduler restarts; runMu serializes the backup work itself
	// so a settings save cannot start a second copy while one is running.
	mu     sync.Mutex
	runMu  sync.Mutex
	cancel context.CancelFunc
}

// NewBackupService creates a scheduled backup service. Call Start once the
// panel database is open.
func NewBackupService() *BackupService {
	return &BackupService{}
}

// Start launches the scheduler when backups are enabled.
func (s *BackupService) Start() {
	s.Reload()
}

// Reload stops the current scheduler and starts a new one using the stored
// settings. It is safe to call after every settings change.
func (s *BackupService) Reload() {
	settings, err := s.GetSettings()
	if err != nil {
		logger.Warning("read database backup settings failed:", err)
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.cancel()
		s.cancel = nil
	}
	if !settings.Enabled || !settings.Supported {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	go s.loop(ctx)
}

// loop checks once at startup and then hourly. The hourly tick is only a wake
// signal; the stored interval decides whether a backup is actually due.
func (s *BackupService) loop(ctx context.Context) {
	s.runDue(ctx)
	ticker := time.NewTicker(backupCheckInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.runDue(ctx)
		}
	}
}

func (s *BackupService) runDue(ctx context.Context) {
	if ctx.Err() != nil {
		return
	}
	// Hold runMu across the due check so a scheduler restarted while a backup
	// was running cannot start a second copy of the same snapshot.
	s.runMu.Lock()
	defer s.runMu.Unlock()

	settings, err := s.GetSettings()
	if err != nil {
		logger.Warning("read database backup settings failed:", err)
		return
	}
	if !settings.Enabled {
		return
	}
	if settings.LastBackupAt > 0 {
		due := time.Unix(settings.LastBackupAt, 0).Add(time.Duration(settings.IntervalHours) * time.Hour)
		if time.Now().Before(due) {
			return
		}
	}

	file, err := s.createBackupLocked()
	if err != nil {
		if errors.Is(err, ErrBackupUnsupported) || errors.Is(err, ErrBackupBusy) {
			return
		}
		logger.Warning("scheduled database backup failed:", err)
		return
	}
	logger.Infof("scheduled database backup created: %s (%d bytes)", file.Name, file.Size)
	if err := s.PruneBackups(settings.Keep); err != nil {
		logger.Warning("prune database backups failed:", err)
	}
}

// GetSettings reads the scheduled backup configuration. Missing keys fall back
// to the defaults registered in SettingService.
func (s *BackupService) GetSettings() (BackupSettings, error) {
	settings := BackupSettings{Supported: !database.IsPostgres()}
	if !settings.Supported {
		return settings, nil
	}

	var err error
	if settings.Enabled, err = s.settingService.getBool(backupEnabledKey); err != nil {
		return settings, err
	}
	if settings.IntervalHours, err = s.settingService.getInt(backupIntervalHoursKey); err != nil {
		return settings, err
	}
	if settings.Keep, err = s.settingService.getInt(backupKeepKey); err != nil {
		return settings, err
	}
	settings.IntervalHours = clampBackupValue(settings.IntervalHours, minBackupIntervalHours, maxBackupIntervalHours)
	settings.Keep = clampBackupValue(settings.Keep, minBackupKeep, maxBackupKeep)

	if files, err := s.ListBackups(); err == nil && len(files) > 0 {
		settings.LastBackupAt = files[0].CreatedAt
	}
	return settings, nil
}

// SaveSettings validates and stores the configuration, prunes files beyond the
// new retention limit, and returns the effective settings.
func (s *BackupService) SaveSettings(enabled bool, intervalHours int, keep int) (BackupSettings, error) {
	if database.IsPostgres() {
		return BackupSettings{}, ErrBackupUnsupported
	}
	if intervalHours < minBackupIntervalHours || intervalHours > maxBackupIntervalHours {
		return BackupSettings{}, fmt.Errorf("backup interval must be between %d and %d hours", minBackupIntervalHours, maxBackupIntervalHours)
	}
	if keep < minBackupKeep || keep > maxBackupKeep {
		return BackupSettings{}, fmt.Errorf("backup keep count must be between %d and %d", minBackupKeep, maxBackupKeep)
	}

	if err := s.settingService.setInt(backupIntervalHoursKey, intervalHours); err != nil {
		return BackupSettings{}, err
	}
	if err := s.settingService.setInt(backupKeepKey, keep); err != nil {
		return BackupSettings{}, err
	}
	// Store the switch last so an enabled flag never points at half-saved limits.
	if err := s.settingService.setBool(backupEnabledKey, enabled); err != nil {
		return BackupSettings{}, err
	}
	if err := s.PruneBackups(keep); err != nil {
		logger.Warning("prune database backups failed:", err)
	}
	return s.GetSettings()
}

func (s *BackupService) createBackupLocked() (BackupFile, error) {
	if database.IsPostgres() {
		return BackupFile{}, ErrBackupUnsupported
	}
	release, ok := BeginDatabaseWork()
	if !ok {
		return BackupFile{}, ErrBackupBusy
	}
	defer release()

	dir := backupDirectory()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return BackupFile{}, err
	}
	path, err := nextBackupPath(dir, time.Now())
	if err != nil {
		return BackupFile{}, err
	}
	if err := database.BackupSQLite(path); err != nil {
		return BackupFile{}, err
	}
	// Backups carry the same secrets as the live store, which is 0600.
	if err := os.Chmod(path, 0o600); err != nil {
		return BackupFile{}, err
	}
	info, err := os.Stat(path)
	if err != nil {
		return BackupFile{}, err
	}
	return BackupFile{Name: info.Name(), Size: info.Size(), CreatedAt: info.ModTime().Unix()}, nil
}

// ListBackups returns generated backup files, newest first.
func (s *BackupService) ListBackups() ([]BackupFile, error) {
	entries, err := os.ReadDir(backupDirectory())
	if errors.Is(err, os.ErrNotExist) {
		return []BackupFile{}, nil
	}
	if err != nil {
		return nil, err
	}

	files := make([]BackupFile, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !backupNamePattern.MatchString(entry.Name()) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		files = append(files, BackupFile{
			Name:      entry.Name(),
			Size:      info.Size(),
			CreatedAt: info.ModTime().Unix(),
		})
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].CreatedAt != files[j].CreatedAt {
			return files[i].CreatedAt > files[j].CreatedAt
		}
		return files[i].Name > files[j].Name
	})
	return files, nil
}

// BackupPath resolves a download request to a file inside the backup folder.
func (s *BackupService) BackupPath(name string) (string, error) {
	if !backupNamePattern.MatchString(name) {
		return "", ErrInvalidBackupName
	}
	path := filepath.Join(backupDirectory(), name)
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", ErrInvalidBackupName
	}
	return path, nil
}

// DeleteBackup removes one generated backup file.
func (s *BackupService) DeleteBackup(name string) error {
	path, err := s.BackupPath(name)
	if err != nil {
		return err
	}
	return os.Remove(path)
}

// PruneBackups removes files beyond the retention limit, oldest first.
func (s *BackupService) PruneBackups(keep int) error {
	keep = clampBackupValue(keep, minBackupKeep, maxBackupKeep)
	files, err := s.ListBackups()
	if err != nil {
		return err
	}
	if len(files) <= keep {
		return nil
	}
	for _, file := range files[keep:] {
		err := os.Remove(filepath.Join(backupDirectory(), file.Name))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

func backupDirectory() string {
	return filepath.Join(filepath.Dir(config.GetDBPath()), backupSubdirectory)
}

// nextBackupPath picks a time-named path one second granularity, adding a
// numeric suffix if a backup already exists for this second.
func nextBackupPath(dir string, now time.Time) (string, error) {
	stamp := now.Format("20060102-150405")
	for attempt := range 100 {
		name := "x-ui-" + stamp + ".db"
		if attempt > 0 {
			name = fmt.Sprintf("x-ui-%s-%d.db", stamp, attempt)
		}
		path := filepath.Join(dir, name)
		_, err := os.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			return path, nil
		}
		if err != nil {
			return "", err
		}
	}
	return "", errors.New("could not allocate a unique database backup file name")
}

func clampBackupValue(value, minValue, maxValue int) int {
	if value < minValue {
		return minValue
	}
	if value > maxValue {
		return maxValue
	}
	return value
}
