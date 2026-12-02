# AutoDrive panel: tabs and game-like destination dropdowns

Date: 2026-12-02. Status: design decided by the Lead, implementation on `feat/ad-panel-ux` (from `integration`).

## 1. Problem

Géraud's feedback on the vehicle detail sheet:

1. The AutoDrive controls live in a separate column to the right of the vehicle sheet. He wants them inside the sheet, in place of the fuel, damage and trailer information.
2. The destination field is a combobox that keeps showing the old destination after a choice until AutoDrive confirms the new one. Nobody can tell what is happening. He wants a dropdown like the game's, with a small icon saying the mod has not confirmed the change yet. The open list is far too short (180 px): it must show at least 20 entries when the screen allows.

## 2. Decisions

### 2.1 Tabs

- The sheet body gets two tabs under the header: **AutoDrive** and **Vehicle**. The Vehicle tab holds today's body (tanks, damage, information, trailers). The AutoDrive tab holds the former AD column, full width. The vertical AUTODRIVE strip and the right-hand column disappear.
- The header (speed, name, status, close) and the AD and Courseplay banners stay above the tabs.
- Default tab: Vehicle. A vehicle without AutoDrive shows no tab bar, only the Vehicle content.
- The last tab the user clicked is remembered in this browser under its own localStorage key, `farmmonitor_vehicle_sheet_tab` (`ad` or `vehicle`). It applies to the next vehicle that has AutoDrive. A first visit, or an unreadable store, gives Vehicle.

*Revision 2026-12-02 (Géraud's feedback on the deployed panel):* the default tab became Vehicle and the memory moved from the page session to localStorage; the big "Board vehicle" button became an icon in the header, see 2.5.
- The "Auto-open AutoDrive panel" fleet option becomes meaningless and is removed (its stored value is ignored).

### 2.2 Dropdowns (destination 1, destination 2, fill types)

- A closed dropdown is a button that shows the selected value, like the game. A click opens a list.
- Destinations are grouped by AutoDrive group: a non-selectable header row per group, sorted by name, then the markers without a group. A type-to-filter field sits at the top of the open list. Typing a group name keeps its whole group; otherwise markers whose name contains the text stay, under their group header. Matching ignores case and accents.
- Fill types use the same component as a multi-select: each row has a check mark, a click toggles it and the list stays open.
- Keyboard: arrows move between selectable rows (headers are skipped), Enter picks, Escape closes.
- The list height is `min(20 rows, space available)`. It opens below the button, or above when there is not enough room below and more room above. Beyond 20 rows it scrolls. The list is positioned in the viewport (`position: fixed`), so the scrolling tab does not clip it; scrolling the tab closes it.

### 2.3 Optimistic selection with a pending state

- Choosing an entry shows the new value in the button at once, with a small hourglass icon (tooltip "Waiting for AutoDrive to confirm"), and sends the command at once. There is no separate validate step.
  - Destination 1: `autodrive.configure` with `marker1` only. Destination 2: with `marker2` only. The mod changes only non-empty fields (FM `cmdAutoDriveConfigure`).
  - Fill type: `autodrive.toggleFillType` for that fill type (one pending state per fill type).
  - Mode buttons follow the same rule: a click sends `autodrive.configure` with `mode` only, with the hourglass on the clicked button.
- Confirmation: the next `vehicles.json` that reports the new value (`adDestination`, `adDestination2` by marker name, `adMode`, `adSelectedFillTypes`) removes the icon.
- Timeout: without confirmation within 6 s, the button reverts to the confirmed value, a short line under it says "AutoDrive did not accept the change", and the dashboard logs a console warning. The line disappears on the next choice or when the server value changes.
- While a choice is pending, further choices are queued and only the latest one is kept. It is sent when the pending one is confirmed, unless it equals the newly confirmed value. A timeout drops the queue.
- Start still sends one `autodrive.configure` with the displayed mode and destinations before `autodrive.startStop`, so a queued choice is not lost.

### 2.4 The former ✓ button

It called `_adConfigure`, which sent the locally selected mode and both destinations in one `autodrive.configure` without starting. Destinations and mode now apply on choice, so the button has no remaining purpose and is removed.

### 2.5 Board / Teleport icon

The large "Board vehicle" / "Teleport" button below the header is removed. The header row carries the fleet cards' enter icon as a square icon button, just left of the close ×: the board icon with the tooltip "Board vehicle" for a motorized vehicle, the teleport pin with the tooltip "Teleport" (which also closes the sheet) for a loose non-motorized vehicle, nothing for an attached implement. Fleet cards and the sheet build it with the same helper, `_vehicleActionBtn`.

### 2.6 Unchanged

Start/stop, skip to next destination, park, swap destinations, loop counter, speed limits, corner speed, pipe offset, follow distance, unload fill level, harvester settings, setting icons, the status box, and the trajectory recorder block (last in the AutoDrive tab).

## 3. Acceptance criteria

1. The sheet shows the two tabs for a vehicle with AutoDrive, Vehicle selected on a first visit; a vehicle without AutoDrive shows the Vehicle content and no tab bar.
2. The last clicked tab is reopened for the next AD vehicle, also after a page reload; only the key `farmmonitor_vehicle_sheet_tab` is written.
3. The open destination list shows 20 rows when the viewport has room, flips above when the room is above, scrolls beyond 20 rows.
4. Choosing a destination shows it immediately with the hourglass, sends exactly one configure, and the hourglass disappears when SSE reports the marker.
5. Without confirmation in 6 s the old value returns with the error line and a console warning.
6. Several choices during a pending one send only the last, after confirmation.
7. All existing AD controls still send the same commands as before.
8. Pure logic (pending machine, list geometry, filtering, keyboard stepping, initial tab) is unit-tested in `tests/js/adpick.test.js`.
9. The header shows the fleet card's enter icon next to the close ×, with the tooltip "Board vehicle" (or "Teleport"); no large action button remains.

## 4. Out of scope

Lua changes; the map view; translations beyond the new labels; the Courseplay banner.
