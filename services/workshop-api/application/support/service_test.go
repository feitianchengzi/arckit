package support

import (
	"context"
	"testing"
	"time"
	domain "todo/domain/support"
)

type fakeRepository struct{ calls int }

func (r *fakeRepository) Prepare(context.Context, domain.CustomerScope, DraftInput) (DraftView, error) {
	r.calls++
	return DraftView{}, nil
}
func (r *fakeRepository) Submit(context.Context, domain.CustomerScope, SubmitInput) (FeedbackView, error) {
	r.calls++
	return FeedbackView{}, nil
}
func (r *fakeRepository) Query(context.Context, domain.CustomerScope, QueryInput) ([]FeedbackView, error) {
	r.calls++
	return nil, nil
}
func (r *fakeRepository) Consult(context.Context, domain.CustomerScope, ConsultInput) (any, error) {
	r.calls++
	return nil, nil
}
func TestServiceRejectsInvalidCommandsBeforePersistence(t *testing.T) {
	r := &fakeRepository{}
	s := Service{Repository: r}
	scope := domain.CustomerScope{ProjectID: 7, CustomerID: "alice"}
	for _, in := range []SubmitInput{{DraftID: "d", DraftHash: "h"}, {Confirm: true}} {
		if _, err := s.Submit(context.Background(), scope, in); err == nil {
			t.Fatal("accepted unconfirmed or incomplete submit")
		}
	}
	if _, err := s.Prepare(context.Background(), scope, DraftInput{Title: "title", Content: "body"}); err == nil {
		t.Fatal("accepted missing idempotency key")
	}
	if _, err := s.Query(context.Background(), domain.CustomerScope{}, QueryInput{}); err == nil {
		t.Fatal("accepted empty scope")
	}
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	if _, err := s.Query(ctx, scope, QueryInput{}); err == nil {
		t.Fatal("ignored cancellation")
	}
	if r.calls != 0 {
		t.Fatal("invalid command reached repository")
	}
}
