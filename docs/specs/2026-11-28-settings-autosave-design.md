# Settings: autosave, an Assistant tab, our mod and third-party mods

Géraud's requests through the Lead, 2026-11-28.

## Problem

- Every settings section has its own "Save" button and its own save
  function (`saveServerSettings`, `saveAlertSettings`,
  `saveFieldAlertSettings`, `saveSiloAlertSettings`, `saveModConfig`,
  `saveAssistantSettings`). A change left unsaved is lost without warning,
  and an invalid value is dropped silently (`return` with no message).
- `saveGlobalSettings` swallows a server refusal: the user is never told.
- The Assistant block sits inside General; the Mod tab mixes our mod's
  config.xml with the list of detected third-party mods.

## Decisions

1. **Tabs**: General, Alerts, Visibility, **Assistant** (the whole assistant
   block, out of General), **FarmMonitor** (our mod: config.xml through
   `/api/mod-config`, export intervals, soil scan, diagnostics) and
   **Third-party mods**. The old Mod tab goes; a stored `fm_settings_tab`
   of `mod` opens FarmMonitor.
2. **One autosave function** for every tab, `lib/autosave.js` (pure, timers
   injectable, unit-tested under node). A field declares how it saves:
   - `immediate`: checkboxes, selects, sliders, on `change`;
   - `debounced`: text and number inputs, about 600 ms after the last
     keystroke and at once on `blur`;
   - `secret`: the API key, on `blur` or Enter only, never per keystroke,
     the input always masked and emptied after saving; its "clear key"
     control stays.
   Each field has a validator. An invalid value is never saved: the field
   shows the reason in line and keeps the user's text. Cross-field rules
   (warning threshold below the critical one, and so on) are validators of
   the group, run on every change of either field.
3. **Feedback** next to the field: a discreet "Saved ✓" fading after 2 s,
   or the server's refusal in plain words (HTTP status and message). The
   save functions stop swallowing errors: `saveGlobalSettings` and the
   mod-config save reject when the server answers non-2xx.
4. **Restart-bound settings** (port, host, data and mods paths) save like
   the others and show "takes effect when the server restarts" beside them.
5. **Writes**: settings stay in the server's `settings.json` (shared by every
   browser) through `PUT /api/settings`, our mod's settings in config.xml
   through `PUT /api/mod-config`. One save per change, of the merged
   object, serialised so two quick changes cannot overwrite each other out
   of order.
6. **Third-party mods** (`GET /api/mods/third-party`, Go): for each mod
   FarmMonitor supports, from the code and `ai/` — AutoDrive, Courseplay,
   ProductionStorageControl, EnhancedVehicle, VehicleInspector, and
   Precision Farming (shipped as FS25_precisionFarming in the mods folder) — one row: installed or not in the mods folder (zip
   or folder), its version when its `modDesc.xml` is readable, active in the
   current game or not (`modInfo.detectedMods`, exported by the mod), what
   FarmMonitor uses it for (one line), and its own options if FarmMonitor
   has some for it (none today but AutoDrive/Courseplay's "done" pulse,
   which moves here from the display options, autosaved too).
7. **i18n**: every new text in the 14 languages, no hard-coded string (the
   i18n guard test).

## Acceptance criteria

- `tests/js/autosave.test.js`: immediate fields save on change; debounced
  fields save once 600 ms after the last input and at once on blur, never
  twice for one value; the secret field saves on blur and Enter only, never
  on input; an invalid value is not saved and the error is shown; a group
  rule blocks both fields; a server refusal shows its message and is not
  reported as saved; two quick changes are sent in order.
- Source tests: no "Save" button left in the settings; one autosave binding
  for all tabs; the Assistant and FarmMonitor and Third-party tabs exist.
- Go tests for `/api/mods/third-party` on a temporary mods folder: a zip with
  a modDesc version, a folder, a missing mod, an unreadable zip.
- Checked on a test port with a temporary `XDG_CONFIG_HOME`, never on
  Géraud's settings: a capture of each of the six tabs, the two mod pages
  first.

## Out of scope

- Undo of a saved change.
- Per-browser settings (they stay shared, server-side).
- Installing or updating third-party mods.
