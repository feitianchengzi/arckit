package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	domain "todo/domain/support"
)

// executeTextSupportTurn runs MCP text consultation using the existing inference
// and message persistence helpers. SDK entrypoints retain their interruptible
// AgentTurn lifecycle. A complete MCP turn and its receipt commit together.
func executeTextSupportTurn(ctx context.Context, db *gorm.DB, scope standaloneScope, req AgentMessageRequestSession, fallback bool) (AgentMessageResponse, error) {
	zero := AgentMessageResponse{}
	if err := validateAgentMedia(req.Content, nil, ""); err != nil {
		return zero, domain.ErrInvalid
	}
	db = db.WithContext(ctx)
	turn, err := beginSupportTurn(db, fmt.Sprintf("%d/%s/standalone", scope.ProjectID, scope.CustomUserID), req)
	if err != nil {
		return zero, fmt.Errorf("%w: %v", domain.ErrConflict, err)
	}
	defer turn.Rollback()
	if turn.Replay != nil {
		return *turn.Replay, nil
	}
	db = turn.DB
	if req.ConversationID != "" {
		var found AgentConversation
		if err = db.Where("id = ? AND project_id = ? AND custom_user_id = ? AND feedback_id = 0", req.ConversationID, scope.ProjectID, scope.CustomUserID).First(&found).Error; err != nil {
			return zero, domain.ErrNotFound
		}
	}
	var conv *AgentConversation
	if req.NewConversation && req.ConversationID == "" {
		conv, err = CreateStandaloneConversation(db, scope.ProjectID, scope.CustomUserID)
	} else {
		conv, err = GetOrCreateStandaloneConversation(db, req.ConversationID, scope.ProjectID, scope.CustomUserID)
	}
	if err != nil {
		return zero, err
	}
	if err = db.Clauses(clause.Locking{Strength: "UPDATE"}).First(conv, "id = ?", conv.ID).Error; err != nil {
		return zero, err
	}
	customer := &AgentMessageRecord{ConversationID: conv.ID, ProjectID: scope.ProjectID, SenderType: "customer", Content: req.Content}
	if err = SaveMessage(db, customer); err != nil {
		return zero, err
	}
	history, err := GetConversationHistory(db, conv.ID, 20)
	if err != nil {
		return zero, err
	}
	response, err := processWithAgentContext(ctx, db, scope.ProjectID, 0, req.Content, history, conv.ID, nil)
	if err != nil {
		if !fallback {
			if ctx.Err() != nil {
				return zero, ctx.Err()
			}
			return zero, domain.ErrUnavailable
		}
		response = &AgentResponse{Content: arcOrbitAgentUnavailableReply(), Confidence: 0, NeedCollect: true}
	}
	applyClarification(response, history)
	agent := &AgentMessageRecord{ConversationID: conv.ID, ProjectID: scope.ProjectID, SenderType: "agent", Content: response.Content, Confidence: &response.Confidence}
	if len(response.ToolCalls) > 0 {
		raw, _ := json.Marshal(response.ToolCalls)
		v := string(raw)
		agent.ToolCalls = &v
	}
	if response.OHConversationID != "" {
		raw, _ := json.Marshal(map[string]string{"openhands_conversation_id": response.OHConversationID})
		v := string(raw)
		agent.Metadata = &v
	}
	applyAgentMessageUnresolvedMetadata(agent, response.Confidence, response.Content)
	persistClarificationMetadata(agent, response.Clarification)
	persistAgentSources(agent, response.Sources)
	if err = SaveMessage(db, agent); err != nil {
		return zero, err
	}
	out := AgentMessageResponse{MessageID: agent.ID, CustomerMessageID: customer.ID, ConversationID: conv.ID, Content: response.Content, SenderType: "agent", ToolCalls: response.ToolCalls, Confidence: response.Confidence, NeedCollect: response.NeedCollect, Structured: response.Structured, Clarification: response.Clarification, Sources: response.Sources}
	if err = turn.Complete(out); err != nil {
		return zero, err
	}
	return out, nil
}
