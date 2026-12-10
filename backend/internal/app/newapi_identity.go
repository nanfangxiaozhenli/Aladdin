package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"infinite-canvas/backend/internal/auth"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

type newAPIIdentityClaims struct {
	Issuer    string `json:"iss"`
	Audience  string `json:"aud"`
	Subject   string `json:"sub"`
	Nonce     string `json:"nonce"`
	IssuedAt  int64  `json:"iat"`
	ExpiresAt int64  `json:"exp"`
	Email     string `json:"email"`
	Name      string `json:"name"`
}

func newAPIConfig() (base *url.URL, issuer, clientID, secret, redirect string, err error) {
	issuer = strings.TrimRight(os.Getenv("CANVAS_NEWAPI_ISSUER"), "/")
	clientID, secret, redirect = os.Getenv("CANVAS_NEWAPI_CLIENT_ID"), os.Getenv("CANVAS_NEWAPI_CLIENT_SECRET"), os.Getenv("CANVAS_NEWAPI_REDIRECT_URI")
	base, err = url.Parse(os.Getenv("CANVAS_NEWAPI_BASE_URL"))
	if err != nil {
		return
	}
	callback, callbackErr := url.Parse(redirect)
	if base.Scheme != "https" || base.Host == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || callbackErr != nil || callback.Scheme != "https" || callback.Host == "" || callback.User != nil || len(secret) < 32 || clientID == "" || issuer == "" {
		err = errors.New("new-api integration configuration invalid or incomplete")
	}
	return
}

func (s *Service) BeginNewAPILogin(next string) (string, string, error) {
	if !NewAPIWalletEnabled() {
		return "", "", errors.New("new-api login is disabled")
	}
	base, _, clientID, _, redirect, err := newAPIConfig()
	if err != nil {
		return "", "", err
	}
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.ContainsAny(next, "\\\r\n\t") {
		next = "/"
	}
	state, nonce := auth.RandomToken(), auth.RandomToken()
	if err := s.repo.CreateOAuthState(&model.OAuthState{ID: kernel.NewID(), Provider: "newapi", StateHash: auth.HashToken(state), CodeVerifier: nonce, NextPath: next, ExpiresAt: time.Now().Add(5 * time.Minute), CreatedAt: time.Now()}); err != nil {
		return "", "", err
	}
	base.Path = strings.TrimRight(base.Path, "/") + "/api/user/auth/canvas/start"
	query := base.Query()
	query.Set("client_id", clientID)
	query.Set("redirect_uri", redirect)
	query.Set("state", state)
	query.Set("nonce", nonce)
	base.RawQuery = query.Encode()
	return base.String(), state, nil
}

func (s *Service) CompleteNewAPILogin(ctx context.Context, state, code string) (*AuthSessionResult, string, error) {
	if !NewAPIWalletEnabled() {
		return nil, "", errors.New("new-api login is disabled")
	}
	if state == "" || code == "" {
		return nil, "", errors.New("missing authorization code or state")
	}
	flow, err := s.repo.ConsumeOAuthState("newapi", auth.HashToken(state))
	if err != nil {
		return nil, "", err
	}
	base, issuer, clientID, secret, redirect, err := newAPIConfig()
	if err != nil {
		return nil, "", err
	}
	body, _ := json.Marshal(map[string]string{"code": code, "client_id": clientID, "client_secret": secret, "redirect_uri": redirect})
	endpoint := *base
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + "/api/internal/integrations/canvas/v1/auth/exchange"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), bytes.NewReader(body))
	if err != nil {
		return nil, "", err
	}
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 8 * time.Second}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	response, err := client.Do(request)
	if err != nil {
		return nil, "", err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("identity exchange rejected: %d", response.StatusCode)
	}
	var envelope struct {
		Code int `json:"code"`
		Data struct {
			Assertion string `json:"assertion"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 8<<10)).Decode(&envelope); err != nil {
		return nil, "", err
	}
	if envelope.Code != 0 {
		return nil, "", errors.New("identity exchange failed")
	}
	claims, err := verifyNewAPIAssertion(envelope.Data.Assertion, secret, issuer, clientID, flow.CodeVerifier)
	if err != nil {
		return nil, "", err
	}
	user, err := s.repo.ExternalUser(claims.Issuer, claims.Subject)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		digest := sha256.Sum256([]byte(claims.Issuer + "\x00" + claims.Subject))
		username := "na_" + hex.EncodeToString(digest[:14])
		now := time.Now()
		user = &model.User{ID: kernel.NewID(), Username: username, DisplayName: auth.NormalizeDisplayName(claims.Name, username), Role: model.UserRoleUser, Status: model.UserStatusActive, CreatedAt: now, UpdatedAt: now}
		if err := s.repo.CreateExternalUser(user, claims.Issuer, claims.Subject, claims.Email, claims.Name); err != nil {
			return nil, "", err
		}
	} else if err != nil {
		return nil, "", err
	}
	session, err := s.CreateFederatedSession(user)
	return session, flow.NextPath, err
}

func verifyNewAPIAssertion(token, secret, issuer, audience, nonce string) (*newAPIIdentityClaims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 2 {
		return nil, errors.New("invalid identity assertion")
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, err
	}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(parts[0]))
	if !hmac.Equal(signature, mac.Sum(nil)) {
		return nil, errors.New("identity assertion signature invalid")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, err
	}
	var claims newAPIIdentityClaims
	if len(payload) > 4096 || json.Unmarshal(payload, &claims) != nil {
		return nil, errors.New("invalid identity claims")
	}
	now := time.Now().Unix()
	if claims.Issuer != issuer || claims.Audience != audience || claims.Subject == "" || claims.Nonce != nonce || claims.IssuedAt > now+30 || claims.IssuedAt < now-120 || claims.ExpiresAt <= now || claims.ExpiresAt > claims.IssuedAt+120 {
		return nil, errors.New("identity claims mismatch or expired")
	}
	return &claims, nil
}
