package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

type NewAPICatalog struct {
	Version             string                  `json:"version"`
	GeneratedAt         time.Time               `json:"generatedAt"`
	ExpiresAt           time.Time               `json:"expiresAt"`
	RefreshAfterSeconds int                     `json:"refreshAfterSeconds"`
	Offerings           []NewAPICatalogOffering `json:"offerings"`
}

type NewAPICatalogOffering struct {
	OfferingID    string                   `json:"offeringId"`
	DisplayName   string                   `json:"displayName"`
	Provider      string                   `json:"provider"`
	Group         string                   `json:"group"`
	Model         string                   `json:"model"`
	Capabilities  []string                 `json:"capabilities"`
	Protocol      string                   `json:"protocol"`
	Enabled       bool                     `json:"enabled"`
	Visible       bool                     `json:"visible"`
	ConfigVersion string                   `json:"configVersion"`
	Status        string                   `json:"status"`
	Health        NewAPICatalogHealth      `json:"health"`
	Billing       NewAPICatalogBilling     `json:"billing"`
	InputSchema   NewAPICatalogInputSchema `json:"inputSchema"`
}

type NewAPICatalogHealth struct {
	Status         string                     `json:"status"`
	CheckedAt      *time.Time                 `json:"checkedAt,omitempty"`
	LatencyMs      int                        `json:"latencyMs,omitempty"`
	EndpointPingMs int                        `json:"endpointPingMs,omitempty"`
	Availability7d *float64                   `json:"availability7d,omitempty"`
	RecentChecks   []NewAPICatalogHealthCheck `json:"recentChecks"`
}

type NewAPICatalogHealthCheck struct {
	CheckedAt time.Time `json:"checkedAt"`
	Status    string    `json:"status"`
	LatencyMs int       `json:"latencyMs,omitempty"`
	ErrorCode string    `json:"errorCode,omitempty"`
}

type NewAPICatalogBilling struct {
	Currency    string  `json:"currency"`
	Mode        string  `json:"mode"`
	InputPrice  float64 `json:"inputPrice"`
	OutputPrice float64 `json:"outputPrice"`
	MaxQuota    int     `json:"maxQuota"`
}

type NewAPICatalogInputSchema struct {
	Version                string `json:"version"`
	SupportsPrompt         bool   `json:"supportsPrompt"`
	SupportsReferenceImage bool   `json:"supportsReferenceImage"`
	SupportsReferenceVideo bool   `json:"supportsReferenceVideo"`
	SupportsAspectRatio    bool   `json:"supportsAspectRatio"`
	SupportsSize           bool   `json:"supportsSize"`
	SupportsBatch          bool   `json:"supportsBatch"`
}

type NewAPIImageCreateRequest struct {
	OfferingID     string `json:"offeringId"`
	Prompt         string `json:"prompt"`
	Size           string `json:"size,omitempty"`
	Quality        string `json:"quality,omitempty"`
	ResponseFormat string `json:"responseFormat,omitempty"`
}

type NewAPIImageEditRequest struct {
	OfferingID     string
	Prompt         string
	Size           string
	Quality        string
	ResponseFormat string
}

type NewAPIImageResult struct {
	Submission *model.NewAPIRelaySubmission `json:"submission"`
	Response   json.RawMessage              `json:"response"`
}

func (s *Service) NewAPICatalog(ctx context.Context, user *model.User, capability, status string) (*NewAPICatalog, error) {
	identity, connection, err := s.newAPIExternalConnection(user)
	if err != nil {
		return nil, err
	}
	query := url.Values{}
	if capability != "" {
		query.Set("capability", capability)
	}
	if status != "" {
		query.Set("status", status)
	}
	path := "/api/internal/integrations/canvas/v1/catalog"
	if encoded := query.Encode(); encoded != "" {
		path += "?" + encoded
	}
	response, err := connection.do(ctx, http.MethodGet, path, nil, map[string]string{"X-Canvas-User-ID": identity.Subject})
	if err != nil {
		return nil, err
	}
	var envelope struct {
		Code int           `json:"code"`
		Data NewAPICatalog `json:"data"`
	}
	if err := json.Unmarshal(response, &envelope); err != nil || envelope.Code != 0 {
		return nil, errors.New("new-api catalog response invalid")
	}
	return &envelope.Data, nil
}

func (s *Service) NewAPICatalogOffering(ctx context.Context, user *model.User, offeringID string) (*NewAPICatalogOffering, error) {
	if strings.TrimSpace(offeringID) == "" {
		return nil, errors.New("offeringId is required")
	}
	catalog, err := s.NewAPICatalog(ctx, user, "image", "all")
	if err != nil {
		return nil, err
	}
	for index := range catalog.Offerings {
		if catalog.Offerings[index].OfferingID == offeringID {
			return &catalog.Offerings[index], nil
		}
	}
	return nil, gorm.ErrRecordNotFound
}

func (s *Service) CreateNewAPIImage(ctx context.Context, user *model.User, request NewAPIImageCreateRequest) (*NewAPIImageResult, error) {
	if !NewAPIWalletEnabled() || strings.TrimSpace(request.Prompt) == "" || len(request.Prompt) > 12000 {
		return nil, errors.New("invalid image request")
	}
	offering, err := s.NewAPICatalogOffering(ctx, user, request.OfferingID)
	if err != nil {
		return nil, err
	}
	if !offering.Enabled || !offering.Visible || offering.Status == "disabled" || offering.Status == "unhealthy" {
		return nil, NewAppError(http.StatusForbidden, "该图片模型当前不可用")
	}
	if !containsString(offering.Capabilities, "image") || offering.Protocol != "openai-images" {
		return nil, errors.New("image offering protocol unsupported")
	}
	if request.ResponseFormat == "" {
		request.ResponseFormat = "url"
	}
	if request.ResponseFormat != "url" && request.ResponseFormat != "b64_json" {
		return nil, NewAppError(http.StatusBadRequest, "不支持的图片结果格式")
	}
	payloadMap := map[string]any{"model": offering.Model, "prompt": request.Prompt, "n": 1, "response_format": request.ResponseFormat}
	if request.Size != "" {
		payloadMap["size"] = request.Size
	}
	if request.Quality != "" {
		payloadMap["quality"] = request.Quality
	}
	payload, err := json.Marshal(payloadMap)
	if err != nil {
		return nil, err
	}
	return s.submitNewAPIImagePayload(ctx, user, offering, payload, "application/json")
}

func (s *Service) CreateNewAPIImageEdit(ctx context.Context, user *model.User, request NewAPIImageEditRequest, images []*multipart.FileHeader) (*NewAPIImageResult, error) {
	if !NewAPIWalletEnabled() || strings.TrimSpace(request.Prompt) == "" || len(request.Prompt) > 12000 || len(images) == 0 || len(images) > 16 {
		return nil, NewAppError(http.StatusBadRequest, "图片编辑请求无效")
	}
	offering, err := s.NewAPICatalogOffering(ctx, user, request.OfferingID)
	if err != nil {
		return nil, err
	}
	if !offering.Enabled || !offering.Visible || offering.Status == "disabled" || offering.Status == "unhealthy" {
		return nil, NewAppError(http.StatusForbidden, "该图片模型当前不可用")
	}
	if !containsString(offering.Capabilities, "image") || offering.Protocol != "openai-images" || !offering.InputSchema.SupportsReferenceImage {
		return nil, NewAppError(http.StatusBadRequest, "该图片模型不支持参考图编辑")
	}
	if request.ResponseFormat == "" {
		request.ResponseFormat = "url"
	}
	if request.ResponseFormat != "url" && request.ResponseFormat != "b64_json" {
		return nil, NewAppError(http.StatusBadRequest, "不支持的图片结果格式")
	}
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	fields := map[string]string{"model": offering.Model, "prompt": request.Prompt, "n": "1", "response_format": request.ResponseFormat}
	if request.Size != "" {
		fields["size"] = request.Size
	}
	if request.Quality != "" {
		fields["quality"] = request.Quality
	}
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			return nil, err
		}
	}
	for _, image := range images {
		file, err := image.Open()
		if err != nil {
			return nil, err
		}
		part, err := writer.CreateFormFile("image[]", filepath.Base(image.Filename))
		if err == nil {
			_, err = io.CopyN(part, file, 32<<20+1)
			if errors.Is(err, io.EOF) {
				err = nil
			} else if err == nil {
				err = errors.New("参考图片超过 32MB")
			}
		}
		_ = file.Close()
		if err != nil {
			return nil, NewAppError(http.StatusBadRequest, "参考图片过大或无法读取")
		}
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return s.submitNewAPIImagePayload(ctx, user, offering, body.Bytes(), writer.FormDataContentType())
}

func (s *Service) submitNewAPIImagePayload(ctx context.Context, user *model.User, offering *NewAPICatalogOffering, payload []byte, contentType string) (*NewAPIImageResult, error) {
	identity, _, err := s.newAPIExternalConnection(user)
	if err != nil {
		return nil, err
	}
	connection, err := newAPIRelayConnection()
	if err != nil {
		return nil, err
	}
	externalUserID, err := strconv.Atoi(identity.Subject)
	if err != nil || externalUserID <= 0 || strconv.Itoa(externalUserID) != identity.Subject {
		return nil, errors.New("invalid external identity")
	}
	digest := sha256.Sum256(payload)
	taskID := "canvas_image_" + hex.EncodeToString(digest[:12]) + "_" + kernel.NewID()
	now := time.Now().UTC()
	maxQuota := offering.Billing.MaxQuota
	if maxQuota <= 0 {
		maxQuota, err = strconv.Atoi(os.Getenv("CANVAS_NEWAPI_RELAY_MAX_QUOTA"))
		if err != nil || maxQuota <= 0 {
			return nil, errors.New("image offering quota ceiling is not configured")
		}
	}
	initial := &model.NewAPIRelaySubmission{ID: taskID, UserID: user.ID, ExternalUserID: externalUserID, RequestKey: taskID, PayloadSHA256: hex.EncodeToString(digest[:]), Model: offering.Model, Capability: "image", OfferingID: offering.OfferingID, MaxQuota: maxQuota, ExpiresAt: now.Add(time.Minute).Truncate(time.Second), State: "prepared", CreatedAt: now, UpdatedAt: now}
	submission, err := s.repo.CreateNewAPIRelaySubmission(initial)
	if err != nil {
		return nil, err
	}
	pluginKey := "image"
	if strings.HasPrefix(contentType, "multipart/") {
		pluginKey = "image-edit"
	}
	authorization, err := json.Marshal(map[string]any{"user_id": initial.ExternalUserID, "task_id": initial.ID, "plugin_key": pluginKey, "capability": "image", "offering_id": offering.OfferingID, "model": offering.Model, "payload_sha256": initial.PayloadSHA256, "max_quota": initial.MaxQuota, "expires_at": initial.ExpiresAt})
	if err != nil {
		return nil, err
	}
	status, body, err := connection.request(ctx, http.MethodPost, "", authorization, map[string]string{"Idempotency-Key": initial.RequestKey})
	if err != nil {
		return &NewAPIImageResult{Submission: submission}, err
	}
	if status != http.StatusOK && status != http.StatusCreated {
		return &NewAPIImageResult{Submission: submission}, fmt.Errorf("image relay authorization rejected: %d", status)
	}
	var issued struct {
		ID     string `json:"id"`
		State  string `json:"state"`
		Secret string `json:"delegation_secret"`
	}
	if err := json.Unmarshal(body, &issued); err != nil || issued.ID == "" {
		return &NewAPIImageResult{Submission: submission}, errors.New("image relay authorization response invalid")
	}
	if issued.State != "authorized" {
		_, _ = s.repo.AdvanceNewAPIRelay(submission, "prepared", map[string]any{"state": issued.State, "delegation_id": issued.ID})
		return &NewAPIImageResult{Submission: submission}, errors.New("image relay authorization is not available")
	}
	if issued.Secret == "" {
		return &NewAPIImageResult{Submission: submission}, errors.New("image relay delegation secret missing")
	}
	claimed, err := s.repo.AdvanceNewAPIRelay(submission, "prepared", map[string]any{"state": "unknown", "delegation_id": issued.ID})
	if err != nil {
		return &NewAPIImageResult{Submission: submission}, err
	}
	if !claimed {
		return &NewAPIImageResult{Submission: submission}, errors.New("image relay submission already claimed")
	}
	submission.State, submission.DelegationID = "unknown", issued.ID
	path := "/" + issued.ID + "/image/" + pluginKey
	imageStatus, imageBody, submitErr := connection.requestImage(ctx, path, payload, map[string]string{"X-Canvas-Delegation": issued.Secret, "X-Canvas-User-ID": identity.Subject, "Content-Type": contentType})
	if submitErr != nil {
		return &NewAPIImageResult{Submission: submission}, nil
	}
	state := "failure"
	if imageStatus >= http.StatusOK && imageStatus < http.StatusMultipleChoices {
		state = "success"
	}
	updated, updateErr := s.repo.AdvanceNewAPIRelay(submission, "unknown", map[string]any{"state": state})
	if updateErr != nil || !updated {
		return &NewAPIImageResult{Submission: submission}, errors.New("image relay result state could not be persisted")
	}
	result, err := s.repo.NewAPIRelaySubmission(user.ID, taskID)
	if err != nil {
		return &NewAPIImageResult{Submission: submission}, err
	}
	if state != "success" {
		return &NewAPIImageResult{Submission: result}, nil
	}
	var imageResponse struct {
		Data []struct {
			URL     string `json:"url"`
			B64JSON string `json:"b64_json"`
		} `json:"data"`
	}
	if json.Unmarshal(imageBody, &imageResponse) != nil || len(imageResponse.Data) != 1 || (imageResponse.Data[0].URL == "" && imageResponse.Data[0].B64JSON == "") {
		return &NewAPIImageResult{Submission: result}, NewAppError(http.StatusBadGateway, "图片响应缺少可用结果，请按任务编号核对账单")
	}
	return &NewAPIImageResult{Submission: result, Response: json.RawMessage(imageBody)}, nil
}

func (s *Service) newAPIExternalConnection(user *model.User) (*model.ExternalIdentity, *newAPICatalogTransport, error) {
	identity, err := s.repo.ExternalIdentityForUser(user.ID)
	if err != nil {
		return nil, nil, err
	}
	base, issuer, _, secret, _, err := newAPIConfig()
	if err != nil || identity.Issuer != issuer || identity.Status != "active" {
		return nil, nil, errors.New("verified external identity required")
	}
	return identity, &newAPICatalogTransport{base: base, secret: secret, client: &http.Client{
		Timeout:       15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

type newAPICatalogTransport struct {
	base   *url.URL
	secret string
	client *http.Client
}

func (transport *newAPICatalogTransport) do(ctx context.Context, method, path string, payload []byte, headers map[string]string) ([]byte, error) {
	endpoint := *transport.base
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + path
	request, err := http.NewRequestWithContext(ctx, method, endpoint.String(), bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	request.Header.Set("X-Canvas-Client-Secret", transport.secret)
	for key, value := range headers {
		request.Header.Set(key, value)
	}
	response, err := transport.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("new-api integration request rejected: %d", response.StatusCode)
	}
	return body, nil
}
