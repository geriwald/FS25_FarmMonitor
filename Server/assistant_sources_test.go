package main

import "testing"

// The assistant may read every module endpoint present on integration,
// and each history source.
func TestAssistantReadsModuleEndpoints(t *testing.T) {
	want := map[string]string{
		"animals":       "/api/animals",
		"industry":      "/api/industry",
		"contracts":     "/api/contracts",
		"pfFields":      "/api/pf/fields",
		"playerFields":  "/api/fields/player",
		"strategy":      "/api/strategy",
		"history_farm":  "/api/history/farm",
		"history_goods": "/api/history/goods",
	}
	for name, path := range want {
		if got := assistantEndpoints[name]; got != path {
			t.Errorf("assistantEndpoints[%q] = %q, want %q", name, got, path)
		}
	}
	for _, s := range historySources {
		if assistantEndpoints["history_"+s.name] == "" {
			t.Errorf("history source %s not offered to the assistant", s.name)
		}
	}
}
