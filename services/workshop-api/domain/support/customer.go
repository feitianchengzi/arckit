package support

import (
	"errors"
	"strings"
)

var (
	ErrInvalid     = errors.New("invalid_request")
	ErrNotFound    = errors.New("not_found")
	ErrConflict    = errors.New("conflict")
	ErrExpired     = errors.New("draft_expired")
	ErrUnavailable = errors.New("support_unavailable")
)

// CustomerScope is an authenticated tenant/customer identity, never tool input.
type CustomerScope struct {
	ProjectID  uint
	CustomerID string
}

func (s CustomerScope) Validate() error {
	if s.ProjectID == 0 || strings.TrimSpace(s.CustomerID) == "" || len(s.CustomerID) > 128 {
		return ErrInvalid
	}
	return nil
}
func ValidateFeedback(title, content string) error {
	if strings.TrimSpace(title) == "" || len(title) > 200 || strings.TrimSpace(content) == "" || len(content) > 32000 {
		return ErrInvalid
	}
	return nil
}
