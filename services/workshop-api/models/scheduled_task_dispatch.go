package models

// ScheduledTaskDispatch preserves a creation receipt, including after task deletion.
type ScheduledTaskDispatch struct {
	CreatorID   uint   `gorm:"primaryKey;autoIncrement:false"`
	RequestID   string `gorm:"primaryKey;size:64"`
	Fingerprint string `gorm:"not null;size:64"`
	TaskID      uint   `gorm:"not null"`
}
