import { hassIndex } from "./hass-index";
import { numeric } from "./home-view";
import type { RoomScenesPayload } from "./room-scenes";
import type {
  HassEntity,
  HassLike,
  LightingCommand,
  ServiceAction,
} from "./types";
import type { ServiceCatalog } from "./vacuum-view";

export interface RoomLighting {
  entityId: string;
  on: boolean;
  available: boolean;
  brightness: number | null;
  dimmable: boolean;
  toggle: ServiceAction;
  activeSceneId: string | null;
  scenes: { id: string; name: string; action: ServiceAction }[];
}


// A room lighting controller is a script that accepts a `command` field, like
// scripts created from a room lighting blueprint.
export function lightingControllers(services: ServiceCatalog): Set<string> {
  return new Set(
    Object.entries(services.script ?? {})
      .filter(([, service]) => {
        const fields = (service as { fields?: unknown } | null)?.fields;
        return !!fields && typeof fields === "object" && "command" in fields;
      })
      .map(([id]) => `script.${id}`),
  );
}

export function airLevel(co2: number | null): "good" | "fair" | "poor" | null {
  if (co2 === null) return null;
  return co2 < 800 ? "good" : co2 < 1200 ? "fair" : "poor";
}

export function buildRoomLighting(
  hass: HassLike,
  areaId: string,
  controllers: ReadonlySet<string>,
  roomScenes?: RoomScenesPayload | null,
): RoomLighting | null {
  const inArea = (hassIndex(hass).area.get(areaId) ?? []).filter(
    (entity) =>
      !hass.entities[entity.entity_id]?.hidden &&
      !hass.entities[entity.entity_id]?.entity_category,
  );
  const lights = inArea.filter((entity) =>
    entity.entity_id.startsWith("light."),
  );
  const main =
    lights.find((entity) => Array.isArray(entity.attributes.entity_id)) ??
    (lights.length === 1 ? lights[0] : undefined);
  if (!main) return null;
  const controller = inArea.find((entity) => controllers.has(entity.entity_id));
  const useClacamieu =
    !controller && !!roomScenes && roomScenes.scenes.some((s) => s.editable);
  const name = (entity: HassEntity) =>
    entity.attributes.friendly_name ??
    hass.entities[entity.entity_id]?.name ??
    entity.entity_id;
  const command = (
    variables: LightingCommand,
    label: string,
  ): ServiceAction | null =>
    controller
      ? {
          domain: "script",
          service: "turn_on",
          entityId: controller.entity_id,
          label,
          data: { variables },
        }
      : null;
  const areaScenes = inArea.filter((entity) =>
    entity.entity_id.startsWith("scene."),
  );
  const sceneOrder = new Map(
    (roomScenes?.scenes ?? []).map((scene, index) => [scene.entity_id, index]),
  );
  const orderedScenes = [...areaScenes].sort(
    (a, b) =>
      (sceneOrder.get(a.entity_id) ?? areaScenes.length) -
      (sceneOrder.get(b.entity_id) ?? areaScenes.length),
  );
  const brightness = numeric(main.attributes.brightness);
  return {
    entityId: main.entity_id,
    on: main.state === "on",
    available: !["unavailable", "unknown"].includes(main.state),
    brightness:
      main.state === "on" && brightness !== null
        ? Math.round((Math.min(255, Math.max(0, brightness)) / 255) * 100)
        : null,
    dimmable:
      Array.isArray(main.attributes.supported_color_modes) &&
      main.attributes.supported_color_modes.some(
        (mode: string) => mode !== "onoff",
      ),
    toggle:
      command({ command: "toggle" }, name(main)) ??
      (useClacamieu
        ? {
            domain: "clacamieu",
            service: "room_toggle",
            entityId: main.entity_id,
            label: name(main),
            data: { area_id: areaId },
          }
        : {
            domain: "light",
            service: "toggle",
            entityId: main.entity_id,
            label: name(main),
          }),
    activeSceneId: main.state === "on" ? (roomScenes?.active_scene_id ?? null) : null,
    scenes: orderedScenes.map((scene) => ({
      id: scene.entity_id,
      name: name(scene),
      action:
        command(
          { command: "set_scene", scene: scene.entity_id },
          name(scene),
        ) ??
        (useClacamieu
          ? {
              domain: "clacamieu",
              service: "room_set_scene",
              entityId: scene.entity_id,
              label: name(scene),
              data: { area_id: areaId, entity_id: scene.entity_id },
            }
          : {
              domain: "scene",
              service: "turn_on",
              entityId: scene.entity_id,
              label: name(scene),
            }),
    })),
  };
}
