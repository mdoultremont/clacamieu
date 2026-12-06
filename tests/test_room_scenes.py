"""Tests for native room scenes management, WebSocket commands, and services."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Any

import pytest
from homeassistant.components.light import (
    ATTR_BRIGHTNESS,
    ATTR_COLOR_TEMP_KELVIN,
    ATTR_MAX_COLOR_TEMP_KELVIN,
    ATTR_MIN_COLOR_TEMP_KELVIN,
    ATTR_SUPPORTED_COLOR_MODES,
)
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError, Unauthorized
from homeassistant.util import yaml as yaml_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.clacamieu.const import (
    CONF_CONFIGURATION_TYPE,
    CONFIGURATION_TYPE_DASHBOARD,
    DOMAIN,
)
from custom_components.clacamieu.lights.room_scenes import (
    SERVICE_ROOM_CYCLE,
    SERVICE_ROOM_SET_SCENE,
    SERVICE_ROOM_TOGGLE,
    build_yaml_light_state,
    parse_yaml_light_state,
)

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant, ServiceCall
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant_custom_component.typing import WebSocketGenerator


@pytest.fixture(autouse=True)
def _isolated_config_dir(hass: HomeAssistant, tmp_path: Path) -> None:
    """Keep scenes.yaml writes isolated in tmp_path rather than site-packages."""
    hass.config.config_dir = str(tmp_path)


async def _setup_dashboard(hass: HomeAssistant) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        unique_id=CONFIGURATION_TYPE_DASHBOARD,
        title="Maison",
        data={CONF_CONFIGURATION_TYPE: CONFIGURATION_TYPE_DASHBOARD},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _register_scene_reload_mock(
    hass: HomeAssistant,
    entity_registry: er.EntityRegistry,
) -> list[int]:
    """Mock scene.reload to sync scenes.yaml entries into entity_registry & states."""
    reloads: list[int] = []

    def _load_yaml_sync() -> list[dict[str, Any]]:
        path = Path(hass.config.path("scenes.yaml"))
        if not path.exists():
            return []
        return list(yaml_util.load_yaml(str(path)) or [])

    async def handle_reload(_call: ServiceCall) -> None:
        reloads.append(1)
        loaded = await hass.async_add_executor_job(_load_yaml_sync)
        for item in loaded:
            scene_id = str(item["id"])
            name = str(item["name"])
            reg_entry = entity_registry.async_get_or_create(
                "scene",
                "homeassistant",
                scene_id,
                suggested_object_id=name.lower().replace(" ", "_").replace("·", ""),
                original_name=name,
            )
            hass.states.async_set(
                reg_entry.entity_id,
                "unknown",
                {"friendly_name": name, "id": scene_id},
            )

    hass.services.async_register("scene", "reload", handle_reload)
    return reloads


def _register_light_and_scene_calls(
    hass: HomeAssistant,
) -> list[tuple[str, str, dict[str, Any]]]:
    calls: list[tuple[str, str, dict[str, Any]]] = []

    async def record(call: ServiceCall) -> None:
        calls.append((call.domain, call.service, dict(call.data)))

    hass.services.async_register("light", "turn_on", record)
    hass.services.async_register("light", "turn_off", record)
    hass.services.async_register("scene", "turn_on", record)
    return calls


async def _ws(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    message: dict[str, Any],
    access_token: str | None = None,
) -> dict[str, Any]:
    client = (
        await hass_ws_client(hass)
        if access_token is None
        else await hass_ws_client(hass, access_token)
    )
    await client.send_json_auto_id(message)
    return await client.receive_json()


def test_build_and_parse_yaml_light_state_capabilities(hass: HomeAssistant) -> None:
    """Capability filtering clamps Kelvin, drops unsupported modes, and converts %."""
    hass.states.async_set(
        "light.ct_lamp",
        "on",
        {
            ATTR_SUPPORTED_COLOR_MODES: ["color_temp"],
            ATTR_MIN_COLOR_TEMP_KELVIN: 2200,
            ATTR_MAX_COLOR_TEMP_KELVIN: 4000,
        },
    )
    hass.states.async_set(
        "light.relay_lamp",
        "on",
        {ATTR_SUPPORTED_COLOR_MODES: ["onoff"]},
    )
    hass.states.async_set(
        "light.rgb_lamp",
        "on",
        {ATTR_SUPPORTED_COLOR_MODES: ["hs", "color_temp"]},
    )

    ct_state = build_yaml_light_state(
        hass,
        "light.ct_lamp",
        {
            "on": True,
            "brightness_pct": 50,
            "color_temp_kelvin": 1800,
            "hs_color": [30, 80],
        },
    )
    assert ct_state == {"state": "on", "brightness": 128, "color_temp_kelvin": 2200}
    assert parse_yaml_light_state(ct_state) == {
        "on": True,
        "brightness_pct": 50,
        "color_temp_kelvin": 2200,
    }

    relay_state = build_yaml_light_state(
        hass,
        "light.relay_lamp",
        {"on": True, "brightness_pct": 30, "color_temp_kelvin": 2400},
    )
    assert relay_state == {"state": "on"}

    rgb_state = build_yaml_light_state(
        hass,
        "light.rgb_lamp",
        {"on": True, "brightness_pct": 30, "hs_color": [28.4, 70.2]},
    )
    assert rgb_state == {"state": "on", "brightness": 76, "hs_color": [28.4, 70.2]}

    off_state = build_yaml_light_state(hass, "light.ct_lamp", {"on": False})
    assert off_state == {"state": "off"}
    assert parse_yaml_light_state(off_state) == {"on": False}


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_seed_save_reorder_delete_and_list_native_scenes(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    """Admins can seed, edit, reorder, and delete real scenes.yaml scenes."""
    await _setup_dashboard(hass)
    reloads = _register_scene_reload_mock(hass, entity_registry)

    area = area_registry.async_get_or_create("Living Room")
    ct_entry = entity_registry.async_get_or_create("light", "test", "ct1")
    entity_registry.async_update_entity(ct_entry.entity_id, area_id=area.id)
    hass.states.async_set(
        ct_entry.entity_id,
        "on",
        {
            ATTR_SUPPORTED_COLOR_MODES: ["color_temp"],
            ATTR_MIN_COLOR_TEMP_KELVIN: 2000,
            ATTR_MAX_COLOR_TEMP_KELVIN: 6500,
        },
    )
    relay_entry = entity_registry.async_get_or_create("light", "test", "relay1")
    entity_registry.async_update_entity(relay_entry.entity_id, area_id=area.id)
    hass.states.async_set(
        relay_entry.entity_id, "on", {ATTR_SUPPORTED_COLOR_MODES: ["onoff"]}
    )
    # Light group should be excluded from leaf light targets.
    group_entry = entity_registry.async_get_or_create("light", "group", "grp1")
    entity_registry.async_update_entity(group_entry.entity_id, area_id=area.id)
    hass.states.async_set(
        group_entry.entity_id,
        "on",
        {"entity_id": [ct_entry.entity_id, relay_entry.entity_id]},
    )

    seeded = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/seed_defaults",
            "area_id": area.id,
            "language": "fr",
        },
    )
    assert seeded["success"]
    assert len(reloads) == 1
    scenes = seeded["result"]["scenes"]
    assert [s["name"] for s in scenes] == [
        "Living Room · Ambiance",
        "Living Room · Tamisée",
        "Living Room · Veilleuse",
    ]
    assert all(s["editable"] and s["in_cycle"] for s in scenes)
    # Relay is on in Ambiance, off in Tamisée & Veilleuse; group is never included.
    assert scenes[0]["lights"][relay_entry.entity_id] == {"on": True}
    assert scenes[1]["lights"][relay_entry.entity_id] == {"on": False}
    assert group_entry.entity_id not in scenes[0]["lights"]

    # Create a custom scene "TV Time" outside the cycle.
    saved = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/save",
            "area_id": area.id,
            "name": "TV Time",
            "in_cycle": False,
            "lights": {
                ct_entry.entity_id: {
                    "on": True,
                    "brightness_pct": 25,
                    "color_temp_kelvin": 2200,
                },
                relay_entry.entity_id: {"on": False},
            },
        },
    )
    assert saved["success"]
    tv = next(s for s in saved["result"]["scenes"] if s["name"] == "TV Time")
    assert tv["in_cycle"] is False
    assert tv["lights"][ct_entry.entity_id] == {
        "on": True,
        "brightness_pct": 25,
        "color_temp_kelvin": 2200,
    }

    # Reorder: move TV Time first (making it default).
    new_order = [tv["entity_id"], *[s["entity_id"] for s in scenes]]
    reordered = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/reorder",
            "area_id": area.id,
            "order": new_order,
            "cycle": [scenes[0]["entity_id"], scenes[1]["entity_id"]],
        },
    )
    assert reordered["success"]
    assert reordered["result"]["scenes"][0]["entity_id"] == tv["entity_id"]

    # Delete TV Time.
    deleted = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/delete",
            "area_id": area.id,
            "scene_id": tv["scene_id"],
        },
    )
    assert deleted["success"]
    assert all(s["name"] != "TV Time" for s in deleted["result"]["scenes"])


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_non_admin_cannot_mutate_scenes(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
    area_registry: ar.AreaRegistry,
) -> None:
    """Non-admin users can list scenes but cannot write or preview."""
    await _setup_dashboard(hass)
    area = area_registry.async_get_or_create("Bedroom")

    listed = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/scenes/list", "area_id": area.id},
        access_token=hass_read_only_access_token,
    )
    assert listed["success"]

    denied = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/scenes/seed_defaults", "area_id": area.id},
        access_token=hass_read_only_access_token,
    )
    assert not denied["success"]
    assert denied["error"]["code"] == "unauthorized"


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_preview_and_restore_snapshot(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    """Live preview snapshots pre-edit lights and restores them on Cancel."""
    await _setup_dashboard(hass)
    calls = _register_light_and_scene_calls(hass)

    area = area_registry.async_get_or_create("Office")
    lamp = entity_registry.async_get_or_create("light", "test", "desk")
    entity_registry.async_update_entity(lamp.entity_id, area_id=area.id)
    hass.states.async_set(
        lamp.entity_id,
        "on",
        {
            ATTR_SUPPORTED_COLOR_MODES: ["color_temp"],
            ATTR_BRIGHTNESS: 204,
            "color_mode": "color_temp",
            ATTR_COLOR_TEMP_KELVIN: 3000,
        },
    )

    client = await hass_ws_client(hass)
    await client.send_json_auto_id(
        {
            "type": "clacamieu/scenes/preview",
            "area_id": area.id,
            "lights": {
                lamp.entity_id: {
                    "on": True,
                    "brightness_pct": 10,
                    "color_temp_kelvin": 2200,
                }
            },
        }
    )
    res = await client.receive_json()
    assert res["success"]
    assert calls[-1] == (
        "light",
        "turn_on",
        {"entity_id": [lamp.entity_id], "brightness": 26, "color_temp_kelvin": 2200},
    )

    await client.send_json_auto_id(
        {"type": "clacamieu/scenes/restore", "area_id": area.id}
    )
    res2 = await client.receive_json()
    assert res2["success"]
    assert calls[-1] == (
        "light",
        "turn_on",
        {"entity_id": [lamp.entity_id], "brightness": 204, "color_temp_kelvin": 3000},
    )


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_room_toggle_cycle_and_set_scene_services(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    """Native room_toggle, room_cycle, and room_set_scene honor saved order."""
    await _setup_dashboard(hass)
    _register_scene_reload_mock(hass, entity_registry)
    calls = _register_light_and_scene_calls(hass)

    area = area_registry.async_get_or_create("Kitchen")
    lamp = entity_registry.async_get_or_create("light", "test", "ceiling")
    entity_registry.async_update_entity(lamp.entity_id, area_id=area.id)
    hass.states.async_set(
        lamp.entity_id, "off", {ATTR_SUPPORTED_COLOR_MODES: ["color_temp"]}
    )

    seeded = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/seed_defaults",
            "area_id": area.id,
            "language": "en",
        },
    )
    scene_ids = [s["entity_id"] for s in seeded["result"]["scenes"]]

    # Toggle while off activates default (first scene).
    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_TOGGLE, {"area_id": area.id}, blocking=True
    )
    assert calls[-1] == ("scene", "turn_on", {"entity_id": scene_ids[0]})

    # Mark lamp on; cycle advances to second scene, then third, then wraps.
    hass.states.async_set(
        lamp.entity_id, "on", {ATTR_SUPPORTED_COLOR_MODES: ["color_temp"]}
    )
    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_CYCLE, {"area_id": area.id}, blocking=True
    )
    assert calls[-1] == ("scene", "turn_on", {"entity_id": scene_ids[1]})

    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_CYCLE, {"area_id": area.id}, blocking=True
    )
    assert calls[-1] == ("scene", "turn_on", {"entity_id": scene_ids[2]})

    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_CYCLE, {"area_id": area.id}, blocking=True
    )
    assert calls[-1] == ("scene", "turn_on", {"entity_id": scene_ids[0]})

    # Explicit set_scene updates active scene cursor.
    await hass.services.async_call(
        DOMAIN,
        SERVICE_ROOM_SET_SCENE,
        {"area_id": area.id, "entity_id": scene_ids[2]},
        blocking=True,
    )
    assert calls[-1] == ("scene", "turn_on", {"entity_id": scene_ids[2]})

    # Toggle while on turns off leaf lights.
    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_TOGGLE, {"area_id": area.id}, blocking=True
    )
    assert calls[-1] == ("light", "turn_off", {"entity_id": [lamp.entity_id]})


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_rollback_when_scene_reload_does_not_load_scenes_yaml(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    tmp_path: Path,
) -> None:
    """Save and seed roll back scenes.yaml when HA does not register the scene."""
    await _setup_dashboard(hass)
    area = area_registry.async_get_or_create("Hallway")
    # Register a no-op reload (simulating missing `scene: !include scenes.yaml`).
    hass.services.async_register("scene", "reload", lambda _call: None)

    seeded = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/scenes/seed_defaults", "area_id": area.id},
    )
    assert not seeded["success"]
    scenes_file = tmp_path / "scenes.yaml"
    assert yaml_util.load_yaml(str(scenes_file)) == []

    saved = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/save",
            "area_id": area.id,
            "name": "Orphan",
            "lights": {},
        },
    )
    assert not saved["success"]
    assert yaml_util.load_yaml(str(scenes_file)) == []


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_preserve_unedited_native_attributes_and_block_global_scenes(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    entity_registry: er.EntityRegistry,
    tmp_path: Path,
) -> None:
    """Rename preserves unedited native attributes; unassigned scenes stay protected."""
    await _setup_dashboard(hass)
    _register_scene_reload_mock(hass, entity_registry)

    area = area_registry.async_get_or_create("Study")
    lamp = entity_registry.async_get_or_create("light", "test", "strip")
    entity_registry.async_update_entity(lamp.entity_id, area_id=area.id)
    hass.states.async_set(
        lamp.entity_id, "on", {ATTR_SUPPORTED_COLOR_MODES: ["hs", "color_temp"]}
    )

    # Pre-seed a room scene with extra native attributes and an unassigned global scene.
    scenes_file = tmp_path / "scenes.yaml"
    scenes_file.write_text(
        yaml_util.dump(
            [
                {
                    "id": "study_fx",
                    "name": "Study FX",
                    "entities": {
                        lamp.entity_id: {
                            "state": "on",
                            "brightness": 128,
                            "effect": "candle",
                        },
                        "switch.desk_fan": {"state": "on"},
                    },
                },
                {
                    "id": "global_goodnight",
                    "name": "Goodnight",
                    "entities": {lamp.entity_id: {"state": "off"}},
                },
            ]
        ),
        encoding="utf-8",
    )
    await hass.services.async_call("scene", "reload", blocking=True)
    study_ent = entity_registry.async_get_entity_id(
        "scene", "homeassistant", "study_fx"
    )
    assert study_ent is not None
    entity_registry.async_update_entity(study_ent, area_id=area.id)

    # Rename-only save preserves effect and non-light switch.
    renamed = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/save",
            "area_id": area.id,
            "scene_id": "study_fx",
            "name": "Study Renamed",
            "in_cycle": True,
            "lights": {lamp.entity_id: {"on": True, "brightness_pct": 50}},
        },
    )
    assert renamed["success"]
    on_disk = yaml_util.load_yaml(str(scenes_file))
    fx_entry = next(item for item in on_disk if item["id"] == "study_fx")
    assert fx_entry["entities"][lamp.entity_id]["effect"] == "candle"
    assert fx_entry["entities"]["switch.desk_fan"] == {"state": "on"}

    # Unassigned global scene (area_id=None) cannot be deleted from Study.
    blocked = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/delete",
            "area_id": area.id,
            "scene_id": "global_goodnight",
        },
    )
    assert not blocked["success"]


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_service_isolation_empty_cycle_and_fail_closed_auth(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    entity_registry: er.EntityRegistry,
) -> None:
    """Services reject unknown users, cross-area scenes, and honor empty cycle."""
    await _setup_dashboard(hass)
    _register_scene_reload_mock(hass, entity_registry)
    calls = _register_light_and_scene_calls(hass)

    living = area_registry.async_get_or_create("Living")
    bedroom = area_registry.async_get_or_create("Bedroom")
    living_lamp = entity_registry.async_get_or_create("light", "test", "lv")
    bedroom_lamp = entity_registry.async_get_or_create("light", "test", "bd")
    entity_registry.async_update_entity(living_lamp.entity_id, area_id=living.id)
    entity_registry.async_update_entity(bedroom_lamp.entity_id, area_id=bedroom.id)
    hass.states.async_set(
        living_lamp.entity_id, "on", {ATTR_SUPPORTED_COLOR_MODES: ["color_temp"]}
    )
    hass.states.async_set(
        bedroom_lamp.entity_id, "on", {ATTR_SUPPORTED_COLOR_MODES: ["color_temp"]}
    )

    seeded = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/scenes/seed_defaults", "area_id": living.id},
    )
    living_scenes = [s["entity_id"] for s in seeded["result"]["scenes"]]

    # Preview ignores out-of-area lights.
    calls.clear()
    await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/preview",
            "area_id": living.id,
            "lights": {
                bedroom_lamp.entity_id: {"on": False},
            },
        },
    )
    assert calls == []

    # room_set_scene rejects a scene belonging to another area.
    with pytest.raises(HomeAssistantError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ROOM_SET_SCENE,
            {"area_id": bedroom.id, "entity_id": living_scenes[0]},
            blocking=True,
        )

    # Unknown user_id fails closed with Unauthorized.
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ROOM_TOGGLE,
            {"area_id": living.id},
            blocking=True,
            context=Context(user_id="deleted-user-id"),
        )

    # Explicitly empty cycle makes room_cycle a no-op.
    reordered = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/scenes/reorder",
            "area_id": living.id,
            "order": living_scenes,
            "cycle": [],
        },
    )
    assert reordered["success"]
    calls.clear()
    await hass.services.async_call(
        DOMAIN, SERVICE_ROOM_CYCLE, {"area_id": living.id}, blocking=True
    )
    assert calls == []
