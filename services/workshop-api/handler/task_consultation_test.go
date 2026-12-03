package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"todo/models"
	"todo/realtime"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func TestTaskConsultationPostgres(t *testing.T) {
	db := openFeedbackWorkflowPostgres(t)
	if err := db.AutoMigrate(&models.TaskConsultation{}, &models.TaskConsultationMessage{}, &models.ProjectEvent{}, &models.ConsultationEvent{}); err != nil {
		t.Fatal(err)
	}
	seed := seedFeedbackWorkflowFixture(t, db)
	alice, project := seed.user.ID, seed.project.ID
	addMember := func(name string) uint {
		t.Helper()
		user := models.User{Username: name}
		if err := db.Create(&user).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&models.ProjectMember{ProjectID: project, UserID: user.ID, Role: models.ProjectRoleMember}).Error; err != nil {
			t.Fatal(err)
		}
		return user.ID
	}
	bob, outsider := addMember("Bob"), addMember("Carol")
	var schema string
	if err := db.Raw("SELECT current_schema()").Scan(&schema).Error; err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	broker := realtime.NewBroker(db, os.Getenv(feedbackWorkflowPostgresDSNEnv)+" search_path="+schema, realtime.NewHub(), realtime.ConsultationHub)
	if err := broker.Start(ctx); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.GET("/ws", func(c *gin.Context) {
		actor, _ := strconv.Atoi(c.Request.Header.Get("X-Test-User"))
		c.Set("db", db)
		c.Set("userID", uint(actor))
		ConnectConsultationWebsocket(c)
	})
	server := httptest.NewServer(router)
	defer server.Close()
	connect := func(actor uint) *websocket.Conn {
		t.Helper()
		conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws", http.Header{"X-Test-User": {fmt.Sprint(actor)}})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		conn.SetReadDeadline(time.Now().Add(3 * time.Second))
		var hello realtime.Event
		if err := conn.ReadJSON(&hello); err != nil || hello.Event != "system.connected" || hello.Actor.ID != actor {
			t.Fatalf("unexpected handshake: %+v, %v", hello, err)
		}
		return conn
	}
	aliceSocket, bobSocket, outsiderSocket := connect(alice), connect(bob), connect(outsider)
	task := models.Task{ProjectID: project, CreatorID: alice, Content: "Linked task"}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	call := func(actor uint, handler gin.HandlerFunc, id uint, url, body string) *httptest.ResponseRecorder {
		method := http.MethodPost
		if body == "" {
			method = http.MethodGet
		}
		return performFeedbackWorkflowRequest(db, actor, method, url, id, body, handler)
	}
	check := func(result *httptest.ResponseRecorder, status int) json.RawMessage {
		t.Helper()
		if result.Code != status {
			t.Fatalf("HTTP %d want %d: %s", result.Code, status, result.Body)
		}
		var wire struct{ Data json.RawMessage }
		if err := json.Unmarshal(result.Body.Bytes(), &wire); err != nil {
			t.Fatal(err)
		}
		return wire.Data
	}
	base := "/task-consultations"
	create := fmt.Sprintf(`{"project_id":%d,"expert_id":%d,"related_task_id":%d,"subject":"Compatibility","content":"Can clients accept null?","request_id":"create-1"}`, project, bob, task.ID)
	data := check(call(alice, CreateTaskConsultation, 0, base, create), 200)
	var created models.TaskConsultation
	if err := json.Unmarshal(data, &created); err != nil || created.ID == 0 || created.Revision != 1 {
		t.Fatalf("unexpected request %s, %v", data, err)
	}
	id := created.ID
	readSummary := func(conn *websocket.Conn, viewer uint, unread bool) uint64 {
		t.Helper()
		var wire struct {
			ID    uint64
			Event string
			Data  json.RawMessage
		}
		if err := conn.ReadJSON(&wire); err != nil || wire.Event != "consultation.updated" {
			t.Fatalf("unexpected websocket event: %+v, %v", wire, err)
		}
		var summary consultationView
		if err := json.Unmarshal(wire.Data, &summary); err != nil || summary.ID != id || summary.ViewerID != viewer || summary.Unread != unread ||
			strings.Contains(string(wire.Data), "Can clients accept null?") || (viewer == bob && summary.OriginRequestID != "") {
			t.Fatalf("unexpected personalized summary: %s, %v", wire.Data, err)
		}
		return wire.ID
	}
	readSummary(aliceSocket, alice, false)
	bobCursor := readSummary(bobSocket, bob, true)
	outsiderSocket.SetReadDeadline(time.Now().Add(150 * time.Millisecond))
	if _, _, err := outsiderSocket.ReadMessage(); err == nil {
		t.Fatal("project member outside the request received an inbox event")
	}
	detail := func(actor uint) (consultationView, []models.TaskConsultationMessage) {
		t.Helper()
		content := check(call(actor, GetTaskConsultation, id, base, ""), 200)
		var wire struct {
			Consultation consultationView
			Messages     []models.TaskConsultationMessage
		}
		if err := json.Unmarshal(content, &wire); err != nil {
			t.Fatal(err)
		}
		return wire.Consultation, wire.Messages
	}
	list := fmt.Sprintf("%s?project_id=%d&related_task_id=%d", base, project, task.ID)
	check(call(alice, CreateTaskConsultation, 0, base, create), 200)
	check(call(outsider, GetTaskConsultation, id, base, ""), 404)
	outsiderList := check(call(outsider, ListTaskConsultations, 0, list, ""), 200)
	if string(outsiderList) != `{"consultations":[],"next_before_id":0}` {
		t.Fatalf("related task leaked another participant's request: %s", outsiderList)
	}
	check(call(0, ListTaskConsultations, 0, list, ""), 401)
	globalList := check(call(bob, ListTaskConsultations, 0, base, ""), 200)
	var inbox struct {
		Consultations []consultationView
	}
	if err := json.Unmarshal(globalList, &inbox); err != nil || len(inbox.Consultations) != 1 || inbox.Consultations[0].ID != id {
		t.Fatalf("unexpected expert inbox: %s, %v", globalList, err)
	}
	bobView, messages := detail(bob)
	if !bobView.Unread || !bobView.RelatedTaskAvailable || bobView.ExpertName != "Bob" ||
		len(messages) != 1 || messages[0].AuthorID != alice {
		t.Fatalf("initial view %#v messages %#v", bobView, messages)
	}
	check(call(bob, ReadTaskConsultationThrough, id, base, `{"through_sequence":1}`), 200)
	readSummary(bobSocket, bob, false)
	readEvents := func(actor uint, after uint64) (uint64, []realtime.Event) {
		t.Helper()
		data := check(call(actor, GetConsultationEvents, 0, fmt.Sprintf("/events?after_id=%d", after), ""), 200)
		var page struct {
			Latest uint64 `json:"latest_event_id"`
			Events []realtime.Event
		}
		if err := json.Unmarshal(data, &page); err != nil {
			t.Fatal(err)
		}
		return page.Latest, page.Events
	}
	if _, events := readEvents(bob, bobCursor); len(events) != 1 || events[0].Data.(map[string]any)["unread"] != false {
		t.Fatalf("missed read progress not recoverable: %+v", events)
	}
	if latest, events := readEvents(outsider, 0); latest != 0 || len(events) != 0 {
		t.Fatalf("unrelated account received replay metadata: %d, %+v", latest, events)
	}
	check(call(outsider, GetConsultationEvents, 0, fmt.Sprintf("/events?after_id=%d", bobCursor), ""), 410)
	bobView, _ = detail(bob)
	if bobView.Unread || bobView.WaitingForID == nil || *bobView.WaitingForID != bob || bobView.Revision != 1 {
		t.Fatalf("reading changed pending state or revision: %#v", bobView)
	}
	reply := `{"request_id":"reply-1","expected_revision":1,"content":"Older clients reject null."}`
	check(call(outsider, ReplyTaskConsultation, id, base, reply), 404)
	check(call(bob, ReplyTaskConsultation, id, base, reply), 200)
	readSummary(aliceSocket, alice, true)
	check(call(bob, ReplyTaskConsultation, id, base, reply), 200)
	check(call(bob, ReplyTaskConsultation, id, base, `{"request_id":"reply-1","expected_revision":1,"content":"Different body"}`), 409)
	aliceView, messages := detail(alice)
	if !aliceView.Unread || len(messages) != 2 || messages[1].AuthorName != "Bob" ||
		aliceView.WaitingForID == nil || *aliceView.WaitingForID != alice {
		t.Fatalf("reply view %#v messages %#v", aliceView, messages)
	}
	check(call(bob, CloseTaskConsultation, id, base, `{"request_id":"close-by-expert","expected_revision":2}`), 403)
	check(call(alice, ReplyTaskConsultation, id, base, `{"request_id":"follow-up","expected_revision":2,"content":"What about 2.4?"}`), 200)

	results := make(chan int, 2)
	go func() {
		results <- call(bob, ReplyTaskConsultation, id, base, `{"request_id":"reply-2","expected_revision":3,"content":"2.4 too."}`).Code
	}()
	go func() {
		results <- call(alice, CloseTaskConsultation, id, base, `{"request_id":"close","expected_revision":3}`).Code
	}()
	first, second := <-results, <-results
	if first+second != 609 || (first != 200 && second != 200) {
		t.Fatalf("reply/close race returned %d and %d", first, second)
	}
	current, _ := detail(alice)
	if current.ClosedAt == nil {
		close := fmt.Sprintf(`{"request_id":"close-final","expected_revision":%d}`, current.Revision)
		check(call(alice, CloseTaskConsultation, id, base, close), 200)
		check(call(alice, CloseTaskConsultation, id, base, close), 200)
	}
	if err := db.Delete(&task).Error; err != nil {
		t.Fatal(err)
	}
	current, _ = detail(alice)
	if current.ClosedAt == nil || current.WaitingForID != nil || current.RelatedTaskAvailable {
		t.Fatalf("closed view after task removal %#v", current)
	}
	var count int64
	if err := db.Model(&models.ProjectEvent{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("private mutation wrote project broadcast records: %d, %v", count, err)
	}
	if err := db.Model(&models.ConsultationEvent{}).Count(&count).Error; err != nil || count != int64(current.Revision)*2+1 {
		t.Fatalf("expected one summary per affected inbox and mutation: %d, %v", count, err)
	}
	if err := db.Where("project_id = ? AND user_id = ?", project, bob).Delete(&models.ProjectMember{}).Error; err != nil {
		t.Fatal(err)
	}
	check(call(bob, GetTaskConsultation, id, base, ""), 404)
	if latest, events := readEvents(bob, 0); latest != 0 || len(events) != 0 {
		t.Fatalf("former project member received replay: %d, %+v", latest, events)
	}
}
