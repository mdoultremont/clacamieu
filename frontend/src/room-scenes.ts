import { hassIndex } from "./hass-index";
import { numeric } from "./home-view";
import type { HassEntity, HassLike } from "./types";

export interface LightSceneTarget {
  on: boolean;
  brightness_pct?: number;
  color_temp_kelvin?: number;
  hs_color?: [number, number];
}

export interface RoomSceneItem {
  entity_id: string;
  scene_id: string | null;
  name: string;
  editable: boolean;
  platform: string | null;
  in_cycle: boolean;
  lights: Record<string, LightSceneTarget>;
}

export interface RoomScenesPayload {
  area_id: string;
  active_scene_id: string | null;
  scenes: RoomSceneItem[];
}

export interface LeafLightInfo {
  id: string;
  name: string;
  dimmable: boolean;
  colorTemp: boolean;
  color: boolean;
  minKelvin: number;
  maxKelvin: number;
  current: LightSceneTarget;
}

export interface ColorSwatch {
  id: string;
  hs: [number, number];
  preview: string;
}

export const curatedSwatches: readonly ColorSwatch[] = [
  { id: "amber", hs: [30, 72], preview: "#e8944a" },
  { id: "coral", hs: [12, 68], preview: "#e07258" },
  { id: "rose", hs: [338, 48], preview: "#d47c9b" },
  { id: "lavender", hs: [265, 42], preview: "#9d87d4" },
  { id: "sky", hs: [212, 54], preview: "#6d9bd6" },
  { id: "teal", hs: [176, 48], preview: "#58b0a8" },
  { id: "sage", hs: [128, 36], preview: "#7db384" },
  { id: "gold", hs: [46, 62], preview: "#e3bc56" },
];

export type ScenePresetKey = "ambient" | "dimmed" | "nightlight" | "bright";

export const scenePresets: Record<
  ScenePresetKey,
  {
    brightness_pct: number;
    color_temp_kelvin: number;
    onoff_on: boolean;
    in_cycle: boolean;
  }
> = {
  ambient: {
    brightness_pct: 75,
    color_temp_kelvin: 2700,
    onoff_on: true,
    in_cycle: true,
  },
  dimmed: {
    brightness_pct: 35,
    color_temp_kelvin: 2400,
    onoff_on: false,
    in_cycle: true,
  },
  nightlight: {
    brightness_pct: 8,
    color_temp_kelvin: 2200,
    onoff_on: false,
    in_cycle: true,
  },
  bright: {
    brightness_pct: 100,
    color_temp_kelvin: 4000,
    onoff_on: true,
    in_cycle: false,
  },
};

const colorModes = new Set(["hs", "rgb", "xy", "rgbw", "rgbww"]);
const dimmableModes = new Set(["brightness", "color_temp", ...colorModes]);

function readCurrentTarget(entity: HassEntity): LightSceneTarget {
  if (entity.state !== "on") return { on: false };
  const target: LightSceneTarget = { on: true };
  const brightness = numeric(entity.attributes.brightness);
  if (brightness !== null) {
    target.brightness_pct = Math.max(
      1,
      Math.min(100, Math.round((brightness / 255) * 100)),
    );
  }
  const kelvin = numeric(entity.attributes.color_temp_kelvin);
  const hs = entity.attributes.hs_color;
  if (
    entity.attributes.color_mode !== "color_temp" &&
    Array.isArray(hs) &&
    hs.length === 2 &&
    typeof hs[0] === "number" &&
    typeof hs[1] === "number"
  ) {
    target.hs_color = [Math.round(hs[0] * 10) / 10, Math.round(hs[1] * 10) / 10];
  } else if (kelvin !== null) {
    target.color_temp_kelvin = Math.round(kelvin);
  }
  return target;
}

export function areaLeafLights(
  hass: HassLike,
  areaId: string,
): LeafLightInfo[] {
  const entities = (hassIndex(hass).area.get(areaId) ?? []).filter((entity) => {
    if (!entity.entity_id.startsWith("light.")) return false;
    const entry = hass.entities[entity.entity_id];
    if (entry?.hidden || entry?.entity_category) return false;
    const members: unknown = entity.attributes.entity_id;
    return !Array.isArray(members) || members.length === 0;
  });
  return entities
    .map((entity): LeafLightInfo => {
      const rawModes: unknown = entity.attributes.supported_color_modes;
      const modes = new Set(
        Array.isArray(rawModes) ? rawModes.map(String) : [],
      );
      const minK = numeric(entity.attributes.min_color_temp_kelvin);
      const maxK = numeric(entity.attributes.max_color_temp_kelvin);
      const name =
        entity.attributes.friendly_name ??
        hass.entities[entity.entity_id]?.name ??
        entity.entity_id;
      return {
        id: entity.entity_id,
        name,
        dimmable:
          [...modes].some((m) => dimmableModes.has(m)) ||
          (modes.size === 0 && entity.attributes.brightness != null),
        colorTemp: modes.has("color_temp"),
        color: [...modes].some((m) => colorModes.has(m)),
        minKelvin: minK !== null ? Math.round(minK) : 2000,
        maxKelvin: maxK !== null ? Math.round(maxK) : 6500,
        current: readCurrentTarget(entity),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function buildPresetLights(
  lights: readonly LeafLightInfo[],
  presetKey: ScenePresetKey,
): Record<string, LightSceneTarget> {
  const preset = scenePresets[presetKey];
  const map: Record<string, LightSceneTarget> = {};
  for (const light of lights) {
    if (!light.dimmable && !preset.onoff_on) {
      map[light.id] = { on: false };
      continue;
    }
    const target: LightSceneTarget = { on: true };
    if (light.dimmable) target.brightness_pct = preset.brightness_pct;
    if (light.colorTemp) {
      target.color_temp_kelvin = Math.max(
        light.minKelvin,
        Math.min(light.maxKelvin, preset.color_temp_kelvin),
      );
    }
    map[light.id] = target;
  }
  return map;
}

export function captureCurrentLights(
  lights: readonly LeafLightInfo[],
): Record<string, LightSceneTarget> {
  const map: Record<string, LightSceneTarget> = {};
  for (const light of lights) {
    map[light.id] = { ...light.current };
  }
  return map;
}

export function parseRoomScenesPayload(
  raw: unknown,
  fallbackAreaId: string,
): RoomScenesPayload {
  if (!raw || typeof raw !== "object") {
    return { area_id: fallbackAreaId, active_scene_id: null, scenes: [] };
  }
  const obj = raw as Record<string, unknown>;
  const rawScenes = Array.isArray(obj.scenes) ? obj.scenes : [];
  const scenes: RoomSceneItem[] = [];
  for (const entry of rawScenes) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.entity_id !== "string" || typeof item.name !== "string")
      continue;
    const lights: Record<string, LightSceneTarget> = {};
    if (item.lights && typeof item.lights === "object") {
      for (const [eid, rawTarget] of Object.entries(
        item.lights as Record<string, unknown>,
      )) {
        if (!rawTarget || typeof rawTarget !== "object") continue;
        const t = rawTarget as Record<string, unknown>;
        const target: LightSceneTarget = { on: Boolean(t.on) };
        if (typeof t.brightness_pct === "number")
          target.brightness_pct = Math.round(t.brightness_pct);
        if (typeof t.color_temp_kelvin === "number")
          target.color_temp_kelvin = Math.round(t.color_temp_kelvin);
        if (
          Array.isArray(t.hs_color) &&
          t.hs_color.length === 2 &&
          typeof t.hs_color[0] === "number" &&
          typeof t.hs_color[1] === "number"
        ) {
          target.hs_color = [t.hs_color[0], t.hs_color[1]];
        }
        lights[eid] = target;
      }
    }
    scenes.push({
      entity_id: item.entity_id,
      scene_id: typeof item.scene_id === "string" ? item.scene_id : null,
      name: item.name,
      editable: Boolean(item.editable),
      platform: typeof item.platform === "string" ? item.platform : null,
      in_cycle: Boolean(item.in_cycle),
      lights,
    });
  }
  return {
    area_id: typeof obj.area_id === "string" ? obj.area_id : fallbackAreaId,
    active_scene_id:
      typeof obj.active_scene_id === "string" ? obj.active_scene_id : null,
    scenes,
  };
}

export function kelvinToPreviewColor(kelvin: number): string {
  if (kelvin <= 2300) return "#f09c4d";
  if (kelvin <= 2600) return "#f7ba6e";
  if (kelvin <= 3000) return "#ffd599";
  if (kelvin <= 3800) return "#ffebd0";
  return "#e2eeff";
}

export function hsToPreviewColor(hs: [number, number]): string {
  const match = curatedSwatches.find(
    (s) => Math.abs(s.hs[0] - hs[0]) < 8 && Math.abs(s.hs[1] - hs[1]) < 15,
  );
  if (match) return match.preview;
  return `hsl(${Math.round(hs[0])} ${Math.round(hs[1])}% 60%)`;
}

export function sceneDotColor(scene: RoomSceneItem): string {
  const targets = Object.values(scene.lights).filter((t) => t.on);
  const colored = targets.find((t) => t.hs_color);
  if (colored?.hs_color) return hsToPreviewColor(colored.hs_color);
  const withKelvin = targets.find((t) => t.color_temp_kelvin != null);
  if (withKelvin?.color_temp_kelvin != null)
    return kelvinToPreviewColor(withKelvin.color_temp_kelvin);
  if (targets.length > 0) return "#ffd599";
  return "var(--muted-foreground)";
}

export function sceneQuickSummary(
  scene: RoomSceneItem,
  labels: { onCount: (n: number) => string; offCount: (n: number) => string; cycle: string },
): string {
  const values = Object.values(scene.lights);
  const on = values.filter((t) => t.on);
  const off = values.length - on.length;
  const parts: string[] = [];
  if (on.length > 0 && off === 0) {
    const brightnesses = new Set(
      on.map((t) => t.brightness_pct).filter((v): v is number => v != null),
    );
    const kelvins = new Set(
      on.map((t) => t.color_temp_kelvin).filter((v): v is number => v != null),
    );
    if (brightnesses.size === 1) parts.push(`${[...brightnesses][0]} %`);
    if (kelvins.size === 1) parts.push(`${[...kelvins][0]} K`);
  }
  if (parts.length === 0 && values.length > 0) {
    if (on.length > 0) parts.push(labels.onCount(on.length));
    if (off > 0) parts.push(labels.offCount(off));
  }
  if (scene.in_cycle) parts.push(labels.cycle);
  return parts.join(" · ");
}
