package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"

	"todo/middleware"
	"todo/models"
	"todo/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// AgentMessageRequest Agent 消息请求
type AgentMessageRequest struct {
	Content        string `json:"content" binding:"required"`
	ConversationID string `json:"conversation_id,omitempty"`
}

// AgentMessageResponse Agent 消息响应
type AgentMessageResponse struct {
	TurnID            string        `json:"turn_id,omitempty"`
	Status            string        `json:"status,omitempty"`
	Interrupted       bool          `json:"interrupted,omitempty"`
	CustomerMessageID uint          `json:"customer_message_id"`
	Sources           []AgentSource `json:"sources,omitempty"`
	MessageID         uint          `json:"message_id"`
	ConversationID    string        `json:"conversation_id"`
	Content           string        `json:"content"`
	SenderType        string        `json:"sender_type"`
	ToolCalls         []ToolCall    `json:"tool_calls,omitempty"`
	Confidence        float64       `json:"confidence"`
	// NeedCollect 表示本轮进入反馈信息整理流程；置信度低本身不触发反馈采集。
	NeedCollect bool `json:"need_collect,omitempty"`
	// Structured 低置信时由 Agent 总结的问题结构（PRD F-01 三字段），供客户端预填反馈表单。
	// 解析失败或 Agent 不可用时为 nil，客户端应退回提问原文。
	Structured    *AgentStructuredSummary `json:"structured,omitempty"`
	Clarification *AgentClarification     `json:"clarification,omitempty"`
}

// AgentMessageHandler 处理客户消息，触发 Agent 响应
// POST /api/v1/projects/{projectId}/feedbacks/{feedbackId}/agent-message
func AgentMessageHandler(c *gin.Context) {
	feedbackID, ok := parseFeedbackIDParam(c)
	if !ok {
		return
	}

	db := middleware.GetDB(c)
	if db == nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeDatabaseNotInit, "数据库连接未初始化", nil))
		return
	}

	// 先查反馈取真实 project_id（路由 /feedbacks/:id/agent-message 中 :id 是 feedback id）
	var feedback models.Feedback
	if err := db.Where("id = ?", feedbackID).First(&feedback).Error; err != nil {
		c.JSON(http.StatusNotFound, response.NewErrorResponse(response.CodeFeedbackNotFound, "反馈不存在", nil))
		return
	}
	projectID := feedback.ProjectID

	// 鉴权
	userID, ok := requireFeedbackProjectMember(c, db, projectID, "发送消息")
	if !ok {
		return
	}
	_ = userID

	if isAPIKeyRequest(c) {
		raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 128*1024))
		var identity struct {
			CustomUserID string `json:"custom_user_id"`
		}
		if err != nil || json.Unmarshal(raw, &identity) != nil {
			c.JSON(400, response.NewErrorResponse(response.CodeBadRequest, "请求参数错误", nil))
			return
		}
		if _, ok := requireCustomerFeedbackAccess(c, feedback, identity.CustomUserID); !ok {
			return
		}
		c.Request.Body = io.NopCloser(bytes.NewReader(raw))
		runBoundAgentMessage(c, middleware.FeedbackSessionScope{ProjectID: projectID, CustomUserID: identity.CustomUserID})
		return
	}

	var req AgentMessageRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, response.NewErrorResponse(response.CodeBadRequest, "请求参数错误: "+err.Error(), nil))
		return
	}

	// 获取或创建对话
	conv, err := GetOrCreateConversation(db, req.ConversationID, feedbackID, projectID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "创建对话失败: "+err.Error(), nil))
		return
	}

	// 存储客户消息
	customerMsg := &AgentMessageRecord{
		ConversationID: conv.ID,
		FeedbackID:     feedbackID,
		ProjectID:      projectID,
		SenderType:     "customer",
		Content:        req.Content,
	}
	if err := SaveMessage(db, customerMsg); err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "保存消息失败: "+err.Error(), nil))
		return
	}

	// 获取对话历史
	history, err := GetConversationHistory(db, conv.ID, 20)
	if err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "获取对话历史失败: "+err.Error(), nil))
		return
	}

	// 调用 Agent 处理
	agentResponse, err := processWithAgent(c, db, projectID, feedbackID, req.Content, history, conv.ID, nil)
	if err != nil {
		// Agent 失败时降级为带平台身份的兜底（保留跟进承诺）
		log.Printf("[agent-message] processWithAgent 失败 project=%d feedback=%d: %v", projectID, feedbackID, err)
		agentResponse = newAgentUnavailableResponse(err)
	}

	// 存储 Agent 回复
	applyClarification(agentResponse, history)
	agentMsg := &AgentMessageRecord{
		ConversationID: conv.ID,
		FeedbackID:     feedbackID,
		ProjectID:      projectID,
		SenderType:     "agent",
		Content:        agentResponse.Content,
		Confidence:     &agentResponse.Confidence,
	}

	if len(agentResponse.ToolCalls) > 0 {
		toolCallsJSON, _ := json.Marshal(agentResponse.ToolCalls)
		toolCallsStr := string(toolCallsJSON)
		agentMsg.ToolCalls = &toolCallsStr
	}

	// 持久化 OpenHands 会话 ID 映射，供下轮对话续用同一 OpenHands 会话
	if agentResponse.OHConversationID != "" {
		metaJSON, _ := json.Marshal(map[string]string{
			"openhands_conversation_id": agentResponse.OHConversationID,
		})
		metaStr := string(metaJSON)
		agentMsg.Metadata = &metaStr
	}
	applyAgentMessageUnresolvedMetadata(agentMsg, agentResponse.Confidence, agentResponse.Content)
	persistClarificationMetadata(agentMsg, agentResponse.Clarification)
	persistAgentSources(agentMsg, agentResponse.Sources)

	if err := SaveMessage(db, agentMsg); err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "保存Agent回复失败: "+err.Error(), nil))
		return
	}

	// 如果需要收集更多信息，创建 Feedback
	if agentResponse.NeedCollect {
		// 可以在这里触发创建 Feedback 的逻辑
		notifyProjectEvent(c, db, projectID, userID, "agent.need_collect", map[string]interface{}{
			"feedback_id":     feedbackID,
			"conversation_id": conv.ID,
			"agent_message":   agentResponse.Content,
		})
	}

	// 返回响应
	c.JSON(http.StatusOK, response.NewSuccessResponse(AgentMessageResponse{
		MessageID:         agentMsg.ID,
		CustomerMessageID: customerMsg.ID,
		ConversationID:    conv.ID,
		Content:           agentResponse.Content,
		SenderType:        "agent",
		ToolCalls:         agentResponse.ToolCalls,
		Confidence:        agentResponse.Confidence,
		NeedCollect:       agentResponse.NeedCollect,
		Structured:        agentResponse.Structured,
		Clarification:     agentResponse.Clarification,
		Sources:           agentResponse.Sources,
	}))
}

// AgentResponse Agent 响应
type AgentResponse struct {
	Sources     []AgentSource `json:"sources,omitempty"`
	Content     string        `json:"content"`
	ToolCalls   []ToolCall    `json:"tool_calls,omitempty"`
	Confidence  float64       `json:"confidence"`
	NeedCollect bool          `json:"need_collect"`
	Resolution  string        `json:"-"`
	// Structured 低置信时由 Agent 总结的问题结构，供反馈表单预填。
	Structured    *AgentStructuredSummary `json:"structured,omitempty"`
	Clarification *AgentClarification     `json:"clarification,omitempty"`
	// InferenceUnavailable distinguishes an infrastructure/model failure from a
	// genuine low-confidence product answer. The former must keep the honest
	// service-unavailable reply instead of being rewritten as a feedback draft.
	InferenceUnavailable bool `json:"-"`
	// OHConversationID OpenHands 侧会话 ID，用于持久化映射
	OHConversationID string `json:"openhands_conversation_id,omitempty"`
}

// agentUnresolvedFallbackPhrases 硬失败兜底句：命中即无法解决。
// 不含"转交 ArcOrbit 平台团队/会有专人跟进"——中置信正常答复也会带跟进承诺，不能据此判未解决。
var agentUnresolvedFallbackPhrases = []string{
	"未找到可靠依据",
	"未找到可靠结论",
	"暂无法给出准确结论",
	"当前暂时无法完成本次回答",
	"我这边没有可靠依据",
	"无法完成本次回答",
	"建议转人工处理",
	"建议您转人工",
	"建议转人工",
}

// shouldMarkAgentMessageUnresolved 判定本轮 Agent 回复是否记为未解决。
// 低置信（PRD F-03 < 0.75）或命中硬失败兜底句即未解决。
func shouldMarkAgentMessageUnresolved(confidence float64, content string) bool {
	if confidence < agentConfidenceLowThreshold {
		return true
	}
	trimmed := strings.TrimSpace(content)
	if trimmed == "" {
		return false
	}
	for _, phrase := range agentUnresolvedFallbackPhrases {
		if strings.Contains(trimmed, phrase) {
			return true
		}
	}
	return false
}

// applyAgentMessageUnresolvedMetadata 在 Agent 消息 metadata 上打 unresolved=true（可与既有 metadata 合并）。
func applyAgentMessageUnresolvedMetadata(msg *AgentMessageRecord, confidence float64, content string) {
	if msg == nil || !shouldMarkAgentMessageUnresolved(confidence, content) {
		return
	}
	meta := map[string]interface{}{}
	if msg.Metadata != nil && strings.TrimSpace(*msg.Metadata) != "" {
		_ = json.Unmarshal([]byte(*msg.Metadata), &meta)
	}
	meta["unresolved"] = true
	raw, err := json.Marshal(meta)
	if err != nil {
		return
	}
	text := string(raw)
	msg.Metadata = &text
}

// processWithAgent 使用 Agent 处理消息。
// 本地仅做正向白名单命中（问候/感谢/能力咨询/提交引导等）直接回复；
// 未命中白名单的消息一律放行 OpenHands/LLM，禁止负向启发式截胡。
func processWithAgent(c *gin.Context, db *gorm.DB, projectID, feedbackID uint, query string, history []AgentMessageRecord, conversationID string, imageUrls []string) (*AgentResponse, error) {
	return processWithAgentTurn(c, db, projectID, feedbackID, query, history, conversationID, imageUrls, nil)
}

func processWithAgentContext(ctx context.Context, db *gorm.DB, projectID, feedbackID uint, query string, history []AgentMessageRecord, conversationID string, imageUrls []string) (*AgentResponse, error) {
	return processWithAgentTurnContext(ctx, db, projectID, feedbackID, query, history, conversationID, imageUrls, nil)
}

func processWithAgentTurn(c *gin.Context, db *gorm.DB, projectID, feedbackID uint, query string, history []AgentMessageRecord, conversationID string, imageUrls []string, turn *agentTurnReceipt) (*AgentResponse, error) {
	ctx := context.Background()
	if c != nil && c.Request != nil {
		ctx = c.Request.Context()
	}
	return processWithAgentTurnContext(ctx, db, projectID, feedbackID, query, history, conversationID, imageUrls, turn)
}

func processWithAgentTurnContext(ctx context.Context, db *gorm.DB, projectID, feedbackID uint, query string, history []AgentMessageRecord, conversationID string, imageUrls []string, turn *agentTurnReceipt) (*AgentResponse, error) {
	if turn != nil && turn.ShouldInterrupt() {
		return nil, errAgentTurnInterrupted
	}
	// 本地白名单：命中才直接回复（毫秒级），返回 nil 表示放行 Agent
	// 已进入澄清后必须处理本轮补充；不能把保存的草稿当作新请求匹配固定回复。
	if len(imageUrls) == 0 && latestClarification(history) == nil {
		if localResp, _ := classifyAndRespond(query); localResp != nil {
			if turn != nil && turn.ShouldInterrupt() {
				return nil, errAgentTurnInterrupted
			}
			return localResp, nil
		}
	}
	if len(imageUrls) > 0 && (!openHandsEnabled() || getAgentServerByProject(db, projectID) == nil || !openHandsLLMConfigured(getAgentServerByProject(db, projectID))) {
		return nil, fmt.Errorf("图片尚未被模型读取：请配置支持视觉的客服模型")
	}
	query = buildClarificationContext(query, history)

	// 推理服务关闭时如实报告不可用，不用检索片段冒充模型答复。
	if !openHandsEnabled() {
		return nil, fmt.Errorf("客服推理服务未启用或尚未配置")
	}

	// 未命中本地白名单 → OpenHands 检索/对话
	agent := getAgentServerByProject(db, projectID)
	if agent == nil {
		return nil, fmt.Errorf("客服推理服务未启用或尚未配置")
	}
	// 模型密钥缺失时报告不可用，不伪装成知识库未命中。
	if !openHandsLLMConfigured(agent) {
		return nil, fmt.Errorf("客服推理服务未启用或尚未配置")
	}
	// 按项目解析 OpenHands 工作区（RepoPath > clone 落点 > OH_WORKSPACE_DIR），
	// 避免不同项目共用同一份代码副本。
	workingDir := resolveProjectWorkspaceDir(db, projectID)
	agent.requestContext = ctx
	return callOpenHandsAgentForChatTurn(nil, agent, query, conversationID, history, imageUrls, workingDir, turn)
}

// callOpenHandsAgentForChat 调用 OpenHands Agent 进行对话（真实契约）。
// OpenHands 会话 ID 持久化在本地对话最近一条 agent 消息的 metadata 中，
// 用于跨请求复用同一 OpenHands 会话。会话过期时将历史上下文注入 query，
// 确保 Agent 在新会话中仍能记住之前的对话内容。
func callOpenHandsAgentForChat(c *gin.Context, agent *OpenHandsAgent, query, conversationID string, history []AgentMessageRecord, imageUrls []string, workingDir string) (*AgentResponse, error) {
	return callOpenHandsAgentForChatTurn(c, agent, query, conversationID, history, imageUrls, workingDir, nil)
}

func callOpenHandsAgentForChatTurn(c *gin.Context, agent *OpenHandsAgent, query, conversationID string, history []AgentMessageRecord, imageUrls []string, workingDir string, turn *agentTurnReceipt) (*AgentResponse, error) {
	ohConvID := getOpenHandsConversationID(history)
	if ohConvID == "" && turn != nil {
		ohConvID = turn.LatestOpenHandsConversationID(conversationID)
	}

	// 将历史对话注入到 query 中，确保即使 OpenHands 会话过期重建，Agent 仍拥有完整上下文
	queryWithContext := buildQueryWithHistory(query, history, 20)
	// 最外层注入 ArcOrbit 人设（身份/体验/严谨性），内层注入置信度自评要求（PRD F-03）。
	result, err := callOpenHandsAgentSyncForTurn(agent, buildArcOrbitAgentPrompt(buildAgentQueryWithConfidenceInstruction(queryWithContext)), ohConvID, imageUrls, workingDir, turn)
	if err != nil {
		return nil, err
	}

	content, confidence := parseAgentConfidence(result.Content)
	content, resolution := parseAgentResolution(content)
	content, sources := parseVerifiedAgentSources(content, workingDir)
	// 低置信时模型会附带 [summary] 结构化问题总结；无论解析与否都要剥离协议残留。
	structured, content := parseAgentStructuredSummary(content)
	needCollect := confidence < agentConfidenceLowThreshold
	if resolution == "unresolved" || resolution == "feedback_requested" {
		needCollect = true
	}
	return &AgentResponse{
		Content:          content,
		Sources:          sources,
		Confidence:       confidence,
		NeedCollect:      needCollect,
		Resolution:       resolution,
		Structured:       structured,
		OHConversationID: result.ConversationID,
	}, nil
}

// getOpenHandsConversationID 从消息记录中恢复 OpenHands 会话 ID
func getOpenHandsConversationID(history []AgentMessageRecord) string {
	for i := len(history) - 1; i >= 0; i-- {
		msg := history[i]
		if msg.SenderType != "agent" || msg.Metadata == nil {
			continue
		}
		var meta struct {
			OpenHandsConversationID string `json:"openhands_conversation_id"`
		}
		if json.Unmarshal([]byte(*msg.Metadata), &meta) == nil && meta.OpenHandsConversationID != "" {
			return meta.OpenHandsConversationID
		}
	}
	return ""
}

// processWithLocalLLM 使用本地 LLM 处理（降级方案）
func processWithLocalLLM(db *gorm.DB, projectID uint, query string, history []AgentMessageRecord) (*AgentResponse, error) {
	// 本地代码搜索（DB 故障上抛，不得吞成"无结果"）
	results, err := searchCodeChunksBySQL(db, projectID, query, 5)
	if err != nil {
		return nil, fmt.Errorf("本地代码检索失败: %w", err)
	}

	if len(results) == 0 {
		return &AgentResponse{
			Content:     arcOrbitAgentNoResultReply(),
			Confidence:  0,
			NeedCollect: true,
		}, nil
	}

	// 本地检索有结果：confidence 0.7 低于低置信阈值 0.75，NeedCollect 与 OpenHands 路径
	// 用同一阈值判定，保持与 shouldMarkAgentMessageUnresolved 的 unresolved 标记一致
	//（0.7 < 0.75 时后端标 unresolved，前端也应触发 need_collect 引导客户补充）。
	const localSearchConfidence = 0.7
	return &AgentResponse{
		Content:     buildLocalSearchReply(results),
		Confidence:  localSearchConfidence,
		NeedCollect: localSearchConfidence < agentConfidenceLowThreshold,
	}, nil
}

// GetAgentConversationsHandler 获取反馈关联的对话列表
// GET /api/v1/projects/{projectId}/feedbacks/{feedbackId}/agent-conversations
func GetAgentConversationsHandler(c *gin.Context) {
	feedbackID, ok := parseFeedbackIDParam(c)
	if !ok {
		return
	}

	db := middleware.GetDB(c)
	if db == nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeDatabaseNotInit, "数据库连接未初始化", nil))
		return
	}

	// 路由 /feedbacks/:id/agent-conversations 的 :id 是 feedbackID，
	// 项目归属需从 feedback 记录取得后再鉴权。
	var feedback models.Feedback
	if err := db.First(&feedback, feedbackID).Error; err != nil {
		if gorm.ErrRecordNotFound == err {
			c.JSON(http.StatusNotFound, response.NewErrorResponse(response.CodeFeedbackNotFound, "反馈不存在", nil))
			return
		}
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeFeedbackQueryFailed, "查询反馈失败: "+err.Error(), nil))
		return
	}

	_, ok = requireFeedbackProjectMember(c, db, feedback.ProjectID, "查看对话")
	if !ok {
		return
	}

	convs, err := GetFeedbackConversations(db, feedbackID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "获取对话列表失败: "+err.Error(), nil))
		return
	}

	c.JSON(http.StatusOK, response.NewSuccessResponse(convs))
}

// GetAgentConversationMessagesHandler 获取对话消息列表
// GET /agent-conversations/:conversationId/messages
func GetAgentConversationMessagesHandler(c *gin.Context) {
	conversationID := strings.TrimSpace(c.Param("conversationId"))
	if conversationID == "" {
		c.JSON(http.StatusBadRequest, response.NewErrorResponse(response.CodeBadRequest, "缺少对话ID", nil))
		return
	}

	db := middleware.GetDB(c)
	if db == nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeDatabaseNotInit, "数据库连接未初始化", nil))
		return
	}

	// 该路由只包含 conversationId；反馈归属已固化在对话记录中。
	// 先根据对话取得 project scope，再以项目成员身份做最终授权。
	var conversation AgentConversation
	if err := db.Where("id = ?", conversationID).First(&conversation).Error; err != nil {
		if gorm.ErrRecordNotFound == err {
			c.JSON(http.StatusNotFound, response.NewErrorResponse(response.CodeBadRequest, "对话不存在", nil))
			return
		}
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "查询对话失败: "+err.Error(), nil))
		return
	}

	_, ok := requireFeedbackProjectMember(c, db, conversation.ProjectID, "查看消息")
	if !ok {
		return
	}

	messages, err := GetConversationMessages(db, conversationID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "获取消息列表失败: "+err.Error(), nil))
		return
	}

	c.JSON(http.StatusOK, response.NewSuccessResponse(messages))
}

// GetFeedbackAgentMessagesHandler 获取反馈关联的所有 Agent 消息（供 chat-widget 加载历史）
// GET /api/v2/feedbacks/:id/agent-messages
func GetFeedbackAgentMessagesHandler(c *gin.Context) {
	feedbackID, ok := parseFeedbackIDParam(c)
	if !ok {
		return
	}

	db := middleware.GetDB(c)
	if db == nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeDatabaseNotInit, "数据库连接未初始化", nil))
		return
	}

	var messages []AgentMessageRecord
	if err := db.Where("feedback_id = ?", feedbackID).
		Order("created_at ASC").
		Find(&messages).Error; err != nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "获取消息列表失败: "+err.Error(), nil))
		return
	}

	type MessageView struct {
		ID         uint     `json:"id"`
		Sender     string   `json:"sender"`
		Content    string   `json:"content"`
		CreatedAt  string   `json:"created_at"`
		Confidence *float64 `json:"confidence,omitempty"`
	}

	views := make([]MessageView, 0, len(messages))
	for _, m := range messages {
		sender := "customer"
		switch m.SenderType {
		case "agent", "developer":
			sender = m.SenderType
		case "customer":
			sender = "customer"
		default:
			sender = m.SenderType
		}
		views = append(views, MessageView{
			ID:         m.ID,
			Sender:     sender,
			Content:    m.Content,
			CreatedAt:  m.CreatedAt.Format("2006-01-02T15:04:05Z07:00"),
			Confidence: m.Confidence,
		})
	}

	c.JSON(http.StatusOK, response.NewSuccessResponse(views))
}

// syncDeveloperReplyToAgentMessages 将开发者回复写入反馈关联的智能客服会话，
// 使客户在会话面板能看到客服跟进。会话按 feedback_id 显式查询（P3：替代反查最近消息），
// 取最新一条；无关联会话时静默跳过——客服回复仍落 feedback_messages，只是不进会话视图。
func syncDeveloperReplyToAgentMessages(db *gorm.DB, feedback models.Feedback, content string, sourceMessageID ...uint) {
	convs, err := GetFeedbackConversations(db, feedback.ID)
	if err != nil || len(convs) == 0 {
		// 无关联会话：不编造 conversation_id，客服回复保留在 feedback_messages 即可。
		return
	}
	// GetFeedbackConversations 按 created_at DESC 返回，取最新会话。
	convID := convs[0].ID
	agentMsg := &AgentMessageRecord{
		ConversationID: convID,
		FeedbackID:     feedback.ID,
		ProjectID:      feedback.ProjectID,
		SenderType:     "developer",
		Content:        content,
	}
	if len(sourceMessageID) > 0 {
		raw, _ := json.Marshal(map[string]uint{"feedback_message_id": sourceMessageID[0]})
		text := string(raw)
		agentMsg.Metadata = &text
	}
	db.Create(agentMsg)
}
