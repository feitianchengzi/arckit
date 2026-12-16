package realtime

import (
	"encoding/json"
	"strconv"
	"time"

	"todo/models"

	"gorm.io/gorm"
)

const consultationNotifyChannel = "workshop_consultation_events"

// ConsultationHub rooms are keyed by authenticated Workshop user IDs.
var ConsultationHub = NewHub()

type ConsultationStore struct{ db *gorm.DB }

func NewConsultationStore(db *gorm.DB) *ConsultationStore { return &ConsultationStore{db: db} }

func RecordConsultation(tx *gorm.DB, userID, projectID uint, summary any) error {
	// Serialize allocation through commit, independently of the project log.
	if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", eventAppendLockID+1).Error; err != nil {
		return err
	}
	data, err := json.Marshal(summary)
	if err != nil {
		return err
	}
	row := models.ConsultationEvent{UserID: userID, ProjectID: projectID, Data: data}
	if err := tx.Create(&row).Error; err != nil {
		return err
	}
	return tx.Exec("SELECT pg_notify('"+consultationNotifyChannel+"', ?)", strconv.FormatUint(row.ID, 10)).Error
}

func (s *ConsultationStore) visible() *gorm.DB {
	return s.db.Model(&models.ConsultationEvent{}).Where(`EXISTS (
		SELECT 1 FROM project_members pm JOIN projects p ON p.id = pm.project_id AND p.delete_at IS NULL
		WHERE pm.project_id = consultation_events.project_id AND pm.user_id = consultation_events.user_id AND pm.delete_at IS NULL
	)`)
}

func (s *ConsultationStore) Bounds(userID uint) (earliest, latest uint64, err error) {
	var bounds struct{ Earliest, Latest uint64 }
	err = s.visible().Where("consultation_events.user_id = ?", userID).
		Select("COALESCE(MIN(id), 0) AS earliest, COALESCE(MAX(id), 0) AS latest").Scan(&bounds).Error
	return bounds.Earliest, bounds.Latest, err
}

func (s *ConsultationStore) latestID() (uint64, error) {
	var latest uint64
	err := s.db.Model(&models.ConsultationEvent{}).Select("COALESCE(MAX(id), 0)").Scan(&latest).Error
	return latest, err
}

func (s *ConsultationStore) deleteExpired(now time.Time) error {
	return s.db.Where("created_at < ?", now.Add(-EventRetention)).Delete(&models.ConsultationEvent{}).Error
}

func (s *ConsultationStore) Replay(userID uint, after uint64, limit int) ([]Event, uint64, uint64, error) {
	earliest, latest, err := s.Bounds(userID)
	if err != nil {
		return nil, 0, 0, err
	}
	// Clients only checkpoint events from their own inbox. Using the global
	// log bounds here would let a caller probe other accounts' activity.
	if after > 0 && (after > latest || after < earliest) {
		return nil, earliest, latest, ErrCursorExpired
	}
	if limit <= 0 || limit > MaxReplayLimit {
		limit = DefaultReplayLimit
	}
	var rows []models.ConsultationEvent
	err = s.visible().Where("consultation_events.user_id = ? AND id > ? AND id <= ?", userID, after, latest).
		Order("id ASC").Limit(limit).Find(&rows).Error
	events := make([]Event, 0, len(rows))
	for _, row := range rows {
		events = append(events, consultationEvent(row))
	}
	return events, earliest, latest, err
}

func consultationEvent(row models.ConsultationEvent) Event {
	return Event{ID: row.ID, SchemaVersion: EventSchemaVersion, Event: "consultation.updated", Entity: "consultation",
		ProjectID: row.ProjectID, OccurredAt: row.CreatedAt.UTC().Format(time.RFC3339Nano), Data: json.RawMessage(row.Data)}
}
