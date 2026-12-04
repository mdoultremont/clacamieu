"""Tests for the Maison dashboard panel and its settings."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
import voluptuous as vol
from homeassistant import config_entries
from homeassistant.components import panel_custom
from homeassistant.components.frontend import DATA_PANELS
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser
from pytest_homeassistant_custom_component.typing import (
    ClientSessionGenerator,
    WebSocketGenerator,
)

from custom_components.clacamieu.const import (
    CONF_CONFIGURATION_TYPE,
    CONFIGURATION_TYPE_DASHBOARD,
    DOMAIN,
)
from custom_components.clacamieu.dashboard import panel as dashboard_panel
from custom_components.clacamieu.dashboard.runtime import (
    MAX_CYCLE_DISMISSALS,
    DashboardRuntime,
    DashboardStore,
)
from custom_components.clacamieu.dashboard.websocket import (
    FLOORPLAN_ITEM_KINDS,
    FLOORPLAN_OPENING_KINDS,
    FLOORPLAN_SCHEMA,
    FLOORPLAN_WALL_AXES,
)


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


def _panel(hass: HomeAssistant) -> dict[str, Any] | None:
    panel = hass.data.get(DATA_PANELS, {}).get("clacamieu")
    return None if panel is None else dict(panel.to_response())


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


async def _set_cycle_appliances(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
    *entity_ids: str,
) -> None:
    """Give a Laundry room the cycle display for each entity."""
    area = area_registry.async_get_or_create("Laundry")
    saved = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": [
                {
                    "area_id": area.id,
                    "entities": [
                        {"entity_id": entity_id, "display": "cycle"}
                        for entity_id in entity_ids
                    ],
                }
            ],
        },
    )
    assert saved["success"]


async def test_flow_creates_a_single_dashboard_entry(
    recorder_mock: object, enable_custom_integrations: None, hass: HomeAssistant
) -> None:
    """The dashboard is a single-instance configuration type."""
    del recorder_mock, enable_custom_integrations
    results = []
    for _ in range(2):
        result = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": config_entries.SOURCE_USER}
        )
        results.append(
            await hass.config_entries.flow.async_configure(
                result["flow_id"],
                {CONF_CONFIGURATION_TYPE: CONFIGURATION_TYPE_DASHBOARD},
            )
        )

    assert results[0]["type"] is FlowResultType.CREATE_ENTRY
    assert results[0]["title"] == "Maison"
    assert results[0]["data"] == {CONF_CONFIGURATION_TYPE: CONFIGURATION_TYPE_DASHBOARD}
    assert results[1]["type"] is FlowResultType.ABORT
    assert results[1]["reason"] == "already_configured"


async def test_setup_adds_the_panel_for_every_user(
    recorder_mock: object,
    enable_custom_integrations: None,
    hass: HomeAssistant,
    hass_client: ClientSessionGenerator,
) -> None:
    """Every user sees the Maison panel, which loads the served bundle."""
    del recorder_mock, enable_custom_integrations
    entry = await _setup_dashboard(hass)

    panel = _panel(hass)
    assert panel is not None
    assert panel["title"] == "Maison"
    assert panel["icon"] == "mdi:home"
    assert panel["require_admin"] is False
    custom = panel["config"]["_panel_custom"]
    assert custom["name"] == "clacamieu-panel"
    assert custom["embed_iframe"] is False
    module_url = custom["module_url"]
    assert module_url.startswith("/clacamieu_static/main.js?v=")
    response = await (await hass_client()).get(module_url)
    assert response.status == 200
    assert not entry.supports_options


async def test_panel_handles_the_safe_area_when_home_assistant_allows_it(
    recorder_mock: object,
    enable_custom_integrations: None,
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Maison opts out of Home Assistant's safe-area padding when it can."""
    del recorder_mock, enable_custom_integrations
    register = panel_custom.async_register_panel
    calls: list[bool] = []

    async def register_with_safe_area(
        *args: Any, handle_safe_area: bool = False, **kwargs: Any
    ) -> None:
        calls.append(handle_safe_area)
        await register(*args, **kwargs)

    monkeypatch.setattr(panel_custom, "async_register_panel", register_with_safe_area)
    await _setup_dashboard(hass)

    assert calls == [True]


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_setup_survives_a_missing_bundle(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A partial install logs a warning and skips the panel, without failing."""
    dist = tmp_path / "dist"
    monkeypatch.setattr(dashboard_panel, "DIST_PATH", dist)

    entry = await _setup_dashboard(hass)

    assert entry.state is config_entries.ConfigEntryState.LOADED
    assert _panel(hass) is None
    assert f"{dist / 'main.js'} is missing" in caplog.text
    assert await hass.config_entries.async_unload(entry.entry_id)
    # Once the bundle is back, a reload adds the panel.
    dist.mkdir()
    (dist / "main.js").write_text("")
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert _panel(hass) is not None


async def test_unload_removes_the_panel_and_reload_restores_it(
    recorder_mock: object, enable_custom_integrations: None, hass: HomeAssistant
) -> None:
    """Reloading the entry re-registers the panel on the existing static path."""
    del recorder_mock, enable_custom_integrations
    entry = await _setup_dashboard(hass)

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert _panel(hass) is None
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert _panel(hass) is not None


async def test_settings_default_and_round_trip(
    recorder_mock: object,
    enable_custom_integrations: None,
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """Saved cards and rooms retain their order, including missing entities."""
    del recorder_mock, enable_custom_integrations
    kitchen = ar.async_get(hass).async_create("Kitchen")
    bedroom = ar.async_get(hass).async_create("Bedroom")
    await _setup_dashboard(hass)
    default = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert default["result"] == {
        "revision": 0,
        "home_cards": None,
        "rooms": None,
        "security": None,
        "vacuum": None,
        "floorplan": None,
    }
    config = {
        "home_cards": [
            {
                "id": "a",
                "type": "entities",
                "title": "Devices",
                "hidden": True,
                "entity_ids": ["switch.missing", "sensor.missing"],
            },
            {"id": "b", "type": "alarm", "entity_id": "alarm_control_panel.missing"},
            {"id": "c", "type": "vacuum", "entity_id": "vacuum.missing"},
            *[{"id": kind, "type": kind} for kind in ("summary", "rooms", "power")],
            {"id": "favorites", "type": "rooms", "area_ids": [kitchen.id]},
        ],
        "rooms": [
            {
                "area_id": bedroom.id,
                "hidden": True,
                "temperature_entity_id": "sensor.missing",
                "humidity_entity_id": None,
                "co2_entity_id": "sensor.co2",
                "size": "small",
            },
            {
                "area_id": kitchen.id,
                "size": "large",
                "entities": [
                    {"entity_id": "switch.oven", "display": "power"},
                    {"entity_id": "light.missing", "display": "hidden"},
                    {"entity_id": "switch.kettle", "display": "control"},
                    {
                        "entity_id": "switch.washer",
                        "display": "cycle",
                        "name": "Washer",
                    },
                ],
            },
        ],
        "security": {"hidden_entity_ids": ["binary_sensor.spare_door"]},
        "vacuum": {"sections": ["statistics", "shortcuts"]},
        "floorplan": None,
    }
    for revision, saved in enumerate(
        (
            config,
            {
                "home_cards": [],
                "rooms": [],
                "security": None,
                "vacuum": None,
                "floorplan": {"floors": []},
            },
            {
                "home_cards": None,
                "rooms": None,
                "security": None,
                "vacuum": None,
                "floorplan": None,
            },
        ),
        start=1,
    ):
        updated = await _ws(
            hass, hass_ws_client, {"type": "clacamieu/dashboard/config/update", **saved}
        )
        assert updated["result"] == {**saved, "revision": revision}
        read_back = await _ws(
            hass, hass_ws_client, {"type": "clacamieu/dashboard/config"}
        )
        assert read_back["result"] == {**saved, "revision": revision}
        await hass.async_block_till_done()
        assert hass_storage["clacamieu.dashboard"]["version"] == 2
        assert hass_storage["clacamieu.dashboard"]["data"] == {
            **saved,
            "revision": revision,
            "cycle_dismissals": {},
        }


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
@pytest.mark.parametrize("area_ids", [[], ["bedroom", "kitchen"]])
async def test_settings_migrate_v1_store(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
    area_ids: list[str],
) -> None:
    """An installed v1 store preserves its room selection through migration."""
    hass_storage["clacamieu.dashboard"] = {
        "version": 1,
        "minor_version": 1,
        "key": "clacamieu.dashboard",
        "data": {"room_area_ids": area_ids},
    }
    await _setup_dashboard(hass)
    result = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert result["result"] == {
        "revision": 0,
        "home_cards": None,
        "rooms": [{"area_id": area_id} for area_id in area_ids] or None,
        "security": None,
        "vacuum": None,
        "floorplan": None,
    }


def _floorplan(kitchen_area_id: str) -> dict[str, Any]:
    return {
        "floors": [
            {
                "id": "ground",
                "name": "Ground floor",
                "rooms": [
                    {
                        "id": "kitchen",
                        "area_id": kitchen_area_id,
                        "x": 0.0,
                        "y": -1.5,
                        "width": 4.5,
                        "height": 3.5,
                    },
                    {
                        "id": "hall",
                        "label": "Hall",
                        "x": 4.5,
                        "y": 0.0,
                        "width": 2.0,
                        "height": 0.5,
                    },
                ],
                "markers": [
                    {"entity_id": "light.kitchen", "x": 2.25, "y": 1.75},
                    {"entity_id": "sensor.missing", "x": -200.0, "y": 200.0},
                ],
                "items": [
                    {"id": "sofa", "kind": "sofa", "x": 1.0, "y": 0.5},
                    {"id": "rug", "kind": "rug", "x": -200.0, "y": 200.0, "flip": True},
                    {"id": "bed", "kind": "bed", "x": 3.25, "y": 1.0, "flip": False},
                ],
            },
            {"id": "first", "name": "First floor", "rooms": [], "markers": []},
        ]
    }


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_floorplan_survives_a_dashboard_reload(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """A saved floorplan is read back unchanged, also after a reload."""
    kitchen = ar.async_get(hass).async_create("Kitchen")
    entry = await _setup_dashboard(hass)
    floorplan = _floorplan(kitchen.id)
    sent = _floorplan(kitchen.id)
    sent["floors"][0]["name"] = "  Ground floor "
    sent["floors"][0]["rooms"][1].update(label=" Hall ", x=4.5, width=2)
    sent["floors"][0]["items"][0].update(x=1)

    updated = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": None,
            "floorplan": sent,
        },
    )
    assert updated["result"]["floorplan"] == floorplan
    width = updated["result"]["floorplan"]["floors"][0]["rooms"][1]["width"]
    assert isinstance(width, float)
    items = updated["result"]["floorplan"]["floors"][0]["items"]
    assert isinstance(items[0]["x"], float)
    assert "flip" not in items[0]
    assert "items" not in updated["result"]["floorplan"]["floors"][1]
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert read_back["result"]["floorplan"] == floorplan
    await hass.async_block_till_done()
    assert hass_storage["clacamieu.dashboard"]["version"] == 2
    assert hass_storage["clacamieu.dashboard"]["data"]["floorplan"] == floorplan

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    reloaded = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert reloaded["result"]["floorplan"] == floorplan


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_sized_and_rotated_items_survive_a_dashboard_reload(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """An item keeps its kind, size and rotation, also after a reload."""
    entry = await _setup_dashboard(hass)
    items = [
        {
            "id": f"l_sofa_{rotation}",
            "kind": "l_sofa",
            "x": 1.0,
            "y": 2.0,
            "width": 2.6,
            "depth": 1.8,
            "rotation": rotation,
        }
        for rotation in (0, 90, 180, 270)
    ]
    items.append(
        {"id": "rug", "kind": "rug", "x": 0.0, "y": 0.0, "width": 0.2, "depth": 20.0}
    )
    items.append({"id": "bed", "kind": "bed", "x": 0.0, "y": 0.0, "rotation": 180})
    sent = [dict(item) for item in items]
    sent[0].update(width=3, depth=2)
    items[0].update(width=3.0, depth=2.0)

    updated = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": None,
            "floorplan": {"floors": [_floor(items=sent)]},
        },
    )
    saved = updated["result"]["floorplan"]["floors"][0]["items"]
    assert saved == items
    assert isinstance(saved[0]["width"], float)
    assert isinstance(saved[0]["depth"], float)
    assert [type(item["rotation"]) for item in saved[:4]] == [int] * 4
    assert "rotation" not in saved[4]
    assert "width" not in saved[5]
    await hass.async_block_till_done()
    stored = hass_storage["clacamieu.dashboard"]["data"]["floorplan"]
    assert stored["floors"][0]["items"] == items

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    reloaded = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert reloaded["result"]["floorplan"]["floors"][0]["items"] == items


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_doors_and_windows_survive_a_dashboard_reload(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """An opening keeps its kind, wall axis and width, also after a reload."""
    entry = await _setup_dashboard(hass)
    openings = [
        {"id": "front", "kind": "door", "x": 1.0, "y": 0.0, "axis": "horizontal"},
        {
            "id": "patio",
            "kind": "door",
            "x": 0.0,
            "y": 2.0,
            "axis": "vertical",
            "width": 10.0,
        },
        {"id": "bay", "kind": "window", "x": -200.0, "y": 200.0, "axis": "vertical"},
        {
            "id": "slit",
            "kind": "window",
            "x": 3.2,
            "y": 4.0,
            "axis": "horizontal",
            "width": 0.4,
        },
    ]
    sent = [dict(opening) for opening in openings]
    sent[0].update(x=1)
    sent[1].update(width=10)

    updated = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": None,
            "floorplan": {"floors": [_floor(openings=sent), _floor(id="first")]},
        },
    )
    floors = updated["result"]["floorplan"]["floors"]
    saved = floors[0]["openings"]
    assert saved == openings
    assert isinstance(saved[0]["x"], float)
    assert isinstance(saved[1]["width"], float)
    assert "width" not in saved[0]
    assert "width" not in saved[2]
    assert "openings" not in floors[1]
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert read_back["result"]["floorplan"]["floors"][0]["openings"] == openings
    await hass.async_block_till_done()
    stored = hass_storage["clacamieu.dashboard"]["data"]["floorplan"]
    assert stored["floors"][0]["openings"] == openings

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    reloaded = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert reloaded["result"]["floorplan"]["floors"][0]["openings"] == openings


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_settings_stored_before_the_floorplan_load_without_one(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """A current-version store written before the floorplan existed still loads."""
    hass_storage["clacamieu.dashboard"] = {
        "version": 2,
        "minor_version": 1,
        "key": "clacamieu.dashboard",
        "data": {
            "home_cards": [{"id": "summary", "type": "summary"}],
            "rooms": None,
            "security": None,
            "vacuum": {"sections": ["rooms"]},
            "cycle_dismissals": {},
        },
    }
    await _setup_dashboard(hass)
    result = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert result["result"] == {
        "revision": 0,
        "home_cards": [{"id": "summary", "type": "summary"}],
        "rooms": None,
        "security": None,
        "vacuum": {"sections": ["rooms"]},
        "floorplan": None,
    }


def _floor(**changes: Any) -> dict[str, Any]:
    return {"id": "ground", "name": "Ground", "rooms": [], "markers": [], **changes}


def _room(**changes: Any) -> dict[str, Any]:
    room = {"id": "a", "label": "A", "x": 0, "y": 0, "width": 3, "height": 3}
    return {key: value for key, value in {**room, **changes}.items() if value != ...}


def _marker(**changes: Any) -> dict[str, Any]:
    return {"entity_id": "light.a", "x": 0, "y": 0, **changes}


def _item(**changes: Any) -> dict[str, Any]:
    item = {"id": "a", "kind": "sofa", "x": 0, "y": 0}
    return {key: value for key, value in {**item, **changes}.items() if value != ...}


def _opening(**changes: Any) -> dict[str, Any]:
    opening = {"id": "a", "kind": "door", "x": 0, "y": 0, "axis": "horizontal"}
    return {key: value for key, value in {**opening, **changes}.items() if value != ...}


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
@pytest.mark.parametrize(
    "floors",
    [
        "ground",
        [_floor(), _floor(name="Again")],
        [_floor(id="")],
        [_floor(id="a" * 101)],
        [_floor(name=" ")],
        [_floor(name="a" * 101)],
        [_floor(extra=True)],
        [{"id": "ground", "name": "Ground", "rooms": []}],
        [_floor(id=str(i)) for i in range(21)],
        [_floor(rooms=[_room(), _room(label="B")])],
        [_floor(rooms=[_room(label=...)])],
        [_floor(rooms=[_room(label=" ")])],
        [_floor(rooms=[_room(label=..., area_id="")])],
        [_floor(rooms=[_room(id="")])],
        [_floor(rooms=[_room(width=0.49)])],
        [_floor(rooms=[_room(height=50.1)])],
        [_floor(rooms=[_room(x=-200.1)])],
        [_floor(rooms=[_room(y=200.1)])],
        [_floor(rooms=[_room(width=True)])],
        [_floor(rooms=[_room(x="1")])],
        [_floor(rooms=[_room(y=None)])],
        [_floor(rooms=[_room(height=...)])],
        [_floor(rooms=[_room(id=str(i)) for i in range(201)])],
        [_floor(markers=[_marker(), _marker(x=1)])],
        [_floor(markers=[_marker(entity_id="bad")])],
        [_floor(markers=[_marker(x=200.1)])],
        [_floor(markers=[_marker(y=False)])],
        [_floor(markers=[{"entity_id": "light.a", "x": 0}])],
        [_floor(markers=[_marker(entity_id=f"light.l{i}") for i in range(501)])],
        [_floor(items=None)],
        [_floor(items=[_item(), _item(kind="rug", x=1)])],
        [_floor(items=[_item(id="")])],
        [_floor(items=[_item(id=...)])],
        [_floor(items=[_item(kind="piano")])],
        [_floor(items=[_item(kind="")])],
        [_floor(items=[_item(kind=...)])],
        [_floor(items=[_item(x=-200.1)])],
        [_floor(items=[_item(x=200.1)])],
        [_floor(items=[_item(y=-200.1)])],
        [_floor(items=[_item(y=200.1)])],
        [_floor(items=[_item(x="1")])],
        [_floor(items=[_item(y=...)])],
        [_floor(items=[_item(flip="yes")])],
        [_floor(items=[_item(flip=1)])],
        [_floor(items=[_item(rotation=45)])],
        [_floor(items=[_item(rotation=360)])],
        [_floor(items=[_item(rotation=-90)])],
        [_floor(items=[_item(rotation=True)])],
        [_floor(items=[_item(rotation=90.0)])],
        [_floor(items=[_item(rotation="90")])],
        [_floor(items=[_item(rotation=None)])],
        [_floor(items=[_item(width=0.19)])],
        [_floor(items=[_item(width=20.1)])],
        [_floor(items=[_item(width="1")])],
        [_floor(items=[_item(width=True)])],
        [_floor(items=[_item(depth=0.19)])],
        [_floor(items=[_item(depth=20.1)])],
        [_floor(items=[_item(depth=None)])],
        [_floor(items=[_item(id=str(i)) for i in range(501)])],
        [_floor(openings=None)],
        [_floor(openings=[_opening(), _opening(kind="window", x=1)])],
        [_floor(openings=[_opening(id="")])],
        [_floor(openings=[_opening(id=...)])],
        [_floor(openings=[_opening(kind="gate")])],
        [_floor(openings=[_opening(kind="")])],
        [_floor(openings=[_opening(kind=...)])],
        [_floor(openings=[_opening(axis="diagonal")])],
        [_floor(openings=[_opening(axis="")])],
        [_floor(openings=[_opening(axis=None)])],
        [_floor(openings=[_opening(axis=...)])],
        [_floor(openings=[_opening(x=...)])],
        [_floor(openings=[_opening(y=...)])],
        [_floor(openings=[_opening(x=-200.1)])],
        [_floor(openings=[_opening(y=200.1)])],
        [_floor(openings=[_opening(x="1")])],
        [_floor(openings=[_opening(y=True)])],
        [_floor(openings=[_opening(width=0.39)])],
        [_floor(openings=[_opening(width=10.1)])],
        [_floor(openings=[_opening(width="1")])],
        [_floor(openings=[_opening(width=True)])],
        [_floor(openings=[_opening(width=None)])],
        [_floor(openings=[_opening(extra=True)])],
        [_floor(openings=[_opening(id=str(i)) for i in range(201)])],
    ],
)
async def test_settings_reject_invalid_floorplans(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    floors: Any,
) -> None:
    """An invalid floorplan leaves the saved configuration unchanged."""
    await _setup_dashboard(hass)
    result = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": [],
            "rooms": None,
            "floorplan": {"floors": floors},
        },
    )
    assert result["success"] is False
    assert result["error"]["code"] == "invalid_format"
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert read_back["result"]["home_cards"] is None
    assert read_back["result"]["floorplan"] is None


@pytest.mark.parametrize("value", [float("nan"), float("inf"), float("-inf"), 10**400])
def test_floorplan_rejects_non_finite_numbers(value: float) -> None:
    """The WebSocket JSON parser drops these, so the schema is checked directly."""
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(markers=[_marker(x=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(rooms=[_room(width=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(items=[_item(y=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(items=[_item(width=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(items=[_item(depth=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(openings=[_opening(x=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(openings=[_opening(y=value)])]})
    with pytest.raises(vol.Invalid):
        FLOORPLAN_SCHEMA({"floors": [_floor(openings=[_opening(width=value)])]})


def test_floorplan_accepts_the_most_items_a_floor_can_hold() -> None:
    """A floor at the item limit, on every kind, is still valid."""
    items = [
        _item(id=str(i), kind=FLOORPLAN_ITEM_KINDS[i % len(FLOORPLAN_ITEM_KINDS)])
        for i in range(500)
    ]
    assert FLOORPLAN_SCHEMA({"floors": [_floor(items=items)]})


def test_floorplan_accepts_the_most_openings_a_floor_can_hold() -> None:
    """A floor at the opening limit, on every kind and wall axis, is still valid."""
    openings = [
        _opening(
            id=str(i),
            kind=FLOORPLAN_OPENING_KINDS[i % len(FLOORPLAN_OPENING_KINDS)],
            axis=FLOORPLAN_WALL_AXES[i // 2 % len(FLOORPLAN_WALL_AXES)],
        )
        for i in range(200)
    ]
    assert FLOORPLAN_SCHEMA({"floors": [_floor(openings=openings)]})


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_settings_reject_unknown_floorplan_areas(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    """A floorplan room can only point at an area Home Assistant knows."""
    kitchen = ar.async_get(hass).async_create("Kitchen")
    await _setup_dashboard(hass)
    rooms = [
        _room(id="a", area_id=kitchen.id),
        _room(id="b", area_id="attic"),
        _room(id="c", area_id="attic", label=...),
        _room(id="d", area_id="cellar"),
    ]
    result = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": [{"area_id": kitchen.id}],
            "floorplan": {"floors": [_floor(rooms=rooms)]},
        },
    )
    assert result["error"] == {
        "code": "invalid_format",
        "message": "Unknown areas: attic, cellar",
    }
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert read_back["result"]["rooms"] is None
    assert read_back["result"]["floorplan"] is None


@pytest.mark.parametrize(
    "settings",
    [
        {"home_cards": [{"id": "a", "type": "future"}]},
        {"home_cards": [{"id": "a", "type": "alarm"}]},
        {"home_cards": [{"id": "a", "type": "vacuum"}]},
        {"home_cards": [{"id": "a", "type": "entities", "entity_ids": []}]},
        {"home_cards": [{"id": "a", "type": "entities", "title": "Devices"}]},
        {"home_cards": [{"id": "", "type": "summary"}]},
        {"home_cards": [{"id": "a" * 101, "type": "power"}]},
        {
            "home_cards": [
                {"id": "a", "type": "entities", "title": "a" * 201, "entity_ids": []}
            ]
        },
        {"home_cards": [{"type": "summary"}]},
        {"home_cards": [{"id": "a", "type": "summary"}, {"id": "a", "type": "rooms"}]},
        {"home_cards": [{"id": "a", "type": "alarm", "entity_id": "vacuum.other"}]},
        {"home_cards": [{"id": "a", "type": "vacuum", "entity_id": "switch.other"}]},
        {"home_cards": [{"id": "a", "type": "vacuum", "entity_id": "malformed"}]},
        {"home_cards": [{"id": "a", "type": "rooms", "area_ids": [""]}]},
        {"home_cards": [{"id": "a", "type": "rooms", "area_ids": ["a", "a"]}]},
        {"home_cards": [{"id": "a", "type": "rooms", "area_ids": "a"}]},
        {
            "home_cards": [
                {
                    "id": "a",
                    "type": "entities",
                    "title": "Devices",
                    "entity_ids": ["bad"],
                }
            ]
        },
        {"home_cards": [{"id": str(i), "type": "summary"} for i in range(101)]},
        {
            "home_cards": [
                {
                    "id": "a",
                    "type": "entities",
                    "title": "Devices",
                    "entity_ids": ["sensor.a"] * 501,
                }
            ]
        },
        *[
            {"home_cards": [{"id": "a", "type": kind, "hidden": "false"}]}
            for kind in ("summary", "rooms", "power")
        ],
        {
            "home_cards": [
                {
                    "id": "a",
                    "type": "alarm",
                    "entity_id": "alarm_control_panel.test",
                    "hidden": 1,
                }
            ]
        },
        {
            "home_cards": [
                {
                    "id": "a",
                    "type": "vacuum",
                    "entity_id": "vacuum.test",
                    "hidden": None,
                }
            ]
        },
        {
            "home_cards": [
                {
                    "id": "a",
                    "type": "entities",
                    "title": "",
                    "entity_ids": [],
                    "hidden": [],
                }
            ]
        },
        {"rooms": [{"area_id": "kitchen", "hidden": "true"}]},
        {"home_cards": "automatic"},
        {"rooms": "automatic"},
        {"rooms": [{"area_id": "kitchen"}, {"area_id": "kitchen"}]},
        {"rooms": [{"area_id": "kitchen", "temperature_entity_id": "bad"}]},
        {"rooms": [{"area_id": "kitchen", "humidity_entity_id": 42}]},
        {"rooms": [{"area_id": "kitchen", "co2_entity_id": "bad"}]},
        {"rooms": [{"area_id": "kitchen", "size": "medium"}]},
        {"rooms": [{"area_id": "kitchen", "size": None}]},
        {"rooms": [{"area_id": str(i)} for i in range(501)]},
        {"rooms": [{}]},
        {"rooms": [{"area_id": "kitchen", "entities": "switch.oven"}]},
        {"rooms": [{"area_id": "kitchen", "entities": [{"entity_id": "bad"}]}]},
        {
            "rooms": [
                {
                    "area_id": "kitchen",
                    "entities": [{"entity_id": "switch.oven", "display": "chart"}],
                }
            ]
        },
        {
            "rooms": [
                {
                    "area_id": "kitchen",
                    "entities": [{"entity_id": "switch.oven", "display": "power"}] * 2,
                }
            ]
        },
        {
            "rooms": [
                {
                    "area_id": "kitchen",
                    "entities": [
                        {"entity_id": f"switch.plug_{i}", "display": "hidden"}
                        for i in range(501)
                    ],
                }
            ]
        },
        {"home_cards": [{"id": "a", "type": "summary", "extra": True}]},
        {
            "rooms": [
                {
                    "area_id": "kitchen",
                    "entities": [
                        {"entity_id": "switch.oven", "display": "power", "name": " "}
                    ],
                }
            ]
        },
        {"security": {"hidden_entity_ids": ["bad"]}},
        {"security": {"hidden_entity_ids": ["binary_sensor.door"] * 2}},
        {"expected_revision": False},
        {"expected_revision": True},
        {"home_cards": [{"type": "rooms", "id": "favorites", "area_ids": ["unknown"]}]},
        {"vacuum": {"sections": ["map"]}},
        {"vacuum": {"sections": ["rooms", "rooms"]}},
    ],
)
async def test_settings_reject_invalid_updates(
    recorder_mock: object,
    enable_custom_integrations: None,
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    settings: dict[str, Any],
) -> None:
    """Invalid updates leave the saved configuration unchanged."""
    del recorder_mock, enable_custom_integrations
    ar.async_get(hass).async_create("Kitchen")
    await _setup_dashboard(hass)
    result = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": None,
            **settings,
        },
    )
    assert result["success"] is False
    assert result["error"]["code"] == "invalid_format"
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert read_back["result"] == {
        "revision": 0,
        "home_cards": None,
        "rooms": None,
        "security": None,
        "vacuum": None,
        "floorplan": None,
    }


async def test_settings_reject_unknown_areas_and_non_admins(
    recorder_mock: object,
    enable_custom_integrations: None,
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    """Everyone reads settings; only admins can replace them with known areas."""
    del recorder_mock, enable_custom_integrations
    await _setup_dashboard(hass)
    unknown = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": [{"area_id": "attic"}],
        },
    )
    assert unknown["error"] == {
        "code": "invalid_format",
        "message": "Unknown areas: attic",
    }
    non_admin_update = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": [],
            "rooms": [],
        },
        hass_read_only_access_token,
    )
    assert non_admin_update["error"]["code"] == "unauthorized"
    non_admin_read = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/dashboard/config"},
        hass_read_only_access_token,
    )
    assert non_admin_read["result"] == {
        "revision": 0,
        "home_cards": None,
        "rooms": None,
        "security": None,
        "vacuum": None,
        "floorplan": None,
    }


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_any_user_dismisses_a_finished_cycle_for_every_device(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
    hass_read_only_access_token: str,
    area_registry: ar.AreaRegistry,
) -> None:
    """A dismissal keeps the latest cycle end and survives settings updates."""
    hass.states.async_set("switch.washer", "on")
    entry = await _setup_dashboard(hass)
    await _set_cycle_appliances(hass, hass_ws_client, area_registry, "switch.washer")
    empty = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert empty["result"] == {"dismissed": {}}

    dismissed = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/cycle/dismiss",
            "entity_id": "switch.washer",
            "ended_at": "2026-11-08T10:15:00.000Z",
        },
        hass_read_only_access_token,
    )
    expected = {"dismissed": {"switch.washer": "2026-11-08T10:15:00+00:00"}}
    assert dismissed["result"] == expected
    earlier = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/cycle/dismiss",
            "entity_id": "switch.washer",
            "ended_at": "2026-11-08T09:00:00+00:00",
        },
    )
    assert earlier["result"] == expected
    await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/dashboard/config/update", "home_cards": [], "rooms": None},
    )
    await hass.async_block_till_done()
    assert hass_storage["clacamieu.dashboard"]["data"] == {
        "revision": 2,
        "home_cards": [],
        "rooms": None,
        "security": None,
        "vacuum": None,
        "floorplan": None,
        "cycle_dismissals": expected["dismissed"],
    }

    assert await hass.config_entries.async_reload(entry.entry_id)
    reloaded = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert reloaded["result"] == expected


@pytest.mark.parametrize(
    ("message", "code"),
    [
        (
            {"entity_id": "switch.missing", "ended_at": "2026-11-08T10:15:00Z"},
            "not_found",
        ),
        ({"entity_id": "switch.washer", "ended_at": "yesterday"}, "invalid_format"),
        ({"entity_id": "bad", "ended_at": "2026-11-08T10:15:00Z"}, "invalid_format"),
        ({"entity_id": "switch.washer"}, "invalid_format"),
    ],
)
@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_cycle_dismissal_rejects_unknown_entities_and_bad_times(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    message: dict[str, Any],
    code: str,
    area_registry: ar.AreaRegistry,
) -> None:
    """Only existing entities and valid timestamps are stored."""
    hass.states.async_set("switch.washer", "on")
    await _setup_dashboard(hass)
    await _set_cycle_appliances(
        hass, hass_ws_client, area_registry, "switch.washer", "switch.missing"
    )
    result = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/dashboard/cycle/dismiss", **message},
    )
    assert result["error"]["code"] == code
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert read_back["result"] == {"dismissed": {}}


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_cycle_dismissal_rejects_a_cycle_that_ends_in_the_future(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
) -> None:
    """A phone's clock may run a few minutes ahead, and no further."""
    hass.states.async_set("switch.washer", "on")
    await _setup_dashboard(hass)
    await _set_cycle_appliances(hass, hass_ws_client, area_registry, "switch.washer")
    now = datetime(2026, 11, 8, 12, tzinfo=UTC)

    async def dismiss(ended: datetime) -> dict[str, Any]:
        with patch(
            "custom_components.clacamieu.dashboard.websocket.dt_util.utcnow",
            return_value=now,
        ):
            return await _ws(
                hass,
                hass_ws_client,
                {
                    "type": "clacamieu/dashboard/cycle/dismiss",
                    "entity_id": "switch.washer",
                    "ended_at": ended.isoformat(),
                },
            )

    late = await dismiss(now + timedelta(minutes=6))
    assert late["error"]["code"] == "invalid_format"
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert read_back["result"] == {"dismissed": {}}

    skewed = now + timedelta(minutes=4)
    accepted = await dismiss(skewed)
    assert accepted["result"] == {"dismissed": {"switch.washer": skewed.isoformat()}}


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_cycle_dismissal_keeps_to_the_configured_cycle_appliances(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    area_registry: ar.AreaRegistry,
) -> None:
    """Once rooms name cycle appliances, only those can be dismissed."""
    hass.states.async_set("switch.washer", "on")
    hass.states.async_set("switch.lamp", "on")
    area = area_registry.async_create("Laundry")
    await _setup_dashboard(hass)
    saved = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": None,
            "rooms": [
                {
                    "area_id": area.id,
                    "entities": [
                        {"entity_id": "switch.washer", "display": "cycle"},
                        {"entity_id": "switch.lamp", "display": "control"},
                    ],
                }
            ],
        },
    )
    assert saved["success"]

    async def dismiss(entity_id: str) -> dict[str, Any]:
        return await _ws(
            hass,
            hass_ws_client,
            {
                "type": "clacamieu/dashboard/cycle/dismiss",
                "entity_id": entity_id,
                "ended_at": "2026-11-08T10:15:00Z",
            },
        )

    assert (await dismiss("switch.lamp"))["error"]["code"] == "invalid_format"
    assert (await dismiss("switch.washer"))["result"] == {
        "dismissed": {"switch.washer": "2026-11-08T10:15:00+00:00"}
    }


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_cycle_dismissal_needs_a_configured_cycle_appliance(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    """Without any cycle appliance in the settings, nothing can be dismissed."""
    hass.states.async_set("switch.washer", "on")
    await _setup_dashboard(hass)
    rejected = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/cycle/dismiss",
            "entity_id": "switch.washer",
            "ended_at": "2026-11-08T10:15:00Z",
        },
    )
    assert rejected["error"]["code"] == "invalid_format"
    read_back = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert read_back["result"] == {"dismissed": {}}


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_cycles_keep_to_the_entities_a_user_can_read(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_user: MockUser,
    hass_read_only_access_token: str,
    area_registry: ar.AreaRegistry,
) -> None:
    """A restricted user neither sees nor dismisses another entity's cycle."""
    hass.states.async_set("switch.washer", "on")
    hass.states.async_set("switch.dryer", "on")
    await _setup_dashboard(hass)
    await _set_cycle_appliances(
        hass, hass_ws_client, area_registry, "switch.washer", "switch.dryer"
    )
    hass_read_only_user.mock_policy(
        {"entities": {"entity_ids": {"switch.dryer": {"read": True}}}}
    )

    async def dismiss(entity_id: str, token: str | None = None) -> dict[str, Any]:
        return await _ws(
            hass,
            hass_ws_client,
            {
                "type": "clacamieu/dashboard/cycle/dismiss",
                "entity_id": entity_id,
                "ended_at": "2026-11-08T10:15:00Z",
            },
            token,
        )

    ended = "2026-11-08T10:15:00+00:00"
    assert (await dismiss("switch.washer"))["result"] == {
        "dismissed": {"switch.washer": ended}
    }
    denied = await dismiss("switch.washer", hass_read_only_access_token)
    assert denied["error"]["code"] == "unauthorized"
    # An entity the user cannot read answers the same whether or not it exists.
    hidden = await dismiss("switch.missing", hass_read_only_access_token)
    assert hidden["error"]["code"] == "unauthorized"
    allowed = await dismiss("switch.dryer", hass_read_only_access_token)
    assert allowed["result"] == {"dismissed": {"switch.dryer": ended}}
    restricted = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/dashboard/cycles"},
        hass_read_only_access_token,
    )
    assert restricted["result"] == {"dismissed": {"switch.dryer": ended}}
    everything = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/cycles"})
    assert everything["result"] == {
        "dismissed": {"switch.washer": ended, "switch.dryer": ended}
    }


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_settings_keep_to_the_entities_a_user_can_read(
    hass: HomeAssistant,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_user: MockUser,
    hass_read_only_access_token: str,
    area_registry: ar.AreaRegistry,
) -> None:
    """A restricted user's settings name no entity that user cannot read."""
    kitchen = area_registry.async_get_or_create("Kitchen")
    bedroom = area_registry.async_get_or_create("Bedroom")
    await _setup_dashboard(hass)
    registry = er.async_get(hass)
    for name, area in (("open", kitchen), ("secret", kitchen), ("private", bedroom)):
        entry = registry.async_get_or_create(
            "light", "test", name, suggested_object_id=name
        )
        registry.async_update_entity(entry.entity_id, area_id=area.id)
    floorplan = _floorplan(kitchen.id)
    floorplan["floors"][0]["rooms"].append(
        {**floorplan["floors"][0]["rooms"][0], "id": "bedroom", "area_id": bedroom.id}
    )
    floorplan["floors"][0]["markers"] = [
        {"entity_id": "light.open", "x": 1, "y": 1},
        {"entity_id": "light.secret", "x": 2, "y": 2},
    ]
    saved = await _ws(
        hass,
        hass_ws_client,
        {
            "type": "clacamieu/dashboard/config/update",
            "home_cards": [
                {"id": "rooms", "type": "rooms", "area_ids": [kitchen.id, bedroom.id]},
                {"id": "summary", "type": "summary"},
                {"id": "alarm", "type": "alarm", "entity_id": "alarm_control_panel.a"},
                {"id": "robot", "type": "vacuum", "entity_id": "vacuum.open"},
                {
                    "id": "devices",
                    "type": "entities",
                    "title": "Devices",
                    "entity_ids": ["switch.secret", "switch.open"],
                },
            ],
            "rooms": [
                {
                    "area_id": kitchen.id,
                    "temperature_entity_id": "sensor.secret_temperature",
                    "humidity_entity_id": None,
                    "co2_entity_id": "sensor.open_co2",
                    "entities": [
                        {"entity_id": "switch.secret", "display": "cycle"},
                        {"entity_id": "switch.open", "display": "power"},
                    ],
                },
                {"area_id": bedroom.id, "hidden": True},
            ],
            "security": {
                "hidden_entity_ids": ["binary_sensor.secret", "binary_sensor.open"]
            },
            "floorplan": floorplan,
        },
    )
    assert saved["success"]
    hass_read_only_user.mock_policy(
        {
            "entities": {
                "entity_ids": {
                    entity_id: {"read": True}
                    for entity_id in (
                        "vacuum.open",
                        "switch.open",
                        "sensor.open_co2",
                        "binary_sensor.open",
                        "light.open",
                    )
                }
            }
        }
    )

    restricted = await _ws(
        hass,
        hass_ws_client,
        {"type": "clacamieu/dashboard/config"},
        hass_read_only_access_token,
    )

    result = restricted["result"]
    assert result["revision"] == saved["result"]["revision"]
    assert result["home_cards"] == [
        {"id": "rooms", "type": "rooms", "area_ids": [kitchen.id]},
        {"id": "summary", "type": "summary"},
        {"id": "robot", "type": "vacuum", "entity_id": "vacuum.open"},
        {
            "id": "devices",
            "type": "entities",
            "title": "Devices",
            "entity_ids": ["switch.open"],
        },
    ]
    assert result["rooms"] == [
        {
            "area_id": kitchen.id,
            "humidity_entity_id": None,
            "co2_entity_id": "sensor.open_co2",
            "entities": [{"entity_id": "switch.open", "display": "power"}],
        },
    ]
    assert result["security"] == {"hidden_entity_ids": ["binary_sensor.open"]}
    assert result["floorplan"]["floors"][0]["markers"] == [
        {"entity_id": "light.open", "x": 1.0, "y": 1.0}
    ]
    assert (
        result["floorplan"]["floors"][0]["rooms"] == floorplan["floors"][0]["rooms"][:2]
    )
    assert "secret" not in str(result)
    # An admin still reads everything, and the stored settings are untouched.
    everything = await _ws(hass, hass_ws_client, {"type": "clacamieu/dashboard/config"})
    assert everything["result"] == saved["result"]
    assert "light.secret" in str(everything["result"])


async def test_cycle_dismissals_drop_the_oldest_past_the_cap(
    hass: HomeAssistant,
) -> None:
    """The stored dismissals stay bounded, and the newest one is kept."""
    runtime = DashboardRuntime(hass)
    start = datetime(2026, 1, 1, tzinfo=UTC)
    runtime.cycle_dismissals = {
        f"switch.plug_{index}": (start + timedelta(minutes=index)).isoformat()
        for index in range(MAX_CYCLE_DISMISSALS)
    }
    await runtime.async_dismiss_cycle("switch.washer", start + timedelta(days=1))
    assert len(runtime.cycle_dismissals) == MAX_CYCLE_DISMISSALS
    assert "switch.plug_0" not in runtime.cycle_dismissals
    assert "switch.plug_1" in runtime.cycle_dismissals
    assert "switch.washer" in runtime.cycle_dismissals


async def test_failed_dashboard_save_can_retry(hass: HomeAssistant) -> None:
    """A dropped write leaves both snapshots available for retry."""
    runtime = DashboardRuntime(hass)
    changes = {"rooms": [], "expected_revision": 0}
    ended = datetime(2026, 1, 1, tzinfo=UTC)
    with patch.object(DashboardStore, "async_save", new_callable=AsyncMock):
        with pytest.raises(HomeAssistantError, match="not persisted"):
            await runtime.async_update(changes)
        with pytest.raises(HomeAssistantError, match="not persisted"):
            await runtime.async_dismiss_cycle("switch.washer", ended)
    assert runtime.revision == 0
    assert runtime.config.rooms is None
    assert runtime.cycle_dismissals == {}
    assert await runtime.async_update(changes)
    await runtime.async_dismiss_cycle("switch.washer", ended)
    assert runtime.revision == 1
    assert runtime.cycle_dismissals == {"switch.washer": ended.isoformat()}


@pytest.mark.parametrize(
    "saved", ["bad date", "2026-02-31T12:00:00", "2026-02-01T12:00:00"]
)
async def test_malformed_cycle_timestamp(hass: HomeAssistant, saved: str) -> None:
    """Replace a stored dismissal without a comparable timestamp."""
    runtime = DashboardRuntime(hass)
    runtime.cycle_dismissals["switch.washer"] = saved
    ended = datetime(2026, 1, 1, tzinfo=UTC)
    await runtime.async_dismiss_cycle("switch.washer", ended)
    assert runtime.cycle_dismissals["switch.washer"] == ended.isoformat()


@pytest.mark.usefixtures("recorder_mock", "enable_custom_integrations")
async def test_dashboard_revision_and_optional_sections(
    hass: HomeAssistant, hass_ws_client: WebSocketGenerator
) -> None:
    """Check revision conflicts, omitted settings, and explicit clears."""
    await _setup_dashboard(hass)
    msg = {
        "type": "clacamieu/dashboard/config/update",
        "home_cards": None,
        "rooms": None,
    }
    sections = {
        "security": {"hidden_entity_ids": []},
        "vacuum": {"sections": []},
        "floorplan": {"floors": []},
    }
    first = await _ws(hass, hass_ws_client, {**msg, **sections, "expected_revision": 0})
    assert first["result"]["revision"] == 1
    stale = await _ws(hass, hass_ws_client, {**msg, "expected_revision": 0})
    assert stale["error"]["code"] == "conflict"
    updated = await _ws(hass, hass_ws_client, {**msg, "expected_revision": 1})
    assert updated["result"] == {**first["result"], "revision": 2}
    cleared = await _ws(hass, hass_ws_client, {**msg, "floorplan": None})
    assert cleared["result"] == {**updated["result"], "floorplan": None, "revision": 3}
