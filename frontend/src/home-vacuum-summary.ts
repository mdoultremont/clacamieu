import type { DashboardConfig, HassLike } from "./types";
import {
  vacuumContext,
  vacuumReadings,
  orderedRooms,
  consumables,
  station,
} from "./vacuum-summary-data";

export function homeVacuumSummary(hass: HassLike, config: DashboardConfig) {
  const context = vacuumContext(hass, config);
  if (!context) return null;
  const { vacuum, siblings, t, number } = context;
  const { currentRoom, progress, lastCleaned } = vacuumReadings(
    context,
    hass.language,
    orderedRooms(vacuum.attributes),
  );
  const active = ["cleaning", "returning", "paused"].includes(vacuum.state);
  return {
    currentRoom,
    lastCleaned,
    progress:
      active && progress !== null && progress >= 0 && progress <= 100
        ? progress
        : null,
    station: station(vacuum.attributes, t),
    maintenance: {
      items: consumables(siblings)
        .filter((part) => part.flagged)
        .map(({ item, percent, flagged }) => ({
          name: t.vacuumParts[item],
          value: `${number.format(percent)} %`,
          flagged,
        })),
    },
  };
}
