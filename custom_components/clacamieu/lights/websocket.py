"""WebSocket commands for managing native room scenes from Maison."""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv

from custom_components.clacamieu.const import DOMAIN

from .room_scenes import RoomSceneManager

if TYPE_CHECKING:
    from homeassistant.components.websocket_api import ActiveConnection

DATA_ROOM_SCENES = f"{DOMAIN}_room_scenes"

COMMAND_LIST_SCENES = f"{DOMAIN}/scenes/list"
COMMAND_SAVE_SCENE = f"{DOMAIN}/scenes/save"
COMMAND_DELETE_SCENE = f"{DOMAIN}/scenes/delete"
COMMAND_REORDER_SCENES = f"{DOMAIN}/scenes/reorder"
COMMAND_SEED_DEFAULTS = f"{DOMAIN}/scenes/seed_defaults"
COMMAND_PREVIEW_SCENE = f"{DOMAIN}/scenes/preview"
COMMAND_RESTORE_PREVIEW = f"{DOMAIN}/scenes/restore"

MAX_SCENES_PER_ROOM = 100
MAX_LIGHTS_PER_SCENE = 200
MAX_SCENE_NAME_LENGTH = 100
HS_COMPONENTS = 2
MAX_HUE = 360
MAX_SATURATION = 100


def _real(value: object) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise vol.Invalid("Expected a number")
    if isinstance(value, float) and not math.isfinite(value):
        raise vol.Invalid("Expected a finite number")
    return float(value)


def _hs_color(value: object) -> list[float]:
    if not isinstance(value, (list, tuple)) or len(value) != HS_COMPONENTS:
        raise vol.Invalid("Expected [hue, saturation]")
    hue = _real(value[0])
    sat = _real(value[1])
    if not (0 <= hue <= MAX_HUE and 0 <= sat <= MAX_SATURATION):
        raise vol.Invalid("HS color out of range")
    return [hue, sat]


LIGHT_TARGET_SCHEMA = vol.Schema(
    {
        vol.Required("on"): bool,
        vol.Optional("brightness_pct"): vol.All(_real, vol.Range(min=1, max=100)),
        vol.Optional("color_temp_kelvin"): vol.All(
            _real, vol.Range(min=1000, max=12000)
        ),
        vol.Optional("hs_color"): _hs_color,
    }
)

LIGHTS_MAP_SCHEMA = vol.All(
    vol.Schema({cv.entity_id: LIGHT_TARGET_SCHEMA}),
    vol.Length(max=MAX_LIGHTS_PER_SCENE),
)


def _manager(hass: HomeAssistant) -> RoomSceneManager | None:
    manager = hass.data.get(DATA_ROOM_SCENES)
    return manager if isinstance(manager, RoomSceneManager) else None


def _validate_area(hass: HomeAssistant, area_id: str) -> bool:
    return ar.async_get(hass).async_get_area(area_id) is not None


@callback
def async_register_scene_commands(hass: HomeAssistant) -> None:
    """Register the room scene WebSocket commands."""
    websocket_api.async_register_command(hass, ws_list_scenes)
    websocket_api.async_register_command(hass, ws_save_scene)
    websocket_api.async_register_command(hass, ws_delete_scene)
    websocket_api.async_register_command(hass, ws_reorder_scenes)
    websocket_api.async_register_command(hass, ws_seed_defaults)
    websocket_api.async_register_command(hass, ws_preview_scene)
    websocket_api.async_register_command(hass, ws_restore_preview)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_LIST_SCENES,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
    }
)
@websocket_api.async_response
async def ws_list_scenes(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return ordered native and external scenes for one room."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    if not _validate_area(hass, msg["area_id"]):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {msg['area_id']}"
        )
        return
    can_read = None
    if not connection.user.is_admin:
        permissions = connection.user.permissions
        can_read = lambda eid: permissions.check_entity(eid, POLICY_READ)  # noqa: E731
    result = await manager.async_list_area_scenes(msg["area_id"], can_read=can_read)
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_SAVE_SCENE,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Required("name"): vol.All(
            str, vol.Strip, vol.Length(min=1, max=MAX_SCENE_NAME_LENGTH)
        ),
        vol.Required("lights"): LIGHTS_MAP_SCHEMA,
        vol.Optional("in_cycle", default=True): bool,
        vol.Optional("scene_id"): vol.Any(
            None, vol.All(str, vol.Length(min=1, max=100))
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save_scene(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Create or update a native scene in scenes.yaml."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    if not _validate_area(hass, msg["area_id"]):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {msg['area_id']}"
        )
        return
    try:
        result = await manager.async_save_scene(
            area_id=msg["area_id"],
            name=msg["name"],
            lights=msg["lights"],
            in_cycle=msg["in_cycle"],
            scene_id=msg.get("scene_id"),
            connection_id=id(connection),
        )
    except HomeAssistantError as err:
        connection.send_error(msg["id"], websocket_api.ERR_UNKNOWN_ERROR, str(err))
        return
    _pop_preview_subscription(connection, msg["area_id"])
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_DELETE_SCENE,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Required("scene_id"): vol.All(str, vol.Length(min=1, max=100)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_scene(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Delete a native scene from scenes.yaml and room metadata."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    if not _validate_area(hass, msg["area_id"]):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {msg['area_id']}"
        )
        return
    try:
        result = await manager.async_delete_scene(
            area_id=msg["area_id"],
            scene_id=msg["scene_id"],
            connection_id=id(connection),
        )
    except HomeAssistantError as err:
        connection.send_error(msg["id"], websocket_api.ERR_UNKNOWN_ERROR, str(err))
        return
    _pop_preview_subscription(connection, msg["area_id"])
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_REORDER_SCENES,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Required("order"): vol.All(
            [cv.entity_id], vol.Length(max=MAX_SCENES_PER_ROOM)
        ),
        vol.Required("cycle"): vol.All(
            [cv.entity_id], vol.Length(max=MAX_SCENES_PER_ROOM)
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_reorder_scenes(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Save scene display order and cycle membership for a room."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    if not _validate_area(hass, msg["area_id"]):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {msg['area_id']}"
        )
        return
    result = await manager.async_reorder_scenes(
        area_id=msg["area_id"], order=msg["order"], cycle=msg["cycle"]
    )
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_SEED_DEFAULTS,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Optional("language", default="en"): vol.All(str, vol.Length(min=2, max=20)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_seed_defaults(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Create the three default starter scenes for a room."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    if not _validate_area(hass, msg["area_id"]):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {msg['area_id']}"
        )
        return
    try:
        result = await manager.async_seed_defaults(
            area_id=msg["area_id"], language=msg["language"]
        )
    except HomeAssistantError as err:
        connection.send_error(msg["id"], websocket_api.ERR_UNKNOWN_ERROR, str(err))
        return
    connection.send_result(msg["id"], result)


# Tracks the integer WebSocket message ID used in connection.subscriptions per
# (connection_id, area_id) so preview cleanup uses standard int subscription keys.
_PREVIEW_SUB_IDS: dict[tuple[int, str], int] = {}


def _pop_preview_subscription(connection: ActiveConnection, area_id: str) -> None:
    sub_id = _PREVIEW_SUB_IDS.pop((id(connection), area_id), None)
    if sub_id is not None:
        connection.subscriptions.pop(sub_id, None)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_PREVIEW_SCENE,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
        vol.Required("lights"): LIGHTS_MAP_SCHEMA,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_preview_scene(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Apply draft light targets live, saving a snapshot for Cancel/disconnect."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    area_id = msg["area_id"]
    if not _validate_area(hass, area_id):
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, f"Unknown area: {area_id}"
        )
        return
    conn_id = id(connection)
    key = (conn_id, area_id)
    if key not in _PREVIEW_SUB_IDS:
        msg_id = int(msg["id"])
        _PREVIEW_SUB_IDS[key] = msg_id

        def _cleanup() -> None:
            _PREVIEW_SUB_IDS.pop(key, None)
            hass.async_create_task(
                manager.async_restore_preview(connection_id=conn_id, area_id=area_id)
            )

        connection.subscriptions[msg_id] = _cleanup
    await manager.async_preview(
        connection_id=conn_id, area_id=area_id, lights=msg["lights"]
    )
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_RESTORE_PREVIEW,
        vol.Required("area_id"): vol.All(str, vol.Length(min=1)),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_restore_preview(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Restore a room's pre-edit light snapshot."""
    if (manager := _manager(hass)) is None:
        connection.send_error(
            msg["id"], websocket_api.ERR_NOT_FOUND, "Room scenes not set up"
        )
        return
    area_id = msg["area_id"]
    _pop_preview_subscription(connection, area_id)
    await manager.async_restore_preview(connection_id=id(connection), area_id=area_id)
    connection.send_result(msg["id"], {"ok": True})
