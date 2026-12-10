package app

import (
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestExternalIdentityCannotUseLocalBilling(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ExternalIdentity{}); err != nil {
		t.Fatal(err)
	}
	user := &model.User{ID: "external-user"}
	if err := db.Create(&model.ExternalIdentity{ID: "external-identity", UserID: user.ID, Issuer: "https://accounts.example.com", Subject: "42", Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	svc := &Service{repo: repository.New(db)}
	if order, err := svc.taskBillingOrder(user.ID, &model.Task{ID: "task-1"}, nil); err == nil || order != nil {
		t.Fatalf("local task billing: order=%v err=%v", order, err)
	}
	if order, err := svc.ReserveProxyBillingWithBody(user.ID, "channel", "model", "text", "", "", 1, nil); err == nil || order != nil {
		t.Fatalf("local proxy billing: order=%v err=%v", order, err)
	}
	if order, err := svc.CreatePaymentOrder(t.Context(), user, CreatePaymentOrderRequest{}); err == nil || order != nil {
		t.Fatalf("local payment: order=%v err=%v", order, err)
	}
	if account, err := svc.RedeemCredits(user, "", ""); err == nil || account != nil {
		t.Fatalf("local redemption: account=%v err=%v", account, err)
	}
	if account, granted, err := svc.CheckinCredits(user); err == nil || granted || account != nil {
		t.Fatalf("local check-in: account=%v granted=%v err=%v", account, granted, err)
	}
}

func TestNewAPIModeRejectsUnboundLocalBilling(t *testing.T) {
	t.Setenv("CANVAS_AUTH_PROVIDER", "newapi")
	svc := &Service{}
	user := &model.User{ID: "local-admin"}
	if order, err := svc.taskBillingOrder(user.ID, &model.Task{ID: "task-2"}, nil); err == nil || order != nil {
		t.Fatalf("local task billing: order=%v err=%v", order, err)
	}
	if order, err := svc.ReserveProxyBillingWithBody(user.ID, "channel", "model", "text", "", "", 1, nil); err == nil || order != nil {
		t.Fatalf("local proxy billing: order=%v err=%v", order, err)
	}
	if order, err := svc.CreatePaymentOrder(t.Context(), user, CreatePaymentOrderRequest{}); err == nil || order != nil {
		t.Fatalf("local payment: order=%v err=%v", order, err)
	}
	if account, err := svc.RedeemCredits(user, "", ""); err == nil || account != nil {
		t.Fatalf("local redemption: account=%v err=%v", account, err)
	}
	if account, granted, err := svc.CheckinCredits(user); err == nil || granted || account != nil {
		t.Fatalf("local check-in: account=%v granted=%v err=%v", account, granted, err)
	}
}

func TestNewAPIModeRejectsTaskBeforeTextReplayOrBilling(t *testing.T) {
	t.Setenv("CANVAS_AUTH_PROVIDER", "newapi")
	svc := &Service{}
	for _, request := range []CreateTaskRequest{
		{Type: "canvas_image", Prompt: "make an image"},
		{Type: "canvas_text", Prompt: "write text", Input: map[string]any{"mode": "text", "replay": true}},
	} {
		task, err := svc.CreateTask("user-1", request)
		if task != nil || !isAppErrorStatus(err, 503) {
			t.Fatalf("CreateTask(%s) = (%v, %v), want no task and 503", request.Type, task, err)
		}
	}
}
