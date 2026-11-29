package main

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

// After a restart the browser must not run an old dashboard against new
// libs (2026-11-29: BandFill missing from a cached page). The HTML is
// always revalidated; each lib URL carries the version of the embedded
// files, so a lib is cached as long as its URL holds.
func TestDashboardAndLibCacheHeaders(t *testing.T) {
	rec := httptest.NewRecorder()
	handleDashboard(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if cc := rec.Header().Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("dashboard Cache-Control = %q, want no-cache", cc)
	}
	html := rec.Body.String()
	libs := regexp.MustCompile(`src="/lib/[^"?]+(\?v=[^"]*)?"`).FindAllStringSubmatch(html, -1)
	if len(libs) < 10 {
		t.Fatalf("only %d lib scripts found", len(libs))
	}
	for _, m := range libs {
		if m[1] != "?v="+staticVer {
			t.Errorf("%s: want ?v=%s", m[0], staticVer)
		}
	}
	if len(staticVer) < 8 {
		t.Errorf("staticVer %q", staticVer)
	}

	lib := handleStatic()
	rec = httptest.NewRecorder()
	lib.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/lib/bandfill.js?v="+staticVer, nil))
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("versioned lib: %d, Cache-Control %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	rec = httptest.NewRecorder()
	lib.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/lib/bandfill.js", nil))
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("unversioned lib Cache-Control %q, want no-cache", rec.Header().Get("Cache-Control"))
	}
}
