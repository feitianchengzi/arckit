package models

import "time"

// TaskConsultation owns the shared exchange. A linked task is only a reference.
type TaskConsultation struct {
	ID              uint       `json:"id" gorm:"primaryKey"`
	ProjectID       uint       `json:"project_id" gorm:"not null;index:idx_consultation_project"`
	RequesterID     uint       `json:"requester_id" gorm:"not null;uniqueIndex:uniq_consultation_create,priority:1"`
	ExpertID        uint       `json:"expert_id" gorm:"not null;index"`
	RelatedTaskID   *uint      `json:"related_task_id" gorm:"index"`
	Subject         string     `json:"subject" gorm:"size:180;not null"`
	WaitingForID    *uint      `json:"waiting_for_id"`
	Revision        uint       `json:"revision" gorm:"not null"`
	MessageSequence uint       `json:"message_sequence" gorm:"not null"`
	RequesterRead   uint       `json:"-" gorm:"not null"`
	ExpertRead      uint       `json:"-" gorm:"not null"`
	CreateRequestID string     `json:"-" gorm:"size:120;not null;uniqueIndex:uniq_consultation_create,priority:2"`
	CreateDigest    string     `json:"-" gorm:"size:64;not null"`
	CloseRequestID  string     `json:"-" gorm:"size:120;not null"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
	ClosedAt        *time.Time `json:"closed_at"`
}

type TaskConsultationMessage struct {
	ID             uint      `json:"id" gorm:"primaryKey"`
	ConsultationID uint      `json:"consultation_id" gorm:"not null;uniqueIndex:uniq_consultation_sequence,priority:1;uniqueIndex:uniq_consultation_reply,priority:1"`
	Sequence       uint      `json:"sequence" gorm:"not null;uniqueIndex:uniq_consultation_sequence,priority:2"`
	AuthorID       uint      `json:"author_id" gorm:"not null;uniqueIndex:uniq_consultation_reply,priority:2"`
	AuthorName     string    `json:"author_name" gorm:"not null"`
	Content        string    `json:"content" gorm:"type:text;not null"`
	RequestID      string    `json:"-" gorm:"size:120;not null;uniqueIndex:uniq_consultation_reply,priority:3"`
	BaseRevision   uint      `json:"-" gorm:"not null"`
	CreatedAt      time.Time `json:"created_at"`
}
