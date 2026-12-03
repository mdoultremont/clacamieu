import { describe, expect, it } from "vitest";
import { parseDashboardConfig } from "./dashboard-config";
import {
  buildFloorplanView,
  clampCoordinate,
  clampDimension,
  defaultFloorplan,
  floorBounds,
  frameRect,
  freeId,
  kelvinToRgb,
  markerKind,
  nextRoomPosition,
  normalizeFloorplan,
  placeableEntities,
  pruneMissingFloorplanAreas,
  roomAt,
  snapMeters,
  thermalTint,
  warmLight,
} from "./floorplan-view";
import type {
  DashboardConfig,
  FloorplanFloor,
  FloorplanRoom,
  HassEntity,
  HassLike,
} from "./types";

const room = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Partial<FloorplanRoom> = { label: id },
): FloorplanRoom => ({ id, x, y, width, height, ...extra });
const floor = (
  rooms: FloorplanRoom[] = [],
  markers: FloorplanFloor["markers"] = [],
): FloorplanFloor => ({ id: "ground", name: "Ground", rooms, markers });

function fixture(language = "en"): HassLike {
  const states: HassLike["states"] = {};
  const entities: HassLike["entities"] = {};
  const add = (
    id: string,
    state: string,
    attributes: HassEntity["attributes"] = {},
    area: string | null = "living",
    entry: Partial<HassLike["entities"][string]> = {},
  ) => {
    states[id] = {
      entity_id: id,
      state,
      attributes,
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    entities[id] = { entity_id: id, area_id: area, ...entry };
  };
  add("light.lamp", "on", {
    friendly_name: "Lamp",
    brightness: 128,
    rgb_color: [255, 120, 40],
  });
  add("light.ceiling", "on", {
    friendly_name: "Ceiling",
    color_temp_kelvin: 6500,
  });
  add("light.spot", "off", { friendly_name: "Spot" });
  add("light.all", "on", {
    friendly_name: "All lights",
    entity_id: ["light.lamp", "light.ceiling", "light.spot"],
  });
  add("light.gone", "unavailable", { friendly_name: "Gone" });
  add("switch.fan", "on", { friendly_name: "Fan" });
  add("cover.blind", "open", { friendly_name: "Blind" });
  add("cover.shutter", "closed", { friendly_name: "Shutter" }, "kitchen");
  add("binary_sensor.window", "on", {
    friendly_name: "Window",
    device_class: "window",
  });
  add("binary_sensor.door", "off", {
    friendly_name: "Door",
    device_class: "door",
  });
  add("binary_sensor.spare", "on", {
    friendly_name: "Spare",
    device_class: "door",
  });
  add("binary_sensor.motion", "on", {
    friendly_name: "Motion",
    device_class: "motion",
  });
  add("sensor.temperature", "21.46", {
    friendly_name: "Temperature",
    device_class: "temperature",
    unit_of_measurement: "°C",
  });
  add("sensor.humidity", "48", {
    friendly_name: "Humidity",
    device_class: "humidity",
    unit_of_measurement: "%",
  });
  add("sensor.co2", "1250", {
    friendly_name: "CO₂",
    device_class: "carbon_dioxide",
    unit_of_measurement: "ppm",
  });
  add("sensor.power", "12", { friendly_name: "Power", device_class: "power" });
  add("sensor.signal", "-60", { device_class: "temperature" }, "living", {
    entity_category: "diagnostic",
  });
  add("sensor.kitchen_temperature", "17", {
    friendly_name: "Kitchen temperature",
    device_class: "temperature",
    unit_of_measurement: "°C",
  }, "kitchen");
  add("climate.thermostat", "heat", {
    friendly_name: "Thermostat",
    current_temperature: 20,
  });
  add("vacuum.robot", "docked", { friendly_name: "Robot" });
  return {
    states,
    entities,
    devices: {},
    areas: {
      living: { area_id: "living", name: "Living room", icon: null },
      kitchen: { area_id: "kitchen", name: "Kitchen", icon: null },
    },
    panels: {},
    language,
    user: { id: "u", name: "Example", is_admin: true },
    callService: async () => undefined,
    callWS: async <T,>() => undefined as T,
  };
}

const config: DashboardConfig = {
  home_cards: null,
  rooms: null,
  security: { hidden_entity_ids: ["binary_sensor.spare"] },
  floorplan: {
    floors: [
      {
        id: "ground",
        name: "Ground",
        rooms: [
          room("r1", 0, 0, 4, 3, { area_id: "living" }),
          room("r2", 4, 0, 3, 3, { area_id: "kitchen", label: "Cuisine" }),
          room("r3", 0, 3, 2, 2, { area_id: "deleted" }),
          room("r4", 2, 3, 2, 2, { label: "Hall" }),
        ],
        markers: [
          { entity_id: "light.lamp", x: 1, y: 1 },
          { entity_id: "light.ceiling", x: 2, y: 1 },
          { entity_id: "light.spot", x: 3, y: 1 },
          { entity_id: "light.gone", x: 3, y: 2 },
          { entity_id: "switch.fan", x: 1, y: 2 },
          { entity_id: "cover.blind", x: 0, y: 1 },
          { entity_id: "cover.shutter", x: 5, y: 0 },
          { entity_id: "binary_sensor.window", x: 2, y: 0 },
          { entity_id: "binary_sensor.motion", x: 2, y: 2 },
          { entity_id: "sensor.temperature", x: 3, y: 2.5 },
          { entity_id: "climate.thermostat", x: 0, y: 2 },
          { entity_id: "sensor.removed", x: 6, y: 2 },
          { entity_id: "vacuum.robot", x: 6, y: 1 },
        ],
      },
    ],
  },
};

describe("geometry", () => {
  it("snaps to the grid without float noise", () => {
    expect(snapMeters(1.13)).toBe(1.25);
    expect(snapMeters(1.12)).toBe(1);
    expect(snapMeters(-0.9)).toBe(-1);
    expect(snapMeters(0.3, 0.1)).toBe(0.3);
    expect(snapMeters(2.449, 0.1)).toBe(2.4);
  });
  it("keeps sides and coordinates inside what the integration accepts", () => {
    expect([0, 0.5, 12, 80].map(clampDimension)).toEqual([0.5, 0.5, 12, 50]);
    expect([-500, -3, 500].map(clampCoordinate)).toEqual([-200, -3, 200]);
  });
  it("frames an empty floor as 10 by 8 meters", () => {
    expect(floorBounds(floor())).toEqual({
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 8,
      width: 10,
      height: 8,
    });
  });
  it("frames rooms and markers with padding on whole meters", () => {
    const bounds = floorBounds(
      floor(
        [room("a", 0.5, 1, 4, 3), room("b", 4.5, 1, 2.25, 2)],
        [{ entity_id: "light.far", x: -2.4, y: 9.2 }],
      ),
    );
    expect(bounds).toEqual({
      minX: -4,
      minY: 0,
      maxX: 8,
      maxY: 11,
      width: 12,
      height: 11,
    });
    expect(floorBounds(floor([room("a", 0, 0, 4, 3)]), 0)).toMatchObject({
      width: 4,
      height: 3,
    });
  });
  it("places a rectangle in its frame as percentages", () => {
    expect(
      frameRect(floorBounds(floor([room("a", 0, 0, 8, 6)])), {
        x: 4,
        y: 2,
        width: 2,
        height: 4,
      }),
    ).toEqual({ left: "50%", top: "37.5%", width: "20%", height: "50%" });
  });
  it("puts the first room at the origin and the next against the rightmost wall", () => {
    expect(nextRoomPosition(floor(), 4, 3)).toEqual({ x: 0, y: 0 });
    const rooms = [room("a", 0, 1, 4, 3), room("b", 4, 2, 3.1, 2)];
    const next = nextRoomPosition(floor(rooms), 3, 3);
    expect(next).toEqual({ x: 7.25, y: 1 });
    expect(
      rooms.some(
        (other) =>
          next.x < other.x + other.width && other.x < next.x + 3,
      ),
    ).toBe(false);
  });
  it("starts a row under the plan when the right side is out of range", () => {
    expect(
      nextRoomPosition(floor([room("a", 150, 0, 48, 3)]), 4, 3),
    ).toEqual({ x: 150, y: 3 });
  });
  it("finds the room under a point, the last drawn one first", () => {
    const rooms = [room("a", 0, 0, 4, 3), room("b", 3, 0, 4, 3)];
    expect(roomAt(rooms, 1, 1)?.id).toBe("a");
    expect(roomAt(rooms, 3.5, 1)?.id).toBe("b");
    expect(roomAt(rooms, 9, 9)).toBeNull();
  });
  it("names new rooms and floors with the first free id", () => {
    expect(freeId("room", [])).toBe("room-1");
    expect(freeId("room", ["room-1", "room-3"])).toBe("room-2");
  });
});

describe("starter and saved plans", () => {
  it("starts from one ground floor in the user's language", () => {
    expect(defaultFloorplan(fixture())).toEqual({
      floors: [{ id: "floor-1", name: "Ground floor", rooms: [], markers: [] }],
    });
    expect(defaultFloorplan(fixture("fr")).floors[0].name).toBe(
      "Rez-de-chaussée",
    );
  });
  it("starts from Home Assistant's floors when it has some", () => {
    const hass = fixture();
    hass.floors = {
      rdc: { floor_id: "rdc", name: " Rez " },
      etage: { floor_id: "etage", name: "Étage" },
    };
    expect(defaultFloorplan(hass).floors).toEqual([
      { id: "rdc", name: "Rez", rooms: [], markers: [] },
      { id: "etage", name: "Étage", rooms: [], markers: [] },
    ]);
  });
  it("saves trimmed names and a fallback where none was typed", () => {
    expect(
      normalizeFloorplan(
        {
          floors: [
            {
              id: "a",
              name: "  ",
              markers: [],
              rooms: [
                room("r1", 0, 0, 4, 3, { area_id: "living", label: "  " }),
                room("r2", 4, 0, 4, 3, { label: " Hall " }),
                room("r3", 8, 0, 4, 3, { label: "" }),
              ],
            },
          ],
        },
        "fr",
      ).floors[0],
    ).toEqual({
      id: "a",
      name: "Étage 1",
      markers: [],
      rooms: [
        room("r1", 0, 0, 4, 3, { area_id: "living" }),
        room("r2", 4, 0, 4, 3, { label: "Hall" }),
        room("r3", 8, 0, 4, 3, { label: "Pièce" }),
      ],
    });
  });
});

describe("parsing a saved plan", () => {
  const parse = (floorplan: unknown) =>
    parseDashboardConfig({ home_cards: null, rooms: null, floorplan })
      .floorplan;
  it("leaves the plan out when none is saved", () => {
    expect(parse(undefined)).toBeUndefined();
    expect(parse(null)).toBeUndefined();
    expect(parse({ floors: "x" })).toBeUndefined();
    expect(parseDashboardConfig(null).floorplan).toBeUndefined();
  });
  it("keeps a valid plan as it is", () => {
    expect(parse(config.floorplan)).toEqual(config.floorplan);
  });
  it("drops rooms with bad numbers, out of range sizes, no name, or a repeated id", () => {
    const rooms = [
      room("ok", -200, 200, 0.5, 50),
      room("ok", 0, 0, 4, 3),
      room("nan", Number.NaN, 0, 4, 3),
      room("inf", 0, Number.POSITIVE_INFINITY, 4, 3),
      room("far", 200.1, 0, 4, 3),
      room("thin", 0, 0, 0.4, 3),
      room("huge", 0, 0, 4, 50.5),
      room("nameless", 0, 0, 4, 3, {}),
      room("blank", 0, 0, 4, 3, { label: "   " }),
      room("", 0, 0, 4, 3),
      { ...room("text", 0, 0, 4, 3), width: "4" },
      room("area", 0, 0, 4, 3, { area_id: "living", label: " Salon " }),
      room("bad-area", 0, 0, 4, 3, { area_id: "" }),
    ];
    expect(
      parse({ floors: [{ id: "a", name: "A", rooms, markers: [] }] })?.floors[0]
        .rooms,
    ).toEqual([
      room("ok", -200, 200, 0.5, 50),
      room("area", 0, 0, 4, 3, { area_id: "living", label: "Salon" }),
    ]);
  });
  it("drops markers with an invalid entity, position, or a repeated entity", () => {
    const markers = [
      { entity_id: "light.lamp", x: 1, y: 1 },
      { entity_id: "light.lamp", x: 2, y: 2 },
      { entity_id: "Light.Lamp", x: 1, y: 1 },
      { entity_id: "lamp", x: 1, y: 1 },
      { entity_id: "light.far", x: 1, y: -201 },
      { entity_id: "light.nan", x: Number.NaN, y: 1 },
      { entity_id: "light.text", x: "1", y: 1 },
    ];
    expect(
      parse({ floors: [{ id: "a", name: "A", rooms: [], markers }] })?.floors[0]
        .markers,
    ).toEqual([{ entity_id: "light.lamp", x: 1, y: 1 }]);
  });
  it("drops floors without an id, a name, or their lists, and repeated ids", () => {
    expect(
      parse({
        floors: [
          { id: "a", name: " A ", rooms: [], markers: [] },
          { id: "a", name: "Again", rooms: [], markers: [] },
          { id: "", name: "No id", rooms: [], markers: [] },
          { id: "b", name: " ", rooms: [], markers: [] },
          { id: "c", name: "C", rooms: [] },
          { id: "d", name: "D", markers: [] },
          "floor",
        ],
      }),
    ).toEqual({ floors: [{ id: "a", name: "A", rooms: [], markers: [] }] });
  });
});

describe("live rooms", () => {
  const rooms = () => buildFloorplanView(fixture(), config).floors[0].rooms;
  it("names a room by its label, its area, then its area id", () => {
    expect(rooms().map(({ name, areaId }) => [name, areaId])).toEqual([
      ["Living room", "living"],
      ["Cuisine", "kitchen"],
      ["deleted", null],
      ["Hall", null],
    ]);
  });
  it("reads the room's climate with the room card's sensor rules", () => {
    const [living, kitchen, deleted] = rooms();
    expect(living.temperature).toEqual({ value: 21.46, text: "21.5°" });
    expect(living.humidity).toBe("48 %");
    expect(living.co2).toEqual({ text: "1,250 ppm", level: "poor" });
    expect(kitchen.temperature?.text).toBe("17.0°");
    expect(kitchen.humidity).toBeNull();
    expect(kitchen.co2).toBeNull();
    expect(deleted.temperature).toBeNull();
  });
  it("follows a room's saved sensor override", () => {
    const view = buildFloorplanView(fixture(), {
      ...config,
      rooms: [
        {
          area_id: "living",
          temperature_entity_id: "sensor.kitchen_temperature",
        },
      ],
    });
    expect(view.floors[0].rooms[0].temperature?.value).toBe(17);
  });
  it("counts lamps once when a group covers them", () => {
    const [living, kitchen] = rooms();
    expect([living.lightsOn, living.lightsTotal]).toEqual([2, 4]);
    expect([kitchen.lightsOn, kitchen.lightsTotal]).toEqual([0, 0]);
  });
  it("counts open openings and motion, without the sensors Security hides", () => {
    const [living, kitchen] = rooms();
    expect(living).toMatchObject({ open: 1, motion: true, alerts: 2 });
    expect(kitchen).toMatchObject({ open: 0, motion: false, alerts: 0 });
    expect(
      buildFloorplanView(fixture(), { ...config, security: null }).floors[0]
        .rooms[0],
    ).toMatchObject({ open: 2, alerts: 3 });
  });
  it("formats readings in the user's language", () => {
    const [living] = buildFloorplanView(fixture("fr"), config).floors[0].rooms;
    expect(living.temperature?.text).toBe("21,5°");
  });
});

describe("live markers", () => {
  const markers = Object.fromEntries(
    buildFloorplanView(fixture(), config).floors[0].markers.map((marker) => [
      marker.entityId,
      marker,
    ]),
  );
  it("gives a lit light its real color and brightness and a toggle", () => {
    expect(markers["light.lamp"]).toEqual({
      entityId: "light.lamp",
      x: 1,
      y: 1,
      name: "Lamp",
      kind: "light",
      active: true,
      available: true,
      brightness: 128 / 255,
      lightColor: "rgb(255, 120, 40)",
      value: null,
      action: {
        domain: "light",
        service: "toggle",
        entityId: "light.lamp",
        label: "Lamp",
      },
    });
  });
  it("turns a color temperature into a cool or warm white", () => {
    expect(markers["light.ceiling"]).toMatchObject({
      brightness: 1,
      lightColor: `rgb(${kelvinToRgb(6500).join(", ")})`,
    });
    const [warmR, , warmB] = kelvinToRgb(2700);
    const [coolR, , coolB] = kelvinToRgb(6500);
    expect(warmR).toBe(255);
    expect(warmB).toBeLessThan(120);
    expect(coolB).toBeGreaterThan(240);
    expect(coolR).toBeGreaterThan(240);
  });
  it("falls back to a warm color and no brightness for a light that is off", () => {
    expect(markers["light.spot"]).toMatchObject({
      active: false,
      brightness: 0,
      lightColor: warmLight,
    });
  });
  it("offers no action on an unavailable or missing entity", () => {
    expect(markers["light.gone"]).toMatchObject({
      available: false,
      active: false,
      action: null,
    });
    expect(markers["sensor.removed"]).toMatchObject({
      name: "sensor.removed",
      kind: "sensor",
      available: false,
      value: null,
      action: null,
    });
  });
  it("toggles switches and opens or closes covers", () => {
    expect(markers["switch.fan"]).toMatchObject({
      kind: "switch",
      active: true,
      brightness: null,
      lightColor: null,
      action: { domain: "homeassistant", service: "toggle" },
    });
    expect(markers["cover.blind"]).toMatchObject({
      kind: "cover",
      active: true,
      action: { domain: "cover", service: "close_cover", label: "Close Blind" },
    });
    expect(markers["cover.shutter"]).toMatchObject({
      active: false,
      action: { domain: "cover", service: "open_cover", label: "Open Shutter" },
    });
  });
  it("shows openings and motion as read-only states", () => {
    expect(markers["binary_sensor.window"]).toMatchObject({
      kind: "opening",
      active: true,
      action: null,
    });
    expect(markers["binary_sensor.motion"]).toMatchObject({
      kind: "motion",
      active: true,
      action: null,
    });
  });
  it("shows a short reading for sensors and thermostats", () => {
    expect(markers["sensor.temperature"]).toMatchObject({
      kind: "climate",
      active: false,
      value: "21.5 °C",
    });
    expect(markers["climate.thermostat"]).toMatchObject({
      kind: "climate",
      active: true,
      value: "20°",
    });
    expect(markers["vacuum.robot"]).toMatchObject({
      kind: "other",
      value: null,
      action: null,
    });
  });
});

describe("the view", () => {
  it("is empty without a saved plan and follows an edited draft", () => {
    const bare = { home_cards: null, rooms: null };
    expect(buildFloorplanView(fixture(), bare).floors).toEqual([]);
    const draft = {
      floors: [{ id: "x", name: "Draft", rooms: [], markers: [] }],
    };
    expect(
      buildFloorplanView(fixture(), config, draft).floors.map(
        ({ id, name, bounds }) => [id, name, bounds.width],
      ),
    ).toEqual([["x", "Draft", 10]]);
  });
  it("classifies entities by domain and device class", () => {
    const hass = fixture();
    const kind = (id: string) => markerKind(id, hass.states[id]);
    expect(kind("sensor.power")).toBe("sensor");
    expect(kind("sensor.co2")).toBe("climate");
    expect(kind("binary_sensor.door")).toBe("opening");
    expect(kind("input_boolean.guest")).toBe("switch");
  });
  it("tints a room cooler or warmer the further it sits from 21 °C", () => {
    expect(thermalTint(null)).toBeNull();
    expect(thermalTint(21)).toEqual({ tone: "warm", strength: 0 });
    expect(thermalTint(18.5)).toEqual({ tone: "cool", strength: 0.5 });
    expect(thermalTint(30)).toEqual({ tone: "warm", strength: 1 });
  });
});

describe("entities to place", () => {
  it("lists lights first, then switches, openings and motion, sensors, and covers", () => {
    expect(placeableEntities(fixture()).map(({ id }) => id)).toEqual([
      "light.all",
      "light.ceiling",
      "light.gone",
      "light.lamp",
      "light.spot",
      "switch.fan",
      "binary_sensor.door",
      "binary_sensor.spare",
      "binary_sensor.window",
      "binary_sensor.motion",
      "sensor.co2",
      "sensor.humidity",
      "sensor.kitchen_temperature",
      "sensor.temperature",
      "climate.thermostat",
      "cover.blind",
      "cover.shutter",
    ]);
  });
  it("keeps only the selected room's entities when given its area", () => {
    expect(placeableEntities(fixture(), "kitchen")).toEqual([
      {
        id: "sensor.kitchen_temperature",
        name: "Kitchen temperature",
        kind: "climate",
        areaId: "kitchen",
      },
      { id: "cover.shutter", name: "Shutter", kind: "cover", areaId: "kitchen" },
    ]);
  });
  it("leaves out hidden and diagnostic entities", () => {
    const hass = fixture();
    hass.entities["light.lamp"].hidden = true;
    const ids = placeableEntities(hass).map(({ id }) => id);
    expect(ids).not.toContain("light.lamp");
    expect(ids).not.toContain("sensor.signal");
    expect(ids).not.toContain("sensor.power");
    expect(ids).not.toContain("vacuum.robot");
  });
});

describe("save safety", () => {
  it("detaches deleted Home Assistant areas while keeping a room label", () => {
    const cleaned = pruneMissingFloorplanAreas(
      {
        floors: [
          {
            id: "ground",
            name: "Ground",
            rooms: [
              { id: "r1", area_id: "living", x: 0, y: 0, width: 4, height: 3 },
              {
                id: "r2",
                area_id: "deleted_room",
                x: 4,
                y: 0,
                width: 3,
                height: 3,
              },
            ],
            markers: [],
          },
        ],
      },
      fixture().areas,
    );
    expect(cleaned.floors[0].rooms).toEqual([
      { id: "r1", area_id: "living", x: 0, y: 0, width: 4, height: 3 },
      { id: "r2", label: "deleted_room", x: 4, y: 0, width: 3, height: 3 },
    ]);
  });
  it("clamps nextRoomPosition near the 200 m coordinate limit", () => {
    const pos = nextRoomPosition(
      {
        id: "f",
        name: "F",
        rooms: [room("r1", 198, 198, 4, 4, { label: "Edge" })],
        markers: [],
      },
      4,
      3,
    );
    expect(pos.x).toBeLessThanOrEqual(200);
    expect(pos.y).toBeLessThanOrEqual(200);
  });
  it("caps defaultFloorplan at 20 floors and skips empty floor ids", () => {
    const floors = Object.fromEntries([
      ["", { floor_id: "", name: "Blank" }],
      ...Array.from({ length: 25 }, (_, i) => [
        `f-${i + 1}`,
        { floor_id: `f-${i + 1}`, name: `Floor ${i + 1}` },
      ]),
    ]);
    const plan = defaultFloorplan({ ...fixture(), floors });
    expect(plan.floors).toHaveLength(20);
    expect(plan.floors.every((f) => f.id.length > 0)).toBe(true);
  });
});
