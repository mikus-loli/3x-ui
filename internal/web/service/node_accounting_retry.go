package service

import (
	"errors"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/mhsanaei/3x-ui/v3/internal/database"
)

var ErrStaleNodeAccountingSnapshot = errors.New("node accounting authority changed during retry")

type nodeAccountingConflict struct{ cause error }

func (e *nodeAccountingConflict) Error() string { return e.cause.Error() }
func (e *nodeAccountingConflict) Unwrap() error { return e.cause }

func nodeAccountingCommitError(dialect string, err error) error {
	// Retry only an explicit server rejection; a transport error can hide a commit.
	//nolint:errorlint // A wrapped error does not establish the COMMIT outcome.
	if pgErr, ok := err.(*pgconn.PgError); ok && dialect == database.DialectPostgres && pgErr.Code == "40001" {
		return &nodeAccountingConflict{cause: err}
	}
	return err
}
