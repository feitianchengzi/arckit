package handler

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"todo/middleware"
	"todo/models"
	"todo/realtime"
	"todo/response"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const consultationPageSize = 100

var (
	errConsultationForbidden = errors.New("当前账号无权执行此协同操作")
	errConsultationConflict  = errors.New("协同版本或请求标识已变化，请重新读取")
	errConsultationTask      = errors.New("关联待办不可访问或不属于当前项目")
	errConsultationSequence  = errors.New("已读序号超出当前消息范围")
)

type consultationCreate struct {
	ProjectID     uint   `json:"project_id"`
	ExpertID      uint   `json:"expert_id"`
	RelatedTaskID *uint  `json:"related_task_id"`
	Subject       string `json:"subject"`
	Content       string `json:"content"`
	RequestID     string `json:"request_id"`
}

type consultationWrite struct {
	ExpectedRevision uint   `json:"expected_revision"`
	RequestID        string `json:"request_id"`
	Content          string `json:"content"`
}

type consultationView struct {
	models.TaskConsultation
	OriginRequestID      string `json:"origin_request_id,omitempty"`
	ViewerID             uint   `json:"viewer_id"`
	RequesterName        string `json:"requester_name"`
	ExpertName           string `json:"expert_name"`
	ReadSequence         uint   `json:"read_sequence"`
	Unread               bool   `json:"unread"`
	RelatedTaskAvailable bool   `json:"related_task_available"`
}

func consultationContext(c *gin.Context) (*gorm.DB, uint, bool) {
	db := middleware.GetDB(c)
	if db == nil {
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeDatabaseNotInit, "数据库不可用", nil))
		return nil, 0, false
	}
	actor, ok := middleware.RequireUserID(c)
	return db.WithContext(c.Request.Context()), actor, ok
}

func consultationError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		c.JSON(http.StatusNotFound, response.NewErrorResponse(response.CodeNotFound, "协同请求不存在或不可访问", nil))
	case errors.Is(err, errConsultationForbidden):
		c.JSON(http.StatusForbidden, response.NewErrorResponse(response.CodeForbidden, err.Error(), nil))
	case errors.Is(err, errConsultationConflict):
		c.JSON(http.StatusConflict, response.NewErrorResponse("CONSULTATION_CONFLICT", err.Error(), nil))
	case errors.Is(err, errConsultationTask), errors.Is(err, errConsultationSequence):
		consultationBadRequest(c, err.Error())
	default:
		c.JSON(http.StatusInternalServerError, response.NewErrorResponse(response.CodeInternalError, "协同操作失败", nil))
	}
}

func consultationBadRequest(c *gin.Context, message string) {
	c.JSON(http.StatusBadRequest, response.NewErrorResponse(response.CodeBadRequest, message, nil))
}

func consultationUint(value string) (uint, error) {
	n, err := strconv.ParseUint(value, 10, strconv.IntSize)
	return uint(n), err
}

func consultationMember(db *gorm.DB, projectID, actor uint) error {
	err := db.Select("project_members.id").Joins("JOIN projects p ON p.id = project_members.project_id AND p.delete_at IS NULL").Where("project_id = ? AND user_id = ?", projectID, actor).Take(&models.ProjectMember{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return errConsultationForbidden
	}
	return err
}

func consultationParticipant(db *gorm.DB, actor uint) *gorm.DB {
	return db.Where("(requester_id = ? OR expert_id = ?)", actor, actor).
		Where("EXISTS (SELECT 1 FROM project_members pm JOIN projects p ON p.id = pm.project_id AND p.delete_at IS NULL WHERE pm.project_id = task_consultations.project_id AND pm.user_id = ? AND pm.delete_at IS NULL)", actor)
}

func consultationID(c *gin.Context) (uint, bool) {
	id, err := consultationUint(c.Param("id"))
	if err != nil || id == 0 {
		consultationBadRequest(c, "协同请求标识无效")
		return 0, false
	}
	return id, true
}

func recordConsultationViews(tx *gorm.DB, requestID uint, recipients ...uint) error {
	for _, recipient := range recipients {
		var view consultationView
		result := consultationViews(tx, recipient).Where("task_consultations.id = ?", requestID).Scan(&view)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 0 {
			if err := realtime.RecordConsultation(tx, recipient, view.ProjectID, view); err != nil {
				return err
			}
		}
	}
	return nil
}

func consultationMessage(tx *gorm.DB, request models.TaskConsultation, actor uint, body, requestID string, base uint) error {
	var user models.User
	if err := tx.Select("username").Take(&user, actor).Error; err != nil {
		return err
	}
	return tx.Create(&models.TaskConsultationMessage{
		ConsultationID: request.ID, Sequence: request.MessageSequence, AuthorID: actor, AuthorName: user.Username,
		Content: body, RequestID: requestID, BaseRevision: base,
	}).Error
}

func validConsultationText(text string, max int) bool {
	return text != "" && utf8.RuneCountInString(text) <= max && !strings.ContainsRune(text, 0)
}

func CreateTaskConsultation(c *gin.Context) {
	db, actor, ok := consultationContext(c)
	if !ok {
		return
	}
	var input consultationCreate
	if c.ShouldBindJSON(&input) != nil {
		consultationBadRequest(c, "协同请求正文无效")
		return
	}
	input.Subject, input.Content, input.RequestID = strings.TrimSpace(input.Subject), strings.TrimSpace(input.Content), strings.TrimSpace(input.RequestID)
	if input.ProjectID == 0 || input.ExpertID == 0 || input.ExpertID == actor ||
		!validConsultationText(input.Subject, 180) || !validConsultationText(input.Content, 10000) || !validConsultationText(input.RequestID, 120) {
		consultationBadRequest(c, "须指定同事、主题、共享正文和稳定请求标识")
		return
	}
	payload, _ := json.Marshal(input)
	digest := sha256.Sum256(payload)
	request := models.TaskConsultation{
		ProjectID: input.ProjectID, RequesterID: actor, ExpertID: input.ExpertID,
		RelatedTaskID: input.RelatedTaskID, Subject: input.Subject, WaitingForID: &input.ExpertID,
		Revision: 1, MessageSequence: 1, RequesterRead: 1,
		CreateRequestID: input.RequestID, CreateDigest: hex.EncodeToString(digest[:]),
	}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := consultationMember(tx, input.ProjectID, actor); err != nil {
			return err
		}
		var previous models.TaskConsultation
		err := tx.Where("requester_id = ? AND create_request_id = ?", actor, input.RequestID).Take(&previous).Error
		if err == nil {
			if previous.CreateDigest != request.CreateDigest {
				return errConsultationConflict
			}
			request = previous
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err := consultationMember(tx, input.ProjectID, input.ExpertID); err != nil {
			return err
		}
		if input.RelatedTaskID != nil {
			err := tx.Select("id").Where("id = ? AND project_id = ?", *input.RelatedTaskID, input.ProjectID).Take(&models.Task{}).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errConsultationTask
			}
			if err != nil {
				return err
			}
		}
		result := tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "requester_id"}, {Name: "create_request_id"}}, DoNothing: true}).Create(&request)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			if err := tx.Where("requester_id = ? AND create_request_id = ?", actor, input.RequestID).Take(&previous).Error; err != nil {
				return err
			}
			if previous.CreateDigest != request.CreateDigest {
				return errConsultationConflict
			}
			request = previous
			return nil
		}
		if err := consultationMessage(tx, request, actor, input.Content, input.RequestID, 0); err != nil {
			return err
		}
		return recordConsultationViews(tx, request.ID, request.RequesterID, request.ExpertID)
	})
	if err != nil {
		consultationError(c, err)
		return
	}
	c.JSON(http.StatusOK, response.NewSuccessResponse(request))
}

func consultationViews(db *gorm.DB, actor uint) *gorm.DB {
	return consultationParticipant(db.Model(&models.TaskConsultation{}), actor).Select(`
		task_consultations.*, CAST(? AS bigint) AS viewer_id,
		CASE WHEN requester_id = ? THEN create_request_id ELSE '' END AS origin_request_id,
		COALESCE((SELECT username FROM users WHERE id = requester_id), '') AS requester_name,
		COALESCE((SELECT username FROM users WHERE id = expert_id), '') AS expert_name,
		CASE WHEN requester_id = ? THEN requester_read ELSE expert_read END AS read_sequence,
		EXISTS (SELECT 1 FROM task_consultation_messages m WHERE m.consultation_id = task_consultations.id
			AND m.author_id <> ? AND m.sequence > CASE WHEN requester_id = ? THEN requester_read ELSE expert_read END) AS unread,
		EXISTS (SELECT 1 FROM tasks t WHERE t.id = related_task_id AND t.project_id = task_consultations.project_id AND t.delete_at IS NULL) AS related_task_available
	`, actor, actor, actor, actor, actor)
}

func ListTaskConsultations(c *gin.Context) {
	db, actor, ok := consultationContext(c)
	if !ok {
		return
	}
	projectID, err := consultationUint(c.DefaultQuery("project_id", "0"))
	before, cursorErr := consultationUint(c.DefaultQuery("before_id", "0"))
	taskID, taskErr := consultationUint(c.DefaultQuery("related_task_id", "0"))
	if err != nil || cursorErr != nil || taskErr != nil || (taskID != 0 && projectID == 0) {
		consultationBadRequest(c, "项目或分页参数无效")
		return
	}
	query := consultationViews(db, actor)
	if projectID != 0 {
		if err := consultationMember(db, projectID, actor); err != nil {
			consultationError(c, err)
			return
		}
		query = query.Where("task_consultations.project_id = ?", projectID)
	}
	if before != 0 {
		query = query.Where("task_consultations.id < ?", before)
	}
	if taskID != 0 {
		query = query.Where("related_task_id = ?", taskID)
	}
	rows := []consultationView{}
	if err := query.Order("task_consultations.id DESC").Limit(consultationPageSize + 1).Scan(&rows).Error; err != nil {
		consultationError(c, err)
		return
	}
	var next uint
	if len(rows) > consultationPageSize {
		rows = rows[:consultationPageSize]
		next = rows[len(rows)-1].ID
	}
	c.JSON(http.StatusOK, response.NewSuccessResponse(gin.H{"consultations": rows, "next_before_id": next}))
}

func GetTaskConsultation(c *gin.Context) {
	db, actor, ok := consultationContext(c)
	if !ok {
		return
	}
	id, valid := consultationID(c)
	if !valid {
		return
	}
	after, err := consultationUint(c.DefaultQuery("after_sequence", "0"))
	if err != nil {
		consultationBadRequest(c, "消息序号无效")
		return
	}
	var request consultationView
	result := consultationViews(db, actor).Where("task_consultations.id = ?", id).Limit(1).Scan(&request)
	if result.Error != nil {
		consultationError(c, result.Error)
		return
	}
	if request.ID == 0 {
		consultationError(c, gorm.ErrRecordNotFound)
		return
	}
	messages := []models.TaskConsultationMessage{}
	if err := db.Where("consultation_id = ? AND sequence > ? AND sequence <= ?", id, after, request.MessageSequence).
		Order("sequence").Limit(consultationPageSize + 1).Find(&messages).Error; err != nil {
		consultationError(c, err)
		return
	}
	var next uint
	if len(messages) > consultationPageSize {
		messages = messages[:consultationPageSize]
		next = messages[len(messages)-1].Sequence
	}
	c.JSON(http.StatusOK, response.NewSuccessResponse(gin.H{"consultation": request, "messages": messages, "next_after_sequence": next}))
}

func ReplyTaskConsultation(c *gin.Context) {
	writeTaskConsultation(c, false)
}

func CloseTaskConsultation(c *gin.Context) {
	writeTaskConsultation(c, true)
}

func writeTaskConsultation(c *gin.Context, closeRequest bool) {
	db, actor, ok := consultationContext(c)
	if !ok {
		return
	}
	id, valid := consultationID(c)
	if !valid {
		return
	}
	var input consultationWrite
	if c.ShouldBindJSON(&input) != nil {
		consultationBadRequest(c, "协同操作正文无效")
		return
	}
	input.Content, input.RequestID = strings.TrimSpace(input.Content), strings.TrimSpace(input.RequestID)
	if input.ExpectedRevision == 0 || !validConsultationText(input.RequestID, 120) ||
		(closeRequest && input.Content != "") || (!closeRequest && !validConsultationText(input.Content, 10000)) {
		consultationBadRequest(c, "请求标识、版本或共享正文无效")
		return
	}
	var request models.TaskConsultation
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := consultationParticipant(tx, actor).Clauses(clause.Locking{Strength: "UPDATE"}).Take(&request, id).Error; err != nil {
			return err
		}
		if closeRequest {
			if actor != request.RequesterID {
				return errConsultationForbidden
			}
			if request.ClosedAt != nil && request.CloseRequestID == input.RequestID && request.Revision-1 == input.ExpectedRevision {
				return nil
			}
		} else {
			var previous models.TaskConsultationMessage
			err := tx.Where("consultation_id = ? AND author_id = ? AND request_id = ?", id, actor, input.RequestID).Take(&previous).Error
			if err == nil {
				if previous.Content == input.Content && previous.BaseRevision == input.ExpectedRevision {
					return nil
				}
				return errConsultationConflict
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
		}
		if request.ClosedAt != nil || request.Revision != input.ExpectedRevision {
			return errConsultationConflict
		}
		request.Revision++
		if closeRequest {
			now := time.Now().UTC()
			request.ClosedAt = &now
			request.CloseRequestID = input.RequestID
			request.WaitingForID = nil
		} else {
			next := request.RequesterID
			if actor == request.RequesterID {
				next = request.ExpertID
			}
			request.WaitingForID = &next
			request.MessageSequence++
			if err := consultationMessage(tx, request, actor, input.Content, input.RequestID, input.ExpectedRevision); err != nil {
				return err
			}
		}
		if err := tx.Save(&request).Error; err != nil {
			return err
		}
		return recordConsultationViews(tx, request.ID, request.RequesterID, request.ExpertID)
	})
	if err != nil {
		consultationError(c, err)
		return
	}
	c.JSON(http.StatusOK, response.NewSuccessResponse(request))
}

func ReadTaskConsultationThrough(c *gin.Context) {
	db, actor, ok := consultationContext(c)
	if !ok {
		return
	}
	id, valid := consultationID(c)
	if !valid {
		return
	}
	var input struct {
		Through uint `json:"through_sequence"`
	}
	if c.ShouldBindJSON(&input) != nil || input.Through == 0 {
		consultationBadRequest(c, "已读序号无效")
		return
	}
	var read uint
	err := db.Transaction(func(tx *gorm.DB) error {
		var request models.TaskConsultation
		if err := consultationParticipant(tx, actor).Clauses(clause.Locking{Strength: "UPDATE"}).Take(&request, id).Error; err != nil {
			return err
		}
		if input.Through > request.MessageSequence {
			return errConsultationSequence
		}
		column := "expert_read"
		read = request.ExpertRead
		if actor == request.RequesterID {
			column = "requester_read"
			read = request.RequesterRead
		}
		if input.Through <= read {
			return nil
		}
		read = input.Through
		if err := tx.Model(&request).UpdateColumn(column, read).Error; err != nil {
			return err
		}
		return recordConsultationViews(tx, request.ID, actor)
	})
	if err != nil {
		consultationError(c, err)
		return
	}
	c.JSON(http.StatusOK, response.NewSuccessResponse(gin.H{"read_sequence": read}))
}
