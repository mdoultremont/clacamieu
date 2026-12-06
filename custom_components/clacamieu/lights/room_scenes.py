"""Native room scenes management, metadata storage, and room lighting services."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_CONTROL
from homeassistant.components.light import (
    ATTR_BRIGHTNESS,
    ATTR_COLOR_TEMP_KELVIN,
    ATTR_HS_COLOR,
    ATTR_MAX_COLOR_TEMP_KELVIN,
    ATTR_MIN_COLOR_TEMP_KELVIN,
    ATTR_SUPPORTED_COLOR_MODES,
)
from homeassistant.components.scene import DOMAIN as SCENE_DOMAIN
from homeassistant.config import SCENE_CONFIG_PATH
from homeassistant.const import (
    ATTR_ENTITY_ID,
    CONF_ENTITIES,
    CONF_ID,
    CONF_NAME,
    SERVICE_RELOAD,
    SERVICE_TURN_OFF,
    SERVICE_TURN_ON,
    STATE_ON,
)
from homeassistant.core import DOMAIN as HOMEASSISTANT_DOMAIN
from homeassistant.core import Context, HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store
from homeassistant.util import yaml as yaml_util
from homeassistant.util.file import write_utf8_file_atomic

from custom_components.clacamieu.const import DOMAIN

STORAGE_KEY = f"{DOMAIN}.scenes"
STORAGE_VERSION = 1

SERVICE_ROOM_TOGGLE = "room_toggle"
SERVICE_ROOM_CYCLE = "room_cycle"
SERVICE_ROOM_SET_SCENE = "room_set_scene"

HS_COMPONENTS = 2
COLOR_MODES = frozenset({"hs", "rgb", "xy", "rgbw", "rgbww"})
DIMMABLE_MODES = frozenset({"brightness", "color_temp"}) | COLOR_MODES
DEFAULT_MIN_KELVIN = 2000
DEFAULT_MAX_KELVIN = 6500

STARTER_PRESETS: tuple[dict[str, Any], ...] = (
    {
        "key": "ambient",
        "en": "Ambient",
        "fr": "Ambiance",
        "brightness_pct": 75,
        "color_temp_kelvin": 2700,
        "onoff_on": True,
        "in_cycle": True,
    },
    {
        "key": "dimmed",
        "en": "Dimmed",
        "fr": "Tamisée",
        "brightness_pct": 35,
        "color_temp_kelvin": 2400,
        "onoff_on": False,
        "in_cycle": True,
    },
    {
        "key": "nightlight",
        "en": "Nightlight",
        "fr": "Veilleuse",
        "brightness_pct": 8,
        "color_temp_kelvin": 2200,
        "onoff_on": False,
        "in_cycle": True,
    },
)


@dataclass(frozen=True, slots=True)
class RoomSceneMetadata:
    """Ordered scene lists for one room."""

    order: list[str]
    cycle: list[str]

    def as_dict(self) -> dict[str, list[str]]:
        """Serialize to a JSON-safe mapping."""
        return {"order": list(self.order), "cycle": list(self.cycle)}


def _is_light_group(hass: HomeAssistant, entity_id: str) -> bool:
    """Return whether a light entity is a group exposing member entity_ids."""
    state = hass.states.get(entity_id)
    if state is None:
        return False
    members = state.attributes.get(ATTR_ENTITY_ID)
    return isinstance(members, (list, tuple)) and len(members) > 0


def _entity_area_id(entry: er.RegistryEntry, devices: dr.DeviceRegistry) -> str | None:
    """Resolve an entity's area, falling back to its device's area."""
    if entry.area_id:
        return entry.area_id
    if entry.device_id and (device := devices.async_get(entry.device_id)):
        return device.area_id
    return None


def area_leaf_light_ids(hass: HomeAssistant, area_id: str) -> list[str]:
    """Return non-hidden, non-group light entity IDs assigned to an area."""
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    lights: list[str] = []
    for entry in entities.entities.values():
        if not entry.entity_id.startswith("light."):
            continue
        if entry.disabled or entry.hidden_by is not None or entry.entity_category:
            continue
        if _entity_area_id(entry, devices) != area_id:
            continue
        if _is_light_group(hass, entry.entity_id):
            continue
        lights.append(entry.entity_id)
    return sorted(lights)


def _area_scene_entries(hass: HomeAssistant, area_id: str) -> list[er.RegistryEntry]:
    """Return non-hidden scene registry entries assigned to an area."""
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    result: list[er.RegistryEntry] = []
    for entry in entities.entities.values():
        if not entry.entity_id.startswith(f"{SCENE_DOMAIN}."):
            continue
        if entry.disabled or entry.hidden_by is not None or entry.entity_category:
            continue
        if _entity_area_id(entry, devices) != area_id:
            continue
        result.append(entry)
    return sorted(result, key=lambda item: item.entity_id)


def _light_capabilities(hass: HomeAssistant, entity_id: str) -> dict[str, Any]:
    """Inspect a light's live supported color modes and Kelvin bounds."""
    state = hass.states.get(entity_id)
    attrs = state.attributes if state is not None else {}
    raw_modes = attrs.get(ATTR_SUPPORTED_COLOR_MODES)
    modes = (
        {str(mode) for mode in raw_modes}
        if isinstance(raw_modes, (list, tuple, set, frozenset))
        else set()
    )
    dimmable = bool(modes & DIMMABLE_MODES) or (
        not modes and attrs.get(ATTR_BRIGHTNESS) is not None
    )
    color_temp = "color_temp" in modes
    color = bool(modes & COLOR_MODES)
    min_k = attrs.get(ATTR_MIN_COLOR_TEMP_KELVIN)
    max_k = attrs.get(ATTR_MAX_COLOR_TEMP_KELVIN)
    return {
        "dimmable": dimmable,
        "color_temp": color_temp,
        "color": color,
        "min_kelvin": int(min_k)
        if isinstance(min_k, (int, float))
        else DEFAULT_MIN_KELVIN,
        "max_kelvin": int(max_k)
        if isinstance(max_k, (int, float))
        else DEFAULT_MAX_KELVIN,
    }


def _pct_to_brightness(pct: float) -> int:
    """Convert 1..100 brightness percent to HA's 1..255 brightness scale."""
    clamped = max(1, min(100, round(pct)))
    return max(1, min(255, round(clamped * 255 / 100)))


def _brightness_to_pct(brightness: float) -> int:
    """Convert HA's 0..255 brightness to 1..100 percent."""
    clamped = max(0, min(255, round(brightness)))
    return max(1, min(100, round(clamped * 100 / 255)))


def build_yaml_light_state(
    hass: HomeAssistant, entity_id: str, target: Mapping[str, Any]
) -> dict[str, Any]:
    """Convert a Maison light target into a clean scenes.yaml entity state."""
    if not target.get("on", False):
        return {"state": "off"}
    caps = _light_capabilities(hass, entity_id)
    data: dict[str, Any] = {"state": STATE_ON}
    if caps["dimmable"] and target.get("brightness_pct") is not None:
        data[ATTR_BRIGHTNESS] = _pct_to_brightness(target["brightness_pct"])
    hs = target.get("hs_color")
    kelvin = target.get("color_temp_kelvin")
    if caps["color"] and isinstance(hs, (list, tuple)) and len(hs) == HS_COMPONENTS:
        data[ATTR_HS_COLOR] = [round(float(hs[0]), 1), round(float(hs[1]), 1)]
    elif caps["color_temp"] and kelvin is not None:
        clamped_k = max(caps["min_kelvin"], min(caps["max_kelvin"], round(kelvin)))
        data[ATTR_COLOR_TEMP_KELVIN] = clamped_k
    return data


def parse_yaml_light_state(raw: Any) -> dict[str, Any]:
    """Convert a scenes.yaml light state entry into Maison's editor shape."""
    if isinstance(raw, str):
        return {"on": raw == STATE_ON}
    if not isinstance(raw, Mapping):
        return {"on": False}
    is_on = raw.get("state") == STATE_ON
    if not is_on:
        return {"on": False}
    result: dict[str, Any] = {"on": True}
    brightness = raw.get(ATTR_BRIGHTNESS)
    if isinstance(brightness, (int, float)) and not isinstance(brightness, bool):
        result["brightness_pct"] = _brightness_to_pct(brightness)
    kelvin = raw.get(ATTR_COLOR_TEMP_KELVIN)
    if isinstance(kelvin, (int, float)) and not isinstance(kelvin, bool):
        result["color_temp_kelvin"] = round(kelvin)
    hs = raw.get(ATTR_HS_COLOR)
    if (
        isinstance(hs, (list, tuple))
        and len(hs) == HS_COMPONENTS
        and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in hs)
    ):
        result["hs_color"] = [round(float(hs[0]), 1), round(float(hs[1]), 1)]
    return result


def _merge_yaml_entities(
    existing_entities: Mapping[str, Any],
    entities_payload: Mapping[str, dict[str, Any]],
) -> dict[str, Any]:
    """Merge edited light states while keeping untouched entities and attributes."""
    merged: dict[str, Any] = {
        eid: val
        for eid, val in existing_entities.items()
        if isinstance(eid, str) and eid not in entities_payload
    }
    for eid, new_state in entities_payload.items():
        prev_raw = existing_entities.get(eid)
        if isinstance(prev_raw, Mapping) and parse_yaml_light_state(
            prev_raw
        ) == parse_yaml_light_state(new_state):
            # Keep unedited native attributes such as effect or rgbw_color.
            merged[eid] = dict(prev_raw)
        else:
            merged[eid] = new_state
    return merged


def _read_scenes_yaml(path: Path) -> list[dict[str, Any]]:
    """Read scenes.yaml synchronously as a list of scene dicts."""
    if not path.exists():
        return []
    loaded = yaml_util.load_yaml(str(path))
    if loaded is None:
        return []
    if not isinstance(loaded, list):
        raise HomeAssistantError("scenes.yaml must contain a list of scenes")
    result: list[dict[str, Any]] = []
    for item in loaded:
        if not isinstance(item, Mapping):
            raise HomeAssistantError("scenes.yaml contains a non-mapping scene entry")
        result.append(dict(item))
    return result


def _write_scenes_yaml(path: Path, scenes: list[dict[str, Any]]) -> None:
    """Write scenes.yaml atomically with fsync using Home Assistant's helper."""
    path.parent.mkdir(parents=True, exist_ok=True)
    rendered = yaml_util.dump(scenes)
    write_utf8_file_atomic(str(path), rendered)


class RoomSceneManager:
    """Manage native Home Assistant scenes and per-room cycle metadata."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Initialize the store, locks, and runtime state."""
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._lock = asyncio.Lock()
        self._area_locks: dict[str, asyncio.Lock] = {}
        self._areas: dict[str, RoomSceneMetadata] = {}
        self._active_scenes: dict[str, str] = {}
        # Pre-edit light snapshots keyed by (connection_id, area_id).
        self._previews: dict[tuple[int, str], dict[str, dict[str, Any]]] = {}

    def _area_lock(self, area_id: str) -> asyncio.Lock:
        lock = self._area_locks.get(area_id)
        if lock is None:
            lock = asyncio.Lock()
            self._area_locks[area_id] = lock
        return lock

    async def async_load(self) -> None:
        """Load saved room scene metadata from storage."""
        data = await self._store.async_load()
        if not isinstance(data, Mapping):
            return
        areas = data.get("areas")
        if not isinstance(areas, Mapping):
            return
        self._areas = {
            str(area_id): RoomSceneMetadata(
                order=[
                    str(eid) for eid in meta.get("order", []) if isinstance(eid, str)
                ],
                cycle=[
                    str(eid) for eid in meta.get("cycle", []) if isinstance(eid, str)
                ],
            )
            for area_id, meta in areas.items()
            if isinstance(meta, Mapping)
        }

    async def _async_save_metadata(self) -> None:
        """Persist room scene metadata to storage."""
        payload = {
            "areas": {area_id: meta.as_dict() for area_id, meta in self._areas.items()}
        }
        await self._store.async_save(payload)

    def _scenes_path(self) -> Path:
        return Path(self.hass.config.path(SCENE_CONFIG_PATH))

    async def _async_read_yaml(self) -> list[dict[str, Any]]:
        return await self.hass.async_add_executor_job(
            _read_scenes_yaml, self._scenes_path()
        )

    async def _async_write_yaml(self, scenes: list[dict[str, Any]]) -> None:
        await self.hass.async_add_executor_job(
            _write_scenes_yaml, self._scenes_path(), scenes
        )

    async def _async_reload_scenes(self) -> None:
        if self.hass.services.has_service(SCENE_DOMAIN, SERVICE_RELOAD):
            await self.hass.services.async_call(
                SCENE_DOMAIN, SERVICE_RELOAD, blocking=True
            )

    def _meta(self, area_id: str) -> RoomSceneMetadata:
        return self._areas.get(area_id, RoomSceneMetadata(order=[], cycle=[]))

    def active_scene_id(self, area_id: str) -> str | None:
        """Return the last activated scene entity_id for an area."""
        return self._active_scenes.get(area_id)

    async def async_list_area_scenes(
        self, area_id: str, can_read: Any | None = None
    ) -> dict[str, Any]:
        """Return ordered editable and external scenes for one area."""
        yaml_scenes = await self._async_read_yaml()
        by_id = {
            str(item[CONF_ID]): item
            for item in yaml_scenes
            if CONF_ID in item and item[CONF_ID] is not None
        }
        entries = _area_scene_entries(self.hass, area_id)
        if can_read is not None:
            entries = [e for e in entries if can_read(e.entity_id)]

        meta = self._meta(area_id)
        order_index = {eid: idx for idx, eid in enumerate(meta.order)}
        cycle_set = set(meta.cycle)

        items: list[dict[str, Any]] = []
        for entry in entries:
            state = self.hass.states.get(entry.entity_id)
            name = (
                (state.name if state is not None else None)
                or entry.name
                or entry.original_name
                or entry.entity_id
            )
            yaml_entry = (
                by_id.get(entry.unique_id)
                if entry.platform == HOMEASSISTANT_DOMAIN and entry.unique_id
                else None
            )
            editable = yaml_entry is not None
            lights: dict[str, dict[str, Any]] = {}
            if yaml_entry is not None:
                raw_entities = yaml_entry.get(CONF_ENTITIES)
                if isinstance(raw_entities, Mapping):
                    for eid, raw_state in raw_entities.items():
                        if (
                            isinstance(eid, str)
                            and eid.startswith("light.")
                            and (can_read is None or can_read(eid))
                        ):
                            lights[eid] = parse_yaml_light_state(raw_state)
            items.append(
                {
                    "entity_id": entry.entity_id,
                    "scene_id": str(yaml_entry[CONF_ID]) if yaml_entry else None,
                    "name": str(yaml_entry.get(CONF_NAME, name))
                    if yaml_entry
                    else name,
                    "editable": editable,
                    "platform": entry.platform,
                    "in_cycle": entry.entity_id in cycle_set,
                    "lights": lights,
                }
            )

        items.sort(
            key=lambda item: (
                not item["editable"],
                order_index.get(item["entity_id"], len(meta.order)),
                item["name"].lower(),
            )
        )
        active = self._active_scenes.get(area_id)
        if active is not None and can_read is not None and not can_read(active):
            active = None
        return {
            "area_id": area_id,
            "active_scene_id": active,
            "scenes": items,
        }

    def _assert_scene_belongs_to_area(self, scene_id: str, area_id: str) -> None:
        """Reject edits or deletions targeting a scene outside this area."""
        ent_reg = er.async_get(self.hass)
        entity_id = ent_reg.async_get_entity_id(
            SCENE_DOMAIN, HOMEASSISTANT_DOMAIN, scene_id
        )
        if entity_id is None:
            return
        entry = ent_reg.async_get(entity_id)
        if entry is not None and entry.area_id != area_id:
            raise HomeAssistantError(
                f"Scene {scene_id} does not belong to area {area_id}"
            )

    async def async_save_scene(  # noqa: PLR0913
        self,
        *,
        area_id: str,
        name: str,
        lights: Mapping[str, Mapping[str, Any]],
        in_cycle: bool,
        scene_id: str | None = None,
        connection_id: int | None = None,
    ) -> dict[str, Any]:
        """Create or update a native scene in scenes.yaml and update metadata."""
        if not self.hass.services.has_service(SCENE_DOMAIN, SERVICE_RELOAD):
            raise HomeAssistantError("Home Assistant scene reload is unavailable")

        async with self._lock:
            if scene_id is not None:
                self._assert_scene_belongs_to_area(scene_id, area_id)
            yaml_scenes = await self._async_read_yaml()
            previous_yaml = [dict(item) for item in yaml_scenes]
            target_id = scene_id or uuid.uuid4().hex
            allowed_lights = set(area_leaf_light_ids(self.hass, area_id))
            entities_payload = {
                eid: build_yaml_light_state(self.hass, eid, target)
                for eid, target in lights.items()
                if eid in allowed_lights
            }
            new_entry: dict[str, Any] = {
                CONF_ID: target_id,
                CONF_NAME: name.strip(),
                CONF_ENTITIES: entities_payload,
            }
            updated = False
            for idx, existing in enumerate(yaml_scenes):
                if str(existing.get(CONF_ID, "")) == target_id:
                    existing_entities = existing.get(CONF_ENTITIES) or {}
                    merged = {**existing, **new_entry}
                    merged[CONF_ENTITIES] = _merge_yaml_entities(
                        existing_entities, entities_payload
                    )
                    yaml_scenes[idx] = merged
                    updated = True
                    break
            if not updated:
                yaml_scenes.append(new_entry)

            await self._async_write_yaml(yaml_scenes)
            await self._async_reload_scenes()

            ent_reg = er.async_get(self.hass)
            entity_id = ent_reg.async_get_entity_id(
                SCENE_DOMAIN, HOMEASSISTANT_DOMAIN, target_id
            )
            if entity_id is None:
                await self._async_write_yaml(previous_yaml)
                await self._async_reload_scenes()
                raise HomeAssistantError(
                    "Home Assistant did not load the scene from scenes.yaml"
                )
            ent_reg.async_update_entity(entity_id, area_id=area_id)
            self._update_area_membership(area_id, entity_id, in_cycle=in_cycle)
            await self._async_save_metadata()

            had_preview = (
                connection_id is not None
                and self._previews.pop((connection_id, area_id), None) is not None
            )
            if had_preview:
                self._active_scenes[area_id] = entity_id

        return await self.async_list_area_scenes(area_id)

    async def async_delete_scene(
        self,
        *,
        area_id: str,
        scene_id: str,
        connection_id: int | None = None,
    ) -> dict[str, Any]:
        """Delete a native scene from scenes.yaml, entity registry, and metadata."""
        async with self._lock:
            self._assert_scene_belongs_to_area(scene_id, area_id)
            yaml_scenes = await self._async_read_yaml()
            filtered = [
                item for item in yaml_scenes if str(item.get(CONF_ID, "")) != scene_id
            ]
            if len(filtered) != len(yaml_scenes):
                await self._async_write_yaml(filtered)
                await self._async_reload_scenes()

            ent_reg = er.async_get(self.hass)
            entity_id = ent_reg.async_get_entity_id(
                SCENE_DOMAIN, HOMEASSISTANT_DOMAIN, scene_id
            )
            if entity_id is not None:
                ent_reg.async_remove(entity_id)
                meta = self._meta(area_id)
                self._areas[area_id] = RoomSceneMetadata(
                    order=[eid for eid in meta.order if eid != entity_id],
                    cycle=[eid for eid in meta.cycle if eid != entity_id],
                )
                if self._active_scenes.get(area_id) == entity_id:
                    self._active_scenes.pop(area_id, None)
                await self._async_save_metadata()

        if connection_id is not None:
            await self.async_restore_preview(
                connection_id=connection_id, area_id=area_id
            )
        return await self.async_list_area_scenes(area_id)

    async def async_reorder_scenes(
        self, *, area_id: str, order: list[str], cycle: list[str]
    ) -> dict[str, Any]:
        """Save scene display order and cycle membership for an area."""
        async with self._lock:
            valid_ids = {
                entry.entity_id for entry in _area_scene_entries(self.hass, area_id)
            }
            clean_order = [eid for eid in dict.fromkeys(order) if eid in valid_ids]
            cycle_set = {eid for eid in cycle if eid in valid_ids}
            ordered_cycle = [eid for eid in clean_order if eid in cycle_set]
            for eid in dict.fromkeys(cycle):
                if eid in valid_ids and eid not in ordered_cycle:
                    ordered_cycle.append(eid)
            self._areas[area_id] = RoomSceneMetadata(
                order=clean_order,
                cycle=ordered_cycle,
            )
            await self._async_save_metadata()
        return await self.async_list_area_scenes(area_id)

    async def async_seed_defaults(
        self, *, area_id: str, language: str = "en"
    ) -> dict[str, Any]:
        """Create the three tasteful starter scenes for a room in one batch."""
        if not self.hass.services.has_service(SCENE_DOMAIN, SERVICE_RELOAD):
            raise HomeAssistantError("Home Assistant scene reload is unavailable")

        lang = "fr" if language.lower().startswith("fr") else "en"
        area = ar.async_get(self.hass).async_get_area(area_id)
        area_name = area.name if area is not None else area_id
        leaf_lights = area_leaf_light_ids(self.hass, area_id)

        async with self._lock:
            yaml_scenes = await self._async_read_yaml()
            previous_yaml = [dict(item) for item in yaml_scenes]
            created_ids: list[tuple[str, bool]] = []
            for preset in STARTER_PRESETS:
                scene_id = uuid.uuid4().hex
                entities_payload: dict[str, dict[str, Any]] = {}
                for eid in leaf_lights:
                    caps = _light_capabilities(self.hass, eid)
                    if not caps["dimmable"] and not preset["onoff_on"]:
                        entities_payload[eid] = {"state": "off"}
                    else:
                        entities_payload[eid] = build_yaml_light_state(
                            self.hass,
                            eid,
                            {
                                "on": True,
                                "brightness_pct": preset["brightness_pct"],
                                "color_temp_kelvin": preset["color_temp_kelvin"],
                            },
                        )
                yaml_scenes.append(
                    {
                        CONF_ID: scene_id,
                        CONF_NAME: f"{area_name} · {preset[lang]}",
                        CONF_ENTITIES: entities_payload,
                    }
                )
                created_ids.append((scene_id, bool(preset["in_cycle"])))

            await self._async_write_yaml(yaml_scenes)
            await self._async_reload_scenes()

            ent_reg = er.async_get(self.hass)
            registered: list[tuple[str, bool]] = []
            for scene_id, in_cycle in created_ids:
                entity_id = ent_reg.async_get_entity_id(
                    SCENE_DOMAIN, HOMEASSISTANT_DOMAIN, scene_id
                )
                if entity_id is None:
                    await self._async_write_yaml(previous_yaml)
                    await self._async_reload_scenes()
                    raise HomeAssistantError(
                        "Home Assistant did not load the seeded scenes from scenes.yaml"
                    )
                registered.append((entity_id, in_cycle))

            for entity_id, in_cycle in registered:
                ent_reg.async_update_entity(entity_id, area_id=area_id)
                self._update_area_membership(area_id, entity_id, in_cycle=in_cycle)
            await self._async_save_metadata()

        return await self.async_list_area_scenes(area_id)

    def _update_area_membership(
        self, area_id: str, entity_id: str, *, in_cycle: bool
    ) -> None:
        meta = self._meta(area_id)
        order = list(meta.order)
        if entity_id not in order:
            order.append(entity_id)
        cycle = [eid for eid in meta.cycle if eid != entity_id]
        if in_cycle:
            cycle.append(entity_id)
        # Keep cycle aligned with scene order.
        order_pos = {eid: idx for idx, eid in enumerate(order)}
        cycle.sort(key=lambda eid: order_pos.get(eid, len(order)))
        self._areas[area_id] = RoomSceneMetadata(order=order, cycle=cycle)

    async def async_preview(
        self,
        *,
        connection_id: int,
        area_id: str,
        lights: Mapping[str, Mapping[str, Any]],
    ) -> None:
        """Preview draft light states on the room, snapshotting on first call."""
        async with self._area_lock(area_id):
            allowed = set(area_leaf_light_ids(self.hass, area_id))
            scoped = {eid: target for eid, target in lights.items() if eid in allowed}
            key = (connection_id, area_id)
            if key not in self._previews:
                self._previews[key] = self._snapshot_area_lights(area_id)
            await self._async_apply_light_targets(scoped)

    async def async_restore_preview(self, *, connection_id: int, area_id: str) -> None:
        """Restore the pre-edit snapshot for one (connection, area)."""
        async with self._area_lock(area_id):
            snapshot = self._previews.get((connection_id, area_id))
            if not snapshot:
                return
            await self._async_apply_light_targets(snapshot)
            self._previews.pop((connection_id, area_id), None)

    def _snapshot_area_lights(self, area_id: str) -> dict[str, dict[str, Any]]:
        """Capture live state of all leaf lights in an area."""
        snapshot: dict[str, dict[str, Any]] = {}
        for eid in area_leaf_light_ids(self.hass, area_id):
            state = self.hass.states.get(eid)
            if state is None or state.state in ("unavailable", "unknown"):
                continue
            if state.state != STATE_ON:
                snapshot[eid] = {"on": False}
                continue
            attrs = state.attributes
            entry: dict[str, Any] = {"on": True}
            if isinstance(attrs.get(ATTR_BRIGHTNESS), (int, float)):
                entry["brightness_pct"] = _brightness_to_pct(attrs[ATTR_BRIGHTNESS])
            color_mode = attrs.get("color_mode")
            if color_mode == "color_temp" and isinstance(
                attrs.get(ATTR_COLOR_TEMP_KELVIN), (int, float)
            ):
                entry["color_temp_kelvin"] = round(attrs[ATTR_COLOR_TEMP_KELVIN])
            elif (
                isinstance(attrs.get(ATTR_HS_COLOR), (list, tuple))
                and len(attrs[ATTR_HS_COLOR]) == HS_COMPONENTS
            ):
                entry["hs_color"] = list(attrs[ATTR_HS_COLOR])
            snapshot[eid] = entry
        return snapshot

    async def _async_apply_light_targets(
        self, lights: Mapping[str, Mapping[str, Any]]
    ) -> None:
        """Apply capability-filtered targets to leaf lights."""
        off_ids: list[str] = []
        on_batches: dict[tuple[tuple[str, Any], ...], list[str]] = {}
        for eid, target in lights.items():
            if not eid.startswith("light.") or _is_light_group(self.hass, eid):
                continue
            state = self.hass.states.get(eid)
            if state is None or state.state in ("unavailable", "unknown"):
                continue
            yaml_state = build_yaml_light_state(self.hass, eid, target)
            if yaml_state["state"] != STATE_ON:
                off_ids.append(eid)
                continue
            service_data = {k: v for k, v in yaml_state.items() if k != "state"}
            batch_key = tuple(
                sorted(
                    (k, tuple(v) if isinstance(v, list) else v)
                    for k, v in service_data.items()
                )
            )
            on_batches.setdefault(batch_key, []).append(eid)

        tasks = []
        if off_ids:
            tasks.append(
                self.hass.services.async_call(
                    "light",
                    SERVICE_TURN_OFF,
                    {ATTR_ENTITY_ID: off_ids},
                    blocking=True,
                )
            )
        for batch_key, entity_ids in on_batches.items():
            payload: dict[str, Any] = {ATTR_ENTITY_ID: entity_ids}
            for k, v in batch_key:
                payload[k] = list(v) if isinstance(v, tuple) else v
            tasks.append(
                self.hass.services.async_call(
                    "light",
                    SERVICE_TURN_ON,
                    payload,
                    blocking=True,
                )
            )
        if tasks:
            await asyncio.gather(*tasks)

    def _ordered_existing_scenes(self, area_id: str) -> list[str]:
        entries = _area_scene_entries(self.hass, area_id)
        meta = self._meta(area_id)
        order_index = {eid: idx for idx, eid in enumerate(meta.order)}

        def _sort_key(entry: er.RegistryEntry) -> tuple[bool, int, str]:
            state = self.hass.states.get(entry.entity_id)
            name = (
                (state.name if state is not None else None)
                or entry.name
                or entry.original_name
                or entry.entity_id
            )
            return (
                entry.platform != HOMEASSISTANT_DOMAIN,
                order_index.get(entry.entity_id, len(meta.order)),
                name.lower(),
            )

        return [entry.entity_id for entry in sorted(entries, key=_sort_key)]

    def _cycle_scenes(self, area_id: str) -> list[str]:
        existing_set = {
            entry.entity_id for entry in _area_scene_entries(self.hass, area_id)
        }
        if area_id in self._areas:
            return [eid for eid in self._areas[area_id].cycle if eid in existing_set]
        return self._ordered_existing_scenes(area_id)

    async def _async_check_control_permission(
        self, context: Context | None, entity_ids: list[str]
    ) -> None:
        """Ensure a user-initiated service call has control permission on targets."""
        if context is None or context.user_id is None:
            return
        user = await self.hass.auth.async_get_user(context.user_id)
        if user is None:
            raise Unauthorized(context=context)
        if user.is_admin:
            return
        for eid in entity_ids:
            if not user.permissions.check_entity(eid, POLICY_CONTROL):
                raise Unauthorized(
                    context=context, entity_id=eid, permission=POLICY_CONTROL
                )

    async def async_room_toggle(
        self, area_id: str, context: Context | None = None
    ) -> None:
        """Turn room off if any leaf light is on, else activate default scene."""
        async with self._area_lock(area_id):
            leaf_lights = area_leaf_light_ids(self.hass, area_id)
            any_on = any(
                (st := self.hass.states.get(eid)) is not None and st.state == STATE_ON
                for eid in leaf_lights
            )
            if any_on:
                if leaf_lights:
                    await self._async_check_control_permission(context, leaf_lights)
                    await self.hass.services.async_call(
                        "light",
                        SERVICE_TURN_OFF,
                        {ATTR_ENTITY_ID: leaf_lights},
                        blocking=True,
                        context=context,
                    )
                self._active_scenes.pop(area_id, None)
                return

            scenes = self._ordered_existing_scenes(area_id)
            if scenes:
                await self._async_activate_scene_locked(
                    area_id, scenes[0], context=context
                )
            elif leaf_lights:
                await self._async_check_control_permission(context, leaf_lights)
                await self.hass.services.async_call(
                    "light",
                    SERVICE_TURN_ON,
                    {ATTR_ENTITY_ID: leaf_lights},
                    blocking=True,
                    context=context,
                )

    async def async_room_cycle(
        self, area_id: str, context: Context | None = None
    ) -> None:
        """Advance to the next scene in the room's cycle list."""
        async with self._area_lock(area_id):
            cycle = self._cycle_scenes(area_id)
            if not cycle:
                return
            leaf_lights = area_leaf_light_ids(self.hass, area_id)
            any_on = any(
                (st := self.hass.states.get(eid)) is not None and st.state == STATE_ON
                for eid in leaf_lights
            )
            current = self._active_scenes.get(area_id)
            if not any_on or current not in cycle:
                target = cycle[0]
            else:
                target = cycle[(cycle.index(current) + 1) % len(cycle)]
            await self._async_activate_scene_locked(area_id, target, context=context)

    async def async_room_set_scene(
        self, area_id: str, entity_id: str, context: Context | None = None
    ) -> None:
        """Activate a scene in the room and record it as active."""
        if ar.async_get(self.hass).async_get_area(area_id) is None:
            raise HomeAssistantError(f"Unknown area: {area_id}")
        area_scenes = {
            entry.entity_id for entry in _area_scene_entries(self.hass, area_id)
        }
        if entity_id not in area_scenes:
            raise HomeAssistantError(
                f"Scene {entity_id} does not belong to area {area_id}"
            )
        async with self._area_lock(area_id):
            await self._async_activate_scene_locked(area_id, entity_id, context=context)

    async def _async_activate_scene_locked(
        self, area_id: str, entity_id: str, context: Context | None = None
    ) -> None:
        await self._async_check_control_permission(context, [entity_id])
        await self.hass.services.async_call(
            SCENE_DOMAIN,
            SERVICE_TURN_ON,
            {ATTR_ENTITY_ID: entity_id},
            blocking=True,
            context=context,
        )
        self._active_scenes[area_id] = entity_id


def _scene_entity_id(value: str) -> str:
    entity_id = cv.entity_id(value)
    if not entity_id.startswith(f"{SCENE_DOMAIN}."):
        raise vol.Invalid("Expected a scene entity_id")
    return entity_id


@callback
def async_register_room_scene_services(
    hass: HomeAssistant, manager: RoomSceneManager
) -> None:
    """Register clacamieu.room_toggle, room_cycle, and room_set_scene services."""

    async def handle_toggle(call: ServiceCall) -> None:
        await manager.async_room_toggle(call.data["area_id"], context=call.context)

    async def handle_cycle(call: ServiceCall) -> None:
        await manager.async_room_cycle(call.data["area_id"], context=call.context)

    async def handle_set_scene(call: ServiceCall) -> None:
        await manager.async_room_set_scene(
            call.data["area_id"], call.data["entity_id"], context=call.context
        )

    area_schema = vol.Schema({vol.Required("area_id"): vol.All(str, vol.Length(min=1))})
    set_scene_schema = vol.Schema(
        {
            vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
            vol.Required("entity_id"): _scene_entity_id,
        }
    )

    hass.services.async_register(
        DOMAIN, SERVICE_ROOM_TOGGLE, handle_toggle, schema=area_schema
    )
    hass.services.async_register(
        DOMAIN, SERVICE_ROOM_CYCLE, handle_cycle, schema=area_schema
    )
    hass.services.async_register(
        DOMAIN, SERVICE_ROOM_SET_SCENE, handle_set_scene, schema=set_scene_schema
    )


@callback
def async_unregister_room_scene_services(hass: HomeAssistant) -> None:
    """Remove the room scene services when the dashboard entry unloads."""
    for service in (SERVICE_ROOM_TOGGLE, SERVICE_ROOM_CYCLE, SERVICE_ROOM_SET_SCENE):
        if hass.services.has_service(DOMAIN, service):
            hass.services.async_remove(DOMAIN, service)
