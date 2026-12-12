# Clacamieu architecture

Clacamieu has three independent config-entry families. Meter entries own
Recorder-backed sensor calculations. Light Group+ entries own one native light
entity and do not create or edit scenes. The single dashboard entry owns the
Maison sidebar panel and its settings.

## Maison panel architecture

The dashboard entry is single-instance. Its setup registers a `panel_custom`
panel at `/clacamieu` with the `clacamieu-panel` element, visible to every user.
`dashboard/panel.py` serves `frontend/dist/` at `/clacamieu_static` with cache
headers. Home Assistant cannot unregister a static path, so the path is
registered once per Home Assistant run and reused when the entry reloads. The
module URL carries the bundle modification time, which changes the URL after
every installed update. Unloading the entry removes the panel.

`dashboard/runtime.py` stores version 2 settings in `clacamieu.dashboard`.
`home_cards` selects ordered Home cards and `rooms` selects ordered
areas with optional temperature, humidity, and CO₂ entity overrides, an
optional `size` of `large` or `small` for the room card on Home and Pièces (absent means
small on Home and automatic on Pièces), and an ordered `entities` list for room customization. Cards and
rooms can retain their position and options with `hidden: true`. Absent or false
means visible. A null list
uses automatic configuration; an empty list hides every card or room. The Store
subclass uses Home Assistant's `_async_migrate_func` hook to migrate version 1
`room_area_ids` without changing the room order. An empty version 1 list becomes
null, preserving automatic selection. The migration is covered by store-backed
WebSocket tests.

`dashboard/websocket.py` exposes `clacamieu/dashboard/config` to every user and
`clacamieu/dashboard/config/update` to administrators. Updates replace both lists.
The store also keeps `cycle_dismissals`, the end time of each cycle appliance's
dismissed cycle by entity ID. Any signed-in user reads it with
`clacamieu/dashboard/cycles` and adds to it with `clacamieu/dashboard/cycle/dismiss`,
because hiding a finished cycle is a household action rather than a setting.
Both commands check the user's Home Assistant read permission per entity. The
read returns only the entities the user may read, and a dismissal of any other
entity fails as `unauthorized`.
A dismissal applies only to an existing entity that a room sets to the cycle
display, and only moves later. With no such element, nothing can be dismissed.
A cycle end more than five minutes ahead of the server clock is rejected, and
the store keeps the 500 most recent dismissals. Settings updates leave it
untouched. Adding the key needed no store version change: older
data reads as no dismissals.
Voluptuous validates card types, required fields, entity ID syntax, alarm and
vacuum domains, unique card IDs and area IDs, room entity displays, and existing
areas. Entities may be missing or unavailable. Limits are 100 cards, 500 rooms,
and 500 entities per entities card or room. The settings model keeps validated mappings to avoid a separate
serialization model for each card.

The frontend never reads Home Assistant through anything other than the `hass`
property that Home Assistant sets on the panel element. `HassLike` in
`frontend/src/types.ts` names the subset the panel uses. In production the
real `hass` object satisfies it. In development, `dev-hass.ts` builds the same
shape from a WebSocket connection. It seeds in-memory dashboard settings from
one real read and handles the dashboard commands locally, including cycle
dismissals. Commands outside
the read-only allowlist remain blocked. Service calls are blocked too, unless
`CLACAMIEU_DEV_SERVICES=1` starts the server, so a developer can drive the
real instance while testing controls.
The element keeps the latest `hass` in a small store that React reads with
`useSyncExternalStore`. `buildHomeView` derives the Home screen from
`HassLike` and the settings as a pure function, so nothing instance-specific
lives in the bundle. `parseDashboardConfig` drops unknown or malformed entries at
the WebSocket boundary. `resolveDashboardConfig` fills null lists. Automatic
cards are the first alarm, the first vacuum,
rooms, and power when smart plug power sensors exist. Saved lists control order
and visibility. A rooms card with `area_ids` shows those Home favorites in that
order; without it, Home shows every visible room that has lights or climate
readings. Admins choose the favorites in the rooms card options of the
Configuration screen. `HomeView.cards` holds a discriminated union for ordered rendering.
The admin-only Configuration screen edits a local draft through `config-editor.ts`.
Opening materializes automatic lists and appends missing areas as hidden. Reset
sets both lists to null. Done sends one complete replacement, while Cancel
discards the draft. Drawers, Select menus, confirmation
dialogs, and drag announcements mount in the panel's shadow-root portal container.
The panel reads Home Assistant's `route` property through a typed route model.
Navigation updates browser history and dispatches `location-changed`. Each
pushed entry records the panel path it came from, so a page's back link returns
there with `history.back()`, such as Home for a room opened from Home, and
otherwise links to the page's parent. Leaving
Configuration goes back in history when the panel opened it, so the next Back
leaves the panel, and replaces the entry when a direct link opened it. The development adapter mirrors browser
location changes into the same property. `buildRoomView` derives room climate,
ordered lights, scenes, devices, and sensors without side effects. Room controls
use the shared service action handler, including brightness data on slider commit.
The view contains the date and the outdoor weather, shown in the Home header
with an icon for the condition. The frontend drops saved `summary` cards, which
earlier versions used for the indoor average. Entities
cards show ordered entity names and states, with `homeassistant.toggle` controls
for lights, switches, fans, and input booleans. Missing or unavailable entities
keep their rows, with disabled toggles.

Room sensor overrides take priority over area temperature and humidity settings,
then the first matching sensor in the area. Derived values that integrations such
as `thermal_comfort` publish with the temperature device class (dew point,
humidex, heat index) never count as a room's temperature. Null overrides preserve automatic
resolution. CO₂ uses the `carbon_dioxide` device class. Smart plugs are power
sensors on devices that also expose a switch.

Each screen has a pure view builder next to `home-view.ts`, and each has tests
built from realistic Home Assistant data:

- `room-view.ts` lists a room's lights with groups before their members, its
  scenes, devices, and binary sensors. A room's saved `entities` list orders
  each section, and unlisted elements follow in their default order. Each
  light, device, and sensor carries its display. `room-display.ts` owns the
  display union and which displays an element offers, so a new display is one
  entry there, one in the Python schema, and one rendering branch in
  `components/room.tsx`. A saved display the element no longer offers, such as
  power on a plug that lost its power sensor, falls back to control. The
  Customize room sheet saves through the same admin-only update command; when
  rooms are automatic, saving materializes them as the Configuration screen does.
- `cycle-view.ts` lists cycle appliances, the plugs an admin set to the
  cycle display, and detects each one's cycle from its power sensor. A cycle
  starts at 5 W and ends where power dropped below 5 W once it stays there for
  10 minutes. It then shows as finished for 6 hours. Ten days of a washing
  machine, a dryer, and a dishwasher set these values: standby stays under
  2 W, and the dishwasher pauses for five minutes mid-cycle. `use-cycles.ts`
  reads 12 hours of `history/history_during_period` every five minutes and
  records live readings in between. Home shows a chip per running or
  undismissed finished cycle; a chip grows into a card that overlays the page,
  so opening it never moves the content below. The Home power card leaves out
  plugs whose switch is hidden in its room.
- `security-view.ts` picks the configured or first alarm, reads its modes from
  `supported_features`, and asks for a code when `code_format` is set and the
  action is a disarm or `code_arm_required` is true, as Home Assistant's own
  controls do. Cameras show one still per device and skip vacuum maps.
- `energy-view.ts` reads `energy/get_prefs` and `recorder/statistics_during_period`.
  - Totals use the grid import when it has a reading in the period or the one
    before. Otherwise they add up the top-level measured devices, because an
    imported grid statistic can stay empty or at zero.
  - `included_in_stat` devices are counted once, and price entities in €/MWh or
    €/Wh are converted to €/kWh.
  - Periods follow Home Assistant's time zone. A repeated wall-clock time takes
    its first instant and a skipped one keeps the earlier offset, like
    Temporal's "compatible" disambiguation.
  - `use-energy.ts` refreshes every five minutes without blanking the screen.
- `comfort-view.ts` and `garden-view.ts` split indoor and outdoor areas with
  `isOutdoorArea`, which matches only exact area or floor names such as "Jardin"
  or "Terrasse". Watering lists `valve.*` entities and irrigation controllers
  that expose outlets as switches next to an `irrigation_duration` setting.
- `vacuum-view.ts` derives a phase from the vacuum state, and the phase picks
  the tone and the controls that `supported_features` allows. The rest reads
  the vacuum's device entities and degrades to status, controls, the live map
  camera, and statistics for vacuums without Dreame entities.
  - Rooms come from the selected map in `cleaning_sequence` order, and
    selections clean through `dreame_vacuum.vacuum_clean_segment` when
    `get_services` offers it. A selection is ranked and cleaned in tap order
    unless the robot has a stored custom order (`cleaning_sequence`) the page
    cannot rewrite; then it is ranked and sent in that stored order. Robots
    with a custom order follow it whatever order the segments arrive in, so
    when the service exists and no task has started (`started`), a selection
    out of the stored order first calls
    `dreame_vacuum.vacuum_set_cleaning_sequence` with the chosen rooms in
    front, and the robot keeps that sequence. The integration updates
    `cleaning_sequence` at once but sends the write through a queue and only
    logs a rejection, while the clean goes out directly, so the page waits
    three seconds and checks the sequence again before cleaning.
  - The map tab places room pins with the affine transform from the map
    camera's three `calibration_points`. It exists only while those points and
    the room centers do.
  - Each room's last cleaning comes from ten days of vacuum state and
    `sensor.*_current_room` history (`history/history_during_period`). Within
    each `cleaning` session, time before the room sensor first changes is
    ignored, and a room counts once the robot spends 90 seconds in it. `use-room-history.ts`
    reads it again whenever the vacuum state changes.
  - Maintenance maps Dreame's consumable keys to their `_left` and
    `_time_left` sensors and `reset_` buttons, flags the items that
    `binary_sensor.*_maintenance` lists, and estimates the next one from
    average daily cleaning time. Shortcuts, cleaning mode and suction selects,
    and station attributes appear only when the device exposes them.
- `device-health.ts` reports a device as offline only when none of its entities
  responds, because online devices often keep feature-gated entities
  unavailable. Système and the room cards share that rule and the battery
  readings through it.
- `floorplan-view.ts` derives the Floor plan screen from the optional
  `floorplan` entry in `clacamieu.dashboard` (floors with metric room rectangles
  and entity markers). View mode reuses `useMapZoom` from `vacuum.tsx` and
  switches between Lights, Climate, and Security layers; `floorplan-editor.tsx`
  lets admins snap-position and resize rooms in meters and drag entity markers
  onto the plan, saving through `clacamieu/dashboard/config/update`.

The development harness allows these read-only commands in addition to the
registries, panels, user, and configuration: `clacamieu/dashboard/config`,
`clacamieu/dashboard/cycles`, `clacamieu/scenes/list`,
`frontend/get_user_data`, `energy/get_prefs`,
`recorder/statistics_during_period`, `recorder/get_statistics_metadata`,
`get_services`, `repairs/list_issues`, `logbook/get_events`,
`history/history_during_period`, and the `weather/subscribe_forecast`
subscription.

- `activity-view.ts` turns the last 24 hours of logbook entries for openings,
  leak and safety detectors, motion and occupancy sensors, and alarm panels
  into the Security page's Activity list, newest first and grouped by day.
  `use-activity.ts` reads them again whenever one of those entities changes.
- `climate-trend.ts` compares a room's climate readings with their value an
  hour earlier, from `history/history_during_period`, and calls changes below a
  per-sensor threshold steady. `use-climate-history.ts` refreshes every five
  minutes.

The element attaches its own shadow root, because Home Assistant renders panels
inside its own shadow trees. Document styles cannot reach the panel, and a
style element outside a shadow root of its own would leak into the Home
Assistant interface. The compiled Tailwind CSS is placed in that shadow root.
`PortalContainerContext` provides a themed container in the same shadow root
for Drawer, Select, AlertDialog, and Command portals. Theme tokens follow
`hass.themes.darkMode`, falling back to the system color scheme.
Chromium and WebKit ignore `@property` and `@font-face` rules inside a shadow
root, so `shadow-styles.ts` moves those rules to one style element in the
document head. Tailwind relies on `@property` for its shadow, ring, and
transform defaults. Home Assistant wraps the element in an inline element
without a height, so the panel sizes itself to `100dvh`.
Home Assistant 2026.9 and later pad custom panels for the device safe areas.
The panel registers with `handle_safe_area` when `panel_custom` accepts it and
pads its scroll area and tab bar with `--safe-area-inset-top` and
`--safe-area-inset-bottom` instead, so the tab bar background reaches the
bottom edge. On older versions, the variables fall back to `env()`.

The companion apps open the user's default panel. Home Assistant stores it as
`default_panel` in the `core` frontend user data and accepts any panel, although
its profile picker lists only dashboards. The Plus screen writes that field for
the current user.

## Room scenes architecture

`lights/room_scenes.py` and `lights/websocket.py` manage native Home Assistant
scenes per room without creating a separate config-entry family. Scene
definitions live in Home Assistant's `scenes.yaml` (atomically written, followed
by `scene.reload` and assigning the scene's `area_id` in the entity registry),
so scenes remain editable in both Maison and Home Assistant's native scene
editor. Per-room scene ordering and cycle membership live in a dedicated
`clacamieu.scenes` store (version 1); the first scene in order is the room's
default scene.

Leaf lights in the area are resolved by excluding light groups that expose a
member `entity_id` list, and targets are filtered against each light's live
`supported_color_modes` and Kelvin bounds. Admin-only WebSocket commands
(`clacamieu/scenes/save`, `delete`, `reorder`, `seed_defaults`, `preview`,
`restore`) handle editing and live preview. The first preview per
`(connection, area_id)` snapshots the room's leaf lights and restores them on
cancel or WebSocket disconnect; saving clears the snapshot. The integration
also registers `clacamieu.room_toggle`, `clacamieu.room_cycle`, and
`clacamieu.room_set_scene` services targeted by `area_id`, tracking the runtime
active scene per room so wall switches and Maison share one order. Existing
per-room lighting scripts keep priority in `room-lighting.ts`.

## Light Group+ architecture

A Light Group+ config entry stores a name, ordered member lights, and ordered
native scenes. The light platform maps each scene's visible Home Assistant name
to an effect. Duplicate
visible scene names are rejected because `light.turn_on(effect=...)` needs an
unambiguous mapping.

`LightGroupPlus` extends Home Assistant's internal `LightGroup` class and restores
its scene-backed effect list after every native group-state update. Home Assistant
therefore owns member tracking, state and attribute aggregation, supported modes,
and command forwarding. Tests protect this intentional internal API dependency.

Turning on always activates a configured scene. An explicit effect selects its
scene, while a plain turn-on selects the first configured scene. Other supported
light attributes are then forwarded through the native group implementation.
The current effect is runtime-only and is not restored after a reload or restart.
Scenes remain native Home Assistant scenes and retain their normal editing and
storage lifecycle.

## Configuration model

One config entry owns one measurement type, one optional price timeline,
individual sources and named groups:

```python
{
    "configuration_type": "electricity_energy",
    "source_entity_ids": ["sensor.dishwasher_energy"],
    "attach_entity_ids": ["sensor.dishwasher_energy"],
    "groups": [
        {
            "id": "stable-generated-id",
            "name": "Housekeeping",
            "entity_ids": ["sensor.dishwasher_energy"],
        }
    ],
    "price_entity_id": "input_number.electricity_price",
}
```

Entity selection is intentional. Every individual source is represented by a
virtual meter device. When requested, that device links to the physical source
through `via_device_id`, set from the source device registry id. A child device
cannot be a via device, so a source on one gets no link. The physical device is not the measurement boundary
because it may expose several independent meters or rate sensors.

Group IDs remain stable when names change. Individual target IDs use the source
entity registry entry ID when available. Generated sensor unique IDs also
include the config entry ID, which allows the same source to appear in separate
pricing configurations. Home Assistant's entity platform treats the source-based
entity ID as a suggestion, resolves collisions and preserves user renames.

## Measurement normalization

`energy/models.py` maps each configuration type to a `MeasurementSpec`. The spec owns
the accepted source device class and state classes, Recorder unit class,
canonical source unit, result unit and result device class.

Cumulative energy and volume statistics become normalized cumulative series
directly. Hourly mean power in kW is integrated into kWh. Hourly mean volume flow
in m³/h is integrated into m³. Missing hourly rate statistics break continuity;
the integration keeps only the newest continuous suffix rather than presenting
an incomplete interval as complete.

## Module seams

The root `config_flow.py` adapter routes setup and options flows to a feature
family. `energy/configuration.py` owns meter schemas and validation, while
`lights/configuration.py` owns Light Group+ schemas and validation. The
dashboard family has no options flow.

`energy/discovery.py` is the Home Assistant state and entity-registry seam. It
validates configured entities and resolves them into immutable `MeterSource` and
`MeterTarget` values. It performs no automatic device discovery.

`energy/coordinator.py` owns live state for one physical input. A single
`MeterSourceRuntime` extends closed Recorder history with the current cumulative
state or integrates live rate changes. `PriceRuntime` owns the price timeline.

`energy/runtime.py` owns the config-entry lifecycle and shared derived data. It creates
one runtime per physical source, caches each individual or aggregate target
series once, and fans changes out to all derived sensor entities. This keeps the
number of Recorder readers and aggregate calculations independent from the
number of generated windows.

`energy/periods.py` contains pure calculations. `CumulativeSeries` calculates lifetime,
civil and rolling totals, combines source series, and derives a cost series from
a price timeline.

The root `sensor.py` adapter delegates to `energy/sensor.py`, which maps targets
and metrics to Home Assistant entities. Each individual
source and each group gets a virtual device. An individual virtual device may
link to its physical source device as its parent.

`energy/recorder.py` is the only module that queries or imports Recorder data. It reads
closed source hours and price changes, then resumes derived statistics after the
last imported hour.

The root `light.py` adapter delegates to `lights/group.py`, which owns the native
light group and its scene-backed effects.

## Correctness choices

- Aggregates use only history shared by every member.
- Recorder failures do not stop live tracking.
- Open Recorder hours are never backfilled.
- Rate history with a gap restarts after the gap.
- Price changes inside an hourly source bucket mark the result as estimated.
- A group becomes unavailable when any member lacks a usable current series.
