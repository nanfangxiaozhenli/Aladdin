package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestNewAPIModeRejectsDirectRelayWrites(t *testing.T) {
	t.Setenv("CANVAS_AUTH_PROVIDER", "newapi")
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name string
		run  func(*gin.Context)
	}{
		{"custom", func(context *gin.Context) { proxyCustomRelayRequest(context, defaultCustomRelayTestPolicy()) }},
		{"system", func(context *gin.Context) { proxySystemRequestPath(context, nil, nil, nil, "/v1/chat/completions") }},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(response)
			context.Request = httptest.NewRequest(http.MethodPost, "/api/ai/"+test.name, strings.NewReader(`{"model":"test"}`))
			test.run(context)
			if response.Code != http.StatusServiceUnavailable {
				t.Fatalf("status = %d, want 503", response.Code)
			}
		})
	}
}
