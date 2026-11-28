# Assistant panel

Date: 2026-11-28. Status: approved by delegation (FarmMonitor Lead).
Parent spec: `fs25-farm-advisor/docs/specs/2026-11-28-farm-advisor-design.md`,
decisions 5 and 6, module 6.

## Problem

The dashboard shows a lot of figures but does not say what to do with them.
The player wants strategic advice adapted to their goal (learning the game,
big machines, agronomic realism, hard challenge…), in a chat beside the data,
without the assistant inventing numbers.

## Decisions

1. **The assistant runs in the Go server**, never in the mod. The browser sends
   the conversation to `POST /api/assistant/chat`; the server calls the
   backend and returns the reply. The server keeps no conversation state.
2. **Two backends, chosen by the player:**
   - `api`: the Anthropic Messages API over plain HTTP (`net/http`, no SDK,
     so the server keeps its near-zero dependencies and Go 1.22), with a
     tool-use loop written in the server. Model `claude-sonnet-5-5` by
     default (configurable), effort `medium`, server-side refusal fallback
     (`fallbacks: "default"`). Assistant turns are sent back unchanged.
   - `claude-cli`: a local `claude -p` (Claude Code headless), already logged
     in by the player.
3. **Golden rule (parent spec, decision 1): the model computes no figure.**
   The system prompt forbids arithmetic, requires every figure to be quoted
   from a data source and named, and requires "not in the data" when a figure
   is missing.
4. **Data access is read-only and whitelisted.** A registry lists the sources
   the assistant may read: the exported JSON files (silos, productions,
   husbandries, goods, fields, vehicles, weather, buildings, …) and the module
   endpoints when their branch is present (`/api/animals`, `/api/industry`,
   `/api/contracts`, `/api/pf/fields`, `/api/fields/player`, `/api/history/…`,
   `/api/strategy`). Module branches register their endpoint in the registry;
   a source that is absent is not offered. Endpoints are called in-process on
   the server's own mux, never over the network.
   - `api` backend: one tool, `read_farm_data(source)`, with the registry as
     an enum. At most 8 tool rounds per question.
   - `claude-cli` backend: `claude -p` gets **no tools at all** (`--tools ""`,
     `--strict-mcp-config`, no session persistence). The server inlines the
     sources into the prompt instead. This avoids giving a coding agent any
     tool on the player's machine; one turn, by construction.
   - A source larger than 200 KB is cut, and the cut is stated in the text
     given to the model.
5. **Player goal**: one of `learn`, `machines`, `realism`, `challenge`,
   `relaxed`, plus an optional free-text note. It is part of the system prompt.
6. **Security:**
   - The assistant is **off** until a backend is configured in Settings.
   - The API key lives in `settings.json` (`assistant.apiKey`). `GET
     /api/settings` replaces it with `apiKeySet: true`; a `PUT` without a key
     keeps the stored one. The key is never logged, never echoed in an error.
   - `/api/assistant/*` answers only requests from a loopback address, whatever
     `-host` is, and refuses a request whose `Origin` is not the dashboard's
     own host (blocks other web pages calling it). No CORS header.
   - `claude -p`: fixed argument list, no shell, timeout 120 s, output capped.
   - API: timeout 120 s per question, tool rounds capped at 8, `max_tokens`
     16000.
7. **UI**: a side panel opened from a header button, with the conversation,
   an input box, and the goal selector. A "not configured" state points to the
   Settings tab, where the backend, model, API key and goal are set.

## API

`POST /api/assistant/chat`, body
`{"messages": [{"role": "user"|"assistant", "text": "…"}, …]}` (last one from
the user, at most 40), reply `{"text": "…", "sources": ["silos", …]}` or an
error `{"error": "…"}` with 4xx/5xx. `GET /api/assistant/status` gives
`{"enabled": bool, "backend": "api"|"claude-cli"|"", "goal": "…"}`.

## Acceptance criteria

- Go tests, without any real call:
  - status is disabled without a backend; chat answers 409 then;
  - a non-loopback request and a foreign `Origin` are refused;
  - settings GET hides the key, PUT keeps it when absent;
  - the system prompt contains the no-arithmetic rule and the goal;
  - the registry offers only present sources and reads them read-only;
  - `claude-cli` backend runs a fake `claude` from `PATH` with the exact
    argument list (no tools), honours the timeout, and returns its text;
  - `api` backend against a fake HTTP server: a tool round
    (`read_farm_data`, `tool_use` then `tool_result`, the assistant turn
    echoed unchanged) then a final answer; an unknown source comes back as
    an `is_error` result; a refusal and an HTTP error give a clear message;
    the key goes in the `x-api-key` header and nowhere in the reply or the
    logs; the round cap holds.
- JS unit tests for the panel helpers (message list, request body, status).
- New i18n keys in all 14 languages.
- Manual check (on Géraud's decision, not in the suite): one real question
  with each backend.

## Out of scope

- Streaming replies, conversation persistence, several conversations.
- Write actions (sending commands to the game) from the assistant.
- Claude Code skills (`.md`) of the parent spec's decision 5: the CLI backend
  could load them later, once they exist.
- Cost tracking and spend limits beyond the round cap.

## Dependencies

No new dependency: the API backend uses `net/http`. An earlier draft used the
official Go SDK; it raised the module to Go 1.25 and pulled OpenTelemetry,
jsonschema and YAML, which the Lead judged too heavy for an optional panel in
an upstream contribution (2026-11-28).
