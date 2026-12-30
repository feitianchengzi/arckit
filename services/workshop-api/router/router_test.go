package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func hasRoute(engine *gin.Engine, method string, path string) bool {
	for _, route := range engine.Routes() {
		if route.Method == method && route.Path == path {
			return true
		}
	}
	return false
}

func requireRoute(t *testing.T, engine *gin.Engine, method string, path string) {
	t.Helper()
	if !hasRoute(engine, method, path) {
		t.Fatalf("route %s %s is not registered", method, path)
	}
}

func forbidRoute(t *testing.T, engine *gin.Engine, method string, path string) {
	t.Helper()
	if hasRoute(engine, method, path) {
		t.Fatalf("route %s %s should not be registered", method, path)
	}
}

func TestFeedbackWorkflowRoutesAreV2Only(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := SetupRouter("workshop")

	requireRoute(t, engine, http.MethodPost, "/workshop/v1/apikey/feedbacks")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/apikey/feedbacks")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/projects")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/oss/credentials")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/apikey/feedback-sessions")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/apikey/feedbacks/upload-policies")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/feedbacks/oss/credentials")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedback-sessions")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/upload-policies")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/feedback-notifications")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedback-notifications/read")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/feedback-subscription")
	requireRoute(t, engine, http.MethodPut, "/workshop/v2/user/feedback-subscription")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/feedbacks/:id")

	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/feedbacks/:id/attachments/:attachment_id/oss/credentials")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/convert-to-task")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/ignore")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/restore")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/user/feedbacks/:id/triage")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/user/tasks/attachments/:id/oss/credentials")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/apikey/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/feedbacks/:id/attachments/:attachment_id/oss/credentials")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/tasks/attachments/:id/oss/credentials")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/feedback-notifications")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/apikey/feedback-notifications/read")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/feedback/oss/credentials")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/feedback/notifications")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/feedback/notifications/read")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/feedback/upload-policies")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/feedback/feedbacks")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/feedback/feedbacks")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/feedback/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/feedback/feedbacks/:id/messages")
	requireRoute(t, engine, http.MethodGet, "/workshop/v2/feedback/feedbacks/:id/attachments/:attachment_id/oss/credentials")

	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/feedbacks/:id/messages")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/feedbacks/:id")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v2/apikey/feedbacks/:id")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/user/feedbacks/:id/messages")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/feedbacks/:id/attachments/:attachment_id/oss/credentials")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/user/feedbacks/:id/convert-to-task")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/user/feedbacks/:id/ignore")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/user/feedbacks/:id/restore")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/tasks/attachments/:id/oss/credentials")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/apikey/feedbacks/:id/messages")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/apikey/feedbacks/:id/messages")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/apikey/feedbacks/:id/attachments/:attachment_id/oss/credentials")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/apikey/feedback-sessions")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/apikey/feedbacks/upload-policies")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/apikey/feedbacks/oss/credentials")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/user/feedback-sessions")
	forbidRoute(t, engine, http.MethodPost, "/workshop/v1/feedback/feedbacks")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/feedback-notifications")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/user/feedback-subscription")
	forbidRoute(t, engine, http.MethodPut, "/workshop/v1/user/feedback-subscription")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/apikey/feedback-notifications")
	forbidRoute(t, engine, http.MethodGet, "/workshop/v1/feedback/notifications")
}

func TestTaskNotificationPreferenceRoutesAreUserOnly(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := SetupRouter("workshop")

	for _, version := range []string{"v1", "v2"} {
		base := "/workshop/" + version
		requireRoute(t, engine, http.MethodGet, base+"/user/task-notification-preference")
		requireRoute(t, engine, http.MethodPut, base+"/user/task-notification-preference")
		forbidRoute(t, engine, http.MethodGet, base+"/apikey/task-notification-preference")
		forbidRoute(t, engine, http.MethodPut, base+"/apikey/task-notification-preference")
	}
}

func TestProjectDetailRoutesSupportAuthenticatedDeepLinks(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := SetupRouter("workshop")

	for _, version := range []string{"v1", "v2"} {
		base := "/workshop/" + version
		requireRoute(t, engine, http.MethodGet, base+"/user/projects/:id")
		requireRoute(t, engine, http.MethodGet, base+"/apikey/projects/:id")
	}
}

func TestMCPIsOnlyExposedOnV2FeedbackScope(t *testing.T) {
	t.Setenv("WORKSHOP_MCP_ENABLED", "false")
	gin.SetMode(gin.TestMode)
	engine := SetupRouter("workshop")
	requireRoute(t, engine, http.MethodPost, "/workshop/v2/feedback/mcp")
	for _, path := range []string{"/workshop/v1/feedback/mcp", "/workshop/v2/public/mcp", "/workshop/v2/user/mcp", "/workshop/v2/apikey/mcp"} {
		forbidRoute(t, engine, http.MethodPost, path)
	}
	req := httptest.NewRequest(http.MethodPost, "/workshop/v2/feedback/mcp", nil)
	w := httptest.NewRecorder()
	engine.ServeHTTP(w, req)
	if w.Code != 404 {
		t.Fatalf("disabled endpoint status=%d", w.Code)
	}
}
