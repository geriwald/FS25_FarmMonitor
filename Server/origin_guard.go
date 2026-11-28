package main

import (
	"net/http"
	"net/url"
)

// sameOrigin reports whether r comes from the dashboard's own page. Browsers
// send Origin with cross-origin requests and with every POST/PUT; a request
// without Origin comes from curl or a local tool and is accepted.
func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && u.Host != "" && u.Host == r.Host
}

// guardWrites refuses, with 403, a request that writes or acts (any method
// but GET and HEAD) when it comes from another web page. CORS alone does not
// stop a "simple" cross-origin POST: the browser still sends it.
func guardWrites(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !sameOrigin(r) {
			http.Error(w, "cross-origin request refused", http.StatusForbidden)
			return
		}
		next(w, r)
	}
}
