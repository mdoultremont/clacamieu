import { isEntityDisplay } from "./room-display";
import { clampItemSide, clampOpeningWidth } from "./floorplan-limits";
import {
  floorplanItemKinds,
  floorplanOpeningKinds,
  floorplanRotations,
  floorplanWallAxes,
  vacuumSections,
  type DashboardConfig,
  type FloorplanConfig,
  type FloorplanFloor,
  type FloorplanItem,
  type FloorplanItemKind,
  type FloorplanMarker,
  type FloorplanOpening,
  type FloorplanOpeningKind,
  type FloorplanRoom,
  type FloorplanRotation,
  type FloorplanWallAxis,
  type HomeCard,
  type RoomConfig,
  type RoomEntityConfig,
  type SecurityConfig,
  type VacuumConfig,
  type VacuumSection,
} from "./types";

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const entityId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9_]+\.[a-z0-9_]+$/.test(value);

function parseCard(value: unknown): HomeCard | null {
  if (!record(value) || typeof value.id !== "string" || !value.id) return null;
  if (value.hidden !== undefined && typeof value.hidden !== "boolean")
    return null;
  const hidden = value.hidden === undefined ? {} : { hidden: value.hidden };
  const { id, type } = value;
  switch (type) {
    case "power":
      return { id, type, ...hidden };
    case "rooms":
      if (value.area_ids === undefined) return { id, type, ...hidden };
      return Array.isArray(value.area_ids) &&
        value.area_ids.every((areaId) => typeof areaId === "string" && areaId)
        ? { id, type, ...hidden, area_ids: [...new Set(value.area_ids)] }
        : null;
    case "alarm":
    case "vacuum":
      return entityId(value.entity_id) &&
        value.entity_id.startsWith(
          type === "alarm" ? "alarm_control_panel." : "vacuum.",
        )
        ? { id, type, ...hidden, entity_id: value.entity_id }
        : null;
    case "entities":
      return typeof value.title === "string" &&
        Array.isArray(value.entity_ids) &&
        value.entity_ids.every(entityId)
        ? {
            id,
            type,
            ...hidden,
            title: value.title,
            entity_ids: [...value.entity_ids],
          }
        : null;
    default:
      return null;
  }
}

function parseRoom(value: unknown): RoomConfig | null {
  if (!record(value) || typeof value.area_id !== "string" || !value.area_id)
    return null;
  if (value.hidden !== undefined && typeof value.hidden !== "boolean")
    return null;
  const room: RoomConfig = { area_id: value.area_id };
  if (value.hidden !== undefined) room.hidden = value.hidden;
  if (value.size !== undefined) {
    if (value.size !== "large" && value.size !== "small") return null;
    room.size = value.size;
  }
  for (const key of [
    "temperature_entity_id",
    "humidity_entity_id",
    "co2_entity_id",
  ] as const) {
    const override = value[key];
    if (override === undefined) continue;
    if (override !== null && !entityId(override)) return null;
    room[key] = override;
  }
  if (value.entities !== undefined) {
    const entities = parseList(
      value.entities,
      parseRoomEntity,
      (entity) => entity.entity_id,
    );
    if (!entities) return null;
    room.entities = entities;
  }
  return room;
}

function parseRoomEntity(value: unknown): RoomEntityConfig | null {
  if (
    !record(value) ||
    !entityId(value.entity_id) ||
    !isEntityDisplay(value.display)
  )
    return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  return {
    entity_id: value.entity_id,
    display: value.display,
    ...(name && { name }),
  };
}

function parseSecurity(value: unknown): SecurityConfig | null {
  const hidden = record(value)
    ? parseList(value.hidden_entity_ids, (id) => (entityId(id) ? id : null), (id) => id)
    : null;
  return hidden && { hidden_entity_ids: hidden };
}

function parseVacuum(value: unknown): VacuumConfig | null {
  const sections = record(value)
    ? parseList(
        value.sections,
        (section) =>
          vacuumSections.includes(section as VacuumSection)
            ? (section as VacuumSection)
            : null,
        (section) => section,
      )
    : null;
  return sections && { sections };
}

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const position = (value: unknown) => within(value, -200, 200);
const side = (value: unknown) => within(value, 0.5, 50);
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;

function parseFloorplanRoom(value: unknown): FloorplanRoom | null {
  if (
    !record(value) ||
    !identifier(value.id) ||
    !position(value.x) ||
    !position(value.y) ||
    !side(value.width) ||
    !side(value.height)
  )
    return null;
  if (value.area_id !== undefined && !identifier(value.area_id)) return null;
  const label = typeof value.label === "string" ? value.label.trim() : "";
  if (value.area_id === undefined && !label) return null;
  return {
    id: value.id,
    ...(value.area_id !== undefined && { area_id: value.area_id }),
    ...(label && { label }),
    x: value.x as number,
    y: value.y as number,
    width: value.width as number,
    height: value.height as number,
  };
}

function parseFloorplanMarker(value: unknown): FloorplanMarker | null {
  return record(value) &&
    entityId(value.entity_id) &&
    position(value.x) &&
    position(value.y)
    ? {
        entity_id: value.entity_id,
        x: value.x as number,
        y: value.y as number,
      }
    : null;
}

const maxFloorItems = 500;

function parseFloorplanItem(value: unknown): FloorplanItem | null {
  if (
    !record(value) ||
    !identifier(value.id) ||
    !floorplanItemKinds.includes(value.kind as FloorplanItemKind) ||
    !position(value.x) ||
    !position(value.y) ||
    (value.flip !== undefined && typeof value.flip !== "boolean") ||
    (value.width !== undefined && !finite(value.width)) ||
    (value.depth !== undefined && !finite(value.depth)) ||
    (value.rotation !== undefined &&
      !floorplanRotations.includes(value.rotation as FloorplanRotation))
  )
    return null;
  return {
    id: value.id,
    kind: value.kind as FloorplanItemKind,
    x: value.x as number,
    y: value.y as number,
    ...(value.width !== undefined && { width: clampItemSide(value.width) }),
    ...(value.depth !== undefined && { depth: clampItemSide(value.depth) }),
    ...(value.rotation !== undefined &&
      value.rotation !== 0 && { rotation: value.rotation as FloorplanRotation }),
    ...(value.flip === true && { flip: true }),
  };
}

const maxFloorOpenings = 200;

function parseFloorplanOpening(value: unknown): FloorplanOpening | null {
  if (
    !record(value) ||
    !identifier(value.id) ||
    !floorplanOpeningKinds.includes(value.kind as FloorplanOpeningKind) ||
    !floorplanWallAxes.includes(value.axis as FloorplanWallAxis) ||
    !position(value.x) ||
    !position(value.y) ||
    (value.width !== undefined && !finite(value.width))
  )
    return null;
  return {
    id: value.id,
    kind: value.kind as FloorplanOpeningKind,
    x: value.x as number,
    y: value.y as number,
    axis: value.axis as FloorplanWallAxis,
    ...(value.width !== undefined && { width: clampOpeningWidth(value.width) }),
  };
}

function parseFloor(value: unknown): FloorplanFloor | null {
  if (!record(value) || !identifier(value.id)) return null;
  const name = typeof value.name === "string" ? value.name.trim() : "";
  const rooms = parseList(value.rooms, parseFloorplanRoom, (room) => room.id);
  const markers = parseList(
    value.markers,
    parseFloorplanMarker,
    (marker) => marker.entity_id,
  );
  // A plan saved before furniture existed has no list of it.
  const items = parseList(
    value.items,
    parseFloorplanItem,
    (item) => item.id,
  )?.slice(0, maxFloorItems);
  const openings = parseList(
    value.openings,
    parseFloorplanOpening,
    (opening) => opening.id,
  )?.slice(0, maxFloorOpenings);
  return name && rooms && markers
    ? {
        id: value.id,
        name,
        rooms,
        markers,
        ...(items?.length && { items }),
        ...(openings?.length && { openings }),
      }
    : null;
}

function parseFloorplan(value: unknown): FloorplanConfig | null {
  const floors = record(value)
    ? parseList(value.floors, parseFloor, (floor) => floor.id)
    : null;
  return floors && { floors };
}

function parseList<T>(
  value: unknown,
  parse: (item: unknown) => T | null,
  key: (item: T) => string,
): T[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  return value.flatMap((entry) => {
    const item = parse(entry);
    if (!item || seen.has(key(item))) return [];
    seen.add(key(item));
    return [item];
  });
}

export function parseDashboardConfig(value: unknown): DashboardConfig {
  if (!record(value)) return { home_cards: null, rooms: null };
  const security = parseSecurity(value.security);
  const vacuum = parseVacuum(value.vacuum);
  const floorplan = parseFloorplan(value.floorplan);
  return {
    ...(typeof value.revision === "number" && { revision: value.revision }),
    home_cards: parseList(value.home_cards, parseCard, (card) => card.id),
    rooms: parseList(value.rooms, parseRoom, (room) => room.area_id),
    ...(security && { security }),
    ...(vacuum && { vacuum }),
    ...(floorplan && { floorplan }),
  };
}
