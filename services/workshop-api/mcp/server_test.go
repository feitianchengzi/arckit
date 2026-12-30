package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	app "todo/application/support"
	domain "todo/domain/support"
)

type fakeRepo struct {
	scope domain.CustomerScope
	calls int
}

func (f *fakeRepo) Prepare(ctx context.Context, s domain.CustomerScope, in app.DraftInput) (app.DraftView, error) {
	f.scope = s
	f.calls++
	return app.DraftView{DraftID: "draft"}, nil
}
func (f *fakeRepo) Submit(ctx context.Context, s domain.CustomerScope, in app.SubmitInput) (app.FeedbackView, error) {
	f.scope = s
	f.calls++
	return app.FeedbackView{ID: 42}, nil
}
func (f *fakeRepo) Query(ctx context.Context, s domain.CustomerScope, in app.QueryInput) ([]app.FeedbackView, error) {
	f.scope = s
	f.calls++
	return []app.FeedbackView{{ID: 42}}, nil
}
func (f *fakeRepo) Consult(ctx context.Context, s domain.CustomerScope, in app.ConsultInput) (any, error) {
	f.scope = s
	f.calls++
	return map[string]any{"content": "answer"}, nil
}
func TestBoundaryRejectsUntrustedHeadersAndOrigin(t *testing.T) {
	for _, tc := range []struct {
		name    string
		cfg     Config
		trusted bool
		origin  string
		want    int
	}{{"disabled", Config{}, false, "", 404}, {"forged headers", Config{Enabled: true}, false, "", 401}, {"foreign origin", Config{Enabled: true}, true, "https://evil.example", 403}, {"body limit", Config{Enabled: true, MaxBytes: 3}, true, "", 413}} {
		t.Run(tc.name, func(t *testing.T) {
			h := NewServer(tc.cfg)
			r := httptest.NewRequest("POST", "/mcp", bytes.NewBufferString(`{"jsonrpc":"2.0"}`))
			r.Header.Set("X-Feedback-Project-ID", "7")
			r.Header.Set("X-Feedback-Custom-User-ID", "alice")
			r.Header.Set("X-Feedback-Session-ID", "fake")
			r.Header.Set("Origin", tc.origin)
			if tc.trusted {
				r = r.WithContext(WithScope(r.Context(), domain.CustomerScope{ProjectID: 7, CustomerID: "alice"}))
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Code != tc.want {
				t.Fatalf("status=%d body=%s", w.Code, w.Body)
			}
		})
	}
}
func TestOfficialSDKClientToolsAndSchema(t *testing.T) {
	repo := &fakeRepo{}
	h := NewServer(Config{Enabled: true, Service: app.Service{Repository: repo}})
	httpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeHTTP(w, r.WithContext(WithScope(r.Context(), domain.CustomerScope{ProjectID: 7, CustomerID: "alice"})))
	}))
	defer httpServer.Close()
	ctx := context.Background()
	client := sdk.NewClient(&sdk.Implementation{Name: "test", Version: "1"}, nil)
	session, err := client.Connect(ctx, &sdk.StreamableClientTransport{Endpoint: httpServer.URL}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	listed, err := session.ListTools(ctx, nil)
	if err != nil || len(listed.Tools) != 4 {
		t.Fatalf("tools=%+v err=%v", listed, err)
	}
	result, err := session.CallTool(ctx, &sdk.CallToolParams{Name: "feedback_query", Arguments: map[string]any{}})
	if err != nil || result.IsError {
		t.Fatalf("result=%+v err=%v", result, err)
	}
	if repo.scope.CustomerID != "alice" {
		t.Fatal("lost trusted scope")
	}
	before := repo.calls
	for _, args := range []map[string]any{{"project_id": 99}, {"page_size": 1000}} {
		result, err = session.CallTool(ctx, &sdk.CallToolParams{Name: "feedback_query", Arguments: args})
		if err == nil && !result.IsError {
			t.Fatal("accepted invalid arguments")
		}
	}
	if repo.calls != before {
		t.Fatal("invalid input reached service")
	}
	for _, tool := range listed.Tools {
		raw, _ := json.Marshal(tool.InputSchema)
		if !bytes.Contains(raw, []byte(`"additionalProperties":false`)) {
			t.Fatalf("open schema: %s", raw)
		}
	}
}

type slowRepo struct{ fakeRepo }

func (r *slowRepo) Consult(ctx context.Context, _ domain.CustomerScope, _ app.ConsultInput) (any, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}
func TestExecutionDeadline(t *testing.T) {
	h := NewServer(Config{Enabled: true, Service: app.Service{Repository: &slowRepo{}}, Timeout: 30 * time.Millisecond, MaxConcurrent: 1})
	body := `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"product_consult","arguments":{"query":"question","client_message_id":"m1"}}}`
	r := httptest.NewRequest("POST", "/mcp", strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "application/json, text/event-stream")
	r = r.WithContext(WithScope(r.Context(), domain.CustomerScope{ProjectID: 7, CustomerID: "alice"}))
	w := httptest.NewRecorder()
	start := time.Now()
	h.ServeHTTP(w, r)
	if time.Since(start) > time.Second {
		t.Fatal("deadline not enforced")
	}
	if !strings.Contains(w.Body.String(), "timeout") {
		t.Fatalf("body=%s", w.Body)
	}
}

type blockingRepo struct {
	fakeRepo
	started chan struct{}
	release chan struct{}
}

func (r *blockingRepo) Consult(ctx context.Context, _ domain.CustomerScope, _ app.ConsultInput) (any, error) {
	close(r.started)
	select {
	case <-r.release:
		return "done", nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
func TestConcurrentCapacityIsBounded(t *testing.T) {
	repo := &blockingRepo{started: make(chan struct{}), release: make(chan struct{})}
	h := NewServer(Config{Enabled: true, Service: app.Service{Repository: repo}, Timeout: time.Second, MaxConcurrent: 1})
	request := func() *http.Request {
		r := httptest.NewRequest("POST", "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"product_consult","arguments":{"query":"q","client_message_id":"m"}}}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Accept", "application/json, text/event-stream")
		return r.WithContext(WithScope(r.Context(), domain.CustomerScope{ProjectID: 7, CustomerID: "alice"}))
	}
	done := make(chan struct{})
	go func() { defer close(done); h.ServeHTTP(httptest.NewRecorder(), request()) }()
	select {
	case <-repo.started:
	case <-time.After(2 * time.Second):
		t.Fatal("first request never started")
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, request())
	close(repo.release)
	<-done
	if w.Code != 429 || w.Header().Get("Retry-After") != "1" {
		t.Fatalf("status=%d headers=%v", w.Code, w.Header())
	}
}
