import type { FloorplanConfig, HassLike } from "./types";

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
