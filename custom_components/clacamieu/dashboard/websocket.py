"""WebSocket commands that read and change the Maison dashboard settings."""

from __future__ import annotations

import math
from datetime import timedelta
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.clacamieu.const import DOMAIN

from .models import (
    CONF_FLOORPLAN,
    CONF_HOME_CARDS,
    CONF_ROOMS,
    CONF_SECURITY,
    CONF_VACUUM,
)
from .runtime import DashboardRuntime

if TYPE_CHECKING:
    from collections.abc import Callable

    from homeassistant.components.websocket_api import ActiveConnection

COMMAND_GET_CONFIG = f"{DOMAIN}/dashboard/config"
COMMAND_UPDATE_CONFIG = f"{DOMAIN}/dashboard/config/update"
COMMAND_GET_CYCLES = f"{DOMAIN}/dashboard/cycles"
COMMAND_DISMISS_CYCLE = f"{DOMAIN}/dashboard/cycle/dismiss"


# How far ahead of this server a phone's clock may run when it ends a cycle.
CYCLE_CLOCK_SKEW = timedelta(minutes=5)
MAX_CARDS = 100
MAX_ROOMS = 500
MAX_ENTITIES = 500
ENTITY_DISPLAYS = ("control", "power", "cycle", "hidden")
VACUUM_SECTIONS = ("shortcuts", "rooms", "maintenance", "station", "statistics")
MAX_NAME_LENGTH = 100
MAX_FLOORS = 20
MAX_FLOOR_ROOMS = 200
MAX_FLOOR_MARKERS = 500
MAX_FLOOR_ITEMS = 500
MAX_FLOOR_OPENINGS = 200
MAX_ID_LENGTH = 100
MAX_COORDINATE = 200.0
MIN_ROOM_SIDE = 0.5
MAX_ROOM_SIDE = 50.0
MIN_ITEM_SIDE = 0.2
MAX_ITEM_SIDE = 20.0
MIN_OPENING_WIDTH = 0.4
MAX_OPENING_WIDTH = 10.0
ITEM_ROTATIONS = (0, 90, 180, 270)


def _unique(key: str) -> Callable[[list[dict[str, Any]]], list[dict[str, Any]]]:
    def validate(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        values = [item[key] for item in items]
        if len(set(values)) != len(values):
            raise vol.Invalid(f"Duplicate {key}")
        return items

    return validate


def _domain_entity(domain: str) -> Callable[[str], str]:
    def validate(value: str) -> str:
        entity_id = cv.entity_id(value)
        if entity_id.split(".", 1)[0] != domain:
            raise vol.Invalid(f"Expected {domain} entity")
        return entity_id

    return validate


def _real(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise vol.Invalid("Expected a number")
    if isinstance(value, float) and not math.isfinite(value):
        raise vol.Invalid("Expected a finite number")
    return value


def _metres(minimum: float, maximum: float) -> vol.All:
    # Range runs before Coerce so an integer too large for a float is rejected
    # instead of raising OverflowError.
    return vol.All(_real, vol.Range(min=minimum, max=maximum), vol.Coerce(float))


def _integer(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise vol.Invalid("Expected an integer")
    return value


def _rotation(value: object) -> int:
    # 90.0 and True equal 90 and 1, so membership alone would let them through.
    if isinstance(value, bool) or not isinstance(value, int):
        raise vol.Invalid("Expected an integer rotation")
    if value not in ITEM_ROTATIONS:
        raise vol.Invalid(f"Expected a rotation in {ITEM_ROTATIONS}")
    return value


def _area_or_label(room: dict[str, Any]) -> dict[str, Any]:
    if "area_id" not in room and "label" not in room:
        raise vol.Invalid("Room needs an area_id or a label")
    return room


CARD_SCHEMA = vol.Any(
    *[
        vol.Schema(
            {
                vol.Required("id"): vol.All(str, vol.Length(min=1, max=100)),
                vol.Required("type"): card_type,
                vol.Optional("hidden"): bool,
            }
        )
        for card_type in ("summary", "power")
    ],
    vol.Schema(
        {
            vol.Required("id"): vol.All(str, vol.Length(min=1, max=100)),
            vol.Required("type"): "rooms",
            vol.Optional("hidden"): bool,
            vol.Optional("area_ids"): vol.All(
                [vol.All(str, vol.Length(min=1))],
                vol.Length(max=MAX_ROOMS),
                vol.Unique(),
            ),
        }
    ),
    *[
        vol.Schema(
            {
                vol.Required("id"): vol.All(str, vol.Length(min=1, max=100)),
                vol.Required("type"): card_type,
                vol.Optional("hidden"): bool,
                vol.Required("entity_id"): _domain_entity(domain),
            }
        )
        for card_type, domain in (
            ("alarm", "alarm_control_panel"),
            ("vacuum", "vacuum"),
        )
    ],
    vol.Schema(
        {
            vol.Required("id"): vol.All(str, vol.Length(min=1, max=100)),
            vol.Required("type"): "entities",
            vol.Optional("hidden"): bool,
            vol.Required("title"): vol.All(str, vol.Length(max=200)),
            vol.Required("entity_ids"): vol.All(
                [cv.entity_id], vol.Length(max=MAX_ENTITIES)
            ),
        }
    ),
)
ROOM_ENTITY_SCHEMA = vol.Schema(
    {
        vol.Required("entity_id"): cv.entity_id,
        vol.Required("display"): vol.In(ENTITY_DISPLAYS),
        vol.Optional("name"): vol.All(
            str, vol.Strip, vol.Length(min=1, max=MAX_NAME_LENGTH)
        ),
    }
)
SECURITY_SCHEMA = vol.Schema(
    {
        vol.Required("hidden_entity_ids"): vol.All(
            [cv.entity_id], vol.Length(max=MAX_ENTITIES), vol.Unique()
        ),
    }
)
VACUUM_SCHEMA = vol.Schema(
    {
        vol.Required("sections"): vol.All(
            [vol.In(VACUUM_SECTIONS)],
            vol.Length(max=len(VACUUM_SECTIONS)),
            vol.Unique(),
        ),
    }
)
ROOM_SCHEMA = vol.Schema(
    {
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Optional("hidden"): bool,
        vol.Optional("size"): vol.In(("large", "small")),
        vol.Optional("entities"): vol.All(
            [ROOM_ENTITY_SCHEMA],
            vol.Length(max=MAX_ENTITIES),
            _unique("entity_id"),
        ),
        **{
            vol.Optional(key): vol.Any(None, cv.entity_id)
            for key in ("temperature_entity_id", "humidity_entity_id", "co2_entity_id")
        },
    }
)
_ID = vol.All(str, vol.Length(min=1, max=MAX_ID_LENGTH))
_NAME = vol.All(str, vol.Strip, vol.Length(min=1, max=MAX_NAME_LENGTH))
_POSITION = _metres(-MAX_COORDINATE, MAX_COORDINATE)
_SIDE = _metres(MIN_ROOM_SIDE, MAX_ROOM_SIDE)
_ITEM_SIDE = _metres(MIN_ITEM_SIDE, MAX_ITEM_SIDE)
FLOORPLAN_ROOM_SCHEMA = vol.All(
    vol.Schema(
        {
            vol.Required("id"): _ID,
            vol.Optional("area_id"): _ID,
            vol.Optional("label"): _NAME,
            vol.Required("x"): _POSITION,
            vol.Required("y"): _POSITION,
            vol.Required("width"): _SIDE,
            vol.Required("height"): _SIDE,
        }
    ),
    _area_or_label,
)
FLOORPLAN_MARKER_SCHEMA = vol.Schema(
    {
        vol.Required("entity_id"): cv.entity_id,
        vol.Required("x"): _POSITION,
        vol.Required("y"): _POSITION,
    }
)
FLOORPLAN_ITEM_KINDS = (
    "sofa",
    "l_sofa",
    "coffee_table",
    "dining_table",
    "bed",
    "desk",
    "kitchen_island",
    "monstera",
    "pilea",
    "rug",
)
FLOORPLAN_ITEM_SCHEMA = vol.Schema(
    {
        vol.Required("id"): _ID,
        vol.Required("kind"): vol.In(FLOORPLAN_ITEM_KINDS),
        vol.Required("x"): _POSITION,
        vol.Required("y"): _POSITION,
        vol.Optional("flip"): bool,
        vol.Optional("width"): _ITEM_SIDE,
        vol.Optional("depth"): _ITEM_SIDE,
        vol.Optional("rotation"): _rotation,
    }
)
FLOORPLAN_OPENING_KINDS = ("door", "window")
FLOORPLAN_WALL_AXES = ("horizontal", "vertical")
FLOORPLAN_OPENING_SCHEMA = vol.Schema(
    {
        vol.Required("id"): _ID,
        vol.Required("kind"): vol.In(FLOORPLAN_OPENING_KINDS),
        vol.Required("x"): _POSITION,
        vol.Required("y"): _POSITION,
        vol.Required("axis"): vol.In(FLOORPLAN_WALL_AXES),
        vol.Optional("width"): _metres(MIN_OPENING_WIDTH, MAX_OPENING_WIDTH),
    }
)
FLOOR_SCHEMA = vol.Schema(
    {
        vol.Required("id"): _ID,
        vol.Required("name"): _NAME,
        vol.Required("rooms"): vol.All(
            [FLOORPLAN_ROOM_SCHEMA], vol.Length(max=MAX_FLOOR_ROOMS), _unique("id")
        ),
        vol.Required("markers"): vol.All(
            [FLOORPLAN_MARKER_SCHEMA],
            vol.Length(max=MAX_FLOOR_MARKERS),
            _unique("entity_id"),
        ),
        vol.Optional("items"): vol.All(
            [FLOORPLAN_ITEM_SCHEMA], vol.Length(max=MAX_FLOOR_ITEMS), _unique("id")
        ),
        vol.Optional("openings"): vol.All(
            [FLOORPLAN_OPENING_SCHEMA],
            vol.Length(max=MAX_FLOOR_OPENINGS),
            _unique("id"),
        ),
    }
)
FLOORPLAN_SCHEMA = vol.Schema(
    {
        vol.Required("floors"): vol.All(
            [FLOOR_SCHEMA], vol.Length(max=MAX_FLOORS), _unique("id")
        ),
    }
)


@callback
def async_register_commands(hass: HomeAssistant) -> None:
    """Register the dashboard commands. Registering again replaces them."""
    websocket_api.async_register_command(hass, ws_get_config)
    websocket_api.async_register_command(hass, ws_update_config)
    websocket_api.async_register_command(hass, ws_get_cycles)
    websocket_api.async_register_command(hass, ws_dismiss_cycle)


@websocket_api.websocket_command({vol.Required("type"): COMMAND_GET_CONFIG})
@callback
def ws_get_config(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the dashboard settings."""
    if (runtime := _runtime(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Dashboard not set up"
        )
        return
    config = runtime.config.as_dict()
    if not connection.user.is_admin:
        permissions = connection.user.permissions
        config = _readable_config(
            hass,
            config,
            lambda entity_id: permissions.check_entity(entity_id, POLICY_READ),
        )
    connection.send_result(msg["id"], config)


ROOM_SENSOR_KEYS = ("temperature_entity_id", "humidity_entity_id", "co2_entity_id")


def _filter_room_areas(
    hass: HomeAssistant, config: dict[str, Any], can_read: Callable[[str], bool]
) -> None:
    """Hide assigned areas with no readable entity, including device assignments."""
    devices = dr.async_get(hass)
    assigned: set[str] = set()
    readable: set[str] = set()
    for entry in er.async_get(hass).entities.values():
        area = entry.area_id
        if (
            not area
            and entry.device_id
            and (device := devices.async_get(entry.device_id))
        ):
            area = device.area_id
        if area and area not in readable:
            assigned.add(area)
            if can_read(entry.entity_id):
                readable.add(area)
    blocked = assigned - readable
    if config.get(CONF_ROOMS) is not None:
        config[CONF_ROOMS] = [
            room for room in config[CONF_ROOMS] if room["area_id"] not in blocked
        ]
    for card in config.get(CONF_HOME_CARDS) or []:
        if "area_ids" in card:
            card["area_ids"] = [
                area for area in card["area_ids"] if area not in blocked
            ]
    for floor in (config.get(CONF_FLOORPLAN) or {}).get("floors", []):
        floor["rooms"] = [
            room for room in floor["rooms"] if room.get("area_id") not in blocked
        ]


def _readable_config(
    hass: HomeAssistant, config: dict[str, Any], can_read: Callable[[str], bool]
) -> dict[str, Any]:
    """Drop every entity a restricted user cannot read from a settings copy.

    The settings name entities Home Assistant otherwise hides from that user.
    A card of one hidden entity goes with it, and a hidden sensor override
    leaves its room on automatic detection.
    """
    _filter_room_areas(hass, config, can_read)
    if (cards := config.get(CONF_HOME_CARDS)) is not None:
        config[CONF_HOME_CARDS] = [
            (
                {**card, "entity_ids": list(filter(can_read, card["entity_ids"]))}
                if "entity_ids" in card
                else card
            )
            for card in cards
            if "entity_id" not in card or can_read(card["entity_id"])
        ]
    for room in config.get(CONF_ROOMS) or []:
        if "entities" in room:
            room["entities"] = [
                entity for entity in room["entities"] if can_read(entity["entity_id"])
            ]
        for key in ROOM_SENSOR_KEYS:
            if room.get(key) is not None and not can_read(room[key]):
                del room[key]
    if (security := config.get(CONF_SECURITY)) is not None:
        security["hidden_entity_ids"] = list(
            filter(can_read, security["hidden_entity_ids"])
        )
    for floor in (config.get(CONF_FLOORPLAN) or {}).get("floors", []):
        floor["markers"] = [
            marker for marker in floor["markers"] if can_read(marker["entity_id"])
        ]
    return config


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_UPDATE_CONFIG,
        vol.Optional("expected_revision"): vol.All(_integer, vol.Range(min=0)),
        vol.Required(CONF_HOME_CARDS): vol.Any(
            None, vol.All([CARD_SCHEMA], vol.Length(max=MAX_CARDS), _unique("id"))
        ),
        vol.Required(CONF_ROOMS): vol.Any(
            None, vol.All([ROOM_SCHEMA], vol.Length(max=MAX_ROOMS), _unique("area_id"))
        ),
        vol.Optional(CONF_SECURITY): vol.Any(None, SECURITY_SCHEMA),
        vol.Optional(CONF_VACUUM): vol.Any(None, VACUUM_SCHEMA),
        vol.Optional(CONF_FLOORPLAN): vol.Any(None, FLOORPLAN_SCHEMA),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_update_config(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace the dashboard settings."""
    if (runtime := _runtime(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Dashboard not set up"
        )
        return
    areas = ar.async_get(hass)
    area_ids = [room["area_id"] for room in msg[CONF_ROOMS] or []] + [
        room["area_id"]
        for floor in (msg.get(CONF_FLOORPLAN) or {}).get("floors", [])
        for room in floor["rooms"]
        if "area_id" in room
    ]
    area_ids.extend(
        area_id
        for card in msg[CONF_HOME_CARDS] or []
        if card["type"] == "rooms"
        for area_id in card.get("area_ids") or []
    )
    if unknown := [
        area_id
        for area_id in dict.fromkeys(area_ids)
        if areas.async_get_area(area_id) is None
    ]:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            f"Unknown areas: {', '.join(unknown)}",
        )
        return
    if (snapshot := await runtime.async_update(msg)) is None:
        connection.send_error(
            msg["id"], "conflict", "Dashboard settings changed. Reload and retry."
        )
        return
    connection.send_result(msg["id"], snapshot)


@websocket_api.websocket_command({vol.Required("type"): COMMAND_GET_CYCLES})
@callback
def ws_get_cycles(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return the end of each cycle appliance's dismissed cycle."""
    if (runtime := _runtime(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Dashboard not set up"
        )
        return
    permissions = connection.user.permissions
    connection.send_result(
        msg["id"],
        {
            "dismissed": {
                entity_id: ended
                for entity_id, ended in runtime.cycle_dismissals.items()
                if permissions.check_entity(entity_id, POLICY_READ)
            }
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_DISMISS_CYCLE,
        vol.Required("entity_id"): cv.entity_id,
        vol.Required("ended_at"): cv.datetime,
    }
)
@websocket_api.async_response
async def ws_dismiss_cycle(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Hide a finished cycle on every device until the appliance runs again."""
    if (runtime := _runtime(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Dashboard not set up"
        )
        return
    permissions = connection.user.permissions
    if not permissions.check_entity(msg["entity_id"], POLICY_READ):
        connection.send_error(
            msg["id"],
            websocket_api.ERR_UNAUTHORIZED,
            f"No access to {msg['entity_id']}",
        )
        return
    if hass.states.get(msg["entity_id"]) is None:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_NOT_FOUND,
            f"Unknown entity: {msg['entity_id']}",
        )
        return
    if msg["entity_id"] not in runtime.cycle_entity_ids:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            f"Not a cycle appliance: {msg['entity_id']}",
        )
        return
    if dt_util.as_utc(msg["ended_at"]) > dt_util.utcnow() + CYCLE_CLOCK_SKEW:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            "A cycle cannot end in the future",
        )
        return
    dismissed = await runtime.async_dismiss_cycle(msg["entity_id"], msg["ended_at"])
    connection.send_result(
        msg["id"],
        {
            "dismissed": {
                entity_id: ended
                for entity_id, ended in dismissed.items()
                if permissions.check_entity(entity_id, POLICY_READ)
            }
        },
    )


def _runtime(hass: HomeAssistant) -> DashboardRuntime | None:
    return next(
        (
            entry.runtime_data
            for entry in hass.config_entries.async_loaded_entries(DOMAIN)
            if isinstance(entry.runtime_data, DashboardRuntime)
        ),
        None,
    )
