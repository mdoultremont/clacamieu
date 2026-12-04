import { hassIndex } from "./hass-index";
import { numeric, resolveDashboardConfig } from "./home-view";
import { messages, numberFormat } from "./i18n";
import { isOutdoorArea, resolveRoomSensors } from "./room-sensors";
import type { DashboardConfig, HassLike } from "./types";

export type ComfortFilter = "all" | "co2" | "humidity" | "dewPoint";
export interface ComfortRoom {
  id: string;
  name: string;
  temperature: number | null;
  temperatureUnit: string;
  humidity: number | null;
  co2: number | null;
  dewPoint: number | null;
  dewPointUnit: string;
  perception: string | null;
  problems: string[];
}
export interface ComfortView {
  temperature: string | null;
  humidity: string | null;
  rooms: ComfortRoom[];
}

export function formatClimate(
  value: number | null,
  language: string,
  unit: string,
  compact = false,
): string | null {
  if (value === null) return null;
  const temperature = unit === "°C" || unit === "°F";
  return `${numberFormat(language, temperature ? 1 : 0).format(value)}${temperature ? "" : " "}${temperature && compact ? "°" : unit}`;
}

export function buildComfortView(
  hass: HassLike,
  config: DashboardConfig,
): ComfortView {
  const t = messages(hass.language);
  const index = hassIndex(hass);
  const measured = resolveDashboardConfig(hass, config).rooms.flatMap(
    (room): ComfortRoom[] => {
      const area = hass.areas[room.area_id];
      if (!area || isOutdoorArea(area, hass.floors)) return [];
      const resolved = resolveRoomSensors(hass, room);
      const [temperature, humidity, co2] = resolved.map(({ entity }) =>
        numeric(entity?.state),
      );
      const sensors = (index.area.get(room.area_id) ?? []).filter(
        (entity) =>
          entity.entity_id.startsWith("sensor.") &&
          !hass.entities[entity.entity_id]?.hidden &&
          !hass.entities[entity.entity_id]?.entity_category,
      );
      const dewPoint = sensors.find((entity) =>
        /_dew_?point$/.test(entity.entity_id),
      );
      if (!dewPoint && resolved.every(({ entity }) => !entity)) return [];
      return [
        {
          id: room.area_id,
          name: area.name,
          temperature,
          humidity,
          co2,
          temperatureUnit:
            resolved[0].entity?.attributes.unit_of_measurement ?? "°C",
          dewPoint: numeric(dewPoint?.state),
          dewPointUnit: dewPoint?.attributes.unit_of_measurement ?? "°C",
          perception: roomPerception(hass, room.area_id, humidity),
          problems: [
            ...(humidity !== null && humidity >= 70 ? [t.highHumidity] : []),
            ...(co2 !== null && co2 >= 1200 ? [t.highCo2] : []),
          ],
        },
      ];
    },
  );
  // Rooms can report in different units; the page compares them in one.
  const temperatureUnit =
    hass.config?.unit_system?.temperature ??
    measured.find((room) => room.temperature !== null)?.temperatureUnit ??
    "°C";
  const rooms = measured.map((room) => ({
    ...room,
    temperature: convertTemperature(
      room.temperature,
      room.temperatureUnit,
      temperatureUnit,
    ),
    temperatureUnit,
    dewPoint: convertTemperature(
      room.dewPoint,
      room.dewPointUnit,
      temperatureUnit,
    ),
    dewPointUnit: temperatureUnit,
  }));
  const average = (key: "temperature" | "humidity") => {
    const values = rooms.flatMap((room) =>
      room[key] === null ? [] : [room[key]],
    );
    return values.length
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null;
  };
  return {
    temperature: formatClimate(
      average("temperature"),
      hass.language,
      temperatureUnit,
      true,
    ),
    humidity: formatClimate(average("humidity"), hass.language, "%"),
    rooms,
  };
}

/** A temperature in another unit; other units pass through unchanged. */
export function convertTemperature(
  value: number | null,
  from: string,
  to: string,
): number | null {
  if (value === null || from === to) return value;
  if (from === "°F" && to === "°C") return ((value - 32) * 5) / 9;
  if (from === "°C" && to === "°F") return (value * 9) / 5 + 32;
  return value;
}

export function sortComfortRooms(
  rooms: ComfortRoom[],
  filter: ComfortFilter,
): ComfortRoom[] {
  const score = (room: ComfortRoom) => {
    if (filter === "all")
      return Math.max((room.humidity ?? 0) / 70, (room.co2 ?? 0) / 1200);
    return room[filter] ?? -Infinity;
  };
  return [...rooms].sort((a, b) => score(b) - score(a));
}

/** The room's comfort in words, from a perception sensor or its humidity. */
export function roomPerception(
  hass: HassLike,
  areaId: string,
  humidity: number | null,
): string | null {
  const t = messages(hass.language);
  const perception = hassIndex(hass)
    .area.get(areaId)
    ?.find(
      (entity) =>
        entity.entity_id.startsWith("sensor.") &&
        /_(?:thermal_|dew_?point_)?perception$/.test(entity.entity_id) &&
        !hass.entities[entity.entity_id]?.hidden &&
        !hass.entities[entity.entity_id]?.entity_category &&
        !["unknown", "unavailable"].includes(entity.state),
    );
  const humidityLabel =
    humidity === null
      ? null
      : humidity < 40
        ? t.comfortPerception.dry
        : humidity <= 60
          ? t.comfortPerception.comfortable
          : humidity < 70
            ? t.comfortPerception.humid
            : t.comfortPerception.veryHumid;
  if (!perception) return humidityLabel;
  return (
    hass.formatEntityState?.(perception) ??
    t.comfortPerception[perception.state as keyof typeof t.comfortPerception] ??
    humidityLabel
  );
}
