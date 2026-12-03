package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"todo/models"
)

func TestScheduledTaskDispatchPostgres(t *testing.T) {
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.ScheduledTaskDispatch{}, &models.ProjectEvent{}); err != nil {
		t.Fatal(err)
	}
	seed := seedFeedbackWorkflowFixture(t, db)
	requestID := strings.Repeat("ab", 32)
	path := "/tasks/scheduled"
	request := func(content string) *httptest.ResponseRecorder {
		body := fmt.Sprintf(`{"project_id":%d,"content":%q,"request_id":%q}`, seed.project.ID, content, requestID)
		return performFeedbackWorkflowRequest(db, seed.user.ID, http.MethodPost, path, 0, body, CreateScheduledTask)
	}
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- request("scheduled feedback digest") }()
	}
	var taskID uint
	var creates int
	for range 2 {
		recorder := <-results
		switch recorder.Code {
		case http.StatusCreated:
			creates++
		case http.StatusOK:
		default:
			t.Fatalf("unexpected status %d: %s", recorder.Code, recorder.Body)
		}
		var payload struct{ Data CreateTaskResponse }
		if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
			t.Fatal(err)
		}
		task := payload.Data
		if task.ID == 0 || task.State != models.TaskStatePendingReview || task.ExecutorID == nil || *task.ExecutorID != seed.user.ID {
			t.Fatalf("invalid scheduled task: %+v", task)
		}
		if taskID != 0 && task.ID != taskID {
			t.Fatalf("scheduled retry changed task ID from %d to %d", taskID, task.ID)
		}
		taskID = task.ID
	}
	if creates != 1 {
		t.Fatalf("expected one creation, received %d", creates)
	}
	if result := request("changed digest"); result.Code != http.StatusConflict {
		t.Fatalf("expected conflict, got %d: %s", result.Code, result.Body)
	}
	complete := func(content string) *httptest.ResponseRecorder {
		body := fmt.Sprintf(`{"state":"completed","expected":{"project_id":%d,"state":"pending_review","content":%q}}`, seed.project.ID, content)
		return performFeedbackWorkflowRequest(db, seed.user.ID, http.MethodPut, "/tasks/"+fmt.Sprint(taskID), taskID, body, UpdateTask)
	}
	if result := complete("another goal"); result.Code != http.StatusConflict {
		t.Fatalf("expected stale goal conflict, got %d: %s", result.Code, result.Body)
	}
	for range 2 {
		go func() { results <- complete("scheduled feedback digest") }()
	}
	completions := 0
	for range 2 {
		result := <-results
		switch result.Code {
		case http.StatusOK:
			completions++
		case http.StatusConflict:
		default:
			t.Fatalf("unexpected completion status %d: %s", result.Code, result.Body)
		}
	}
	var completed models.Task
	if err := db.First(&completed, taskID).Error; err != nil {
		t.Fatal(err)
	}
	if completions != 1 || completed.State != models.TaskStateCompleted || completed.CompletionAt == nil {
		t.Fatalf("expected one durable completion, got %d writes, state %s", completions, completed.State)
	}
	if err := db.Delete(&models.Task{}, taskID).Error; err != nil {
		t.Fatal(err)
	}
	if result := request("scheduled feedback digest"); result.Code != http.StatusNotFound {
		t.Fatalf("deleted task should not be recreated, got %d: %s", result.Code, result.Body)
	}
}
