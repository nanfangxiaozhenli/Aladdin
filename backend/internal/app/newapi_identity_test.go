package app

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"testing"
	"time"
)

func TestVerifyNewAPIAssertion(t *testing.T) {
	secret := "a-confidential-client-secret-long-enough"
	claims := newAPIIdentityClaims{
		Issuer: "https://accounts.example.com", Audience: "canvas-server", Subject: "42",
		Nonce: "unique-login-nonce", IssuedAt: time.Now().Unix(), ExpiresAt: time.Now().Add(time.Minute).Unix(),
	}
	sign := func(value newAPIIdentityClaims) string {
		payload, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		encoded := base64.RawURLEncoding.EncodeToString(payload)
		mac := hmac.New(sha256.New, []byte(secret))
		_, _ = mac.Write([]byte(encoded))
		return encoded + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	}

	if _, err := verifyNewAPIAssertion(sign(claims), secret, claims.Issuer, claims.Audience, claims.Nonce); err != nil {
		t.Fatalf("valid assertion rejected: %v", err)
	}
	for _, test := range []struct {
		name   string
		change func(*newAPIIdentityClaims)
	}{
		{"issuer", func(value *newAPIIdentityClaims) { value.Issuer = "https://other.example.com" }},
		{"audience", func(value *newAPIIdentityClaims) { value.Audience = "other-client" }},
		{"subject", func(value *newAPIIdentityClaims) { value.Subject = "" }},
		{"nonce", func(value *newAPIIdentityClaims) { value.Nonce = "replayed-login" }},
		{"expired", func(value *newAPIIdentityClaims) { value.ExpiresAt = time.Now().Add(-time.Minute).Unix() }},
		{"future", func(value *newAPIIdentityClaims) { value.IssuedAt = time.Now().Add(time.Minute).Unix() }},
	} {
		t.Run(test.name, func(t *testing.T) {
			changed := claims
			test.change(&changed)
			if _, err := verifyNewAPIAssertion(sign(changed), secret, claims.Issuer, claims.Audience, claims.Nonce); err == nil {
				t.Fatal("mismatched assertion accepted")
			}
		})
	}
	if _, err := verifyNewAPIAssertion(sign(claims), "different-confidential-secret", claims.Issuer, claims.Audience, claims.Nonce); err == nil {
		t.Fatal("invalid signature accepted")
	}
}
