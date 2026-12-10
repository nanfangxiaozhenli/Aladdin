package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

type ExternalWallet struct {
	AvailableQuota int64  `json:"available_quota"`
	UsedQuota      int64  `json:"used_quota"`
	Currency       string `json:"currency"`
}

func (s *Service) ExternalWallet(ctx context.Context, user *model.User) (*ExternalWallet, error) {
	identity, err := s.repo.ExternalIdentityForUser(user.ID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	base, issuer, _, secret, _, err := newAPIConfig()
	if err != nil {
		return nil, err
	}
	if identity.Issuer != issuer || identity.Status != "active" {
		return nil, errors.New("external wallet identity mismatch")
	}
	endpoint := *base
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + "/api/internal/integrations/canvas/v1/users/" + url.PathEscape(identity.Subject) + "/wallet"
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("X-Canvas-Client-Secret", secret)
	client := &http.Client{Timeout: 5 * time.Second}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	response, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("wallet query rejected: %d", response.StatusCode)
	}
	var envelope struct {
		Code int            `json:"code"`
		Data ExternalWallet `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 16<<10)).Decode(&envelope); err != nil {
		return nil, err
	}
	if envelope.Code != 0 || envelope.Data.Currency != "new-api-quota" {
		return nil, errors.New("wallet query failed")
	}
	return &envelope.Data, nil
}

func NewAPIWalletEnabled() bool { return os.Getenv("CANVAS_AUTH_PROVIDER") == "newapi" }
