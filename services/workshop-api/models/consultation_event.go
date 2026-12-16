package models

import "time"

// ConsultationEvent is the account inbox outbox. It is kept outside the
// project broadcast log, including when older Workshop instances are running.
type ConsultationEvent struct {
	ID        uint64    `gorm:"primaryKey;autoIncrement;index:idx_consultation_events_inbox,priority:2"`
	UserID    uint      `gorm:"not null;index:idx_consultation_events_inbox,priority:1"`
	ProjectID uint      `gorm:"not null"`
	Data      []byte    `gorm:"type:jsonb;not null"`
	CreatedAt time.Time `gorm:"autoCreateTime;index"`
}
