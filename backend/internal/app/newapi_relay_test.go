package app

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type relayFixture struct {
	mu         sync.Mutex
	authorized int
	submitted  int
	mode       string
	state      string
	taskID     string
	digest     string
	userID     int
	secret     string
	database   *sql.DB
}

func (fixture *relayFixture) serve(w http.ResponseWriter, request *http.Request) {
	fixture.mu.Lock()
	defer fixture.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	if request.Header.Get("X-Canvas-Client-Secret") != "test-client-secret-at-least-32-bytes" {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	path := strings.TrimPrefix(request.URL.Path, "/api/internal/integrations/canvas/v1/relay/authorizations")
	switch {
	case path == "" && request.Method == http.MethodPost:
		fixture.authorized++
		var authorization struct {
			UserID        int    `json:"user_id"`
			TaskID        string `json:"task_id"`
			PluginKey     string `json:"plugin_key"`
			Model         string `json:"model"`
			PayloadSHA256 string `json:"payload_sha256"`
			MaxQuota      int    `json:"max_quota"`
		}
		if request.Header.Get("Idempotency-Key") == "" || json.NewDecoder(request.Body).Decode(&authorization) != nil ||
			authorization.UserID != 42 || authorization.PluginKey != "doubao" || authorization.Model != newAPIDoubaoModel || authorization.MaxQuota != 500 ||
			(authorization.TaskID != fixture.taskID && fixture.taskID != "") {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		fixture.taskID, fixture.digest, fixture.userID = authorization.TaskID, authorization.PayloadSHA256, authorization.UserID
		if fixture.mode == "insufficient" {
			w.WriteHeader(http.StatusPaymentRequired)
			return
		}
		fmt.Fprintf(w, `{"id":"%s","state":"authorized","delegation_secret":"%s"}`, strings.Repeat("a", 64), fixture.secret)
	case path == "/"+strings.Repeat("a", 64)+"/tasks/doubao" && request.Method == http.MethodPost:
		fixture.submitted++
		payload, err := io.ReadAll(request.Body)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		hash := sha256.Sum256(payload)
		var body struct {
			Model   string `json:"model"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
			Duration int `json:"duration"`
		}
		if hex.EncodeToString(hash[:]) != fixture.digest || json.Unmarshal(payload, &body) != nil || body.Model != newAPIDoubaoModel || body.Duration != 5 || len(body.Content) != 1 || body.Content[0].Text != "a scene" ||
			request.Header.Get("X-Canvas-User-ID") != "42" || request.Header.Get("X-Canvas-Delegation") != fixture.secret {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if fixture.mode == "balance-at-submit" {
			fixture.state = "rejected"
			w.WriteHeader(http.StatusPaymentRequired)
			return
		}
		if fixture.mode == "disconnected" {
			fixture.state = "unknown"
			conn, _, _ := w.(http.Hijacker).Hijack()
			_ = conn.Close()
			return
		}
		if fixture.mode == "timeout" {
			fixture.state = "unknown"
			time.Sleep(80 * time.Millisecond)
			w.WriteHeader(http.StatusAccepted)
			return
		}
		fixture.state = "submitted"
		w.WriteHeader(http.StatusOK)
	case path == "/"+strings.Repeat("a", 64) && request.Method == http.MethodGet:
		if request.URL.Query().Get("user_id") != "42" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if fixture.state == "submitted" || fixture.state == "success" || fixture.state == "failure" {
			fmt.Fprintf(w, `{"id":"%s","task_id":"%s","state":"%s","native_task_id":"native-1","upstream_task_id":"upstream-1","native_status":"%s","native_quota":250}`,
				strings.Repeat("a", 64), fixture.taskID, fixture.state, strings.ToUpper(fixture.state))
			return
		}
		fmt.Fprintf(w, `{"id":"%s","task_id":"%s","state":"%s","native_task_id":"","upstream_task_id":""}`,
			strings.Repeat("a", 64), fixture.taskID, fixture.state)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func newRelayTestService(t *testing.T, mode string) (*Service, *newAPIRelayTransport, *relayFixture, string, func()) {
	t.Helper()
	t.Setenv("CANVAS_AUTH_PROVIDER", "newapi")
	t.Setenv("CANVAS_NEWAPI_ISSUER", "https://accounts.example.com")
	t.Setenv("CANVAS_NEWAPI_CLIENT_ID", "canvas-server")
	t.Setenv("CANVAS_NEWAPI_CLIENT_SECRET", "test-client-secret-at-least-32-bytes")
	t.Setenv("CANVAS_NEWAPI_REDIRECT_URI", "https://canvas.example.com/callback")
	t.Setenv("CANVAS_NEWAPI_RELAY_MAX_QUOTA", "500")
	fixture := &relayFixture{mode: mode, state: "authorized", secret: "one-use-delegation-secret"}
	server := httptest.NewTLSServer(http.HandlerFunc(fixture.serve))
	t.Setenv("CANVAS_NEWAPI_BASE_URL", server.URL)
	base, _, _, _, _, err := newAPIConfig()
	if err != nil {
		t.Fatal(err)
	}
	databasePath := filepath.Join(t.TempDir(), "relay.db")
	db, err := gorm.Open(sqlite.Open(databasePath+"?_journal_mode=WAL&_busy_timeout=5000"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	connectionDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connectionDB.Close() })
	fixture.database = connectionDB
	if err := db.AutoMigrate(&model.ExternalIdentity{}, &model.NewAPIRelaySubmission{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.ExternalIdentity{ID: "identity", UserID: "canvas-user", Issuer: "https://accounts.example.com", Subject: "42", Status: "active"}).Error; err != nil {
		t.Fatal(err)
	}
	return &Service{repo: repository.New(db)}, &newAPIRelayTransport{base: base, secret: os.Getenv("CANVAS_NEWAPI_CLIENT_SECRET"), client: server.Client()}, fixture, databasePath, server.Close
}

func TestNewAPIDoubaoRelayLifecycleAndIdempotency(t *testing.T) {
	for _, final := range []string{"success", "failure"} {
		t.Run(final, func(t *testing.T) {
			svc, connection, fixture, databasePath, closeServer := newRelayTestService(t, "")
			defer closeServer()
			first, err := svc.submitNewAPIDoubao(t.Context(), connection, "canvas-user", "fixed-request-key-0001", "a scene")
			if err != nil || first.NativeTaskID != "native-1" || first.UpstreamTaskID != "upstream-1" || first.State != "submitted" {
				t.Fatalf("first receipt=%+v err=%v", first, err)
			}
			if first.PayloadSHA256 == "" || first.DelegationID != strings.Repeat("a", 64) {
				t.Fatalf("missing durable receipt: %+v", first)
			}
			fixture.state = final
			originalDB, err := svc.repo.WithContext(t.Context()).NewAPIRelayByID("canvas-user", first.ID)
			if err != nil || originalDB.ID != first.ID {
				t.Fatal("initial receipt was not persisted")
			}
			if err := fixture.database.Close(); err != nil {
				t.Fatal(err)
			}
			reopened, err := gorm.Open(sqlite.Open(databasePath+"?_journal_mode=WAL&_busy_timeout=5000"), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			reopenedSQL, err := reopened.DB()
			if err != nil {
				t.Fatal(err)
			}
			defer reopenedSQL.Close()
			restarted := &Service{repo: repository.New(reopened)}
			latest, err := restarted.queryNewAPIDoubaoWith(t.Context(), connection, "canvas-user", first.ID)
			if err != nil || latest.State != final || latest.NativeQuota != 250 {
				t.Fatalf("restart receipt=%+v err=%v", latest, err)
			}
			duplicate, err := restarted.submitNewAPIDoubao(t.Context(), connection, "canvas-user", "fixed-request-key-0001", "a scene")
			if err != nil || duplicate.State != final || fixture.submitted != 1 || fixture.authorized != 1 {
				t.Fatalf("duplicate=%+v err=%v submits=%d authorizations=%d", duplicate, err, fixture.submitted, fixture.authorized)
			}
			if _, err := restarted.submitNewAPIDoubao(t.Context(), connection, "canvas-user", "fixed-request-key-0001", "different scene"); err == nil || fixture.submitted != 1 {
				t.Fatal("conflicting idempotency key submitted again")
			}
			if _, err := restarted.queryNewAPIDoubaoWith(t.Context(), connection, "other-user", first.ID); err == nil {
				t.Fatal("cross-user receipt access succeeded")
			}
		})
	}
}

func TestNewAPIDoubaoRelayFailuresAndDisconnect(t *testing.T) {
	for _, test := range []struct {
		mode, state     string
		expectedSubmits int
	}{
		{"insufficient", "prepared", 0}, {"balance-at-submit", "rejected", 1}, {"disconnected", "unknown", 1}, {"timeout", "unknown", 1},
	} {
		t.Run(test.mode, func(t *testing.T) {
			svc, connection, fixture, _, closeServer := newRelayTestService(t, test.mode)
			defer closeServer()
			if test.mode == "timeout" {
				connection.client.Timeout = 20 * time.Millisecond
			}
			result, err := svc.submitNewAPIDoubao(t.Context(), connection, "canvas-user", "fixed-request-key-0001", "a scene")
			if err == nil || result == nil || result.State != test.state || fixture.submitted != test.expectedSubmits {
				t.Fatalf("receipt=%+v err=%v submits=%d", result, err, fixture.submitted)
			}
			_, _ = svc.submitNewAPIDoubao(t.Context(), connection, "canvas-user", "fixed-request-key-0001", "a scene")
			if test.mode != "insufficient" && fixture.submitted != 1 {
				t.Fatal("uncertain submission was retried")
			}
		})
	}
}

func TestNewAPIDoubaoUnknownAfterCrashOnlyQueries(t *testing.T) {
	svc, connection, fixture, _, closeServer := newRelayTestService(t, "")
	defer closeServer()
	now := time.Now().UTC()
	receipt := &model.NewAPIRelaySubmission{ID: "canvas_" + strings.Repeat("b", 64), UserID: "canvas-user", ExternalUserID: 42, RequestKey: "fixed-request-key-0001", State: "unknown", DelegationID: strings.Repeat("a", 64), CreatedAt: now, UpdatedAt: now}
	fixture.taskID = receipt.ID
	fixture.state = "unknown"
	if _, err := svc.repo.CreateNewAPIRelaySubmission(receipt); err != nil {
		t.Fatal(err)
	}
	result, err := (&Service{repo: svc.repo}).queryNewAPIDoubaoWith(t.Context(), connection, "canvas-user", receipt.ID)
	if err != nil || result.State != "unknown" || fixture.submitted != 0 {
		t.Fatalf("crash recovery=%+v err=%v submits=%d", result, err, fixture.submitted)
	}
}

func TestNewAPIDoubaoRequiresVerifiedIdentity(t *testing.T) {
	svc, connection, fixture, _, closeServer := newRelayTestService(t, "")
	defer closeServer()
	if receipt, err := svc.submitNewAPIDoubao(t.Context(), connection, "unbound-user", "fixed-request-key-0001", "a scene"); err == nil || receipt != nil {
		t.Fatalf("unbound identity accepted: receipt=%+v err=%v", receipt, err)
	}
	if fixture.authorized != 0 || fixture.submitted != 0 {
		t.Fatal("unbound identity reached new-api")
	}
}

func TestNewAPIDoubaoCrossRepositoryContract(t *testing.T) {
	repo := os.Getenv("NEWAPI_REPO")
	if repo == "" {
		repo = filepath.Clean("../../../../new-api")
	}
	plugin, err := os.ReadFile(filepath.Join(repo, "plugins/tasks/doubao/plugin.js"))
	if os.IsNotExist(err) {
		t.Skip("set NEWAPI_REPO to run the cross-repository contract test")
	}
	if err != nil {
		t.Fatal(err)
	}
	router, err := os.ReadFile(filepath.Join(repo, "router/api-router.go"))
	if err != nil {
		t.Fatal(err)
	}
	contract, err := os.ReadFile(filepath.Join(repo, "docs/canvas-relay-delegation.md"))
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`key: "doubao"`, `"doubao-seedance-1-5-pro-251215"`, `path: "/doubao/api/v3/contents/generations/tasks"`, `decode: "createTask"`} {
		if !strings.Contains(string(plugin), expected) {
			t.Errorf("new-api plugin contract missing %q", expected)
		}
	}
	if !strings.Contains(string(router), `/relay/authorizations/:id/tasks/:key`) || !strings.Contains(string(contract), `payload_sha256`) || !strings.Contains(string(contract), `native_task_id`) {
		t.Fatal("new-api relay contract drifted")
	}
}
