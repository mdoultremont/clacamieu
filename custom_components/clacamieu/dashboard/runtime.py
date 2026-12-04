"""Persistent settings of the Maison dashboard."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from custom_components.clacamieu.const import DOMAIN

from .models import DashboardConfig

if TYPE_CHECKING:
    from datetime import datetime

    from homeassistant.core import HomeAssistant

STORAGE_KEY = f"{DOMAIN}.dashboard"
STORAGE_VERSION = 2
CONF_CYCLE_DISMISSALS = "cycle_dismissals"
MAX_CYCLE_DISMISSALS = 500


class DashboardStore(Store[dict[str, Any]]):
    """Migrate the original ordered room selection."""

    async def _async_migrate_func(
        self, old_major_version: int, old_minor_version: int, old_data: dict[str, Any]
    ) -> dict[str, Any]:
        del old_minor_version
        if old_major_version != 1:
            raise NotImplementedError
        return {
            "home_cards": None,
            "rooms": [
                {"area_id": area_id} for area_id in old_data.get("room_area_ids", [])
            ]
            or None,
        }


class DashboardRuntime:
    """Own the dashboard settings of the single dashboard config entry."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Bind the settings store."""
        self._store: Store[dict[str, Any]] = DashboardStore(
            hass, STORAGE_VERSION, STORAGE_KEY
        )
        self._lock = asyncio.Lock()
        self.config = DashboardConfig()
        self.cycle_dismissals: dict[str, str] = {}

    async def async_load(self) -> None:
        """Read saved settings, keeping the defaults when none exist."""
        if (data := await self._store.async_load()) is not None:
            self.config = DashboardConfig.from_dict(data)
            self.cycle_dismissals = dict(data.get(CONF_CYCLE_DISMISSALS, {}))

    @property
    def revision(self) -> int:
        """Return the revision of the last persisted configuration."""
        return self.config.revision

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any] | None:
        """Merge settings against the latest snapshot under the write lock."""
        async with self._lock:
            if changes.get("expected_revision", self.revision) != self.revision:
                return None
            config = DashboardConfig.from_dict(
                {**self.config.as_dict(), **changes, "revision": self.revision + 1}
            )
            await self._async_save(config, self.cycle_dismissals)
            self.config = config
            return config.as_dict()

    @property
    def cycle_entity_ids(self) -> frozenset[str]:
        """Return the entities an admin set to the cycle display in a room."""
        return frozenset(
            entity["entity_id"]
            for room in self.config.rooms or []
            for entity in room.get("entities") or []
            if entity.get("display") == "cycle"
        )

    async def async_dismiss_cycle(
        self, entity_id: str, ended_at: datetime
    ) -> dict[str, str]:
        """Hide a cycle appliance's finished cycle until a later one ends."""
        ended = dt_util.as_utc(ended_at)
        async with self._lock:
            saved = self.cycle_dismissals.get(entity_id)
            try:
                parsed = (
                    dt_util.parse_datetime(saved) if isinstance(saved, str) else None
                )
            except ValueError:
                parsed = None
            if parsed is not None and parsed.tzinfo is not None and parsed >= ended:
                return dict(self.cycle_dismissals)
            dismissals = {**self.cycle_dismissals, entity_id: ended.isoformat()}
            if len(dismissals) > MAX_CYCLE_DISMISSALS:
                # ISO timestamps in UTC sort by time; malformed ones go first.
                oldest = sorted(
                    (key for key in dismissals if key != entity_id),
                    key=lambda key: str(dismissals[key]),
                )
                for key in oldest[: len(dismissals) - MAX_CYCLE_DISMISSALS]:
                    del dismissals[key]
            await self._async_save(self.config, dismissals)
            self.cycle_dismissals = dismissals
            return dict(dismissals)

    async def _async_save(
        self, config: DashboardConfig, dismissals: dict[str, str]
    ) -> None:
        snapshot = {**config.as_dict(), CONF_CYCLE_DISMISSALS: dismissals}
        await self._store.async_save(snapshot)
        # Store logs some write failures without raising them.
        if await self._store.async_load() != snapshot:
            raise HomeAssistantError("Dashboard settings were not persisted")
