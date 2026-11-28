package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func gzipTestMux() http.Handler {
	mux := http.NewServeMux()
	big := strings.Repeat(`{"fillType":"WHEAT","level":12345},`, 200)
	mux.HandleFunc("/api/data", func(w http.ResponseWriter, r *http.Request) {
		body := "[" + big + "{}]"
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		io.WriteString(w, body)
	})
	mux.HandleFunc("/api/events", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: {}\n\n")
		w.(http.Flusher).Flush()
	})
	mux.HandleFunc("/api/map/overview", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		w.Write([]byte("\x89PNG...."))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		io.WriteString(w, "<html>"+big+"</html>")
	})
	return withGzip(mux)
}

func get(t *testing.T, h http.Handler, path, acceptEncoding string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest("GET", path, nil)
	if acceptEncoding != "" {
		req.Header.Set("Accept-Encoding", acceptEncoding)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestAPIJSONIsGzippedWhenTheClientAcceptsIt(t *testing.T) {
	h := gzipTestMux()
	plain := get(t, h, "/api/data", "")
	rec := get(t, h, "/api/data", "gzip, deflate, br")
	if rec.Header().Get("Content-Encoding") != "gzip" || rec.Header().Get("Vary") != "Accept-Encoding" {
		t.Fatalf("headers = %v", rec.Header())
	}
	if rec.Header().Get("Content-Length") != "" {
		t.Error("a gzipped response must not keep the plain Content-Length")
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("gzip stream not closed: %v", err)
	}
	if string(body) != plain.Body.String() {
		t.Error("gunzipped body differs from the plain one")
	}
	if rec.Body.Len()*5 > plain.Body.Len() {
		t.Errorf("gzip %d bytes vs plain %d: not compressed", rec.Body.Len(), plain.Body.Len())
	}
	if plain.Header().Get("Content-Encoding") != "" {
		t.Error("a client without gzip got a gzipped response")
	}
}

func TestGzipLeavesStreamsImagesAndPagesAlone(t *testing.T) {
	h := gzipTestMux()
	ev := get(t, h, "/api/events", "gzip")
	if ev.Header().Get("Content-Encoding") != "" || ev.Body.String() != "data: {}\n\n" || !ev.Flushed {
		t.Errorf("event stream: encoding %q, body %q, flushed %v", ev.Header().Get("Content-Encoding"), ev.Body.String(), ev.Flushed)
	}
	if img := get(t, h, "/api/map/overview", "gzip"); img.Header().Get("Content-Encoding") != "" {
		t.Error("PNG got gzipped")
	}
	if page := get(t, h, "/", "gzip"); page.Header().Get("Content-Encoding") != "" {
		t.Error("only /api/* is compressed")
	}
}
