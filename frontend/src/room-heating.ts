import { numeric } from "./home-view";
import { locale, messages } from "./i18n";
import { entityArea } from "./room-sensors";
import type { HassEntity, HassLike, ServiceAction } from "./types";

export type HeaterModeKey = "normal" | "away" | "off";

export interface HeaterModeOption {
  key: HeaterModeKey;
  active: boolean;
  disabled?: boolean;
  action: ServiceAction;
}

export interface RoomHeater {
  id: string;
  name: string;
  available: boolean;
  hvacMode: string;
  hvacAction: string | null;
  /** True when the valve is actively calling for heat. */
  heating: boolean;
  /** True when the valve is turned off. */
  off: boolean;
  /** True when the valve is in its away/eco preset while not off. */
  away: boolean;
  presetMode: string | null;
  targetTemperature: number | null;
  targetDisplay: string | null;
  currentTemperature: number | null;
  currentDisplay: string | null;
  minTemp: number;
  maxTemp: number;
  step: number;
  modes: HeaterModeOption[];
  stepDown: ServiceAction | null;
  stepUp: ServiceAction | null;
}

const DEFAULT_MIN_TEMP = 5;
const DEFAULT_MAX_TEMP = 35;
const DEFAULT_STEP = 0.5;

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function roundHeaterTemp(value: number, step: number): number {
  const decimals = step < 1 ? 1 : 0;
  return Number((Math.round(value / step) * step).toFixed(decimals));
}

export function formatHeaterTemp(
  value: number | null,
  language: string,
): string | null {
  if (value === null) return null;
  return new Intl.NumberFormat(locale(language), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(value);
}

export function buildSetTemperatureAction(
  heater: Pick<RoomHeater, "id" | "name">,
  temperature: number,
  direction: "up" | "down",
  language: string,
): ServiceAction {
  const t = messages(language);
  return {
    domain: "climate",
    service: "set_temperature",
    entityId: heater.id,
    label:
      direction === "up"
        ? t.heatingRaise(heater.name)
        : t.heatingLower(heater.name),
    data: { temperature },
  };
}

function activeHvacMode(hvacModes: string[]): string {
  if (hvacModes.includes("heat")) return "heat";
  if (hvacModes.includes("auto")) return "auto";
  return hvacModes.find((mode) => mode !== "off") ?? "heat";
}

function resolveAwayPreset(presetModes: string[]): string | null {
  if (presetModes.includes("away")) return "away";
  if (presetModes.includes("eco")) return "eco";
  return null;
}

function resolveNormalPreset(
  presetModes: string[],
  awayPreset: string | null,
): string | null {
  for (const preferred of ["none", "home", "comfort", "schedule"]) {
    if (presetModes.includes(preferred)) return preferred;
  }
  return presetModes.find((mode) => mode !== awayPreset) ?? null;
}

function buildModes(
  entity: HassEntity,
  name: string,
  awayPreset: string | null,
  isAway: boolean,
  language: string,
): HeaterModeOption[] {
  const t = messages(language);
  const hvacModes = stringList(entity.attributes.hvac_modes);
  const presetModes = stringList(entity.attributes.preset_modes);
  const off = entity.state === "off";
  const normalPreset = resolveNormalPreset(presetModes, awayPreset);
  const onMode = activeHvacMode(hvacModes);
  const options: HeaterModeOption[] = [];

  if (hvacModes.some((mode) => mode !== "off") || hvacModes.length === 0) {
    const action: ServiceAction =
      !off && isAway && normalPreset
        ? {
            domain: "climate",
            service: "set_preset_mode",
            entityId: entity.entity_id,
            label: `${name}: ${t.heatingModeNormal}`,
            data: { preset_mode: normalPreset },
          }
        : {
            domain: "climate",
            service: "set_hvac_mode",
            entityId: entity.entity_id,
            label: `${name}: ${t.heatingModeNormal}`,
            data: { hvac_mode: onMode },
          };
    options.push({
      key: "normal",
      active: !off && !isAway,
      action,
    });
  }

  if (awayPreset) {
    options.push({
      key: "away",
      active: isAway,
      disabled: off,
      action: {
        domain: "climate",
        service: "set_preset_mode",
        entityId: entity.entity_id,
        label: `${name}: ${t.heatingModeAway}`,
        data: { preset_mode: awayPreset },
      },
    });
  }

  if (hvacModes.includes("off")) {
    options.push({
      key: "off",
      active: off,
      action: {
        domain: "climate",
        service: "set_hvac_mode",
        entityId: entity.entity_id,
        label: `${name}: ${t.heatingModeOff}`,
        data: { hvac_mode: "off" },
      },
    });
  }

  return options.length >= 2 ? options : [];
}

export function buildRoomHeaters(
  hass: HassLike,
  areaId: string,
): RoomHeater[] {
  const entities = Object.values(hass.states)
    .filter((entity) => {
      if (!entity.entity_id.startsWith("climate.")) return false;
      const entry = hass.entities[entity.entity_id];
      return (
        !entry?.hidden &&
        !entry?.entity_category &&
        entityArea(hass, entity.entity_id) === areaId
      );
    })
    .sort((a, b) => a.entity_id.localeCompare(b.entity_id));

  return entities.map((entity) => {
    const name =
      entity.attributes.friendly_name ??
      hass.entities[entity.entity_id]?.name ??
      entity.entity_id;
    const available = !["unavailable", "unknown"].includes(entity.state);
    const hvacMode = entity.state;
    const off = hvacMode === "off";
    const hvacAction =
      typeof entity.attributes.hvac_action === "string"
        ? entity.attributes.hvac_action
        : null;
    const heating = available && !off && hvacAction === "heating";
    const presetModes = stringList(entity.attributes.preset_modes);
    const presetMode =
      typeof entity.attributes.preset_mode === "string"
        ? entity.attributes.preset_mode
        : null;
    const awayPreset = resolveAwayPreset(presetModes);
    const away =
      available &&
      !off &&
      (awayPreset !== null
        ? presetMode === awayPreset
        : presetMode === "away" || presetMode === "eco");
    const targetTemperature = numeric(entity.attributes.temperature);
    const currentTemperature = numeric(entity.attributes.current_temperature);
    const minTemp = numeric(entity.attributes.min_temp) ?? DEFAULT_MIN_TEMP;
    const maxTemp = numeric(entity.attributes.max_temp) ?? DEFAULT_MAX_TEMP;
    const rawStep = numeric(entity.attributes.target_temp_step);
    const step = rawStep !== null && rawStep > 0 ? rawStep : DEFAULT_STEP;

    const canStep = available && !off && targetTemperature !== null;
    const lowerTarget = canStep
      ? Math.max(minTemp, roundHeaterTemp(targetTemperature - step, step))
      : null;
    const higherTarget = canStep
      ? Math.min(maxTemp, roundHeaterTemp(targetTemperature + step, step))
      : null;

    return {
      id: entity.entity_id,
      name,
      available,
      hvacMode,
      hvacAction,
      heating,
      off,
      away,
      presetMode,
      targetTemperature,
      targetDisplay: formatHeaterTemp(targetTemperature, hass.language),
      currentTemperature,
      currentDisplay: formatHeaterTemp(currentTemperature, hass.language),
      minTemp,
      maxTemp,
      step,
      modes: available
        ? buildModes(entity, name, awayPreset, away, hass.language)
        : [],
      stepDown:
        lowerTarget !== null && lowerTarget < targetTemperature!
          ? buildSetTemperatureAction(
              { id: entity.entity_id, name },
              lowerTarget,
              "down",
              hass.language,
            )
          : null,
      stepUp:
        higherTarget !== null && higherTarget > targetTemperature!
          ? buildSetTemperatureAction(
              { id: entity.entity_id, name },
              higherTarget,
              "up",
              hass.language,
            )
          : null,
    };
  });
}
