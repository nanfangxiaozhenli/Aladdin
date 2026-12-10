package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"infinite-canvas/backend/internal/model"
)

const newAPIDoubaoModel = "doubao-seedance-1-5-pro-251215"

type newAPIRelayTransport struct {
	base   *url.URL
	secret string
	client *http.Client
}

func newAPIRelayConnection() (*newAPIRelayTransport, error) {
	base, _, _, secret, _, err := newAPIConfig()
	if err != nil {
		return nil, err
	}
	if quota, err := strconv.Atoi(os.Getenv("CANVAS_NEWAPI_RELAY_MAX_QUOTA")); err != nil || quota <= 0 {
		return nil, errors.New("new-api relay quota ceiling is not configured")
	}
	return &newAPIRelayTransport{base: base, secret: secret, client: &http.Client{
		Timeout:       12 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

func (connection *newAPIRelayTransport) request(ctx context.Context, method, path string, payload []byte, headers map[string]string) (int, []byte, error) {
	return connection.requestWithClient(ctx, connection.client, method, path, payload, headers, 16<<10)
}

func (connection *newAPIRelayTransport) requestImage(ctx context.Context, path string, payload []byte, headers map[string]string) (int, []byte, error) {
	client := *connection.client
	client.Timeout = 2 * time.Minute
	return connection.requestWithClient(ctx, &client, http.MethodPost, path, payload, headers, 32<<20)
}

func (connection *newAPIRelayTransport) requestWithClient(ctx context.Context, client *http.Client, method, path string, payload []byte, headers map[string]string, maxResponseBytes int64) (int, []byte, error) {
	endpoint := *connection.base
	pathParts := strings.SplitN(path, "?", 2)
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + "/api/internal/integrations/canvas/v1/relay/authorizations" + pathParts[0]
	if len(pathParts) == 2 {
		endpoint.RawQuery = pathParts[1]
	}
	request, err := http.NewRequestWithContext(ctx, method, endpoint.String(), bytes.NewReader(payload))
	if err != nil {
		return 0, nil, err
	}
	request.Header.Set("X-Canvas-Client-Secret", connection.secret)
	if method == http.MethodPost {
		request.Header.Set("Content-Type", "application/json")
	}
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response, err := client.Do(request)
	if err != nil {
		return 0, nil, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, maxResponseBytes+1))
	if err != nil || int64(len(body)) > maxResponseBytes {
		return 0, nil, errors.New("new-api relay response unreadable")
	}
	return response.StatusCode, body, nil
}

func (s *Service) SubmitNewAPIDoubao(ctx context.Context, userID, requestKey, prompt string) (*model.NewAPIRelaySubmission, error) {
	connection, err := newAPIRelayConnection()
	if err != nil {
		return nil, err
	}
	return s.submitNewAPIDoubao(ctx, connection, userID, requestKey, prompt)
}

func (s *Service) submitNewAPIDoubao(ctx context.Context, connection *newAPIRelayTransport, userID, requestKey, prompt string) (*model.NewAPIRelaySubmission, error) {
	if !NewAPIWalletEnabled() || len(requestKey) < 16 || len(requestKey) > 128 || len(prompt) == 0 || len(prompt) > 4000 || strings.TrimSpace(prompt) == "" {
		return nil, errors.New("invalid relay request")
	}
	_, issuer, _, secret, _, err := newAPIConfig()
	if err != nil {
		return nil, err
	}
	identity, err := s.repo.ActiveExternalIdentity(userID, issuer)
	if err != nil {
		return nil, errors.New("verified external identity required")
	}
	upstreamUserID, err := strconv.Atoi(identity.Subject)
	if err != nil || upstreamUserID <= 0 || strconv.Itoa(upstreamUserID) != identity.Subject {
		return nil, errors.New("external identity subject is not a new-api user ID")
	}
	quota, err := strconv.Atoi(os.Getenv("CANVAS_NEWAPI_RELAY_MAX_QUOTA"))
	if err != nil || quota <= 0 {
		return nil, errors.New("relay quota ceiling required")
	}
	payload, err := json.Marshal(struct {
		Model    string `json:"model"`
		Content  []any  `json:"content"`
		Duration int    `json:"duration"`
	}{newAPIDoubaoModel, []any{map[string]string{"type": "text", "text": prompt}}, 5})
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(payload)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte("canvas-doubao-v1\x00" + userID + "\x00" + requestKey))
	taskID := "canvas_" + hex.EncodeToString(mac.Sum(nil))
	now := time.Now().UTC()
	initial := &model.NewAPIRelaySubmission{
		ID: taskID, UserID: userID, ExternalUserID: upstreamUserID, RequestKey: requestKey, PayloadSHA256: hex.EncodeToString(digest[:]),
		Model: newAPIDoubaoModel, MaxQuota: quota, ExpiresAt: now.Add(time.Minute).Truncate(time.Second),
		State: "prepared", CreatedAt: now, UpdatedAt: now,
	}
	submission, err := s.repo.CreateNewAPIRelaySubmission(initial)
	if err != nil {
		return nil, err
	}
	if submission.ID != taskID || submission.ExternalUserID != upstreamUserID || submission.PayloadSHA256 != initial.PayloadSHA256 || submission.Model != initial.Model || submission.MaxQuota != quota {
		return nil, errors.New("relay idempotency key conflicts with an existing request")
	}
	if submission.State != "prepared" {
		return s.queryNewAPIRelay(ctx, connection, submission, upstreamUserID)
	}
	authorization, err := json.Marshal(struct {
		UserID        int       `json:"user_id"`
		TaskID        string    `json:"task_id"`
		PluginKey     string    `json:"plugin_key"`
		Model         string    `json:"model"`
		PayloadSHA256 string    `json:"payload_sha256"`
		MaxQuota      int       `json:"max_quota"`
		ExpiresAt     time.Time `json:"expires_at"`
	}{upstreamUserID, submission.ID, "doubao", submission.Model, submission.PayloadSHA256, submission.MaxQuota, submission.ExpiresAt})
	if err != nil {
		return nil, err
	}
	status, body, err := connection.request(ctx, http.MethodPost, "", authorization, map[string]string{"Idempotency-Key": submission.ID})
	if err != nil {
		return submission, err
	}
	if status != http.StatusOK && status != http.StatusCreated {
		return submission, fmt.Errorf("relay authorization rejected: %d", status)
	}
	var issued struct {
		ID     string `json:"id"`
		State  string `json:"state"`
		Secret string `json:"delegation_secret"`
	}
	if json.Unmarshal(body, &issued) != nil {
		return submission, errors.New("relay authorization response invalid")
	}
	_, idError := hex.DecodeString(issued.ID)
	if len(issued.ID) != 64 || idError != nil || (issued.State != "authorized" && issued.State != "unknown" && issued.State != "submitted" && issued.State != "success" && issued.State != "failure" && issued.State != "rejected") {
		return submission, errors.New("relay authorization response invalid")
	}
	if issued.State != "authorized" {
		if _, err := s.repo.AdvanceNewAPIRelay(submission, "prepared", map[string]any{"state": issued.State, "delegation_id": issued.ID}); err != nil {
			return submission, err
		}
		submission.State, submission.DelegationID = issued.State, issued.ID
		return s.queryNewAPIRelay(ctx, connection, submission, upstreamUserID)
	}
	if issued.Secret == "" {
		return submission, errors.New("relay authorization response invalid")
	}
	claimed, err := s.repo.AdvanceNewAPIRelay(submission, "prepared", map[string]any{"state": "unknown", "delegation_id": issued.ID})
	if err != nil {
		return submission, err
	}
	if !claimed {
		return s.QueryNewAPIDoubao(ctx, userID, submission.ID)
	}
	submission.DelegationID, submission.State = issued.ID, "unknown"
	submitCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
	defer cancel()
	submitStatus, _, submitErr := connection.request(submitCtx, http.MethodPost, "/"+issued.ID+"/tasks/doubao", payload, map[string]string{
		"X-Canvas-Delegation": issued.Secret, "X-Canvas-User-ID": identity.Subject,
	})
	queryCtx, queryCancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer queryCancel()
	result, queryErr := s.queryNewAPIRelay(queryCtx, connection, submission, upstreamUserID)
	if queryErr != nil {
		return result, queryErr
	}
	if submitErr != nil {
		return result, submitErr
	}
	if submitStatus < 200 || submitStatus >= 300 {
		return result, fmt.Errorf("relay submission rejected: %d", submitStatus)
	}
	if result.State == "unknown" || result.State == "authorized" || result.State == "rejected" {
		return result, errors.New("relay submission requires reconciliation")
	}
	return result, nil
}

func (s *Service) QueryNewAPIDoubao(ctx context.Context, userID, taskID string) (*model.NewAPIRelaySubmission, error) {
	connection, err := newAPIRelayConnection()
	if err != nil {
		return nil, err
	}
	return s.queryNewAPIDoubaoWith(ctx, connection, userID, taskID)
}

func (s *Service) queryNewAPIDoubaoWith(ctx context.Context, connection *newAPIRelayTransport, userID, taskID string) (*model.NewAPIRelaySubmission, error) {
	identity, err := s.repo.ActiveExternalIdentity(userID, strings.TrimRight(os.Getenv("CANVAS_NEWAPI_ISSUER"), "/"))
	if err != nil {
		return nil, errors.New("verified external identity required")
	}
	upstreamUserID, err := strconv.Atoi(identity.Subject)
	if err != nil || upstreamUserID <= 0 || strconv.Itoa(upstreamUserID) != identity.Subject {
		return nil, errors.New("invalid external identity")
	}
	submission, err := s.repo.NewAPIRelayByID(userID, taskID)
	if err != nil {
		return nil, err
	}
	if submission.ExternalUserID != upstreamUserID {
		return nil, errors.New("relay identity binding changed")
	}
	return s.queryNewAPIRelay(ctx, connection, submission, upstreamUserID)
}

func (s *Service) queryNewAPIRelay(ctx context.Context, connection *newAPIRelayTransport, submission *model.NewAPIRelaySubmission, upstreamUserID int) (*model.NewAPIRelaySubmission, error) {
	if submission.State == "success" || submission.State == "failure" || submission.State == "rejected" {
		return submission, nil
	}
	if submission.DelegationID == "" {
		return submission, nil
	}
	status, body, err := connection.request(ctx, http.MethodGet, "/"+submission.DelegationID+"?user_id="+strconv.Itoa(upstreamUserID), nil, nil)
	if err != nil {
		return submission, err
	}
	if status != http.StatusOK {
		return submission, fmt.Errorf("relay status rejected: %d", status)
	}
	var receipt struct {
		ID             string `json:"id"`
		TaskID         string `json:"task_id"`
		State          string `json:"state"`
		NativeTaskID   string `json:"native_task_id"`
		UpstreamTaskID string `json:"upstream_task_id"`
		NativeStatus   string `json:"native_status"`
		NativeQuota    int    `json:"native_quota"`
	}
	if json.Unmarshal(body, &receipt) != nil || receipt.ID != submission.DelegationID || receipt.TaskID != submission.ID || receipt.NativeQuota < 0 {
		return submission, errors.New("relay status response invalid")
	}
	if receipt.State != "authorized" && receipt.State != "unknown" && receipt.State != "rejected" && receipt.State != "submitted" && receipt.State != "success" && receipt.State != "failure" {
		return submission, errors.New("relay state invalid")
	}
	if submission.Capability != "image" && (receipt.State == "submitted" || receipt.State == "success" || receipt.State == "failure") && receipt.NativeTaskID == "" {
		return submission, errors.New("relay native task missing")
	}
	state := receipt.State
	if state == "authorized" && submission.State == "unknown" {
		state = "unknown"
	}
	if submission.State == "submitted" && (state == "unknown" || state == "authorized") {
		return submission, nil
	}
	updated, err := s.repo.SaveNewAPIRelayStatus(submission, map[string]any{
		"state": state, "native_task_id": receipt.NativeTaskID, "upstream_task_id": receipt.UpstreamTaskID,
		"native_status": receipt.NativeStatus, "native_quota": receipt.NativeQuota, "updated_at": time.Now(),
	})
	if err != nil {
		return submission, err
	}
	if !updated {
		return s.repo.NewAPIRelayByID(submission.UserID, submission.ID)
	}
	submission.State, submission.NativeTaskID, submission.UpstreamTaskID = state, receipt.NativeTaskID, receipt.UpstreamTaskID
	submission.NativeStatus, submission.NativeQuota = receipt.NativeStatus, receipt.NativeQuota
	return submission, nil
}
