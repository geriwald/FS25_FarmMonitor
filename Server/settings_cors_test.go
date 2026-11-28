package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func serve(h http.HandlerFunc, method, target, body string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.Host = "localhost:8080"
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h(rec, req)
	return rec
}

var preflight = map[string]string{"Origin": "https://evil.example", "Access-Control-Request-Method": "PUT"}

// Endpoints that write send no CORS header, so other web pages cannot use
// them from the player's browser; a cross-origin preflight is refused.
// Read-only endpoints (/api/data, /api/vehicles…) keep their CORS header for
// the player's own tools.
func TestWriteEndpointsSendNoCORS(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	dir := t.TempDir()
	cases := []struct {
		name   string
		h      http.HandlerFunc
		method string
		body   string
	}{
		{"settings", handleSettings(), "PUT", `{"alerts":{}}`},
		{"mod-config", handleModConfig(dir), "PUT", `{}`},
		{"perf-export", handlePerfExport(dir), "POST", ``},
	}
	for _, c := range cases {
		rec := serve(c.h, c.method, "/api/x", c.body, nil)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Errorf("%s %s: Access-Control-Allow-Origin = %q, want none", c.name, c.method, got)
		}
		rec = serve(c.h, "OPTIONS", "/api/x", "", preflight)
		if rec.Code < 300 || rec.Header().Get("Access-Control-Allow-Origin") != "" || rec.Header().Get("Access-Control-Allow-Methods") != "" {
			t.Errorf("%s preflight: code %d, headers %v; want refused without CORS", c.name, rec.Code, rec.Header())
		}
	}
	if rec := serve(handleSettings(), "GET", "/api/settings", "", nil); rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Error("settings GET carries the player's configuration: no CORS either")
	}
}
