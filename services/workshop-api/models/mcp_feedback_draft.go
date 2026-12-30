package models

import "time"

// MCPFeedbackDraft is immutable; the only lifecycle write is its submission receipt.
// Customer identity comes from an authenticated session, not the serialized payload.
type MCPFeedbackDraft struct {
	ID                  string `gorm:"primaryKey;type:varchar(64)"`
	ProjectID           uint   `gorm:"index:idx_mcp_draft_customer,priority:1;not null"`
	CustomUserID        string `gorm:"index:idx_mcp_draft_customer,priority:2;not null;type:varchar(128)"`
	RequestHash         string `gorm:"not null;type:varchar(64)"`
	Payload             string `gorm:"type:jsonb;not null"`
	SubmittedFeedbackID *uint
	ExpiresAt           time.Time `gorm:"not null;index"`
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

func (MCPFeedbackDraft) TableName() string { return "mcp_feedback_drafts" }
