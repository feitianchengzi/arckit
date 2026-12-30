package handler

import (
	"gorm.io/gorm"
	"todo/middleware"
	"todo/models"
)

// createSessionFeedback is the shared application transaction for SDK and MCP.
func createSessionFeedback(db *gorm.DB, scope middleware.FeedbackSessionScope, req CreateFeedbackFromSessionRequest, data *string, attachments []models.FeedbackMessageAttachment) (models.Feedback, models.FeedbackMessage, bool, error) {
	shortID, err := ensureFeedbackShortID(db, "")
	if err != nil {
		return models.Feedback{}, models.FeedbackMessage{}, false, err
	}

	customUserID := scope.CustomUserID
	feedback := models.Feedback{
		ProjectID:    scope.ProjectID,
		ShortID:      shortID,
		Title:        req.Title,
		Content:      req.Content,
		Status:       feedbackStatusFromData(data, models.FeedbackStatusPending),
		CustomUserID: &customUserID,
		Data:         data,
	}
	var initialMessage models.FeedbackMessage
	replay := false
	err = db.Transaction(func(tx *gorm.DB) error {
		receiptID, existingRequest, err := lockFeedbackRequest(tx, scope.ProjectID, scope.CustomUserID, req.ClientRequestID, req)
		if err != nil {
			return err
		}
		if existingRequest != nil {
			existing := existingRequest
			feedback = *existing
			replay = true
			return nil
		}

		existing, err := lockConversationForFeedback(tx, req.ConversationID, scope.ProjectID, scope.CustomUserID)
		if err != nil {
			return err
		}
		if existing != nil {
			feedback = *existing
			replay = true
			return finishFeedbackRequest(tx, receiptID, feedback.ID)
		}
		if err := tx.Create(&feedback).Error; err != nil {
			if isUniqueViolation(err, "uniq_feedback_short_id") {
				return errFeedbackShortIDExists
			}
			return err
		}
		initialMessage, err = createFeedbackMessageRecord(
			tx,
			feedback,
			models.FeedbackMessageSenderCustomer,
			nil,
			&customUserID,
			nil,
			models.FeedbackMessageTypeText,
			req.Content,
			initialFeedbackMessageMetadata(false),
			attachments,
		)
		if err != nil {
			return err
		}
		if err := linkStandaloneConversationToFeedback(tx, req.ConversationID, feedback.ID, scope.ProjectID, scope.CustomUserID); err != nil {
			return err
		}
		if err := finishFeedbackRequest(tx, receiptID, feedback.ID); err != nil {
			return err
		}
		return createFeedbackNotificationsForMessage(tx, feedback, initialMessage)
	})
	return feedback, initialMessage, replay, err
}
