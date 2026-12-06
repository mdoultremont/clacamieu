"""Maison dashboard panel served by Clacamieu."""

from __future__ import annotations

from typing import TYPE_CHECKING

from custom_components.clacamieu.lights.room_scenes import (
    RoomSceneManager,
    async_register_room_scene_services,
    async_unregister_room_scene_services,
)
from custom_components.clacamieu.lights.websocket import (
    DATA_ROOM_SCENES,
    async_register_scene_commands,
)

from .panel import async_register_panel, async_unregister_panel
from .runtime import DashboardRuntime
from .websocket import async_register_commands

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry
    from homeassistant.core import HomeAssistant


async def async_setup_dashboard_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Load the dashboard settings and add the Maison panel to the sidebar."""
    runtime = DashboardRuntime(hass)
    await runtime.async_load()
    entry.runtime_data = runtime
    scene_manager = RoomSceneManager(hass)
    await scene_manager.async_load()
    hass.data[DATA_ROOM_SCENES] = scene_manager
    async_register_commands(hass)
    async_register_scene_commands(hass)
    async_register_room_scene_services(hass, scene_manager)
    await async_register_panel(hass)
    return True


def async_unload_dashboard_entry(hass: HomeAssistant) -> None:
    """Remove the Maison panel from the sidebar."""
    hass.data.pop(DATA_ROOM_SCENES, None)
    async_unregister_room_scene_services(hass)
    async_unregister_panel(hass)
