package main

// Assistant side panel (spec: docs/specs/2026-11-28-assistant-panel-design.md).
// The browser sends the conversation; the server asks the configured backend
// (Anthropic API or a local `claude -p`) and returns the reply. The model only
// reads farm data, through a whitelist, and is told never to compute figures.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	maxSourceBytes   = 200 * 1024
	maxToolRounds    = 8
	maxChatMessages  = 40
	maxChatBodyBytes = 256 * 1024
	maxCLIOutput     = 1 << 20
	defaultModel     = "claude-sonnet-5-5"
)

// Exported files the assistant may read, by source name.
var assistantFiles = map[string]string{
	"silos":       "silos.json",
	"productions": "productions.json",
	"husbandries": "husbandries.json",
	"goods":       "goods.json",
	"fields":      "fields.json",
	"fieldMeta":   "fieldMeta.json",
	"vehicles":    "vehicles.json",
	"vehicleMeta": "vehicleMeta.json",
	"weather":     "weather.json",
	"buildings":   "buildings.json",
	"hotspots":    "hotspots.json",
	"animalFood":  "animalFood.json",
	"modInfo":     "modInfo.json",
}

// assistantEndpoints lists module endpoints the assistant may read. Module
// branches add theirs here (e.g. "animals": "/api/animals"); a path that the
// mux does not serve is not offered.
var assistantEndpoints = map[string]string{}

type assistantConfig struct {
	SettingsPath string
	DataDir      string
	Mux          http.Handler
	Endpoints    map[string]string
	ClaudeBin    string
	APIBaseURL   string // empty: https://api.anthropic.com
	Timeout      time.Duration
}

type assistant struct{ cfg assistantConfig }

func newAssistant(cfg assistantConfig) *assistant {
	if cfg.ClaudeBin == "" {
		cfg.ClaudeBin = "claude"
	}
	if cfg.Timeout == 0 {
		cfg.Timeout = 120 * time.Second
	}
	return &assistant{cfg: cfg}
}

type assistantSettings struct {
	Backend  string `json:"backend"`
	APIKey   string `json:"apiKey"`
	Model    string `json:"model"`
	Goal     string `json:"goal"`
	GoalNote string `json:"goalNote"`
}

func (a *assistant) settings() assistantSettings {
	var file struct {
		Assistant assistantSettings `json:"assistant"`
	}
	if data, err := os.ReadFile(a.cfg.SettingsPath); err == nil {
		json.Unmarshal(data, &file)
	}
	return file.Assistant
}

func (s assistantSettings) enabled() bool {
	switch s.Backend {
	case "claude-cli":
		return true
	case "api":
		return s.APIKey != ""
	}
	return false
}

// ---------------------------------------------------------------------------
// Settings: the API key never leaves the server.
// ---------------------------------------------------------------------------

// redactSettings replaces assistant.apiKey with apiKeySet for the browser.
func redactSettings(raw []byte) []byte {
	var top map[string]json.RawMessage
	if json.Unmarshal(raw, &top) != nil || top["assistant"] == nil {
		return raw
	}
	var as map[string]any
	if json.Unmarshal(top["assistant"], &as) != nil {
		return raw
	}
	key, _ := as["apiKey"].(string)
	delete(as, "apiKey")
	as["apiKeySet"] = key != ""
	top["assistant"], _ = json.Marshal(as)
	out, err := json.Marshal(top)
	if err != nil {
		return raw
	}
	return out
}

// mergeSettings keeps the stored API key when the incoming settings carry
// none (the browser never has it); an explicit empty key clears it.
func mergeSettings(stored, incoming []byte) ([]byte, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(incoming, &top); err != nil {
		return nil, err
	}
	if top["assistant"] == nil {
		return incoming, nil
	}
	var as map[string]any
	if err := json.Unmarshal(top["assistant"], &as); err != nil {
		return nil, err
	}
	delete(as, "apiKeySet")
	if _, given := as["apiKey"]; !given {
		var old struct {
			Assistant assistantSettings `json:"assistant"`
		}
		json.Unmarshal(stored, &old)
		if old.Assistant.APIKey != "" {
			as["apiKey"] = old.Assistant.APIKey
		}
	}
	top["assistant"], _ = json.Marshal(as)
	return json.MarshalIndent(top, "", "  ")
}

// ---------------------------------------------------------------------------
// Data sources (read-only whitelist)
// ---------------------------------------------------------------------------

func (a *assistant) endpointServed(path string) bool {
	if a.cfg.Mux == nil {
		return false
	}
	mux, ok := a.cfg.Mux.(*http.ServeMux)
	if !ok {
		return true
	}
	_, pattern := mux.Handler(httptest.NewRequest(http.MethodGet, path, nil))
	return pattern != ""
}

func (a *assistant) sources() []string {
	var names []string
	for name, file := range assistantFiles {
		if _, err := os.Stat(filepath.Join(a.cfg.DataDir, file)); err == nil {
			names = append(names, name)
		}
	}
	for name, path := range a.cfg.Endpoints {
		if a.endpointServed(path) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names
}

func (a *assistant) readSource(name string) (string, error) {
	var data []byte
	if file, ok := assistantFiles[name]; ok {
		b, err := os.ReadFile(filepath.Join(a.cfg.DataDir, file))
		if err != nil {
			return "", fmt.Errorf("source %s is not available", name)
		}
		data = b
	} else if path, ok := a.cfg.Endpoints[name]; ok && a.endpointServed(path) {
		rec := httptest.NewRecorder()
		a.cfg.Mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusOK {
			return "", fmt.Errorf("source %s answered %d", name, rec.Code)
		}
		data = rec.Body.Bytes()
	} else {
		return "", fmt.Errorf("unknown source %q", name)
	}
	if len(data) > maxSourceBytes {
		return string(data[:maxSourceBytes]) +
			fmt.Sprintf("\n[source %s cut at %d of %d bytes: the rest is not shown]", name, maxSourceBytes, len(data)), nil
	}
	return string(data), nil
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

var goalDescriptions = map[string]string{
	"learn":     "learn: the player is learning the game; explain the why in simple terms and suggest one step at a time",
	"machines":  "machines: the player enjoys big machines and field work; favour advice that keeps them driving",
	"realism":   "realism: the player wants agronomic realism; favour soil care, crop rotation and sound practice",
	"challenge": "challenge: the player wants a hard economic challenge; favour margins, risks and efficiency",
	"relaxed":   "relaxed: the player plays to relax; favour low-stress, low-maintenance choices",
}

func systemPrompt(goal, note string) string {
	desc, ok := goalDescriptions[goal]
	if !ok {
		desc = goalDescriptions["learn"]
	}
	var b strings.Builder
	b.WriteString("You are the farm assistant of FarmMonitor, a live dashboard for Farming Simulator 25. ")
	b.WriteString("You give strategic advice on the player's farm, in the language the player writes in.\n\n")
	b.WriteString("Rules for figures, without exception:\n")
	b.WriteString("- Never calculate, estimate, add up, convert or extrapolate a figure yourself. Every number in your answer must be copied from the farm data.\n")
	b.WriteString("- Get the data with the read_farm_data tool (or from the data sections given to you), and name the source of each figure, e.g. \"(source: silos)\".\n")
	b.WriteString("- If a figure the player needs is not in the data, say that it is not in the data; do not guess it.\n\n")
	b.WriteString("Player goal: " + desc + ".\n")
	if note = strings.TrimSpace(note); note != "" {
		b.WriteString("Player note: " + note + "\n")
	}
	b.WriteString("Keep answers short and practical.")
	return b.String()
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

type chatMessage struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type statusError struct {
	code int
	msg  string
}

func (e *statusError) Error() string { return e.msg }

func replyJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// localOnly refuses anything but a loopback client from the dashboard's own
// origin, whatever -host the server listens on.
func localOnly(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return false
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, err := url.Parse(origin)
		if err != nil || u.Host != r.Host {
			return false
		}
	}
	return true
}

func (a *assistant) statusHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !localOnly(r) {
			replyJSON(w, http.StatusForbidden, map[string]string{"error": "the assistant is only available on this computer"})
			return
		}
		s := a.settings()
		backend := s.Backend
		if !s.enabled() {
			backend = ""
		}
		replyJSON(w, http.StatusOK, map[string]any{"enabled": s.enabled(), "backend": backend, "goal": s.Goal})
	}
}

func (a *assistant) chatHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			replyJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if !localOnly(r) {
			replyJSON(w, http.StatusForbidden, map[string]string{"error": "the assistant is only available on this computer"})
			return
		}
		var body struct {
			Messages []chatMessage `json:"messages"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxChatBodyBytes)).Decode(&body); err != nil {
			replyJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON"})
			return
		}
		if err := validateMessages(body.Messages); err != nil {
			replyJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		s := a.settings()
		if !s.enabled() {
			replyJSON(w, http.StatusConflict, map[string]string{"error": "the assistant is not configured"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), a.cfg.Timeout)
		defer cancel()
		var text string
		var err error
		if s.Backend == "api" {
			text, err = a.askAPI(ctx, s, body.Messages)
		} else {
			text, err = a.askCLI(ctx, s, body.Messages)
		}
		if err != nil {
			code := http.StatusBadGateway
			var se *statusError
			if errors.As(err, &se) {
				code = se.code
			} else if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				code = http.StatusGatewayTimeout
				err = errors.New("the assistant took too long to answer")
			}
			replyJSON(w, code, map[string]string{"error": err.Error()})
			return
		}
		replyJSON(w, http.StatusOK, map[string]any{"text": text, "sources": a.sources()})
	}
}

func validateMessages(msgs []chatMessage) error {
	if len(msgs) == 0 || len(msgs) > maxChatMessages {
		return fmt.Errorf("send between 1 and %d messages", maxChatMessages)
	}
	for _, m := range msgs {
		if m.Role != "user" && m.Role != "assistant" {
			return fmt.Errorf("unknown role %q", m.Role)
		}
	}
	if msgs[len(msgs)-1].Role != "user" {
		return errors.New("the last message must come from the user")
	}
	return nil
}

// ---------------------------------------------------------------------------
// Backend: local claude -p, without any tool. The data is inlined instead.
// ---------------------------------------------------------------------------

func (a *assistant) askCLI(ctx context.Context, s assistantSettings, msgs []chatMessage) (string, error) {
	var prompt strings.Builder
	prompt.WriteString("Farm data (read-only, one section per source):\n")
	for _, name := range a.sources() {
		text, err := a.readSource(name)
		if err != nil {
			continue
		}
		fmt.Fprintf(&prompt, "\n[source: %s]\n%s\n", name, text)
	}
	prompt.WriteString("\nConversation:\n")
	for _, m := range msgs {
		fmt.Fprintf(&prompt, "\n%s: %s\n", m.Role, m.Text)
	}
	prompt.WriteString("\nAnswer the last user message.")

	args := []string{"-p", "--output-format", "json", "--tools", "", "--strict-mcp-config",
		"--no-session-persistence", "--system-prompt", systemPrompt(s.Goal, s.GoalNote)}
	if s.Model != "" {
		args = append(args, "--model", s.Model)
	}
	cmd := exec.CommandContext(ctx, a.cfg.ClaudeBin, args...)
	cmd.Stdin = strings.NewReader(prompt.String())
	cmd.WaitDelay = time.Second
	var out limitedBuffer
	cmd.Stdout = &out
	runErr := cmd.Run()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	var res struct {
		IsError bool   `json:"is_error"`
		Result  string `json:"result"`
	}
	if err := json.Unmarshal(out.Bytes(), &res); err != nil {
		if runErr != nil {
			return "", fmt.Errorf("claude did not run: %v", runErr)
		}
		return "", errors.New("claude returned an unreadable answer")
	}
	if res.IsError || runErr != nil {
		return "", fmt.Errorf("claude: %s", strings.TrimSpace(res.Result))
	}
	return strings.TrimSpace(res.Result), nil
}

type limitedBuffer struct{ buf []byte }

func (l *limitedBuffer) Write(p []byte) (int, error) {
	if room := maxCLIOutput - len(l.buf); room > 0 {
		if len(p) > room {
			l.buf = append(l.buf, p[:room]...)
		} else {
			l.buf = append(l.buf, p...)
		}
	}
	return len(p), nil
}

func (l *limitedBuffer) Bytes() []byte { return l.buf }

// ---------------------------------------------------------------------------
// Backend: Anthropic Messages API over plain HTTP, with one read-only tool.
// No SDK: the server keeps its near-zero dependency footprint.
// ---------------------------------------------------------------------------

const (
	anthropicAPIURL     = "https://api.anthropic.com"
	anthropicAPIVersion = "2026-10-21"
	anthropicBeta       = "server-side-fallback-2026-07-01"
)

type apiBlock = json.RawMessage

type apiMessage struct {
	Role    string     `json:"role"`
	Content []apiBlock `json:"content"`
}

type apiResponse struct {
	Content    []apiBlock `json:"content"`
	StopReason string     `json:"stop_reason"`
}

func textBlock(text string) apiBlock {
	b, _ := json.Marshal(map[string]string{"type": "text", "text": text})
	return b
}

func (a *assistant) askAPI(ctx context.Context, s assistantSettings, msgs []chatMessage) (string, error) {
	model := s.Model
	if model == "" {
		model = defaultModel
	}
	tools := []map[string]any{{
		"name":        "read_farm_data",
		"description": "Read one source of the player's live farm data, as JSON. Read-only.",
		"input_schema": map[string]any{
			"type": "object",
			"properties": map[string]any{
				"source": map[string]any{"type": "string", "enum": a.sources(),
					"description": "Name of the farm data source to read"},
			},
			"required":             []string{"source"},
			"additionalProperties": false,
		},
	}}
	history := make([]apiMessage, 0, len(msgs)+2*maxToolRounds)
	for _, m := range msgs {
		history = append(history, apiMessage{Role: m.Role, Content: []apiBlock{textBlock(m.Text)}})
	}
	system := systemPrompt(s.Goal, s.GoalNote)

	for round := 0; round < maxToolRounds; round++ {
		resp, err := a.postMessages(ctx, s.APIKey, map[string]any{
			"model":         model,
			"max_tokens":    16000,
			"system":        system,
			"tools":         tools,
			"messages":      history,
			"output_config": map[string]string{"effort": "medium"},
			"fallbacks":     "default",
		})
		if err != nil {
			return "", err
		}
		switch resp.StopReason {
		case "refusal":
			return "", errors.New("the model declined to answer this question")
		case "tool_use":
		default:
			var text strings.Builder
			for _, raw := range resp.Content {
				var b struct{ Type, Text string }
				if json.Unmarshal(raw, &b) == nil && b.Type == "text" {
					text.WriteString(b.Text)
				}
			}
			return strings.TrimSpace(text.String()), nil
		}
		// The assistant turn goes back unchanged (thinking and fallback blocks included).
		history = append(history, apiMessage{Role: "assistant", Content: resp.Content})
		var results []apiBlock
		for _, raw := range resp.Content {
			var b struct {
				Type, ID, Name string
				Input          struct {
					Source string `json:"source"`
				}
			}
			if json.Unmarshal(raw, &b) != nil || b.Type != "tool_use" {
				continue
			}
			content, isError := "", false
			if b.Name != "read_farm_data" {
				content, isError = "unknown tool "+b.Name, true
			} else if text, err := a.readSource(b.Input.Source); err != nil {
				content, isError = err.Error(), true
			} else {
				content = text
			}
			block, _ := json.Marshal(map[string]any{"type": "tool_result", "tool_use_id": b.ID, "content": content, "is_error": isError})
			results = append(results, block)
		}
		history = append(history, apiMessage{Role: "user", Content: results})
	}
	return "", fmt.Errorf("the assistant needed more than %d data reads; ask a narrower question", maxToolRounds)
}

func (a *assistant) postMessages(ctx context.Context, key string, body map[string]any) (*apiResponse, error) {
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	base := a.cfg.APIBaseURL
	if base == "" {
		base = anthropicAPIURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(base, "/")+"/v1/messages", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", key)
	req.Header.Set("anthropic-version", anthropicAPIVersion)
	req.Header.Set("anthropic-beta", anthropicBeta)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("the Anthropic API could not be reached")
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, maxCLIOutput))
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the Anthropic API answered %d", res.StatusCode)
	}
	var out apiResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, errors.New("the Anthropic API returned an unreadable answer")
	}
	return &out, nil
}
