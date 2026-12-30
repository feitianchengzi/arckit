package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
	app "todo/application/support"
	domain "todo/domain/support"
	"todo/models"
)

func TestMCPFeedbackAtomicSubmissionAndIsolation(t *testing.T) {
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.MCPFeedbackDraft{}, &models.ProjectEvent{}); err != nil {
		t.Fatal(err)
	}
	fixture := seedFeedbackWorkflowFixture(t, db)
	repo := MCPBackend{DB: db}
	service := app.Service{Repository: repo}
	ctx := context.Background()
	scope := domain.CustomerScope{ProjectID: fixture.project.ID, CustomerID: "alice"}
	in := app.DraftInput{Title: "导出失败", Content: "点击导出出现错误，请协助排查", ClientRequestID: "draft-1"}
	draft, err := service.Prepare(ctx, scope, in)
	if err != nil {
		t.Fatal(err)
	}
	var count int64
	db.Model(&models.Feedback{}).Count(&count)
	if count != 0 {
		t.Fatal("draft created feedback")
	}
	again, err := service.Prepare(ctx, scope, in)
	if err != nil || again.DraftID != draft.DraftID {
		t.Fatalf("draft replay=%+v err=%v", again, err)
	}
	in.Content = "different"
	if _, err = service.Prepare(ctx, scope, in); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("changed key err=%v", err)
	}
	submit := app.SubmitInput{DraftID: draft.DraftID, DraftHash: draft.DraftHash, Confirm: true}
	for _, other := range []domain.CustomerScope{{ProjectID: scope.ProjectID, CustomerID: "bob"}, {ProjectID: scope.ProjectID + 1, CustomerID: "alice"}} {
		if _, err = service.Submit(ctx, other, submit); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("cross scope err=%v", err)
		}
	}
	bad := submit
	bad.Confirm = false
	if _, err = service.Submit(ctx, scope, bad); err == nil {
		t.Fatal("unconfirmed submit succeeded")
	}
	bad = submit
	bad.DraftHash = strings.Repeat("0", 64)
	if _, err = service.Submit(ctx, scope, bad); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("changed hash err=%v", err)
	}
	var wg sync.WaitGroup
	results := make(chan app.FeedbackView, 6)
	errs := make(chan error, 6)
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); out, e := service.Submit(ctx, scope, submit); results <- out; errs <- e }()
	}
	wg.Wait()
	close(results)
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatal(e)
		}
	}
	var id uint
	for out := range results {
		if id == 0 {
			id = out.ID
		}
		if out.ID != id {
			t.Fatal("duplicate tickets")
		}
	}
	db.Model(&models.Feedback{}).Count(&count)
	if count != 1 {
		t.Fatalf("feedbacks=%d", count)
	}
	db.Model(&models.FeedbackMessage{}).Count(&count)
	if count != 1 {
		t.Fatalf("messages=%d", count)
	}
	views, err := service.Query(ctx, scope, app.QueryInput{FeedbackID: id})
	if err != nil || len(views) != 1 {
		t.Fatalf("query=%+v err=%v", views, err)
	}
	_, err = service.Query(ctx, domain.CustomerScope{ProjectID: scope.ProjectID, CustomerID: "bob"}, app.QueryInput{FeedbackID: id})
	if !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("cross query err=%v", err)
	}
}
func TestMCPDraftExpiryAndSubmissionRollback(t *testing.T) {
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.MCPFeedbackDraft{}, &models.ProjectEvent{}); err != nil {
		t.Fatal(err)
	}
	f := seedFeedbackWorkflowFixture(t, db)
	s := app.Service{Repository: MCPBackend{DB: db}}
	scope := domain.CustomerScope{ProjectID: f.project.ID, CustomerID: "alice"}
	ctx := context.Background()
	d, err := s.Prepare(ctx, scope, app.DraftInput{Title: "title", Content: "content", ClientRequestID: "expired"})
	if err != nil {
		t.Fatal(err)
	}
	db.Model(&models.MCPFeedbackDraft{}).Where("id = ?", d.DraftID).Update("expires_at", time.Now().Add(-time.Hour))
	if _, err = s.Submit(ctx, scope, app.SubmitInput{DraftID: d.DraftID, DraftHash: d.DraftHash, Confirm: true}); !errors.Is(err, domain.ErrExpired) {
		t.Fatalf("expired err=%v", err)
	}
	d, err = s.Prepare(ctx, scope, app.DraftInput{Title: "title", Content: "content", ClientRequestID: "rollback"})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Exec(`ALTER TABLE mcp_feedback_drafts ADD CONSTRAINT reject_submit CHECK (submitted_feedback_id IS NULL)`).Error; err != nil {
		t.Fatal(err)
	}
	_, err = s.Submit(ctx, scope, app.SubmitInput{DraftID: d.DraftID, DraftHash: d.DraftHash, Confirm: true})
	if err == nil {
		t.Fatal("expected commit failure")
	}
	var count int64
	db.Model(&models.Feedback{}).Count(&count)
	if count != 0 {
		t.Fatal("partial ticket survived rollback")
	}
	db.Model(&models.FeedbackMessage{}).Count(&count)
	if count != 0 {
		t.Fatal("partial message survived rollback")
	}
}

func TestMCPConsultReplayAndUnavailableRollback(t *testing.T) {
	t.Setenv("OPENHANDS_ENABLED", "false")
	db := openFeedbackWorkflowPostgres(t)
	f := seedFeedbackWorkflowFixture(t, db)
	s := app.Service{Repository: MCPBackend{DB: db}}
	ctx := context.Background()
	scope := domain.CustomerScope{ProjectID: f.project.ID, CustomerID: "alice"}
	in := app.ConsultInput{Query: "你好", ClientMessageID: "greeting"}
	answer, err := s.Consult(ctx, scope, in)
	if err != nil {
		t.Fatal(err)
	}
	first := answer.(AgentMessageResponse)
	answer, err = s.Consult(ctx, scope, in)
	if err != nil || answer.(AgentMessageResponse).MessageID != first.MessageID {
		t.Fatalf("replay=%+v err=%v", answer, err)
	}
	in.Query = "changed"
	if _, err = s.Consult(ctx, scope, in); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("changed message err=%v", err)
	}
	in = app.ConsultInput{Query: "产品如何导出PDF", ClientMessageID: "unavailable", ConversationID: first.ConversationID}
	if _, err = s.Consult(ctx, scope, in); !errors.Is(err, domain.ErrUnavailable) {
		t.Fatalf("unavailable err=%v", err)
	}
	var count int64
	db.Model(&AgentMessageRecord{}).Count(&count)
	if count != 2 {
		t.Fatalf("failed turn persisted messages: %d", count)
	}
	if _, err = s.Consult(ctx, domain.CustomerScope{ProjectID: scope.ProjectID, CustomerID: "bob"}, app.ConsultInput{Query: "你好", ClientMessageID: "other", ConversationID: first.ConversationID}); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("cross conversation err=%v", err)
	}
}

func TestOpenHandsRequestHonorsCancellation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-time.After(time.Second):
		}
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, _, err := ohRequestContext(ctx, "GET", server.URL, "", nil, 5*time.Second)
	if err == nil || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err=%v", err)
	}
	if time.Since(start) > 500*time.Millisecond {
		t.Fatal("inference request ignored deadline")
	}
}

func TestMCPProductAnswerUsesConfiguredKnowledgeAndLinksFeedback(t *testing.T) {
	t.Setenv("OPENHANDS_ENABLED", "true")
	t.Setenv("LLM_API_KEY", "test-only-key")
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.MCPFeedbackDraft{}, &models.ProjectEvent{}, &OpenHandsAgent{}, &CustomerCodeRepo{}); err != nil {
		t.Fatal(err)
	}
	f := seedFeedbackWorkflowFixture(t, db)
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "docs"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "docs", "usage.md"), []byte("在设置页面点击导出PDF。\n"), 0600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == "POST":
			w.Write([]byte(`{"id":"oh-mcp"}`))
		case strings.Contains(r.URL.Path, "/events/search"):
			json.NewEncoder(w).Encode(map[string]any{"items": []any{map[string]any{"source": "agent", "llm_message": map[string]any{"content": []any{map[string]string{"text": `在设置页面点击导出PDF。 [confidence:0.98] [sources][{"path":"docs/usage.md","start_line":1,"end_line":1}][/sources]`}}}}}})
		default:
			w.Write([]byte(`{"execution_status":"finished"}`))
		}
	}))
	defer server.Close()
	if err := db.Create(&OpenHandsAgent{ProjectID: f.project.ID, URL: server.URL, Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&CustomerCodeRepo{ProjectID: f.project.ID, CustomerID: "owner", RepoPath: root, Status: "ready"}).Error; err != nil {
		t.Fatal(err)
	}
	service := app.Service{Repository: MCPBackend{DB: db}}
	scope := domain.CustomerScope{ProjectID: f.project.ID, CustomerID: "alice"}
	ctx := context.Background()
	result, err := service.Consult(ctx, scope, app.ConsultInput{Query: "如何导出PDF？", ClientMessageID: "knowledge-1"})
	if err != nil {
		t.Fatal(err)
	}
	answer := result.(AgentMessageResponse)
	if len(answer.Sources) != 1 || answer.Sources[0].Excerpt != "在设置页面点击导出PDF。" {
		t.Fatalf("answer=%+v", answer)
	}
	draft, err := service.Prepare(ctx, scope, app.DraftInput{Title: "导出仍失败", Content: "按说明操作后依然失败", ClientRequestID: "knowledge-draft", ConversationID: answer.ConversationID})
	if err != nil {
		t.Fatal(err)
	}
	feedback, err := service.Submit(ctx, scope, app.SubmitInput{DraftID: draft.DraftID, DraftHash: draft.DraftHash, Confirm: true})
	if err != nil {
		t.Fatal(err)
	}
	var conv AgentConversation
	if err = db.First(&conv, "id = ?", answer.ConversationID).Error; err != nil || conv.FeedbackID != feedback.ID {
		t.Fatalf("conversation=%+v err=%v", conv, err)
	}
}
