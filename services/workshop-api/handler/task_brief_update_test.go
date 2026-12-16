package handler

import (
	"fmt"
	"net/http"
	"testing"

	"todo/models"
)

func TestTaskBriefUpdatePostgres(t *testing.T) {
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.ProjectEvent{}); err != nil {
		t.Fatal(err)
	}
	seed := seedFeedbackWorkflowFixture(t, db)
	task := models.Task{ProjectID: seed.project.ID, CreatorID: seed.user.ID, State: models.TaskStatePendingReview, Content: "before"}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	check := func(patch, expected string, want int) {
		t.Helper()
		body := fmt.Sprintf(`{%s,"expected":{%s}}`, patch, expected)
		response := performFeedbackWorkflowRequest(db, seed.user.ID, http.MethodPut, fmt.Sprintf("/tasks/%d", task.ID), task.ID, body, UpdateTask)
		if response.Code != want {
			t.Fatalf("%s: want %d got %d: %s", body, want, response.Code, response.Body)
		}
	}
	snapshot := fmt.Sprintf(`"project_id":%d,"state":"pending_review","content":"before"`, task.ProjectID)
	brief := snapshot + `,"mode":"brief","priority":null`
	check(`"content":"after"`, `"mode":"brief","state":"pending_review","content":"before"`, 400)
	check(`"state":"completed"`, snapshot, 409)
	check(`"state":"completed"`, brief, 400)
	check(`"priority":0`, brief, 200)
	check(`"priority":2`, brief, 409)
	check(`"content":"after"`, brief, 200)
	check(`"content":"stale"`, brief, 409)
	var saved models.Task
	if err := db.First(&saved, task.ID).Error; err != nil {
		t.Fatal(err)
	}
	if saved.Content != "after" || saved.Priority == nil || *saved.Priority != 0 || saved.State != task.State {
		t.Fatalf("unexpected task: %+v", saved)
	}
}
