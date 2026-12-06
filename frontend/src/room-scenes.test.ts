import { describe, expect, it } from "vitest";
import { buildRoomLighting } from "./room-lighting";
import {
  areaLeafLights,
  buildPresetLights,
  captureCurrentLights,
  parseRoomScenesPayload,
  sceneQuickSummary,
} from "./room-scenes";
import type { HassEntity, HassLike } from "./types";

function makeEntity(
  entity_id: string,
  state: string,
  attributes: Record<string, unknown> = {},
): HassEntity {
  return {
    entity_id,
    state,
    attributes,
    last_changed: "",
    last_updated: "",
    context: { id: "", parent_id: null, user_id: null },
  };
}

function makeHass(): HassLike {
  return {
    areas: {
      living: { area_id: "living", name: "Salon", icon: null },
    },
    devices: {},
    entities: {
      "light.living_group": { entity_id: "light.living_group", area_id: "living" },
      "light.living_ceiling": { entity_id: "light.living_ceiling", area_id: "living" },
      "light.living_lamp": { entity_id: "light.living_lamp", area_id: "living" },
      "light.living_relay": { entity_id: "light.living_relay", area_id: "living" },
      "scene.living_ambient": { entity_id: "scene.living_ambient", area_id: "living" },
      "scene.living_dimmed": { entity_id: "scene.living_dimmed", area_id: "living" },
    },
    states: {
      "light.living_group": makeEntity("light.living_group", "on", {
        friendly_name: "Salon",
        entity_id: ["light.living_ceiling", "light.living_lamp"],
        supported_color_modes: ["color_temp"],
        brightness: 191,
      }),
      "light.living_ceiling": makeEntity("light.living_ceiling", "on", {
        friendly_name: "Plafonnier",
        supported_color_modes: ["color_temp"],
        min_color_temp_kelvin: 2200,
        max_color_temp_kelvin: 4000,
        brightness: 191,
        color_mode: "color_temp",
        color_temp_kelvin: 2700,
      }),
      "light.living_lamp": makeEntity("light.living_lamp", "on", {
        friendly_name: "Lampadaire",
        supported_color_modes: ["hs", "color_temp"],
        min_color_temp_kelvin: 2000,
        max_color_temp_kelvin: 6500,
        brightness: 77,
        color_mode: "hs",
        hs_color: [30, 72],
      }),
      "light.living_relay": makeEntity("light.living_relay", "off", {
        friendly_name: "Spot",
        supported_color_modes: ["onoff"],
      }),
      "scene.living_ambient": makeEntity("scene.living_ambient", "unknown", {
        friendly_name: "Ambiance",
      }),
      "scene.living_dimmed": makeEntity("scene.living_dimmed", "unknown", {
        friendly_name: "Tamisée",
      }),
    },
    panels: {},
    user: { id: "u1", name: "Admin", is_admin: true },
    language: "fr",
    callService: async () => undefined,
    callWS: async () => ({}) as never,
  };
}

describe("room-scenes helpers", () => {
  it("lists leaf lights excluding light groups and reads capabilities", () => {
    const hass = makeHass();
    const leaves = areaLeafLights(hass, "living");
    expect(leaves.map((l) => l.id)).toEqual([
      "light.living_lamp",
      "light.living_ceiling",
      "light.living_relay",
    ]);
    const ceiling = leaves.find((l) => l.id === "light.living_ceiling")!;
    expect(ceiling.dimmable).toBe(true);
    expect(ceiling.colorTemp).toBe(true);
    expect(ceiling.color).toBe(false);
    expect(ceiling.minKelvin).toBe(2200);
    expect(ceiling.maxKelvin).toBe(4000);

    const relay = leaves.find((l) => l.id === "light.living_relay")!;
    expect(relay.dimmable).toBe(false);
    expect(relay.current).toEqual({ on: false });
  });

  it("builds tasteful presets that turn off on/off relays in dimmed & nightlight", () => {
    const leaves = areaLeafLights(makeHass(), "living");
    const ambient = buildPresetLights(leaves, "ambient");
    expect(ambient["light.living_relay"]).toEqual({ on: true });
    expect(ambient["light.living_ceiling"]).toEqual({
      on: true,
      brightness_pct: 75,
      color_temp_kelvin: 2700,
    });

    const nightlight = buildPresetLights(leaves, "nightlight");
    expect(nightlight["light.living_relay"]).toEqual({ on: false });
    expect(nightlight["light.living_ceiling"]).toEqual({
      on: true,
      brightness_pct: 8,
      color_temp_kelvin: 2200,
    });
  });

  it("captures live states including HS color and off lights", () => {
    const leaves = areaLeafLights(makeHass(), "living");
    const captured = captureCurrentLights(leaves);
    expect(captured["light.living_ceiling"]).toEqual({
      on: true,
      brightness_pct: 75,
      color_temp_kelvin: 2700,
    });
    expect(captured["light.living_lamp"]).toEqual({
      on: true,
      brightness_pct: 30,
      hs_color: [30, 72],
    });
    expect(captured["light.living_relay"]).toEqual({ on: false });
  });

  it("parses WebSocket payload and formats compact summaries", () => {
    const payload = parseRoomScenesPayload(
      {
        area_id: "living",
        active_scene_id: "scene.living_ambient",
        scenes: [
          {
            entity_id: "scene.living_ambient",
            scene_id: "abc",
            name: "Ambiance",
            editable: true,
            platform: "homeassistant",
            in_cycle: true,
            lights: {
              "light.living_ceiling": {
                on: true,
                brightness_pct: 75,
                color_temp_kelvin: 2700,
              },
            },
          },
        ],
      },
      "living",
    );
    expect(payload.active_scene_id).toBe("scene.living_ambient");
    expect(
      sceneQuickSummary(payload.scenes[0], {
        onCount: (n) => `${n} on`,
        offCount: (n) => `${n} off`,
        cycle: "Cycle",
      }),
    ).toBe("75 % · 2700 K · Cycle");
  });

  it("wires clacamieu.room_toggle and activeSceneId when editable scenes exist without a room script", () => {
    const hass = makeHass();
    const roomScenes = parseRoomScenesPayload(
      {
        area_id: "living",
        active_scene_id: "scene.living_dimmed",
        scenes: [
          {
            entity_id: "scene.living_dimmed",
            scene_id: "s2",
            name: "Tamisée",
            editable: true,
            in_cycle: true,
            lights: {},
          },
          {
            entity_id: "scene.living_ambient",
            scene_id: "s1",
            name: "Ambiance",
            editable: true,
            in_cycle: true,
            lights: {},
          },
        ],
      },
      "living",
    );
    const lighting = buildRoomLighting(hass, "living", new Set(), roomScenes)!;
    expect(lighting.toggle.domain).toBe("clacamieu");
    expect(lighting.toggle.service).toBe("room_toggle");
    expect(lighting.activeSceneId).toBe("scene.living_dimmed");
    expect(lighting.scenes.map((s) => s.id)).toEqual([
      "scene.living_dimmed",
      "scene.living_ambient",
    ]);
    expect(lighting.scenes[0].action.domain).toBe("clacamieu");
    expect(lighting.scenes[0].action.service).toBe("room_set_scene");
  });
});
