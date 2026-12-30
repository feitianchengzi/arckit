// Package support defines customer support use cases. Transport and persistence
// implement ports; neither authentication headers nor GORM enter this layer.
package support

import (
	"context"
	"strings"
	"time"
	domain "todo/domain/support"
)

type DraftInput struct {
	Title           string `json:"title" jsonschema:"User-reviewed feedback title, maximum 200 bytes"`
	Content         string `json:"content" jsonschema:"Faithful user problem description, maximum 32000 bytes"`
	ClientRequestID string `json:"client_request_id" jsonschema:"Stable unique key for this draft request, reuse on retries"`
	ConversationID  string `json:"conversation_id,omitempty" jsonschema:"Optional conversation returned by product_consult"`
}
type SubmitInput struct {
	DraftID   string `json:"draft_id"`
	DraftHash string `json:"draft_hash" jsonschema:"Exact hash returned with the user-reviewed immutable draft"`
	Confirm   bool   `json:"confirm" jsonschema:"True only after the customer explicitly confirms this exact draft"`
}
type QueryInput struct {
	FeedbackID uint `json:"feedback_id,omitempty"`
	Page       int  `json:"page,omitempty"`
	PageSize   int  `json:"page_size,omitempty"`
}
type ConsultInput struct {
	Query           string `json:"query"`
	ConversationID  string `json:"conversation_id,omitempty"`
	ClientMessageID string `json:"client_message_id" jsonschema:"Stable unique id for this message, reuse on retries"`
}
type DraftView struct {
	DraftID        string    `json:"draft_id"`
	DraftHash      string    `json:"draft_hash"`
	Title          string    `json:"title"`
	Content        string    `json:"content"`
	ConversationID string    `json:"conversation_id,omitempty"`
	ExpiresAt      time.Time `json:"expires_at"`
}

// FeedbackView deliberately excludes internal data, contact details and triage notes.
type FeedbackView struct {
	ID        uint      `json:"id"`
	ShortID   string    `json:"short_id"`
	Title     string    `json:"title"`
	Content   string    `json:"content"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}
type Repository interface {
	Prepare(context.Context, domain.CustomerScope, DraftInput) (DraftView, error)
	Submit(context.Context, domain.CustomerScope, SubmitInput) (FeedbackView, error)
	Query(context.Context, domain.CustomerScope, QueryInput) ([]FeedbackView, error)
	Consult(context.Context, domain.CustomerScope, ConsultInput) (any, error)
}
type Service struct{ Repository Repository }

func check(ctx context.Context, scope domain.CustomerScope) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return scope.Validate()
}
func (s Service) Prepare(ctx context.Context, scope domain.CustomerScope, in DraftInput) (DraftView, error) {
	if err := check(ctx, scope); err != nil {
		return DraftView{}, err
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Content = strings.TrimSpace(in.Content)
	if err := domain.ValidateFeedback(in.Title, in.Content); err != nil {
		return DraftView{}, err
	}
	if strings.TrimSpace(in.ClientRequestID) == "" || len(in.ClientRequestID) > 128 || len(in.ConversationID) > 64 {
		return DraftView{}, domain.ErrInvalid
	}
	return s.Repository.Prepare(ctx, scope, in)
}
func (s Service) Submit(ctx context.Context, scope domain.CustomerScope, in SubmitInput) (FeedbackView, error) {
	if err := check(ctx, scope); err != nil {
		return FeedbackView{}, err
	}
	if !in.Confirm || len(in.DraftID) != 64 || len(in.DraftHash) != 64 {
		return FeedbackView{}, domain.ErrInvalid
	}
	return s.Repository.Submit(ctx, scope, in)
}
func (s Service) Query(ctx context.Context, scope domain.CustomerScope, in QueryInput) ([]FeedbackView, error) {
	if err := check(ctx, scope); err != nil {
		return nil, err
	}
	if in.Page < 0 || in.Page > 10000 || in.PageSize < 0 || in.PageSize > 50 {
		return nil, domain.ErrInvalid
	}
	if in.Page == 0 {
		in.Page = 1
	}
	if in.PageSize == 0 {
		in.PageSize = 20
	}
	return s.Repository.Query(ctx, scope, in)
}
func (s Service) Consult(ctx context.Context, scope domain.CustomerScope, in ConsultInput) (any, error) {
	if err := check(ctx, scope); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Query) == "" || len(in.Query) > 32000 || strings.TrimSpace(in.ClientMessageID) == "" || len(in.ClientMessageID) > 128 || len(in.ConversationID) > 64 {
		return nil, domain.ErrInvalid
	}
	return s.Repository.Consult(ctx, scope, in)
}
