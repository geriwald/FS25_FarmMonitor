package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const testKey = "sk-ant-test-SECRET-1234"

type testEnv struct {
	dir, settings, data string
	a                   *assistant
}

func newTestEnv(t *testing.T, settings string) *testEnv {
	t.Helper()
	dir := t.TempDir()
	e := &testEnv{dir: dir, settings: filepath.Join(dir, "settings.json"), data: filepath.Join(dir, "data")}
	os.MkdirAll(e.data, 0o755)
	if settings != "" {
		os.WriteFile(e.settings, []byte(settings), 0o644)
	}
	os.WriteFile(filepath.Join(e.data, "silos.json"), []byte(`{"silos":[{"name":"Silo A","fillLevel":1200}]}`), 0o644)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/animals", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			t.Errorf("endpoint called with %s", r.Method)
		}
		w.Write([]byte(`{"barns":[{"name":"Cows","foodDays":3.5}]}`))
	})
	e.a = newAssistant(assistantConfig{
		SettingsPath: e.settings,
		DataDir:      e.data,
		Mux:          mux,
		Endpoints:    map[string]string{"animals": "/api/animals", "industry": "/api/industry"},
		ClaudeBin:    "claude",
		Timeout:      5 * time.Second,
	})
	return e
}

func do(h http.HandlerFunc, method, target, body string, mod func(*http.Request)) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req.RemoteAddr = "127.0.0.1:50000"
	req.Host = "localhost:8080"
	if mod != nil {
		mod(req)
	}
	rec := httptest.NewRecorder()
	h(rec, req)
	return rec
}

const chatBody = `{"messages":[{"role":"user","text":"How full is Silo A?"}]}`

func TestStatusDisabledWithoutBackend(t *testing.T) {
	e := newTestEnv(t, `{"server":{"port":8080}}`)
	rec := do(e.a.statusHandler(), "GET", "/api/assistant/status", "", nil)
	var got map[string]any
	json.Unmarshal(rec.Body.Bytes(), &got)
	if got["enabled"] != false {
		t.Fatalf("status = %s, want enabled false", rec.Body)
	}
	rec = do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusConflict {
		t.Fatalf("chat without backend: code %d, want 409", rec.Code)
	}
}

func TestStatusEnabledShowsBackendAndGoal(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"api","apiKey":"`+testKey+`","goal":"realism"}}`)
	rec := do(e.a.statusHandler(), "GET", "/api/assistant/status", "", nil)
	if strings.Contains(rec.Body.String(), testKey) {
		t.Fatal("status leaks the API key")
	}
	var got map[string]any
	json.Unmarshal(rec.Body.Bytes(), &got)
	if got["enabled"] != true || got["backend"] != "api" || got["goal"] != "realism" {
		t.Fatalf("status = %s", rec.Body)
	}
}

func TestChatRefusesNonLoopbackAndForeignOrigin(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"claude-cli"}}`)
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, func(r *http.Request) { r.RemoteAddr = "192.168.1.20:4000" })
	if rec.Code != http.StatusForbidden {
		t.Fatalf("LAN client: code %d, want 403", rec.Code)
	}
	rec = do(e.a.statusHandler(), "GET", "/api/assistant/status", "", func(r *http.Request) { r.RemoteAddr = "10.0.0.5:4000" })
	if rec.Code != http.StatusForbidden {
		t.Fatalf("LAN status: code %d, want 403", rec.Code)
	}
	rec = do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, func(r *http.Request) { r.Header.Set("Origin", "https://evil.example") })
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign origin: code %d, want 403", rec.Code)
	}
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("assistant must not send CORS headers")
	}
}

func TestChatRejectsBadBodies(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"claude-cli"}}`)
	for _, body := range []string{`{`, `{"messages":[]}`, `{"messages":[{"role":"assistant","text":"hi"}]}`, `{"messages":[{"role":"system","text":"x"}]}`} {
		if rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", body, nil); rec.Code != http.StatusBadRequest {
			t.Errorf("body %s: code %d, want 400", body, rec.Code)
		}
	}
	var many []string
	for i := 0; i < 41; i++ {
		many = append(many, `{"role":"user","text":"q"}`)
	}
	if rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", `{"messages":[`+strings.Join(many, ",")+`]}`, nil); rec.Code != http.StatusBadRequest {
		t.Errorf("41 messages: code %d, want 400", rec.Code)
	}
	if rec := do(e.a.chatHandler(), "GET", "/api/assistant/chat", "", nil); rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET chat: code %d, want 405", rec.Code)
	}
}

func TestSystemPromptForbidsArithmeticAndCarriesGoal(t *testing.T) {
	p := systemPrompt("challenge", "I play on hard economy")
	for _, want := range []string{"Never calculate", "read_farm_data", "not in the data", "challenge", "I play on hard economy"} {
		if !strings.Contains(p, want) {
			t.Errorf("system prompt misses %q", want)
		}
	}
	if !strings.Contains(systemPrompt("", ""), "learn") {
		t.Error("an unset goal should fall back to a default description")
	}
}

func TestSourcesOnlyPresentOnesAndReadOnly(t *testing.T) {
	e := newTestEnv(t, `{}`)
	got := strings.Join(e.a.sources(), ",")
	if got != "animals,silos" {
		t.Fatalf("sources = %s, want animals,silos (industry endpoint and missing files excluded)", got)
	}
	text, err := e.a.readSource("silos")
	if err != nil || !strings.Contains(text, "Silo A") {
		t.Fatalf("read silos = %q, %v", text, err)
	}
	text, err = e.a.readSource("animals")
	if err != nil || !strings.Contains(text, "foodDays") {
		t.Fatalf("read animals = %q, %v", text, err)
	}
	if _, err := e.a.readSource("../settings"); err == nil {
		t.Fatal("unknown source must be refused")
	}
	big := bytes.Repeat([]byte("x"), maxSourceBytes+10)
	os.WriteFile(filepath.Join(e.data, "fields.json"), big, 0o644)
	text, _ = e.a.readSource("fields")
	if len(text) > maxSourceBytes+200 || !strings.Contains(text, "cut at") {
		t.Fatalf("large source not cut with a notice (len %d)", len(text))
	}
}

func TestSettingsHideKeyAndKeepItOnPut(t *testing.T) {
	stored := []byte(`{"server":{"port":8080},"assistant":{"backend":"api","apiKey":"` + testKey + `","goal":"learn"}}`)
	shown := redactSettings(stored)
	if bytes.Contains(shown, []byte(testKey)) || !bytes.Contains(shown, []byte(`"apiKeySet":true`)) {
		t.Fatalf("redacted = %s", shown)
	}
	merged, err := mergeSettings(stored, shown)
	if err != nil || !bytes.Contains(merged, []byte(testKey)) || bytes.Contains(merged, []byte("apiKeySet")) {
		t.Fatalf("round-trip lost the key or kept apiKeySet: %s, %v", merged, err)
	}
	merged, _ = mergeSettings(stored, []byte(`{"assistant":{"backend":"api","apiKey":"sk-new"}}`))
	if !bytes.Contains(merged, []byte("sk-new")) {
		t.Fatalf("a new key must replace the stored one: %s", merged)
	}
	merged, _ = mergeSettings(stored, []byte(`{"assistant":{"backend":"","apiKey":""}}`))
	if bytes.Contains(merged, []byte(testKey)) {
		t.Fatalf("an empty key must clear the stored one: %s", merged)
	}
	if got := redactSettings([]byte(`{"server":{}}`)); !bytes.Equal(got, []byte(`{"server":{}}`)) {
		t.Fatalf("settings without assistant must pass unchanged: %s", got)
	}
}

// writeFakeClaude puts an executable named claude in a temp dir on PATH.
func writeFakeClaude(t *testing.T, script string) string {
	t.Helper()
	bin := t.TempDir()
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte("#!/bin/sh\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	return bin
}

func TestClaudeCLIBackendRunsWithoutTools(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"claude-cli","goal":"machines"}}`)
	bin := writeFakeClaude(t, `printf '%s\n' "$@" > "$(dirname "$0")/args"
cat > "$(dirname "$0")/stdin"
echo '{"type":"result","is_error":false,"result":"Silo A holds 1200 l (source: silos)."}'
`)
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("code %d: %s", rec.Code, rec.Body)
	}
	var reply struct {
		Text    string   `json:"text"`
		Sources []string `json:"sources"`
	}
	json.Unmarshal(rec.Body.Bytes(), &reply)
	if reply.Text != "Silo A holds 1200 l (source: silos)." {
		t.Fatalf("text = %q", reply.Text)
	}
	if strings.Join(reply.Sources, ",") != "animals,silos" {
		t.Fatalf("sources = %v", reply.Sources)
	}
	args, _ := os.ReadFile(filepath.Join(bin, "args"))
	lines := strings.Split(strings.TrimRight(string(args), "\n"), "\n")
	joined := strings.Join(lines, "|")
	for _, want := range []string{"-p", "--output-format|json", "--tools|", "--strict-mcp-config", "--no-session-persistence", "--system-prompt"} {
		if !strings.Contains(joined, want) {
			t.Errorf("claude args %q miss %q", joined, want)
		}
	}
	for _, bad := range []string{"Bash", "--dangerously", "bypassPermissions", "--allowedTools"} {
		if strings.Contains(joined, bad) {
			t.Errorf("claude args must not contain %q", bad)
		}
	}
	stdin, _ := os.ReadFile(filepath.Join(bin, "stdin"))
	for _, want := range []string{"How full is Silo A?", "Silo A", "foodDays", "[source: silos]"} {
		if !strings.Contains(string(stdin), want) {
			t.Errorf("prompt misses %q", want)
		}
	}
}

func TestClaudeCLIBackendTimeoutAndErrors(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"claude-cli"}}`)
	e.a.cfg.Timeout = 300 * time.Millisecond
	writeFakeClaude(t, "sleep 5\n")
	start := time.Now()
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusGatewayTimeout || time.Since(start) > 3*time.Second {
		t.Fatalf("timeout: code %d after %s", rec.Code, time.Since(start))
	}
	writeFakeClaude(t, `echo '{"type":"result","is_error":true,"result":"Not logged in"}'`+"\n")
	rec = do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "Not logged in") {
		t.Fatalf("cli error: code %d %s", rec.Code, rec.Body)
	}
}

// fakeAnthropic answers the first request with a read_farm_data tool call and
// the second with a final text, recording what it received.
func fakeAnthropic(t *testing.T, toolRounds int) (*httptest.Server, *[]map[string]any, *atomic.Int32) {
	t.Helper()
	var bodies []map[string]any
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		if r.URL.Path != "/v1/messages" || r.Method != http.MethodPost {
			t.Errorf("request %d: %s %s", n, r.Method, r.URL.Path)
		}
		if r.Header.Get("X-Api-Key") != testKey {
			t.Errorf("request %d: x-api-key header missing", n)
		}
		if r.Header.Get("Anthropic-Version") != "2026-10-21" {
			t.Errorf("request %d: anthropic-version = %q", n, r.Header.Get("Anthropic-Version"))
		}
		if r.Header.Get("Anthropic-Beta") != "server-side-fallback-2026-07-01" {
			t.Errorf("request %d: anthropic-beta = %q", n, r.Header.Get("Anthropic-Beta"))
		}
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		json.Unmarshal(raw, &body)
		bodies = append(bodies, body)
		w.Header().Set("Content-Type", "application/json")
		if int(n) <= toolRounds {
			w.Write([]byte(`{"id":"msg_` + string(rune('a'+n)) + `","type":"message","role":"assistant","model":"claude-opus-5-5",
				"content":[{"type":"thinking","thinking":"","signature":"sig-` + string(rune('a'+n)) + `"},{"type":"tool_use","id":"toolu_` + string(rune('a'+n)) + `","name":"read_farm_data","input":{"source":"silos"}}],
				"stop_reason":"tool_use","usage":{"input_tokens":10,"output_tokens":5}}`))
			return
		}
		w.Write([]byte(`{"id":"msg_final","type":"message","role":"assistant","model":"claude-opus-5-5",
			"content":[{"type":"text","text":"Silo A holds 1200 l (source: silos)."}],
			"stop_reason":"end_turn","usage":{"input_tokens":10,"output_tokens":5}}`))
	}))
	t.Cleanup(srv.Close)
	return srv, &bodies, &calls
}

func TestAPIBackendToolRoundThenAnswer(t *testing.T) {
	var logs bytes.Buffer
	log.SetOutput(&logs)
	defer log.SetOutput(os.Stderr)

	e := newTestEnv(t, `{"assistant":{"backend":"api","apiKey":"`+testKey+`","goal":"learn"}}`)
	srv, bodies, _ := fakeAnthropic(t, 1)
	e.a.cfg.APIBaseURL = srv.URL
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("code %d: %s", rec.Code, rec.Body)
	}
	if !strings.Contains(rec.Body.String(), "Silo A holds 1200 l") {
		t.Fatalf("reply = %s", rec.Body)
	}
	if strings.Contains(rec.Body.String(), testKey) || strings.Contains(logs.String(), testKey) {
		t.Fatal("API key leaked to the reply or the logs")
	}
	if len(*bodies) != 2 {
		t.Fatalf("API calls = %d, want 2", len(*bodies))
	}
	first := (*bodies)[0]
	if first["model"] != "claude-sonnet-5-5" {
		t.Errorf("model = %v, want the default claude-sonnet-5-5", first["model"])
	}
	if first["fallbacks"] != "default" || mustJSON(first["output_config"]) != `{"effort":"medium"}` {
		t.Errorf("fallbacks = %v, output_config = %s", first["fallbacks"], mustJSON(first["output_config"]))
	}
	tools, _ := first["tools"].([]any)
	if len(tools) != 1 || !strings.Contains(mustJSON(tools[0]), `"read_farm_data"`) || !strings.Contains(mustJSON(tools[0]), `"silos"`) {
		t.Errorf("tools = %s", mustJSON(first["tools"]))
	}
	if !strings.Contains(mustJSON(first["system"]), "Never calculate") {
		t.Errorf("system prompt not sent")
	}
	var msgs []map[string]any
	json.Unmarshal([]byte(mustJSON((*bodies)[1]["messages"])), &msgs)
	if len(msgs) != 3 || msgs[1]["role"] != "assistant" || msgs[2]["role"] != "user" {
		t.Fatalf("second request messages = %s", mustJSON(msgs))
	}
	echoed := mustJSON(msgs[1]["content"])
	if !strings.Contains(echoed, `"signature":"sig-b"`) || !strings.Contains(echoed, `"toolu_b"`) {
		t.Errorf("assistant turn not echoed unchanged: %s", echoed)
	}
	result := mustJSON(msgs[2]["content"])
	if !strings.Contains(result, `"type":"tool_result"`) || !strings.Contains(result, `"tool_use_id":"toolu_b"`) || !strings.Contains(result, "Silo A") {
		t.Errorf("tool result not sent back: %s", result)
	}
}

func TestAPIBackendRoundCap(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"api","apiKey":"`+testKey+`"}}`)
	srv, _, calls := fakeAnthropic(t, 1000)
	e.a.cfg.APIBaseURL = srv.URL
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if int(calls.Load()) > maxToolRounds+1 {
		t.Fatalf("API called %d times, cap is %d rounds", calls.Load(), maxToolRounds)
	}
	if rec.Code == http.StatusOK && !strings.Contains(rec.Body.String(), "error") {
		t.Fatalf("hitting the round cap must not look like a normal answer: %s", rec.Body)
	}
}

func TestAPIBackendNeedsKey(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"api"}}`)
	rec := do(e.a.statusHandler(), "GET", "/api/assistant/status", "", nil)
	if strings.Contains(rec.Body.String(), `"enabled":true`) {
		t.Fatalf("api backend without key must be disabled: %s", rec.Body)
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestSettingsEndpointNeverReturnsTheKey(t *testing.T) {
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	h := handleSettings()
	put := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest("PUT", "/api/settings", strings.NewReader(body)))
		return rec
	}
	rec := put(`{"assistant":{"backend":"api","apiKey":"` + testKey + `"}}`)
	if strings.Contains(rec.Body.String(), testKey) {
		t.Fatalf("PUT echoes the key: %s", rec.Body)
	}
	get := httptest.NewRecorder()
	h(get, httptest.NewRequest("GET", "/api/settings", nil))
	if strings.Contains(get.Body.String(), testKey) || !strings.Contains(get.Body.String(), `"apiKeySet":true`) {
		t.Fatalf("GET = %s", get.Body)
	}
	put(get.Body.String()) // the dashboard saves back what it read
	stored, _ := os.ReadFile(settingsPath())
	if !strings.Contains(string(stored), testKey) {
		t.Fatalf("saving the redacted settings lost the key: %s", stored)
	}
}

func TestAPIBackendToolErrorAndRefusal(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"api","apiKey":"`+testKey+`","model":"claude-opus-5-5"}}`)
	var bodies []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(raw))
		w.Header().Set("Content-Type", "application/json")
		if len(bodies) == 1 {
			w.Write([]byte(`{"id":"m1","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_x","name":"read_farm_data","input":{"source":"nope"}}],"stop_reason":"tool_use"}`))
			return
		}
		w.Write([]byte(`{"id":"m2","type":"message","role":"assistant","content":[],"stop_reason":"refusal","stop_details":{"type":"refusal","category":null}}`))
	}))
	defer srv.Close()
	e.a.cfg.APIBaseURL = srv.URL
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if len(bodies) != 2 || !strings.Contains(bodies[1], `"is_error":true`) {
		t.Fatalf("an unknown source must come back as an is_error tool result: %v", bodies)
	}
	if !strings.Contains(bodies[0], `"model":"claude-opus-5-5"`) {
		t.Errorf("configured model not used: %s", bodies[0])
	}
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "declined") {
		t.Fatalf("refusal: code %d %s", rec.Code, rec.Body)
	}
}

func TestAPIBackendHTTPErrorHidesDetails(t *testing.T) {
	e := newTestEnv(t, `{"assistant":{"backend":"api","apiKey":"`+testKey+`"}}`)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		w.Write([]byte(`{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`))
	}))
	defer srv.Close()
	e.a.cfg.APIBaseURL = srv.URL
	rec := do(e.a.chatHandler(), "POST", "/api/assistant/chat", chatBody, nil)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "401") || strings.Contains(rec.Body.String(), testKey) {
		t.Fatalf("code %d %s", rec.Code, rec.Body)
	}
}
