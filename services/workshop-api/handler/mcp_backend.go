package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
	app "todo/application/support"
	"todo/database"
	domain "todo/domain/support"
	"todo/mcp"
	"todo/middleware"
	"todo/models"
)

// MCPBackend is the infrastructure adapter for the customer support application
// ports. Existing feedback/message transactions remain authoritative.
type MCPBackend struct{ DB *gorm.DB }

func (b MCPBackend) db(ctx context.Context) (*gorm.DB, error) {
	db := b.DB
	if db == nil {
		db = database.GetDB()
	}
	if db == nil {
		return nil, domain.ErrUnavailable
	}
	return db.WithContext(ctx), nil
}
func inCustomerScope(db *gorm.DB, s domain.CustomerScope) *gorm.DB {
	return db.Where("project_id = ? AND custom_user_id = ?", s.ProjectID, s.CustomerID)
}
func digest(value []byte) string { sum := sha256.Sum256(value); return hex.EncodeToString(sum[:]) }
func draftView(d models.MCPFeedbackDraft, in app.DraftInput) app.DraftView {
	return app.DraftView{DraftID: d.ID, DraftHash: d.RequestHash, Title: in.Title, Content: in.Content, ConversationID: in.ConversationID, ExpiresAt: d.ExpiresAt}
}
func customerFeedbackView(f models.Feedback) app.FeedbackView {
	return app.FeedbackView{ID: f.ID, ShortID: f.ShortID, Title: f.Title, Content: f.Content, Status: customerStatusFromFeedback(f), CreatedAt: f.CreatedAt}
}
func (b MCPBackend) Prepare(ctx context.Context, s domain.CustomerScope, in app.DraftInput) (app.DraftView, error) {
	db, err := b.db(ctx)
	if err != nil {
		return app.DraftView{}, err
	}
	if in.ConversationID != "" {
		var conv AgentConversation
		if err = db.Where("id = ? AND project_id = ? AND custom_user_id = ?", in.ConversationID, s.ProjectID, s.CustomerID).First(&conv).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				err = domain.ErrNotFound
			}
			return app.DraftView{}, err
		}
	}
	raw, err := json.Marshal(in)
	if err != nil {
		return app.DraftView{}, err
	}
	// Hash a structured tuple, so arbitrary customer/key delimiters cannot alias.
	identity, _ := json.Marshal([]any{"mcp-draft", s.ProjectID, s.CustomerID, in.ClientRequestID})
	d := models.MCPFeedbackDraft{ID: digest(identity), ProjectID: s.ProjectID, CustomUserID: s.CustomerID, RequestHash: digest(raw), Payload: string(raw), ExpiresAt: time.Now().UTC().Add(24 * time.Hour)}
	if err = db.Clauses(clause.OnConflict{DoNothing: true}).Create(&d).Error; err != nil {
		return app.DraftView{}, err
	}
	var stored models.MCPFeedbackDraft
	if err = inCustomerScope(db, s).First(&stored, "id = ?", d.ID).Error; err != nil {
		return app.DraftView{}, err
	}
	if stored.RequestHash != d.RequestHash {
		return app.DraftView{}, domain.ErrConflict
	}
	return draftView(stored, in), nil
}
func (b MCPBackend) Submit(ctx context.Context, s domain.CustomerScope, in app.SubmitInput) (app.FeedbackView, error) {
	db, err := b.db(ctx)
	if err != nil {
		return app.FeedbackView{}, err
	}
	var out models.Feedback
	err = db.Transaction(func(tx *gorm.DB) error {
		var d models.MCPFeedbackDraft
		if err := inCustomerScope(tx, s).Clauses(clause.Locking{Strength: "UPDATE"}).First(&d, "id = ?", in.DraftID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return domain.ErrNotFound
			}
			return err
		}
		if !in.Confirm {
			return domain.ErrInvalid
		}
		if d.RequestHash != in.DraftHash {
			return domain.ErrConflict
		}
		if d.SubmittedFeedbackID != nil {
			return inCustomerScope(tx, s).First(&out, "id = ?", *d.SubmittedFeedbackID).Error
		}
		if !time.Now().Before(d.ExpiresAt) {
			return domain.ErrExpired
		}
		var payload app.DraftInput
		if err := json.Unmarshal([]byte(d.Payload), &payload); err != nil {
			return err
		}
		if err := domain.ValidateFeedback(payload.Title, payload.Content); err != nil {
			return err
		}
		data := `{"clarification":{"confirmed":true},"source":"mcp"}`
		req := CreateFeedbackFromSessionRequest{Title: payload.Title, Content: payload.Content, ConversationID: payload.ConversationID, ClientRequestID: "mcp:" + d.ID, Data: json.RawMessage(data)}
		var message models.FeedbackMessage
		var replay bool
		var err error
		out, message, replay, err = createSessionFeedback(tx, middleware.FeedbackSessionScope{ProjectID: s.ProjectID, CustomUserID: s.CustomerID}, req, &data, nil)
		if err != nil {
			if errors.Is(err, errConversationCreationScope) {
				return domain.ErrNotFound
			}
			return err
		}
		if err = tx.Model(&d).Update("submitted_feedback_id", out.ID).Error; err != nil {
			return err
		}
		if !replay {
			if err = recordProjectEvent(nil, tx, s.ProjectID, 0, "feedback.created", buildFeedbackResponse(out)); err != nil {
				return err
			}
			if err = recordProjectEvent(nil, tx, s.ProjectID, 0, "feedback.message.created", buildFeedbackMessageResponse(message)); err != nil {
				return err
			}
		}
		return nil
	})
	return customerFeedbackView(out), err
}
func (b MCPBackend) Query(ctx context.Context, s domain.CustomerScope, in app.QueryInput) ([]app.FeedbackView, error) {
	db, err := b.db(ctx)
	if err != nil {
		return nil, err
	}
	q := inCustomerScope(db.Model(&models.Feedback{}), s)
	if in.FeedbackID != 0 {
		q = q.Where("id = ?", in.FeedbackID)
	}
	var fs []models.Feedback
	if err = q.Order("created_at DESC, id DESC").Offset((in.Page - 1) * in.PageSize).Limit(in.PageSize).Find(&fs).Error; err != nil {
		return nil, err
	}
	if in.FeedbackID != 0 && len(fs) == 0 {
		return nil, domain.ErrNotFound
	}
	out := make([]app.FeedbackView, 0, len(fs))
	for _, f := range fs {
		out = append(out, customerFeedbackView(f))
	}
	return out, nil
}
func (b MCPBackend) Consult(ctx context.Context, s domain.CustomerScope, in app.ConsultInput) (any, error) {
	db, err := b.db(ctx)
	if err != nil {
		return nil, err
	}
	out, err := executeTextSupportTurn(ctx, db, standaloneScope{ProjectID: s.ProjectID, CustomUserID: s.CustomerID}, AgentMessageRequestSession{Content: in.Query, ConversationID: in.ConversationID, ClientMessageID: in.ClientMessageID}, false)
	out.ToolCalls = nil
	return out, err
}
func mcpConfig() (mcp.Config, error) {
	cfg := mcp.Config{Enabled: os.Getenv("WORKSHOP_MCP_ENABLED") == "true", Service: app.Service{Repository: MCPBackend{}}, AllowedOrigins: mcp.ParseOrigins(os.Getenv("WORKSHOP_MCP_ALLOWED_ORIGINS"))}
	if !cfg.Enabled {
		return cfg, nil
	}
	if v := os.Getenv("WORKSHOP_MCP_TIMEOUT"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil || d < time.Second || d > 180*time.Second {
			return cfg, fmt.Errorf("invalid WORKSHOP_MCP_TIMEOUT")
		}
		cfg.Timeout = d
	}
	for _, setting := range []struct {
		name     string
		min, max int
		set      func(int)
	}{{"WORKSHOP_MCP_MAX_BYTES", 1024, 262144, func(n int) { cfg.MaxBytes = int64(n) }}, {"WORKSHOP_MCP_MAX_CONCURRENT", 1, 128, func(n int) { cfg.MaxConcurrent = n }}} {
		if v := os.Getenv(setting.name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < setting.min || n > setting.max {
				return cfg, fmt.Errorf("invalid %s", setting.name)
			}
			setting.set(n)
		}
	}
	return cfg, nil
}
func MCPHTTPHandler() gin.HandlerFunc {
	cfg, err := mcpConfig()
	if err != nil {
		log.Printf("[support-mcp] disabled: %v", err)
		cfg.Enabled = false
	}
	return newMCPHTTPHandler(cfg)
}
func newMCPHTTPHandler(cfg mcp.Config) gin.HandlerFunc {
	adapter := mcp.NewServer(cfg)
	return func(c *gin.Context) {
		if !cfg.Enabled {
			c.Status(http.StatusNotFound)
			c.Abort()
			return
		}
		scope, ok := middleware.RequireFeedbackSessionScope(c)
		if !ok {
			c.Abort()
			return
		}
		ctx := mcp.WithScope(c.Request.Context(), domain.CustomerScope{ProjectID: scope.ProjectID, CustomerID: scope.CustomUserID})
		adapter.ServeHTTP(c.Writer, c.Request.WithContext(ctx))
		c.Abort()
	}
}
