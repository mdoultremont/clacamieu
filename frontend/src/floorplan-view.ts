import { numeric } from "./home-view";
import { locale, messages } from "./i18n";
import {
  airLevel,
  buildRoomLighting,
  type RoomLighting,
} from "./room-lighting";
import { entityArea, resolveRoomSensors } from "./room-sensors";
import type {
  DashboardConfig,
  FloorplanConfig,
  FloorplanFloor,
  FloorplanItem,
  FloorplanItemKind,
  FloorplanOpening,
  FloorplanOpeningKind,
  FloorplanRoom,
  FloorplanWallAxis,
  HassEntity,
  HassLike,
  ServiceAction,
} from "./types";

export const minRoomSide = 0.5;
export const maxRoomSide = 50;
export const maxCoordinate = 200;

/** Rounds to the editor's 20 cm grid, without the float noise of a plain multiply. */
export function snapMeters(value: number, step = 0.2): number {
  return Math.round(Math.round(value / step) * step * 1000) / 1000;
}

export function clampDimension(value: number): number {
  return Math.min(maxRoomSide, Math.max(minRoomSide, value));
}

export function clampCoordinate(value: number): number {
  return Math.min(maxCoordinate, Math.max(-maxCoordinate, value));
}

export const minItemSide = 0.2;
export const maxItemSide = 20;

export function clampItemSide(value: number): number {
  return Math.min(maxItemSide, Math.max(minItemSide, value));
}

export const minOpeningWidth = 0.4;
export const maxOpeningWidth = 10;

export function clampOpeningWidth(value: number): number {
  return Math.min(maxOpeningWidth, Math.max(minOpeningWidth, value));
}

const openingWidths: Record<FloorplanOpeningKind, number> = {
  door: 0.8,
  window: 1.4,
};

/** The width in meters a door or a window has until the admin sets one. */
export function openingDefaultWidth(kind: FloorplanOpeningKind): number {
  return openingWidths[kind];
}

export function openingWidth(opening: FloorplanOpening): number {
  return opening.width ?? openingWidths[opening.kind];
}

export interface ItemSize {
  width: number;
  depth: number;
}

const itemSizes: Record<FloorplanItemKind, ItemSize> = {
  sofa: { width: 2.2, depth: 1.0 },
  l_sofa: { width: 2.6, depth: 1.8 },
  coffee_table: { width: 1.2, depth: 0.6 },
  dining_table: { width: 1.8, depth: 1.0 },
  bed: { width: 1.6, depth: 2.0 },
  desk: { width: 1.4, depth: 0.8 },
  kitchen_island: { width: 2.0, depth: 1.0 },
  monstera: { width: 0.6, depth: 0.6 },
  pilea: { width: 0.4, depth: 0.4 },
  rug: { width: 2.4, depth: 1.6 },
};

/** The size in meters a kind of furniture has until the admin resizes it. */
export function itemDefaultSize(kind: FloorplanItemKind): ItemSize {
  return itemSizes[kind];
}

/** A piece's own size, before its rotation. */
export function itemSize(item: FloorplanItem): ItemSize {
  const size = itemSizes[item.kind];
  return {
    width: item.width ?? size.width,
    depth: item.depth ?? size.depth,
  };
}

/**
 * The floor a piece covers, along the plan's axes: a quarter turn swaps its
 * width and depth. The editor and the drawing both size it from here.
 */
export function itemFootprint(item: FloorplanItem): ItemSize {
  const { width, depth } = itemSize(item);
  return item.rotation === 90 || item.rotation === 270
    ? { width: depth, depth: width }
    : { width, depth };
}

/**
 * Where a point of a piece stands on the floor. `lx` runs along the piece
 * from its center and `ly` toward its front; the piece turns clockwise on the
 * plan, and a flipped one is mirrored along its length first.
 */
export function itemPoint(
  item: FloorplanItem,
  lx: number,
  ly: number,
): [x: number, y: number] {
  const fx = item.flip ? -lx : lx;
  switch (item.rotation) {
    case 90:
      return [item.x - ly, item.y + fx];
    case 180:
      return [item.x - fx, item.y - ly];
    case 270:
      return [item.x + ly, item.y - fx];
    default:
      return [item.x + fx, item.y + ly];
  }
}

export interface FloorBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/**
 * The frame that shows a whole floor: its rooms, markers, furniture and openings plus
 * `padding` meters, widened to whole meters so the grid lines up with its edges.
 */
export function floorBounds(floor: FloorplanFloor, padding = 1): FloorBounds {
  const xs = [
    ...floor.rooms.flatMap((room) => [room.x, room.x + room.width]),
    ...floor.markers.map((marker) => marker.x),
    ...(floor.items ?? []).map((item) => item.x),
    ...(floor.openings ?? []).map((opening) => opening.x),
  ];
  const ys = [
    ...floor.rooms.flatMap((room) => [room.y, room.y + room.height]),
    ...floor.markers.map((marker) => marker.y),
    ...(floor.items ?? []).map((item) => item.y),
    ...(floor.openings ?? []).map((opening) => opening.y),
  ];
  if (!xs.length)
    return { minX: 0, minY: 0, maxX: 10, maxY: 8, width: 10, height: 8 };
  const minX = Math.floor(Math.min(...xs) - padding);
  const minY = Math.floor(Math.min(...ys) - padding);
  const maxX = Math.ceil(Math.max(...xs) + padding);
  const maxY = Math.ceil(Math.max(...ys) + padding);
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

type FrameStyle = Record<"left" | "top" | "width" | "height", string>;

/** Where a rectangle in meters sits in its floor's frame, as percentages. */
export function frameRect(
  bounds: FloorBounds,
  rect: { x: number; y: number; width: number; height: number },
): FrameStyle {
  return {
    left: `${((rect.x - bounds.minX) / bounds.width) * 100}%`,
    top: `${((rect.y - bounds.minY) / bounds.height) * 100}%`,
    width: `${(rect.width / bounds.width) * 100}%`,
    height: `${(rect.height / bounds.height) * 100}%`,
  };
}

/** Keeps the frame's shape and stops a tall plan at `maxHeight`. */
export function frameSize(bounds: FloorBounds, maxHeight: string) {
  return {
    aspectRatio: `${bounds.width} / ${bounds.height}`,
    maxWidth: `calc(${maxHeight} * ${bounds.width / bounds.height})`,
  };
}

export type IsoPoint = [x: number, y: number];

/**
 * Where a point in meters lands in the isometric drawing, `z` drawing units
 * above the floor. One meter runs 33.5 units across and 18.8 down.
 */
export function isoPoint(x: number, y: number, z = 0): IsoPoint {
  const round = (value: number) => Math.round(value * 10) / 10;
  return [round((x - y) * 33.5), round((x + y) * 18.8 - z)];
}

export interface IsoFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The viewBox around a floor, with room for its walls, plinth and furniture. */
export function isoFrame(bounds: FloorBounds): IsoFrame {
  const left = isoPoint(bounds.minX, bounds.maxY)[0] - 48;
  const right = isoPoint(bounds.maxX, bounds.minY)[0] + 48;
  const top = isoPoint(bounds.minX, bounds.minY)[1] - 80;
  const bottom = isoPoint(bounds.maxX, bounds.maxY)[1] + 36;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const exteriorWall = { height: 28, thickness: 0.24 };
export const partitionWall = { height: 15, thickness: 0.14 };

type Rect = Pick<FloorplanRoom, "x" | "y" | "width" | "height">;

/**
 * A room's two back walls. One that another room stands behind is a low
 * partition, so it hides little of that room.
 */
export function backWalls(rooms: readonly Rect[], room: Rect) {
  const behind = (strip: Rect) =>
    rooms.some((other) => other !== room && overlaps(strip, other));
  return {
    left: behind({ x: room.x - 0.3, y: room.y, width: 0.3, height: room.height })
      ? partitionWall
      : exteriorWall,
    top: behind({ x: room.x, y: room.y - 0.3, width: room.width, height: 0.3 })
      ? partitionWall
      : exteriorWall,
  };
}

/** The low frame an opening gets on an edge that has no back wall. */
export const openEdge = { height: 12, thickness: 0.08 };

export interface OpeningWall<T> {
  /** The room whose edge holds the opening; null when it stands alone. */
  room: T | null;
  /** Whether that edge is one of the room's two back walls. */
  back: boolean;
  height: number;
  thickness: number;
}

/**
 * The wall an opening is set in: a back wall of the room whose top or left
 * edge it sits on, tall outside and low between rooms. On a front edge, or
 * away from every room, it gets a low frame of its own.
 */
export function openingWall<T extends Rect>(
  rooms: readonly T[],
  opening: Pick<FloorplanOpening, "x" | "y" | "axis">,
): OpeningWall<T> {
  const flat = opening.axis === "horizontal";
  const line = flat ? opening.y : opening.x;
  const along = flat ? opening.x : opening.y;
  const on = (room: T, far: boolean) => {
    const start = flat ? room.x : room.y;
    const depth = flat ? room.height : room.width;
    const edge = (flat ? room.y : room.x) + (far ? depth : 0);
    return (
      Math.abs(edge - line) < 0.05 &&
      along >= start - 0.05 &&
      along <= start + (flat ? room.width : room.height) + 0.05
    );
  };
  // The last drawn room wins, as in `roomAt`.
  const last = (far: boolean) =>
    [...rooms].reverse().find((room) => on(room, far));
  const back = last(false);
  if (back)
    return {
      room: back,
      back: true,
      ...backWalls(rooms, back)[flat ? "top" : "left"],
    };
  return {
    room: last(true) ?? null,
    back: false,
    ...openEdge,
  };
}

export type RoomCorner = "nw" | "ne" | "sw" | "se";

/** One side of a resize: `moved` says whether the dragged corner is at its start. */
function resizeSide(start: number, size: number, delta: number, moved: boolean) {
  if (!moved) return { start, size: clampDimension(snapMeters(size + delta)) };
  const end = start + size;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const next = round(
    clampCoordinate(end - clampDimension(snapMeters(size - delta))),
  );
  return { start: next, size: round(end - next) };
}

/**
 * A room dragged by one corner, `dx` and `dy` meters from where it was. The
 * opposite corner stays in place and each side changes in steps of 20 cm.
 */
export function resizeRoomFromCorner(
  room: Rect,
  corner: RoomCorner,
  dx: number,
  dy: number,
): Rect {
  const across = resizeSide(room.x, room.width, dx, corner.endsWith("w"));
  const down = resizeSide(room.y, room.height, dy, corner.startsWith("n"));
  return {
    x: across.start,
    y: down.start,
    width: across.size,
    height: down.size,
  };
}

/** How near a wall an opening must be dropped to land on it, in meters. */
export const wallSnapDistance = 0.6;

/**
 * Where a door or a window dropped at a point belongs: on the nearest wall of
 * any room within reach, turned along it. Away from every wall it keeps its
 * orientation and lands on the grid.
 */
export function snapOpeningToWall(
  rooms: readonly Rect[],
  x: number,
  y: number,
  fallbackAxis: FloorplanWallAxis,
): { x: number; y: number; axis: FloorplanWallAxis } {
  const within = (value: number, start: number, size: number) =>
    Math.min(start + size, Math.max(start, value));
  let best: { x: number; y: number; axis: FloorplanWallAxis } | null = null;
  let nearest = wallSnapDistance;
  for (const room of rooms) {
    const px = within(x, room.x, room.width);
    const py = within(y, room.y, room.height);
    const walls = [
      { axis: "horizontal", x: px, y: room.y },
      { axis: "horizontal", x: px, y: room.y + room.height },
      { axis: "vertical", x: room.x, y: py },
      { axis: "vertical", x: room.x + room.width, y: py },
    ] as const;
    for (const wall of walls) {
      const distance = Math.hypot(x - wall.x, y - wall.y);
      // A small margin keeps float noise from choosing between equal walls.
      if (distance > nearest || (best && distance > nearest - 1e-9)) continue;
      nearest = distance;
      best = wall;
    }
  }
  if (!best)
    return {
      x: clampCoordinate(snapMeters(x)),
      y: clampCoordinate(snapMeters(y)),
      axis: fallbackAxis,
    };
  return best.axis === "horizontal"
    ? { x: clampCoordinate(snapMeters(best.x)), y: best.y, axis: best.axis }
    : { x: best.x, y: clampCoordinate(snapMeters(best.y)), axis: best.axis };
}

export function formatMeters(value: number, language: string): string {
  return new Intl.NumberFormat(locale(language), {
    maximumFractionDigits: 2,
  }).format(value);
}

const overlaps = (
  a: Pick<FloorplanRoom, "x" | "y" | "width" | "height">,
  b: Pick<FloorplanRoom, "x" | "y" | "width" | "height">,
) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/**
 * Where a new room goes: against the right wall of the rightmost room, level
 * with the top of the plan. Near the coordinate limit it starts a new row
 * under the plan instead.
 */
export function nextRoomPosition(
  floor: FloorplanFloor,
  width: number,
  height: number,
): { x: number; y: number } {
  if (!floor.rooms.length) return { x: 0, y: 0 };
  const grid = (value: number) => snapMeters(Math.ceil(value / 0.2 - 1e-9) * 0.2);
  const right = grid(Math.max(...floor.rooms.map((room) => room.x + room.width)));
  const top = snapMeters(Math.min(...floor.rooms.map((room) => room.y)));
  const beside = { x: right, y: top, width, height };
  if (
    right + width <= maxCoordinate &&
    !floor.rooms.some((room) => overlaps(beside, room))
  )
    return { x: right, y: top };
  return {
    x: clampCoordinate(
      snapMeters(Math.min(...floor.rooms.map((room) => room.x))),
    ),
    y: clampCoordinate(
      grid(Math.max(...floor.rooms.map((room) => room.y + room.height))),
    ),
  };
}

/** The room a point sits in; the last drawn one wins where rooms overlap. */
export function roomAt<T extends Pick<FloorplanRoom, "x" | "y" | "width" | "height">>(
  rooms: readonly T[],
  x: number,
  y: number,
): T | null {
  for (let index = rooms.length - 1; index >= 0; index -= 1) {
    const room = rooms[index];
    if (
      x >= room.x &&
      x <= room.x + room.width &&
      y >= room.y &&
      y <= room.y + room.height
    )
      return room;
  }
  return null;
}

/** The first `prefix-n` id that `taken` does not hold. */
export function freeId(prefix: string, taken: readonly string[]): string {
  let index = 1;
  while (taken.includes(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

/** The plan an admin starts from: one empty floor per Home Assistant floor. */
export function defaultFloorplan(hass: HassLike): FloorplanConfig {
  const floors = Object.values(hass.floors ?? {})
    .filter(
      (floor) =>
        floor.name.trim() &&
        floor.floor_id.length > 0 &&
        floor.floor_id.length <= 100,
    )
    .slice(0, 20);
  return {
    floors: floors.length
      ? floors.map((floor) => ({
          id: floor.floor_id,
          name: floor.name.trim().slice(0, 100),
          rooms: [],
          markers: [],
        }))
      : [
          {
            id: "floor-1",
            name: messages(hass.language).floorplanGroundFloor,
            rooms: [],
            markers: [],
          },
        ],
  };
}

/**
 * Detaches `area_id` from floorplan rooms whose Home Assistant area was
 * deleted, keeping a visible label so saving any dashboard setting succeeds.
 */
export function pruneMissingFloorplanAreas(
  floorplan: FloorplanConfig,
  areas: HassLike["areas"],
): FloorplanConfig {
  return {
    floors: floorplan.floors.map((floor) => ({
      ...floor,
      rooms: floor.rooms.map((room) => {
        if (!room.area_id || areas[room.area_id]) return room;
        const { area_id, ...rest } = room;
        return {
          ...rest,
          label: rest.label?.trim().slice(0, 100) || area_id.slice(0, 100),
        };
      }),
    })),
  };
}

/**
 * The draft as it is saved: names trimmed, an empty label dropped in favor of
 * the area name, and a fallback name where the admin left none.
 */
export function normalizeFloorplan(
  floorplan: FloorplanConfig,
  language: string,
  areas?: HassLike["areas"],
): FloorplanConfig {
  const t = messages(language);
  const cleaned = areas
    ? pruneMissingFloorplanAreas(floorplan, areas)
    : floorplan;
  return {
    floors: cleaned.floors.map(({ items, openings, ...floor }, index) => ({
      ...floor,
      name: floor.name.trim().slice(0, 100) || t.floorplanNewFloor(index + 1),
      rooms: floor.rooms.map(({ label, ...room }) => {
        const name =
          label?.trim().slice(0, 100) ||
          (room.area_id ? "" : t.floorplanRoomFallback);
        return {
          ...room,
          x: clampCoordinate(room.x),
          y: clampCoordinate(room.y),
          width: clampDimension(room.width),
          height: clampDimension(room.height),
          ...(name && { label: name }),
        };
      }),
      markers: floor.markers.map((marker) => ({
        ...marker,
        x: clampCoordinate(marker.x),
        y: clampCoordinate(marker.y),
      })),
      ...(items?.length && {
        items: items.map(({ width, depth, rotation, ...item }) => ({
          ...item,
          x: clampCoordinate(item.x),
          y: clampCoordinate(item.y),
          ...(width !== undefined && { width: clampItemSide(width) }),
          ...(depth !== undefined && { depth: clampItemSide(depth) }),
          ...(rotation && { rotation }),
        })),
      }),
      ...(openings?.length && {
        openings: openings.map(({ width, ...opening }) => ({
          ...opening,
          x: clampCoordinate(opening.x),
          y: clampCoordinate(opening.y),
          ...(width !== undefined && { width: clampOpeningWidth(width) }),
        })),
      }),
    })),
  };
}

export const markerKinds = [
  "light",
  "switch",
  "opening",
  "motion",
  "climate",
  "sensor",
  "cover",
  "other",
] as const;
export type MarkerKind = (typeof markerKinds)[number];

export const floorplanLayers = ["lights", "climate", "security"] as const;
export type FloorplanLayer = (typeof floorplanLayers)[number];

/** The layer a marker shows on; a kind without one shows on every layer. */
export const markerLayer: Record<MarkerKind, FloorplanLayer | null> = {
  light: "lights",
  switch: "lights",
  cover: "lights",
  climate: "climate",
  sensor: "climate",
  opening: "security",
  motion: "security",
  other: null,
};

const openingClasses = ["door", "window", "garage_door", "opening"];
const motionClasses = ["motion", "occupancy", "presence"];
const climateClasses = ["temperature", "humidity", "carbon_dioxide"];
const sensorClasses = [...climateClasses, "pm25", "illuminance"];

export function markerKind(
  entityId: string,
  entity: HassEntity | undefined,
): MarkerKind {
  const deviceClass: string = entity?.attributes.device_class ?? "";
  switch (entityId.split(".")[0]) {
    case "light":
      return "light";
    case "switch":
    case "input_boolean":
    case "fan":
      return "switch";
    case "cover":
      return "cover";
    case "climate":
      return "climate";
    case "binary_sensor":
      return openingClasses.includes(deviceClass)
        ? "opening"
        : motionClasses.includes(deviceClass)
          ? "motion"
          : "sensor";
    case "sensor":
      return climateClasses.includes(deviceClass) ? "climate" : "sensor";
    default:
      return "other";
  }
}

export const warmLight = "#f5b85c";

/** A white point's color, from Tanner Helland's fit of the black body curve. */
export function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  const channel = (value: number) =>
    Math.round(Math.min(255, Math.max(0, value)));
  return [
    channel(t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592),
    channel(
      t <= 66
        ? 99.4708025861 * Math.log(t) - 161.1195681661
        : 288.1221695283 * (t - 60) ** -0.0755148492,
    ),
    channel(
      t >= 66
        ? 255
        : t <= 19
          ? 0
          : 138.5177312231 * Math.log(t - 10) - 305.0447927307,
    ),
  ];
}

function lightColor(entity: HassEntity | undefined): string {
  const rgb: unknown = entity?.attributes.rgb_color;
  if (
    Array.isArray(rgb) &&
    rgb.length === 3 &&
    rgb.every((value) => typeof value === "number" && Number.isFinite(value))
  )
    return `rgb(${rgb.map((value) => Math.round(value)).join(", ")})`;
  const kelvin = numeric(entity?.attributes.color_temp_kelvin);
  return kelvin === null || kelvin <= 0
    ? warmLight
    : `rgb(${kelvinToRgb(kelvin).join(", ")})`;
}

/**
 * How far a temperature sits from a comfortable 21 °C, for the Climate
 * layer's tint: full strength 5 °C away on either side.
 */
export function thermalTint(
  temperature: number | null,
): { tone: "cool" | "warm"; strength: number } | null {
  if (temperature === null) return null;
  const offset = temperature - 21;
  return {
    tone: offset < 0 ? "cool" : "warm",
    strength: Math.min(1, Math.abs(offset) / 5),
  };
}

export interface FloorplanRoomView {
  id: string;
  name: string;
  /** The room page to open; null when the room has no known area. */
  areaId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  temperature: { value: number; text: string } | null;
  humidity: string | null;
  co2: { text: string; level: "good" | "fair" | "poor" } | null;
  lightsOn: number;
  lightsTotal: number;
  /** Open doors and windows. */
  open: number;
  motion: boolean;
  /** Open doors and windows plus sensors that see motion. */
  alerts: number;
  /** The room's main light and scenes; null without a group or a single light. */
  lighting: RoomLighting | null;
  /** What a tap on the room runs to switch its lights; empty without lights. */
  toggle: ServiceAction[];
}

export interface FloorplanMarkerView {
  entityId: string;
  x: number;
  y: number;
  name: string;
  kind: MarkerKind;
  active: boolean;
  available: boolean;
  /** A light's brightness from 0 to 1; null for anything else. */
  brightness: number | null;
  /** A light's color as CSS; null for anything else. */
  lightColor: string | null;
  /** A sensor or thermostat reading, such as "21.5 °C". */
  value: string | null;
  action: ServiceAction | null;
}

export interface FloorplanFloorView {
  id: string;
  name: string;
  bounds: FloorBounds;
  /** The isometric drawing's viewBox. */
  frame: IsoFrame;
  rooms: FloorplanRoomView[];
  markers: FloorplanMarkerView[];
  items: FloorplanItem[];
  openings: FloorplanOpening[];
}

export interface FloorplanView {
  floors: FloorplanFloorView[];
}

const shown = (hass: HassLike, id: string) =>
  !hass.entities[id]?.hidden && !hass.entities[id]?.entity_category;

const entityName = (hass: HassLike, id: string): string =>
  hass.states[id]?.attributes.friendly_name ?? hass.entities[id]?.name ?? id;

const noControllers: ReadonlySet<string> = new Set();

export function buildFloorplanView(
  hass: HassLike,
  config: DashboardConfig,
  controllers: ReadonlySet<string> = noControllers,
  floorplanOverride?: FloorplanConfig | null,
): FloorplanView {
  const t = messages(hass.language);
  const format = (value: number, digits: number) =>
    new Intl.NumberFormat(locale(hass.language), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  const states = Object.values(hass.states).filter((entity) =>
    shown(hass, entity.entity_id),
  );
  const ignored = new Set(config.security?.hidden_entity_ids);

  const room = (room: FloorplanRoom): FloorplanRoomView => {
    const area = room.area_id ? hass.areas[room.area_id] : undefined;
    const base = {
      id: room.id,
      name: room.label || area?.name || room.area_id || room.id,
      areaId: area?.area_id ?? null,
      x: room.x,
      y: room.y,
      width: room.width,
      height: room.height,
    };
    if (!area)
      return {
        ...base,
        temperature: null,
        humidity: null,
        co2: null,
        lightsOn: 0,
        lightsTotal: 0,
        open: 0,
        motion: false,
        alerts: 0,
        lighting: null,
        toggle: [],
      };
    const [temperature, humidity, co2] = resolveRoomSensors(
      hass,
      config.rooms?.find((entry) => entry.area_id === area.area_id) ?? {
        area_id: area.area_id,
      },
    ).map(({ entity }) => numeric(entity?.state));
    const level = airLevel(co2);
    const inArea = states.filter(
      (entity) => entityArea(hass, entity.entity_id) === area.area_id,
    );
    const lights = inArea.filter((entity) =>
      entity.entity_id.startsWith("light."),
    );
    // A group and its members would count the same lamps twice.
    const members = lights.filter(
      (entity) => !Array.isArray(entity.attributes.entity_id),
    );
    const counted = members.length ? members : lights;
    const sensors = inArea.filter(
      (entity) =>
        entity.entity_id.startsWith("binary_sensor.") &&
        entity.state === "on" &&
        !ignored.has(entity.entity_id),
    );
    const open = sensors.filter(
      (entity) => markerKind(entity.entity_id, entity) === "opening",
    ).length;
    const motion = sensors.filter(
      (entity) => markerKind(entity.entity_id, entity) === "motion",
    ).length;
    const lighting = buildRoomLighting(hass, area.area_id, controllers);
    const usable = counted.filter(
      (entity) => !["unavailable", "unknown"].includes(entity.state),
    );
    // Without a group, toggling only the lamps that are on turns the room off,
    // and toggling them all turns it on.
    const lit = usable.filter((entity) => entity.state === "on");
    return {
      ...base,
      temperature:
        temperature === null
          ? null
          : { value: temperature, text: `${format(temperature, 1)}°` },
      humidity: humidity === null ? null : `${format(humidity, 0)} %`,
      co2:
        co2 === null || level === null
          ? null
          : { text: `${format(co2, 0)} ppm`, level },
      lightsOn: counted.filter((entity) => entity.state === "on").length,
      lightsTotal: counted.length,
      open,
      motion: motion > 0,
      alerts: open + motion,
      lighting,
      toggle: lighting
        ? lighting.available
          ? [lighting.toggle]
          : []
        : (lit.length ? lit : usable).map((entity) => ({
            domain: "light",
            service: "toggle",
            entityId: entity.entity_id,
            label: entityName(hass, entity.entity_id),
          })),
    };
  };

  const marker = (entityId: string, x: number, y: number): FloorplanMarkerView => {
    const entity = hass.states[entityId];
    const kind = markerKind(entityId, entity);
    const name = entityName(hass, entityId);
    const available =
      !!entity && !["unavailable", "unknown"].includes(entity.state);
    const active =
      available &&
      (kind === "cover"
        ? ["open", "opening"].includes(entity.state)
        : entityId.startsWith("climate.")
          ? entity.state !== "off"
          : !entityId.startsWith("sensor.") && entity.state === "on");
    const brightness = numeric(entity?.attributes.brightness);
    const reading = entityId.startsWith("climate.")
      ? numeric(entity?.attributes.current_temperature)
      : entityId.startsWith("sensor.")
        ? numeric(entity?.state)
        : null;
    const unit: unknown = entityId.startsWith("climate.")
      ? "°"
      : entity?.attributes.unit_of_measurement;
    const action: ServiceAction | null = !available
      ? null
      : kind === "light"
        ? { domain: "light", service: "toggle", entityId, label: name }
        : kind === "switch"
          ? {
              domain: "homeassistant",
              service: "toggle",
              entityId,
              label: name,
            }
          : kind === "cover"
            ? active
              ? {
                  domain: "cover",
                  service: "close_cover",
                  entityId,
                  label: t.closeCover(name),
                }
              : {
                  domain: "cover",
                  service: "open_cover",
                  entityId,
                  label: t.openCover(name),
                }
            : null;
    return {
      entityId,
      x,
      y,
      name,
      kind,
      active,
      available,
      brightness:
        kind !== "light"
          ? null
          : !active
            ? 0
            : brightness === null
              ? 1
              : Math.min(1, Math.max(0, brightness / 255)),
      lightColor: kind === "light" ? lightColor(entity) : null,
      value:
        !available || reading === null
          ? null
          : [
              format(reading, Number.isInteger(reading) ? 0 : 1),
              typeof unit === "string" && unit ? unit : null,
            ]
              .filter((part) => part !== null)
              .join(unit === "°" ? "" : " "),
      action,
    };
  };

  return {
    floors: (floorplanOverride ?? config.floorplan)?.floors.map((floor) => ({
      id: floor.id,
      name: floor.name,
      bounds: floorBounds(floor),
      frame: isoFrame(floorBounds(floor, 0)),
      rooms: floor.rooms.map(room),
      markers: floor.markers.map(({ entity_id, x, y }) =>
        marker(entity_id, x, y),
      ),
      items: floor.items ?? [],
      openings: floor.openings ?? [],
    })) ?? [],
  };
}

export interface PlaceableEntity {
  id: string;
  name: string;
  kind: Exclude<MarkerKind, "other">;
  areaId: string | null;
}

const placementOrder: PlaceableEntity["kind"][] = [
  "light",
  "switch",
  "opening",
  "motion",
  "climate",
  "sensor",
  "cover",
];

/**
 * The entities an admin can put on the plan, lights first. With `areaId`,
 * only that room's entities.
 */
export function placeableEntities(
  hass: HassLike,
  areaId?: string | null,
): PlaceableEntity[] {
  const language = locale(hass.language);
  return Object.values(hass.states)
    .flatMap((entity): PlaceableEntity[] => {
      const id = entity.entity_id;
      const kind = markerKind(id, entity);
      const area = entityArea(hass, id) ?? null;
      if (
        kind === "other" ||
        !shown(hass, id) ||
        (areaId && area !== areaId) ||
        (kind === "sensor" &&
          !(
            id.startsWith("sensor.") &&
            sensorClasses.includes(entity.attributes.device_class ?? "")
          ))
      )
        return [];
      return [{ id, name: entityName(hass, id), kind, areaId: area }];
    })
    .sort(
      (a, b) =>
        placementOrder.indexOf(a.kind) - placementOrder.indexOf(b.kind) ||
        a.name.localeCompare(b.name, language) ||
        a.id.localeCompare(b.id),
    );
}
