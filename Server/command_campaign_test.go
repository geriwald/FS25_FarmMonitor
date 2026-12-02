package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// vehicle.place (CampaignOps.lua) needs heading and refill to reach
// commands.xml; x and z are existing attributes.
func TestCommandPassesCampaignPlaceAttributes(t *testing.T) {
	dir := t.TempDir()
	body := `{"id":"c1","cmd":"vehicle.place","uniqueId":"471894","netId":"131","x":"1548.5","z":"-1179","heading":"90","refill":"1"}`
	if rec := serve(handleCommand(dir), "POST", "/api/command", body, nil); rec.Code != 200 {
		t.Fatalf("code %d", rec.Code)
	}
	b, err := os.ReadFile(filepath.Join(dir, "commands.xml"))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`id="c1"`, `x="1548.5"`, `z="-1179"`, `heading="90"`, `refill="1"`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("commands.xml lacks %s:\n%s", want, b)
		}
	}
}

// Other commands do not gain empty heading/refill attributes.
func TestCommandOmitsEmptyCampaignAttributes(t *testing.T) {
	dir := t.TempDir()
	serve(handleCommand(dir), "POST", "/api/command", `{"cmd":"recorder.stop"}`, nil)
	b, _ := os.ReadFile(filepath.Join(dir, "commands.xml"))
	if strings.Contains(string(b), "heading=") || strings.Contains(string(b), "refill=") {
		t.Errorf("empty campaign attributes written:\n%s", b)
	}
}
