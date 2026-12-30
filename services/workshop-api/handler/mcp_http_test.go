package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	app "todo/application/support"
	"todo/mcp"
	"todo/middleware"
	"todo/models"
)

type mcpTestTransport struct {
	project  uint
	secret   string
	customer string
}

func (tr mcpTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	r := req.Clone(req.Context())
	r.Header = req.Header.Clone()
	r.Header.Set("X-Auth-Type", "feedback_session")
	r.Header.Set("X-Feedback-Gateway-Secret", tr.secret)
	r.Header.Set("X-Feedback-Project-ID", fmt.Sprint(tr.project))
	r.Header.Set("X-Feedback-Custom-User-ID", tr.customer)
	r.Header.Set("X-Feedback-Session-ID", "session-1")
	return http.DefaultTransport.RoundTrip(r)
}
func TestMCPAuthenticatedHTTPFeedbackRoundTrip(t *testing.T) {
	secret := strings.Repeat("s", 32)
	t.Setenv("FEEDBACK_GATEWAY_SHARED_SECRET", secret)
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.MCPFeedbackDraft{}, &models.ProjectEvent{}); err != nil {
		t.Fatal(err)
	}
	f := seedFeedbackWorkflowFixture(t, db)
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(middleware.ExtractFeedbackSessionScope())
	r.Any("/mcp", newMCPHTTPHandler(mcp.Config{Enabled: true, Service: app.Service{Repository: MCPBackend{DB: db}}}))
	// Forged identity without the trusted gateway secret is rejected before parsing.
	forged := httptest.NewRequest("POST", "/mcp", bytes.NewBufferString(`{}`))
	forged.Header.Set("X-Auth-Type", "feedback_session")
	forged.Header.Set("X-Feedback-Project-ID", fmt.Sprint(f.project.ID))
	forged.Header.Set("X-Feedback-Custom-User-ID", "alice")
	forged.Header.Set("X-Feedback-Session-ID", "fake")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, forged)
	if w.Code != 401 {
		t.Fatalf("forged status=%d", w.Code)
	}
	server := httptest.NewServer(r)
	defer server.Close()
	ctx := context.Background()
	client := sdk.NewClient(&sdk.Implementation{Name: "external-app", Version: "1"}, nil)
	session, err := client.Connect(ctx, &sdk.StreamableClientTransport{Endpoint: server.URL + "/mcp", HTTPClient: &http.Client{Transport: mcpTestTransport{f.project.ID, secret, "alice"}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	call := func(name string, args any) map[string]any {
		t.Helper()
		result, e := session.CallTool(ctx, &sdk.CallToolParams{Name: name, Arguments: args})
		if e != nil || result.IsError {
			t.Fatalf("%s result=%+v err=%v", name, result, e)
		}
		raw, _ := json.Marshal(result.StructuredContent)
		var envelope map[string]any
		if e = json.Unmarshal(raw, &envelope); e != nil {
			t.Fatal(e)
		}
		return envelope
	}
	draft := call("feedback_draft", map[string]any{"title": "导出失败", "content": "点击导出报错", "client_request_id": "http-draft"})["data"].(map[string]any)
	submitted := call("feedback_confirm_submit", map[string]any{"draft_id": draft["draft_id"], "draft_hash": draft["draft_hash"], "confirm": true})["data"].(map[string]any)
	queried := call("feedback_query", map[string]any{"feedback_id": submitted["id"]})["data"].([]any)
	if len(queried) != 1 || queried[0].(map[string]any)["id"] != submitted["id"] {
		t.Fatalf("query=%+v", queried)
	}
	var events int64
	db.Model(&models.ProjectEvent{}).Count(&events)
	if events != 2 {
		t.Fatalf("events=%d", events)
	}
}
