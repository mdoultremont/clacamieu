import { describe, expect, it } from "vitest";
import { parseDashboardConfig } from "./dashboard-config";
import {
  backWalls,
  exteriorWall,
  openEdge,
  partitionWall,
  buildFloorplanView,
  clampCoordinate,
  clampDimension,
  clampOpeningWidth,
  defaultFloorplan,
  floorBounds,
  frameRect,
  freeId,
  isoFrame,
  isoPoint,
  itemDefaultSize,
  itemFootprint,
  itemPoint,
  itemSize,
  kelvinToRgb,
  markerKind,
  maxOpeningWidth,
  minOpeningWidth,
  nextRoomPosition,
  normalizeFloorplan,
  openingDefaultWidth,
  openingWall,
  openingWidth,
  placeableEntities,
  pruneMissingFloorplanAreas,
  resizeRoomFromCorner,
  roomAt,
  snapMeters,
  snapOpeningToWall,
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
    expect(snapMeters(1.13)).toBe(1.2);
    expect(snapMeters(1.09)).toBe(1);
    expect(snapMeters(-0.9)).toBe(-0.8);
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
    expect(next).toEqual({ x: 7.2, y: 1 });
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
  it("frames furniture that stands outside every room", () => {
    expect(
      floorBounds(
        {
          ...floor([room("a", 0, 0, 4, 3)]),
          items: [{ id: "item-1", kind: "rug", x: 6.5, y: -1.2 }],
        },
        0,
      ),
    ).toMatchObject({ minX: 0, minY: -2, maxX: 7, maxY: 3 });
  });
  it("projects meters onto the isometric drawing, walls rising above the floor", () => {
    expect(isoPoint(0, 0)).toEqual([0, 0]);
    expect(isoPoint(4, 0)).toEqual([134, 75.2]);
    expect(isoPoint(0, 3)).toEqual([-100.5, 56.4]);
    expect(isoPoint(4, 3, 28)).toEqual([33.5, 103.6]);
  });
  it("frames the drawing with room for walls, plinth, and furniture", () => {
    expect(isoFrame(floorBounds(floor([room("a", 0, 0, 7, 3)]), 0))).toEqual({
      x: -148.5,
      y: -80,
      width: 431,
      height: 304,
    });
  });
  it("keeps outside back walls tall and lowers the ones another room stands behind", () => {
    const rooms = [
      room("back", 0, 0, 4, 3),
      room("side", 4, 0, 3, 3),
      room("front", 0, 3, 4, 2),
      room("apart", 20, 20, 3, 3),
    ];
    const heights = rooms.map((entry) => {
      const walls = backWalls(rooms, entry);
      return [walls.left.height, walls.top.height];
    });
    expect(heights).toEqual([
      [28, 28],
      [15, 28],
      [28, 15],
      [28, 28],
    ]);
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

describe("furniture", () => {
  const parse = (items: unknown) =>
    parseDashboardConfig({
      home_cards: null,
      rooms: null,
      floorplan: {
        floors: [{ id: "a", name: "A", rooms: [], markers: [], items }],
      },
    }).floorplan?.floors[0];
  it("keeps valid items and their flip", () => {
    const items = [
      { id: "item-1", kind: "sofa", x: -200, y: 200 },
      { id: "item-2", kind: "rug", x: 1.5, y: 2, flip: true },
    ];
    expect(parse(items)?.items).toEqual(items);
    expect(parse([{ id: "i", kind: "bed", x: 1, y: 1, flip: false }])?.items).toEqual([
      { id: "i", kind: "bed", x: 1, y: 1 },
    ]);
  });
  it("drops items with a bad id, kind, position, or flip, and a repeated id", () => {
    expect(
      parse([
        { id: "ok", kind: "pilea", x: 1, y: 1 },
        { id: "ok", kind: "sofa", x: 2, y: 2 },
        { id: "", kind: "sofa", x: 1, y: 1 },
        { id: "piano", kind: "piano", x: 1, y: 1 },
        { id: "far", kind: "sofa", x: 200.1, y: 1 },
        { id: "nan", kind: "sofa", x: 1, y: Number.NaN },
        { id: "text", kind: "sofa", x: "1", y: 1 },
        { id: "flip", kind: "sofa", x: 1, y: 1, flip: "yes" },
        "sofa",
      ])?.items,
    ).toEqual([{ id: "ok", kind: "pilea", x: 1, y: 1 }]);
  });
  it("keeps a corner sofa with its size and rotation", () => {
    const items = [
      { id: "a", kind: "l_sofa", x: 1, y: 1, width: 3, depth: 1.8, rotation: 270, flip: true },
      { id: "b", kind: "bed", x: 1, y: 1, width: 0.9 },
      { id: "c", kind: "desk", x: 1, y: 1, rotation: 90 },
    ];
    expect(parse(items)?.items).toEqual(items);
  });
  it("clamps a size to 0.2..20 m and leaves a rotation of 0 out", () => {
    expect(
      parse([
        { id: "a", kind: "sofa", x: 1, y: 1, width: 0.05, depth: 45, rotation: 0 },
        { id: "b", kind: "rug", x: 1, y: 1, width: -3, depth: 20 },
      ])?.items,
    ).toEqual([
      { id: "a", kind: "sofa", x: 1, y: 1, width: 0.2, depth: 20 },
      { id: "b", kind: "rug", x: 1, y: 1, width: 0.2, depth: 20 },
    ]);
  });
  it("drops items whose size is not a finite number or whose rotation is not a quarter turn", () => {
    const sofa = { kind: "sofa", x: 1, y: 1 };
    expect(
      parse([
        { ...sofa, id: "ok", rotation: 180 },
        { ...sofa, id: "bool-width", width: true },
        { ...sofa, id: "bool-depth", depth: false },
        { ...sofa, id: "text", width: "2" },
        { ...sofa, id: "nan", depth: Number.NaN },
        { ...sofa, id: "inf", width: Number.POSITIVE_INFINITY },
        { ...sofa, id: "null", depth: null },
        { ...sofa, id: "45", rotation: 45 },
        { ...sofa, id: "360", rotation: 360 },
        { ...sofa, id: "-90", rotation: -90 },
        { ...sofa, id: "90.5", rotation: 90.5 },
        { ...sofa, id: "text-rotation", rotation: "90" },
        { ...sofa, id: "bool-rotation", rotation: true },
      ])?.items,
    ).toEqual([{ ...sofa, id: "ok", rotation: 180 }]);
  });
  it("gives every kind a default size", () => {
    expect(itemDefaultSize("sofa")).toEqual({ width: 2.2, depth: 1 });
    expect(itemDefaultSize("l_sofa")).toEqual({ width: 2.6, depth: 1.8 });
    expect(itemDefaultSize("bed")).toEqual({ width: 1.6, depth: 2 });
    expect(itemDefaultSize("pilea")).toEqual({ width: 0.4, depth: 0.4 });
    expect(itemSize({ id: "i", kind: "bed", x: 0, y: 0, width: 0.9 })).toEqual({
      width: 0.9,
      depth: 2,
    });
  });
  it("swaps a footprint's width and depth on a quarter turn", () => {
    const sofa = { id: "i", kind: "sofa" as const, x: 0, y: 0 };
    expect(itemFootprint(sofa)).toEqual({ width: 2.2, depth: 1 });
    expect(itemFootprint({ ...sofa, rotation: 90 })).toEqual({ width: 1, depth: 2.2 });
    expect(itemFootprint({ ...sofa, rotation: 180 })).toEqual({ width: 2.2, depth: 1 });
    expect(
      itemFootprint({ ...sofa, rotation: 270, width: 3, depth: 1 }),
    ).toEqual({ width: 1, depth: 3 });
  });
  it("turns a piece clockwise around its center and mirrors a flipped one first", () => {
    const item = { id: "i", kind: "sofa" as const, x: 5, y: 3 };
    // A point to the piece's right and toward its front.
    const at = (extra: object) => itemPoint({ ...item, ...extra }, 1, 0.25);
    expect(at({})).toEqual([6, 3.25]);
    expect(at({ rotation: 90 })).toEqual([4.75, 4]);
    expect(at({ rotation: 180 })).toEqual([4, 2.75]);
    expect(at({ rotation: 270 })).toEqual([5.25, 2]);
    expect(at({ flip: true })).toEqual([4, 3.25]);
    expect(at({ flip: true, rotation: 90 })).toEqual([4.75, 2]);
  });
  it("reads a plan without furniture, or with a broken list, as having none", () => {
    expect(parse(undefined)).toEqual({ id: "a", name: "A", rooms: [], markers: [] });
    expect(parse("sofa")).toEqual({ id: "a", name: "A", rooms: [], markers: [] });
    expect(parse([])).toEqual({ id: "a", name: "A", rooms: [], markers: [] });
  });
  it("keeps the first 500 items of a floor", () => {
    const items = Array.from({ length: 501 }, (_, index) => ({
      id: `item-${index}`,
      kind: "pilea",
      x: 0,
      y: 0,
    }));
    expect(parse(items)?.items).toHaveLength(500);
  });
  it("saves items inside the coordinate limit and leaves an empty list out", () => {
    const draft = (items: FloorplanFloor["items"]) =>
      normalizeFloorplan({ floors: [{ ...floor(), items }] }, "en").floors[0];
    expect(
      draft([
        { id: "item-1", kind: "desk", x: 250, y: -250, flip: true },
        { id: "item-2", kind: "bed", x: 1.5, y: 2 },
        { id: "item-3", kind: "l_sofa", x: 1, y: 1, width: 0.01, depth: 99, rotation: 90 },
        { id: "item-4", kind: "rug", x: 1, y: 1, width: 3, rotation: 0 },
      ]).items,
    ).toEqual([
      { id: "item-1", kind: "desk", x: 200, y: -200, flip: true },
      { id: "item-2", kind: "bed", x: 1.5, y: 2 },
      { id: "item-3", kind: "l_sofa", x: 1, y: 1, width: 0.2, depth: 20, rotation: 90 },
      { id: "item-4", kind: "rug", x: 1, y: 1, width: 3 },
    ]);
    expect(draft([])).toEqual(floor());
  });
  it("hands a floor's items to the drawing", () => {
    const items = [{ id: "item-1", kind: "sofa" as const, x: 2, y: 1 }];
    const view = buildFloorplanView(fixture(), config, undefined, {
      floors: [{ ...floor(), items }, floor()],
    });
    expect(view.floors.map((entry) => entry.items)).toEqual([items, []]);
  });
});

describe("resizing a room from a corner", () => {
  const start = { x: 2, y: 1, width: 4, height: 3 };
  it("moves the dragged corner and holds the opposite one", () => {
    expect(resizeRoomFromCorner(start, "se", 1.27, -0.92)).toEqual({
      x: 2,
      y: 1,
      width: 5.2,
      height: 2,
    });
    expect(resizeRoomFromCorner(start, "nw", 1.27, -0.92)).toEqual({
      x: 3.2,
      y: 0,
      width: 2.8,
      height: 4,
    });
    expect(resizeRoomFromCorner(start, "ne", 1.27, -0.92)).toEqual({
      x: 2,
      y: 0,
      width: 5.2,
      height: 4,
    });
    expect(resizeRoomFromCorner(start, "sw", 1.27, -0.92)).toEqual({
      x: 3.2,
      y: 1,
      width: 2.8,
      height: 2,
    });
  });
  it.each(["nw", "ne", "sw", "se"] as const)(
    "keeps the far corner of a room dragged by %s where it was",
    (corner) => {
      const next = resizeRoomFromCorner(start, corner, -0.63, 0.41);
      const far = (room: typeof start) => [
        corner.endsWith("w") ? room.x + room.width : room.x,
        corner.startsWith("n") ? room.y + room.height : room.y,
      ];
      expect(far(next)).toEqual(far(start));
      expect(Object.values(next)).toEqual(
        Object.values(next).map((value) => snapMeters(value)),
      );
    },
  );
  it("leaves the room as it was without a move", () => {
    for (const corner of ["nw", "ne", "sw", "se"] as const)
      expect(resizeRoomFromCorner(start, corner, 0.04, -0.09)).toEqual(start);
  });
  it("stops at the smallest and the largest side from every corner", () => {
    expect(resizeRoomFromCorner(start, "se", -10, -10)).toEqual({
      x: 2,
      y: 1,
      width: 0.5,
      height: 0.5,
    });
    // The far corner at 6, 4 stays put, so the near one stops 0.5 m from it.
    expect(resizeRoomFromCorner(start, "nw", 10, 10)).toEqual({
      x: 5.5,
      y: 3.5,
      width: 0.5,
      height: 0.5,
    });
    expect(resizeRoomFromCorner(start, "ne", -10, 10)).toEqual({
      x: 2,
      y: 3.5,
      width: 0.5,
      height: 0.5,
    });
    expect(resizeRoomFromCorner(start, "sw", 10, -10)).toEqual({
      x: 5.5,
      y: 1,
      width: 0.5,
      height: 0.5,
    });
    expect(resizeRoomFromCorner(start, "se", 100, 100)).toMatchObject({
      width: 50,
      height: 50,
    });
    expect(resizeRoomFromCorner(start, "nw", -100, -100)).toEqual({
      x: -44,
      y: -46,
      width: 50,
      height: 50,
    });
  });
  it("stops a corner at the coordinate limit", () => {
    expect(
      resizeRoomFromCorner({ x: -199, y: -198, width: 4, height: 3 }, "nw", -5, -5),
    ).toEqual({ x: -200, y: -200, width: 5, height: 5 });
  });
});

describe("doors and windows", () => {
  // Two rooms share the wall at x = 4; a third stands under the first.
  const rooms = [
    room("a", 0, 0, 4, 3),
    room("b", 4, 0, 3, 3),
    room("c", 0, 3, 4, 2),
  ];
  it("gives a door 0.8 m and a window 1.4 m until a width is set", () => {
    expect(openingDefaultWidth("door")).toBe(0.8);
    expect(openingDefaultWidth("window")).toBe(1.4);
    const door = { id: "o", kind: "door", x: 0, y: 0, axis: "horizontal" } as const;
    expect(openingWidth(door)).toBe(0.8);
    expect(openingWidth({ ...door, kind: "window" })).toBe(1.4);
    expect(openingWidth({ ...door, width: 2 })).toBe(2);
  });
  it("keeps a width within 0.4 to 10 m", () => {
    expect([minOpeningWidth, maxOpeningWidth]).toEqual([0.4, 10]);
    expect([0.1, 0.4, 3, 25].map(clampOpeningWidth)).toEqual([0.4, 0.4, 3, 10]);
  });
  it("snaps onto an outside wall and turns along it", () => {
    // 0.3 m under the top wall of the first room.
    expect(snapOpeningToWall(rooms, 1.93, 0.3, "vertical")).toEqual({
      x: 2,
      y: 0,
      axis: "horizontal",
    });
    // 0.4 m outside its left wall.
    expect(snapOpeningToWall(rooms, -0.4, 1.31, "horizontal")).toEqual({
      x: 0,
      y: 1.4,
      axis: "vertical",
    });
    // Under the bottom wall of the third room, and right of the second.
    expect(snapOpeningToWall(rooms, 1.07, 5.5, "vertical")).toEqual({
      x: 1,
      y: 5,
      axis: "horizontal",
    });
    expect(snapOpeningToWall(rooms, 7.5, 2.2, "horizontal")).toEqual({
      x: 7,
      y: 2.2,
      axis: "vertical",
    });
  });
  it("snaps onto the partition between two rooms", () => {
    expect(snapOpeningToWall(rooms, 4.2, 1.52, "horizontal")).toEqual({
      x: 4,
      y: 1.6,
      axis: "vertical",
    });
    expect(snapOpeningToWall(rooms, 2.5, 2.8, "vertical")).toEqual({
      x: 2.6,
      y: 3,
      axis: "horizontal",
    });
  });
  it("picks the nearest of two walls in reach", () => {
    // Near a corner: 0.2 m from the left wall, 0.47 m from the top one.
    expect(snapOpeningToWall(rooms, 0.2, 0.47, "horizontal")).toEqual({
      x: 0,
      y: 0.4,
      axis: "vertical",
    });
    expect(snapOpeningToWall(rooms, 0.47, 0.2, "vertical")).toEqual({
      x: 0.4,
      y: 0,
      axis: "horizontal",
    });
  });
  it("stays within the wall's length past its end", () => {
    expect(snapOpeningToWall(rooms, 7.3, -0.3, "vertical")).toEqual({
      x: 7,
      y: 0,
      axis: "horizontal",
    });
  });
  it("lands on the grid and keeps its orientation away from every wall", () => {
    expect(snapOpeningToWall(rooms, 2.07, 1.49, "vertical")).toEqual({
      x: 2,
      y: 1.4,
      axis: "vertical",
    });
    expect(snapOpeningToWall(rooms, 9.33, -2.11, "horizontal")).toEqual({
      x: 9.4,
      y: -2.2,
      axis: "horizontal",
    });
    expect(snapOpeningToWall([], 500, -500, "horizontal")).toEqual({
      x: 200,
      y: -200,
      axis: "horizontal",
    });
    // 0.6 m is within reach, a little more is not.
    expect(snapOpeningToWall(rooms, 2, -0.6, "vertical").axis).toBe("horizontal");
    expect(snapOpeningToWall(rooms, 2, -0.72, "vertical")).toEqual({
      x: 2,
      y: -0.8,
      axis: "vertical",
    });
  });
  it("finds the wall an opening is set in, and how high it stands", () => {
    const wall = (x: number, y: number, axis: "horizontal" | "vertical") => {
      const { room: owner, ...rest } = openingWall(rooms, { x, y, axis });
      return { room: owner?.id ?? null, ...rest };
    };
    // The outside back walls stand tall.
    expect(wall(2, 0, "horizontal")).toEqual({
      room: "a",
      back: true,
      ...exteriorWall,
    });
    expect(wall(0, 1.4, "vertical")).toEqual({
      room: "a",
      back: true,
      ...exteriorWall,
    });
    // A wall another room stands behind is a low partition.
    expect(wall(4, 1.6, "vertical")).toEqual({
      room: "b",
      back: true,
      ...partitionWall,
    });
    expect(wall(2, 3, "horizontal")).toEqual({
      room: "c",
      back: true,
      ...partitionWall,
    });
    // A front edge has no wall, so the opening gets a low frame.
    expect(wall(7, 1.6, "vertical")).toEqual({
      room: "b",
      back: false,
      ...openEdge,
    });
    expect(wall(2, 5, "horizontal")).toEqual({
      room: "c",
      back: false,
      ...openEdge,
    });
    expect(wall(20, 20, "horizontal")).toEqual({
      room: null,
      back: false,
      ...openEdge,
    });
    // Along the same line but past the wall's end, it stands alone.
    expect(wall(9, 0, "horizontal").room).toBeNull();
    expect([exteriorWall.height, partitionWall.height, openEdge.height]).toEqual(
      [28, 15, 12],
    );
  });

  const parse = (openings: unknown) =>
    parseDashboardConfig({
      home_cards: null,
      rooms: null,
      floorplan: {
        floors: [
          { id: "ground", name: "Ground", rooms: [], markers: [], openings },
        ],
      },
    }).floorplan!.floors[0];
  const door = { id: "o1", kind: "door", x: 2, y: 0, axis: "horizontal" };
  it("keeps valid openings and their width", () => {
    const openings = [
      door,
      { id: "o2", kind: "window", x: 4, y: 1.6, axis: "vertical", width: 2.2 },
    ];
    expect(parse(openings).openings).toEqual(openings);
  });
  it("clamps a saved width to 0.4..10 m", () => {
    expect(
      parse([
        { ...door, width: 0.1 },
        { ...door, id: "o2", width: 40 },
      ]).openings,
    ).toEqual([
      { ...door, width: 0.4 },
      { ...door, id: "o2", width: 10 },
    ]);
  });
  it("drops openings with a bad id, kind, wall, position, or width, and a repeated id", () => {
    expect(
      parse([
        door,
        { ...door },
        { ...door, id: "" },
        { ...door, id: 3 },
        { ...door, id: "kind", kind: "gate" },
        { ...door, id: "axis", axis: "diagonal" },
        { ...door, id: "no-axis", axis: undefined },
        { ...door, id: "far", x: 201 },
        { ...door, id: "nan", y: Number.NaN },
        { ...door, id: "text", y: "0" },
        { ...door, id: "width", width: "1" },
        { ...door, id: "infinite", width: Infinity },
        null,
      ]).openings,
    ).toEqual([door]);
  });
  it("reads a plan without openings, or with a broken list, as having none", () => {
    expect(parse(undefined)).not.toHaveProperty("openings");
    expect(parse("doors")).not.toHaveProperty("openings");
    expect(parse([])).not.toHaveProperty("openings");
    expect(parse(undefined)).toEqual(floor());
  });
  it("keeps the first 200 openings of a floor", () => {
    const many = Array.from({ length: 205 }, (_, index) => ({
      ...door,
      id: `o${index}`,
    }));
    expect(parse(many).openings).toHaveLength(200);
  });
  it("saves openings inside the limits and leaves an empty list out", () => {
    const save = (openings: FloorplanFloor["openings"]) =>
      normalizeFloorplan({ floors: [{ ...floor(), openings }] }, "en").floors[0];
    expect(
      save([
        { id: "o1", kind: "door", x: 500, y: -500, axis: "vertical", width: 40 },
        { id: "o2", kind: "window", x: 1, y: 2, axis: "horizontal", width: 0.1 },
        { id: "o3", kind: "window", x: 1, y: 2, axis: "horizontal" },
      ]).openings,
    ).toEqual([
      { id: "o1", kind: "door", x: 200, y: -200, axis: "vertical", width: 10 },
      { id: "o2", kind: "window", x: 1, y: 2, axis: "horizontal", width: 0.4 },
      { id: "o3", kind: "window", x: 1, y: 2, axis: "horizontal" },
    ]);
    expect(save([])).not.toHaveProperty("openings");
    expect(save(undefined)).not.toHaveProperty("openings");
  });
  it("frames an opening that stands outside every room", () => {
    expect(
      floorBounds({
        ...floor([room("a", 0, 0, 4, 3)]),
        openings: [{ id: "o1", kind: "door", x: 9.5, y: -3, axis: "vertical" }],
      }),
    ).toEqual({ minX: -1, minY: -4, maxX: 11, maxY: 4, width: 12, height: 8 });
  });
  it("hands a floor's openings to the drawing", () => {
    const openings: FloorplanFloor["openings"] = [
      { id: "o1", kind: "door", x: 2, y: 0, axis: "horizontal" },
    ];
    const view = (floors: FloorplanFloor[]) =>
      buildFloorplanView(fixture(), {
        home_cards: null,
        rooms: null,
        floorplan: { floors },
      }).floors[0];
    expect(view([{ ...floor(), openings }]).openings).toEqual(openings);
    expect(view([floor()]).openings).toEqual([]);
  });
});

describe("room lighting", () => {
  const rooms = (hass = fixture(), controllers?: ReadonlySet<string>) =>
    buildFloorplanView(hass, config, controllers).floors[0].rooms;
  it("toggles a room through its light group and offers the room's scenes", () => {
    const hass = fixture();
    hass.states["scene.evening"] = {
      ...hass.states["light.lamp"],
      entity_id: "scene.evening",
      state: "2026-01-01T00:00:00",
      attributes: { friendly_name: "Evening" },
    };
    hass.entities["scene.evening"] = {
      entity_id: "scene.evening",
      area_id: "living",
    };
    const [living] = rooms(hass);
    const toggle = {
      domain: "light",
      service: "toggle",
      entityId: "light.all",
      label: "All lights",
    };
    expect(living.lighting).toMatchObject({ entityId: "light.all", on: true });
    expect(living.toggle).toEqual([toggle]);
    expect(living.lighting?.scenes).toEqual([
      {
        id: "scene.evening",
        name: "Evening",
        action: {
          domain: "scene",
          service: "turn_on",
          entityId: "scene.evening",
          label: "Evening",
        },
      },
    ]);
  });
  it("sends the toggle and scenes to the room's lighting controller", () => {
    const hass = fixture();
    for (const id of ["scene.evening", "script.living_lighting"]) {
      hass.states[id] = {
        ...hass.states["light.lamp"],
        entity_id: id,
        state: "off",
        attributes: { friendly_name: id },
      };
      hass.entities[id] = { entity_id: id, area_id: "living" };
    }
    const [living] = rooms(hass, new Set(["script.living_lighting"]));
    expect(living.toggle).toEqual([
      {
        domain: "script",
        service: "turn_on",
        entityId: "script.living_lighting",
        label: "All lights",
        data: { variables: { command: "toggle" } },
      },
    ]);
    expect(living.lighting?.scenes[0].action).toMatchObject({
      domain: "script",
      data: { variables: { command: "set_scene", scene: "scene.evening" } },
    });
  });
  it("toggles the lamps themselves in a room without a group", () => {
    const hass = fixture();
    delete hass.states["light.all"];
    const ids = (hassLike: HassLike) =>
      rooms(hassLike)[0].toggle.map((action) => [
        action.service,
        action.entityId,
      ]);
    expect(rooms(hass)[0].lighting).toBeNull();
    // Lamps are on, so a tap turns those off and leaves the others alone.
    expect(ids(hass)).toEqual([
      ["toggle", "light.lamp"],
      ["toggle", "light.ceiling"],
    ]);
    hass.states["light.lamp"].state = "off";
    hass.states["light.ceiling"].state = "off";
    // All off: every lamp that answers turns on.
    expect(ids(hass)).toEqual([
      ["toggle", "light.lamp"],
      ["toggle", "light.ceiling"],
      ["toggle", "light.spot"],
    ]);
  });
  it("offers nothing to toggle in a room without lights or without an area", () => {
    const [, kitchen, deleted, hall] = rooms();
    for (const entry of [kitchen, deleted, hall]) {
      expect(entry.lighting).toBeNull();
      expect(entry.toggle).toEqual([]);
    }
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
      buildFloorplanView(fixture(), config, undefined, draft).floors.map(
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
