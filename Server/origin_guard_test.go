package main

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

const evil = "https://evil.example"

// A web page can send a "simple" cross-origin POST (text/plain, no
// preflight): CORS only hides the answer, the request still runs. Endpoints
// that write or act on the game must refuse a foreign Origin.
func TestCommandRefusesCrossSiteRequest(t *testing.T) {
	dir := t.TempDir()
	body := `{"cmd":"vehicle.teleport","uniqueId":"1"}`
	rec := serve(handleCommand(dir), "POST", "/api/command", body,
		map[string]string{"Origin": evil, "Content-Type": "text/plain"})
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cross-site text/plain POST: code %d, want 403", rec.Code)
	}
	if _, err := os.Stat(filepath.Join(dir, "commands.xml")); err == nil {
		t.Fatal("the cross-site command reached commands.xml")
	}
	for _, h := range []map[string]string{nil, {"Origin": "http://localhost:8080"}} {
		if rec := serve(handleCommand(dir), "POST", "/api/command", body, h); rec.Code == http.StatusForbidden {
			t.Errorf("same-origin or no-Origin command refused (headers %v)", h)
		}
	}
}

func TestWriteEndpointsRefuseForeignOrigin(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	dir := t.TempDir()
	foreign := map[string]string{"Origin": evil, "Content-Type": "text/plain"}
	for _, c := range []struct {
		name   string
		h      http.HandlerFunc
		method string
		body   string
	}{
		{"settings", handleSettings(), "PUT", `{"alerts":{}}`},
		{"mod-config", handleModConfig(dir), "PUT", `{}`},
		{"perf-export", handlePerfExport(dir), "POST", ``},
	} {
		if rec := serve(c.h, c.method, "/api/x", c.body, foreign); rec.Code != http.StatusForbidden {
			t.Errorf("%s %s from a foreign origin: code %d, want 403", c.name, c.method, rec.Code)
		}
		if rec := serve(c.h, c.method, "/api/x", c.body, nil); rec.Code == http.StatusForbidden {
			t.Errorf("%s %s without Origin (curl, local tools) refused", c.name, c.method)
		}
	}
	// Reads stay open: the guard only applies to writes.
	if rec := serve(handleSettings(), "GET", "/api/settings", "", foreign); rec.Code == http.StatusForbidden {
		t.Error("settings GET must not be blocked by the write guard")
	}
}

func TestSameOrigin(t *testing.T) {
	for origin, want := range map[string]bool{
		"":                      true,
		"http://localhost:8080": true,
		"http://localhost:9000": false,
		evil:                    false,
		"null":                  false,
		"::":                    false,
	} {
		h := map[string]string{}
		if origin != "" {
			h["Origin"] = origin
		}
		got := false
		serve(func(w http.ResponseWriter, r *http.Request) { got = sameOrigin(r) }, "POST", "/", "", h)
		if got != want {
			t.Errorf("sameOrigin(%q) = %v, want %v", origin, got, want)
		}
	}
}
