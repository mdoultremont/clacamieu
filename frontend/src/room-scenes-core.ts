import type { ServiceAction } from "./types";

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

/** Strip a leading "<roomName> · " prefix when displaying a chip inside its room. */
export function chipLabel(sceneName: string, roomName?: string): string {
  if (!roomName) return sceneName;
  const prefix = `${roomName} · `;
  return sceneName.startsWith(prefix) && sceneName.length > prefix.length
    ? sceneName.slice(prefix.length)
    : sceneName;
}

export function buildRoomSceneChips(params: {
  areaId: string;
  roomName?: string;
  areaScenes: readonly { id: string; name: string }[];
  roomScenes?: RoomScenesPayload | null;
  scriptAction?: (sceneId: string, label: string) => ServiceAction | null;
}): { id: string; name: string; action: ServiceAction }[] {
  const { areaId, roomName, areaScenes, roomScenes, scriptAction } = params;
  const savedOrder = new Map(
    (roomScenes?.scenes ?? []).map((scene, index) => [scene.entity_id, index]),
  );
  const useClacamieu =
    !scriptAction && !!roomScenes?.scenes.some((scene) => scene.editable);
  return [...areaScenes]
    .sort(
      (a, b) =>
        (savedOrder.get(a.id) ?? areaScenes.length) -
        (savedOrder.get(b.id) ?? areaScenes.length),
    )
    .map((scene) => {
      const label = chipLabel(scene.name, roomName);
      return {
        id: scene.id,
        name: label,
        action:
          scriptAction?.(scene.id, label) ??
          (useClacamieu
            ? {
                domain: "clacamieu",
                service: "room_set_scene",
                entityId: scene.id,
                label,
                data: { area_id: areaId, entity_id: scene.id },
              }
            : {
                domain: "scene",
                service: "turn_on",
                entityId: scene.id,
                label,
              }),
      };
    });
}
