package main

// Cache headers of the dashboard and its static files: the HTML is always
// revalidated, and every /lib/ URL in it carries staticVer, the hash of the
// embedded files, so a browser never runs an old page against new libs or
// the reverse (2026-11-29).

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"regexp"
)

var staticVer = func() string {
	h := sha256.New()
	fs.WalkDir(staticFiles, "static", func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		data, err := staticFiles.ReadFile(path)
		if err == nil {
			h.Write([]byte(path))
			h.Write(data)
		}
		return err
	})
	return hex.EncodeToString(h.Sum(nil))[:12]
}()

var libSrc = regexp.MustCompile(`src="(/lib/[^"?]+)"`)

// versionLibs adds ?v=staticVer to every lib script of the page.
func versionLibs(html string) string {
	return libSrc.ReplaceAllString(html, `src="$1?v=`+staticVer+`"`)
}

// handleStatic serves the embedded static files: a versioned URL is cached
// for good, any other is revalidated.
func handleStatic() http.Handler {
	sub, _ := fs.Sub(staticFiles, "static")
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("v") == staticVer {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
}
