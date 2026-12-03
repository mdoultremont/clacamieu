import type { ReactNode } from "react";
import monsteraSprite from "../assets/floorplan/monstera.webp";
import pileaSprite from "../assets/floorplan/pilea.webp";
import {
  isoPoint,
  itemDefaultSize,
  itemPoint,
  itemSize,
  type IsoPoint,
} from "../floorplan-view";
import type { FloorplanItem, FloorplanItemKind } from "../types";

export const points = (corners: IsoPoint[]) =>
  corners.map(([x, y]) => `${x},${y}`).join(" ");

/**
 * Where a point of a piece lands in the drawing: `lx` within half its width,
 * `ly` within half its depth toward its front, `lz` drawing units above the
 * floor. Every part of every piece is placed through here.
 */
export function localIso(
  item: FloorplanItem,
  lx: number,
  ly: number,
  lz = 0,
): IsoPoint {
  const [x, y] = itemPoint(item, lx, ly);
  return isoPoint(x, y, lz);
}

/** A sprite's size in drawing units, and how far down it the floor point sits. */
const sprites: Partial<
  Record<
    FloorplanItemKind,
    { href: string; width: number; height: number; foot: number }
  >
> = {
  monstera: { href: monsteraSprite, width: 50, height: 59, foot: 0.84 },
  pilea: { href: pileaSprite, width: 34, height: 40, foot: 0.84 },
};

// A face that looks up, one toward +x, and the darker one toward +y.
const tones = {
  oak: ["#dfb080", "#cfa070", "#bc8d5d"],
  walnut: ["#b98a5b", "#a87a4d", "#946a40"],
  linen: ["#e8dfd3", "#d9cec0", "#c8bcac"],
  flax: ["#ddd3c5", "#cfc3b3", "#beb1a0"],
  cream: ["#f7f1e7", "#ebe2d4", "#ddd2c1"],
  white: ["#fffdf9", "#f1ebe1", "#e4dccf"],
  terracotta: ["#c46635", "#b35a2d", "#9f4f27"],
  olive: ["#6e7745", "#626a3c", "#555d33"],
  charcoal: ["#5c554e", "#4e4842", "#423d38"],
  steel: ["#dbd7d1", "#c6c1ba", "#b2ada6"],
} as const;
type Tone = keyof typeof tones;

type Rect = readonly [x0: number, y0: number, x1: number, y1: number];
type Point3 = readonly [x: number, y: number, z: number];

/** One convex part of a piece, in the piece's own space. */
interface Part {
  name: string;
  /** The floor it covers and the heights it spans, which decide when it is painted. */
  rect: Rect;
  z0: number;
  z1: number;
  draw: (item: FloorplanItem) => ReactNode;
}

interface Piece {
  parts: (Part | null)[];
  /** The floor the piece darkens under itself. */
  shadows: Rect[];
}

const inset = ([x0, y0, x1, y1]: Rect, dx: number, dy = dx): Rect => [
  x0 + dx,
  y0 + dy,
  x1 - dx,
  y1 - dy,
];
const square = (cx: number, cy: number, half: number): Rect => [
  cx - half,
  cy - half,
  cx + half,
  cy + half,
];
const corners = ([x0, y0, x1, y1]: Rect, z: number): Point3[] => [
  [x0, y0, z],
  [x1, y0, z],
  [x1, y1, z],
  [x0, y1, z],
];

const channels = (hex: string) =>
  [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));

// Heights are in drawing units; this many of them make a meter of floor.
const unitsPerMeter = 20;
// The direction toward the viewer, with heights in meters.
const toViewer: Point3 = [1, 1, (2 * 18.8) / unitsPerMeter];

/** A face's color from the way it looks: a slanted face blends its neighbors. */
function shade(tone: Tone, [nx, ny, nz]: Point3): string {
  const weights = [Math.max(nz, 0) ** 2, nx ** 2, ny ** 2];
  const total = weights[0] + weights[1] + weights[2];
  const main = weights.findIndex((weight) => weight > total * 0.995);
  if (main >= 0) return tones[tone][main];
  const mixed = [0, 1, 2].map((channel) =>
    Math.round(
      tones[tone].reduce(
        (sum, hex, index) => sum + channels(hex)[channel] * weights[index],
        0,
      ) / total,
    ),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * A block between a floor rectangle at `z0` and another at `z1`. A different
 * `top` tapers a leg or leans a cushion. `soft` rounds its edges and `bevel`
 * catches the light along the front of its top.
 */
function solid(
  name: string,
  tone: Tone,
  bottom: Rect,
  z0: number,
  z1: number,
  options: { top?: Rect; soft?: number; bevel?: boolean } = {},
): Part | null {
  const top = options.top ?? bottom;
  const rect: Rect = [
    Math.min(bottom[0], top[0]),
    Math.min(bottom[1], top[1]),
    Math.max(bottom[2], top[2]),
    Math.max(bottom[3], top[3]),
  ];
  if (
    z1 <= z0 ||
    [bottom, top].some((face) => face[2] - face[0] < 0.01 || face[3] - face[1] < 0.01)
  )
    return null;
  const low = corners(bottom, z0);
  const high = corners(top, z1);
  // Each face turns counterclockwise seen from outside.
  const faces = [
    [high[0], high[1], high[2], high[3]],
    [low[1], low[2], high[2], high[1]],
    [low[3], low[0], high[0], high[3]],
    [low[2], low[3], high[3], high[2]],
    [low[0], low[1], high[1], high[0]],
  ];
  return {
    name,
    rect,
    z0,
    z1,
    draw: (item) => {
      const hand = item.flip ? -1 : 1;
      const visible = faces.flatMap((face, index) => {
        const world = face.map(([lx, ly, lz]): Point3 => {
          const [x, y] = itemPoint(item, lx, ly);
          return [x, y, lz / unitsPerMeter];
        });
        const [a, b, c] = world;
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const normal: Point3 = [
          (u[1] * v[2] - u[2] * v[1]) * hand,
          (u[2] * v[0] - u[0] * v[2]) * hand,
          (u[0] * v[1] - u[1] * v[0]) * hand,
        ];
        const length = Math.hypot(...normal);
        const facing =
          normal[0] * toViewer[0] + normal[1] * toViewer[1] + normal[2] * toViewer[2];
        if (!length || facing / length < 1e-6) return [];
        return [
          {
            index,
            fill: shade(tone, [
              normal[0] / length,
              normal[1] / length,
              normal[2] / length,
            ]),
            shape: face.map(([lx, ly, lz]) => localIso(item, lx, ly, lz)),
          },
        ];
      });
      const lid = options.bevel
        ? visible.find((face) => face.index === 0)?.shape
        : undefined;
      const front = lid
        ? lid.reduce((best, point, index) => (point[1] > lid[best][1] ? index : best), 0)
        : 0;
      return (
        <g data-part={name}>
          {visible.map(({ index, fill, shape }) => (
            // A stroke in the face's own color rounds its corners.
            <polygon
              key={index}
              points={points(shape)}
              fill={fill}
              stroke={fill}
              strokeWidth={options.soft ?? 0.9}
              strokeLinejoin="round"
            />
          ))}
          {lid && (
            <polyline
              points={points([lid[(front + 3) % 4], lid[front], lid[(front + 1) % 4]])}
              fill="none"
              stroke="#fffaf2"
              strokeOpacity="0.5"
              strokeWidth="0.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </g>
      );
    },
  };
}

/** The floor rectangle a part's own rectangle covers once the piece is turned. */
function worldRect(item: FloorplanItem, [x0, y0, x1, y1]: Rect): Rect {
  const [ax, ay] = itemPoint(item, x0, y0);
  const [bx, by] = itemPoint(item, x1, y1);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

const flat = ([x0, y0, x1, y1]: Rect, z: number) =>
  points([
    isoPoint(x0, y0, z),
    isoPoint(x1, y0, z),
    isoPoint(x1, y1, z),
    isoPoint(x0, y1, z),
  ]);

/** A basin sunk `depth` units into a top at `z`: its far walls show, its near ones hide. */
function recess(name: string, rect: Rect, z: number, depth: number): Part {
  return {
    name,
    rect,
    z0: z,
    z1: z,
    draw: (item) => {
      const [x0, y0, x1, y1] = worldRect(item, rect);
      // A point this far toward the viewer hides one `depth` units lower.
      const hidden = depth / (2 * 18.8);
      return (
        <g data-part={name}>
          <polygon
            points={flat([x0, y0, x1, y1], z)}
            fill="#aaa399"
            stroke="#aaa399"
            strokeWidth="0.6"
            strokeLinejoin="round"
          />
          <polygon
            points={flat([x0 + hidden, y0 + hidden, x1, y1], z)}
            fill="#d6d1c9"
          />
        </g>
      );
    },
  };
}

/** A glass hob lying on a top at `z`, with its cooking zones along its length. */
function hob(name: string, rect: Rect, z: number): Part {
  const [x0, y0, x1, y1] = rect;
  const across = x1 - x0 >= y1 - y0;
  const length = across ? x1 - x0 : y1 - y0;
  const radius = Math.min(length / 4, (across ? y1 - y0 : x1 - x0) / 2) * 0.62;
  const zones = [-length / 4, length / 4].map((offset): [number, number] =>
    across
      ? [(x0 + x1) / 2 + offset, (y0 + y1) / 2]
      : [(x0 + x1) / 2, (y0 + y1) / 2 + offset],
  );
  return {
    name,
    rect,
    z0: z,
    z1: z,
    draw: (item) => (
      <g data-part={name}>
        <polygon
          points={flat(worldRect(item, rect), z)}
          fill="#4a4541"
          fillOpacity="0.92"
          stroke="#4a4541"
          strokeOpacity="0.92"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
        {zones.map(([lx, ly], index) => {
          const [cx, cy] = localIso(item, lx, ly, z);
          return (
            // A circle on the floor draws as an ellipse this much wider than tall.
            <ellipse
              key={index}
              cx={cx}
              cy={cy}
              rx={Math.round(radius * Math.SQRT2 * 33.5 * 10) / 10}
              ry={Math.round(radius * Math.SQRT2 * 18.8 * 10) / 10}
              fill="none"
              stroke="#958d84"
              strokeWidth="0.5"
            />
          );
        })}
      </g>
    ),
  };
}

function leg(name: string, cx: number, cy: number, height: number, head = 0.036) {
  return solid(name, "walnut", square(cx, cy, head * 0.6), 0, height, {
    top: square(cx, cy, head),
  });
}

/** Four tapered legs under the corners of `rect`, `margin` in from its edges. */
function legs(rect: Rect, margin: number, height: number) {
  const [x0, y0, x1, y1] = inset(rect, margin);
  const head = Math.min(0.036, margin * 0.6);
  return [
    leg("leg", x0, y0, height, head),
    leg("leg", x1, y0, height, head),
    leg("leg", x0, y1, height, head),
    leg("leg", x1, y1, height, head),
  ];
}

/** An oak top whose underside is chamfered back from its edge. */
function tabletop(rect: Rect, z: number, thickness: number) {
  const chamfer = Math.min(0.035, (rect[2] - rect[0]) / 6, (rect[3] - rect[1]) / 6);
  return [
    solid("chamfer", "oak", inset(rect, chamfer), z, z + 0.9, { top: rect }),
    solid("tabletop", "oak", rect, z + 0.9, z + 0.9 + thickness, { bevel: true }),
  ];
}

type Side = "front" | "back" | "right" | "left";

/** Maps a rectangle along a side, `u` along it and `v` outward from `edge`. */
const along =
  (side: Side, edge: number) =>
  ([u0, v0, u1, v1]: Rect): Rect =>
    side === "front"
      ? [u0, edge + v0, u1, edge + v1]
      : side === "back"
        ? [u0, -edge - v1, u1, -edge - v0]
        : side === "right"
          ? [edge + v0, u0, edge + v1, u1]
          : [-edge - v1, u0, -edge - v0, u1];

/** A chair pushed `tuck` meters under a top's edge, its back to the room. */
function chair(
  place: (rect: Rect) => Rect,
  center: number,
  width: number,
  tuck: number,
  [frame, pad]: readonly [Tone, Tone],
): Piece {
  const u0 = center - width / 2;
  const u1 = center + width / 2;
  const seat: Rect = [u0, -tuck, u1, 0.31];
  const back: Rect = [u0 + 0.02, 0.26, u1 - 0.02, 0.31];
  const chairLeg = (u: number, v: number) => {
    const rect = place(square(u, v, 0.018));
    return leg("chair-leg", (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2, 7, 0.02);
  };
  return {
    parts: [
      chairLeg(u0 + 0.04, -tuck + 0.04),
      chairLeg(u1 - 0.04, -tuck + 0.04),
      chairLeg(u0 + 0.04, 0.27),
      chairLeg(u1 - 0.04, 0.27),
      solid("chair-seat", frame, place(seat), 7, 8.4),
      solid("chair-pad", pad, place([u0 + 0.03, -tuck + 0.03, u1 - 0.03, 0.25]), 8.4, 9.3, {
        soft: 1.3,
      }),
      solid("chair-back", frame, place(back), 8.4, 16.5, {
        top: place([u0 + 0.05, 0.27, u1 - 0.05, 0.31]),
        soft: 1.5,
        bevel: true,
      }),
    ],
    shadows: [place(seat)],
  };
}

/** Seat cushions side by side from `x0` to `x1`, each with its back cushion. */
function cushions(
  x0: number,
  x1: number,
  count: number,
  seatY: readonly [number, number],
  backDepth: number,
) {
  const width = (x1 - x0) / count;
  return Array.from({ length: count }, (_, index) => {
    const from = x0 + index * width + 0.012;
    const to = x0 + (index + 1) * width - 0.012;
    const seat: Rect = [from, seatY[0], to, seatY[1]];
    return [
      solid("seat-cushion", "linen", seat, 7, 10.5, {
        top: inset(seat, 0.015),
        soft: 1.5,
        bevel: true,
      }),
      // Its front leans back, the way a cushion rests against the frame.
      solid("back-cushion", "linen", [from, seatY[0], to, seatY[0] + backDepth], 10.5, 17.5, {
        top: [from + 0.01, seatY[0], to - 0.01, seatY[0] + backDepth * 0.6],
        soft: 1.5,
      }),
    ];
  }).flat();
}

function pillow(tone: Tone, x: number, width: number, y: number, thickness: number) {
  return solid(
    "pillow",
    tone,
    [x, y + thickness * 0.3, x + width, y + thickness * 1.3],
    10.5,
    16.4,
    { top: [x + 0.02, y, x + width - 0.02, y + thickness], soft: 1.6 },
  );
}

const foot = (name: string, x: number, y: number, size: number, height: number) =>
  solid(name, "walnut", [x, y, x + size, y + size], 0, height);

function sofa(w: number, d: number): Piece {
  const [x0, y0, x1, y1] = [-w / 2, -d / 2, w / 2, d / 2];
  const arm = Math.min(0.2, w * 0.12);
  const back = Math.min(0.26, d * 0.3);
  const size = Math.min(0.08, w / 8, d / 8);
  const seatY = [y0 + back * 0.45, y1 - 0.02] as const;
  const backDepth = Math.min(0.22, (seatY[1] - seatY[0]) * 0.38);
  const inner = w - 2 * arm;
  const pillowWidth = Math.min(0.34, inner * 0.22);
  const pillowY = seatY[0] + backDepth + 0.02;
  const thickness = Math.min(0.1, (seatY[1] - pillowY) * 0.3);
  return {
    parts: [
      foot("foot", x0 + 0.04, y0 + 0.04, size, 2.4),
      foot("foot", x1 - 0.04 - size, y0 + 0.04, size, 2.4),
      foot("foot", x0 + 0.04, y1 - 0.04 - size, size, 2.4),
      foot("foot", x1 - 0.04 - size, y1 - 0.04 - size, size, 2.4),
      solid("plinth", "oak", inset([x0, y0, x1, y1], 0.02), 2.4, 4.4, { bevel: true }),
      solid("back-frame", "linen", [x0 + arm, y0, x1 - arm, seatY[0]], 4.4, 16.5, {
        soft: 1.3,
      }),
      solid("seat-base", "flax", [x0 + arm, seatY[0], x1 - arm, y1 - 0.01], 4.4, 7),
      ...[
        [x0, x0 + arm],
        [x1 - arm, x1],
      ].map(([from, to]) =>
        solid("armrest", "linen", [from, y0, to, y1], 4.4, 13.5, {
          top: inset([from, y0, to, y1], 0.015),
          soft: 1.5,
          bevel: true,
        }),
      ),
      ...cushions(x0 + arm, x1 - arm, w < 1.8 ? 2 : w < 2.6 ? 3 : 4, seatY, backDepth),
      pillow("olive", x0 + arm + 0.04, pillowWidth, pillowY, thickness),
      pillow("terracotta", x1 - arm - 0.04 - pillowWidth, pillowWidth, pillowY, thickness),
    ],
    shadows: [[x0, y0, x1, y1]],
  };
}

function cornerSofa(w: number, d: number): Piece {
  const [x0, y0, x1, y1] = [-w / 2, -d / 2, w / 2, d / 2];
  const arm = Math.min(0.2, w * 0.1);
  const back = Math.min(0.26, d * 0.3);
  const size = Math.min(0.08, w / 8, d / 8);
  // The chaise runs the full depth on the right; the seats stop at `seatFront`.
  const chaise = x1 - Math.min(1, w * 0.38);
  const seatFront = y0 + Math.min(0.95, d * 0.55);
  const seatY = [y0 + back * 0.45, seatFront - 0.02] as const;
  const backDepth = Math.min(0.22, (seatY[1] - seatY[0]) * 0.38);
  const seats = chaise - x0 - arm;
  const pillowWidth = Math.min(0.34, seats * 0.3, (x1 - chaise) * 0.45);
  const pillowY = seatY[0] + backDepth + 0.02;
  const thickness = Math.min(0.1, (seatY[1] - pillowY) * 0.3);
  const chaiseSeat: Rect = [chaise + 0.012, seatY[0], x1 - 0.012, y1 - 0.02];
  return {
    parts: [
      foot("foot", x0 + 0.04, y0 + 0.04, size, 2.4),
      foot("foot", x1 - 0.04 - size, y0 + 0.04, size, 2.4),
      foot("foot", x0 + 0.04, seatFront - 0.04 - size, size, 2.4),
      foot("foot", chaise + 0.04, y1 - 0.04 - size, size, 2.4),
      foot("foot", x1 - 0.04 - size, y1 - 0.04 - size, size, 2.4),
      solid("plinth", "oak", [x0 + 0.02, y0 + 0.02, chaise, seatFront - 0.02], 2.4, 4.4, {
        bevel: true,
      }),
      solid("plinth", "oak", [chaise, y0 + 0.02, x1 - 0.02, y1 - 0.02], 2.4, 4.4, {
        bevel: true,
      }),
      solid("back-frame", "linen", [x0 + arm, y0, x1, seatY[0]], 4.4, 16.5, {
        soft: 1.3,
      }),
      solid("seat-base", "flax", [x0 + arm, seatY[0], chaise, seatFront - 0.01], 4.4, 7),
      solid("seat-base", "flax", [chaise, seatY[0], x1, y1 - 0.01], 4.4, 7),
      solid("armrest", "linen", [x0, y0, x0 + arm, seatFront], 4.4, 13.5, {
        top: inset([x0, y0, x0 + arm, seatFront], 0.015),
        soft: 1.5,
        bevel: true,
      }),
      ...cushions(x0 + arm, chaise, seats < 1.2 ? 1 : seats < 2 ? 2 : 3, seatY, backDepth),
      solid("chaise", "linen", chaiseSeat, 7, 10.5, {
        top: inset(chaiseSeat, 0.015),
        soft: 1.5,
        bevel: true,
      }),
      solid(
        "back-cushion",
        "linen",
        [chaise + 0.012, seatY[0], x1 - 0.012, seatY[0] + backDepth],
        10.5,
        17.5,
        {
          top: [chaise + 0.022, seatY[0], x1 - 0.022, seatY[0] + backDepth * 0.6],
          soft: 1.5,
        },
      ),
      pillow("olive", x0 + arm + 0.04, pillowWidth, pillowY, thickness),
      pillow("terracotta", x1 - 0.06 - pillowWidth, pillowWidth, pillowY, thickness),
    ],
    shadows: [
      [x0, y0, chaise, seatFront],
      [chaise, y0, x1, y1],
    ],
  };
}

function coffeeTable(w: number, d: number): Piece {
  const rect: Rect = [-w / 2, -d / 2, w / 2, d / 2];
  const margin = Math.min(0.09, w * 0.15, d * 0.15);
  return {
    parts: [...legs(rect, margin, 7.2), ...tabletop(rect, 7.2, 1.4)],
    shadows: [inset(rect, 0.02)],
  };
}

function diningTable(w: number, d: number): Piece {
  const rect: Rect = [-w / 2, -d / 2, w / 2, d / 2];
  const margin = Math.min(0.1, w * 0.15, d * 0.15);
  // Chairs line the two long sides, between the legs.
  const sides: Side[] = w >= d ? ["back", "front"] : ["left", "right"];
  const [long, short] = w >= d ? [w, d] : [d, w];
  const usable = long - 2 * (margin + 0.07);
  const count = Math.min(4, Math.max(1, Math.floor(usable / 0.6)));
  const width = Math.min(0.42, usable / count - 0.05);
  const chairs =
    width < 0.2
      ? []
      : sides.flatMap((side) =>
          Array.from({ length: count }, (_, index) =>
            chair(
              along(side, short / 2),
              -usable / 2 + (usable * (index + 0.5)) / count,
              width,
              Math.min(0.12, short * 0.2),
              ["oak", "charcoal"],
            ),
          ),
        );
  return {
    parts: [
      ...legs(rect, margin, 12.4),
      ...tabletop(rect, 12.4, 1.9),
      ...chairs.flatMap((entry) => entry.parts),
    ],
    shadows: [inset(rect, 0.02), ...chairs.flatMap((entry) => entry.shadows)],
  };
}

function bed(w: number, d: number): Piece {
  const [x0, y0, x1, y1] = [-w / 2, -d / 2, w / 2, d / 2];
  const scale = Math.min(1, d / 2);
  const head = y0 + Math.max(0.04, 0.08 * scale);
  const size = Math.min(0.08, w / 8, d / 8);
  const pillowY = head + 0.07 * scale;
  const pillowDepth = 0.42 * scale;
  const count = w < 1.25 ? 1 : 2;
  const pillowWidth = (w - 0.2 - 0.06 * (count - 1)) / count;
  const duvetY = pillowY + pillowDepth + 0.1 * scale;
  return {
    parts: [
      solid("headboard", "oak", [x0, y0, x1, head], 0, 21, {
        top: [x0 + 0.01, y0, x1 - 0.01, head],
        soft: 1.3,
        bevel: true,
      }),
      foot("foot", x0 + 0.03, head + 0.03, size, 2),
      foot("foot", x1 - 0.03 - size, head + 0.03, size, 2),
      foot("foot", x0 + 0.03, y1 - 0.03 - size, size, 2),
      foot("foot", x1 - 0.03 - size, y1 - 0.03 - size, size, 2),
      solid("bed-frame", "oak", [x0, head, x1, y1], 2, 6, { bevel: true }),
      solid("mattress", "white", [x0 + 0.04, head, x1 - 0.04, y1 - 0.04], 6, 11, {
        soft: 1.4,
      }),
      ...Array.from({ length: count }, (_, index) => {
        const from = x0 + 0.1 + index * (pillowWidth + 0.06);
        const rect: Rect = [from, pillowY, from + pillowWidth, pillowY + pillowDepth];
        return solid("bed-pillow", "cream", rect, 11, 13.6, {
          top: inset(rect, 0.04),
          soft: 1.7,
        });
      }),
      solid("duvet", "terracotta", [x0 + 0.025, duvetY, x1 - 0.025, y1 - 0.03], 11, 12.8, {
        soft: 1.6,
      }),
      // The duvet's linen lining, turned down toward the pillows.
      solid(
        "duvet-fold",
        "linen",
        [x0 + 0.025, duvetY, x1 - 0.025, duvetY + 0.3 * scale],
        12.8,
        13.7,
        { soft: 1.6 },
      ),
    ],
    shadows: [[x0, y0, x1, y1]],
  };
}

function desk(w: number, d: number): Piece {
  const rect: Rect = [-w / 2, -d / 2, w / 2, d / 2];
  const margin = Math.min(0.08, w * 0.15, d * 0.15);
  const top = 12.6 + 0.9 + 1.7;
  const width = Math.min(0.44, w - 2 * margin - 0.2);
  const seat =
    width < 0.2
      ? null
      : chair(along("front", d / 2), 0, width, Math.min(0.12, d * 0.2), [
          "charcoal",
          "olive",
        ]);
  const laptop = { width: Math.min(0.32, w * 0.3), depth: Math.min(0.22, d * 0.34) };
  const lx = -w * 0.12 - laptop.width / 2;
  const ly = d * 0.06 - laptop.depth / 2;
  return {
    parts: [
      ...legs(rect, margin, 12.6),
      ...tabletop(rect, 12.6, 1.7),
      solid("laptop", "steel", [lx, ly, lx + laptop.width, ly + laptop.depth], top, top + 0.4),
      solid("laptop-screen", "charcoal", [lx, ly - 0.02, lx + laptop.width, ly], top, top + 4.2, {
        top: [lx, ly - 0.05, lx + laptop.width, ly - 0.03],
      }),
      ...(seat?.parts ?? []),
    ],
    shadows: [inset(rect, 0.02), ...(seat?.shadows ?? [])],
  };
}

function kitchenIsland(w: number, d: number): Piece {
  const rect: Rect = [-w / 2, -d / 2, w / 2, d / 2];
  const overhang = Math.min(0.06, w * 0.08, d * 0.08);
  const top = 18.2;
  const zone = (center: number, width: number, depth: number): Rect => [
    center - width / 2,
    -depth / 2,
    center + width / 2,
    depth / 2,
  ];
  return {
    parts: [
      solid("toe-kick", "flax", inset(rect, overhang * 1.5), 0, 1.6),
      solid("cabinet", "cream", inset(rect, overhang), 1.6, 16),
      solid("countertop", "oak", rect, 16, top, { bevel: true }),
      recess("sink", zone(-w * 0.22, Math.min(0.46, w * 0.24), Math.min(0.38, d * 0.46)), top, 2.2),
      hob("hob", zone(w * 0.22, Math.min(0.56, w * 0.3), Math.min(0.4, d * 0.5)), top),
    ],
    shadows: [inset(rect, overhang * 0.5)],
  };
}

const pieces: Partial<Record<FloorplanItemKind, (w: number, d: number) => Piece>> = {
  sofa,
  l_sofa: cornerSofa,
  coffee_table: coffeeTable,
  dining_table: diningTable,
  bed,
  desk,
  kitchen_island: kitchenIsland,
};

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  z0: number;
  z1: number;
}

/**
 * Back to front. A part goes before another when it lies wholly behind it,
 * left of it or under it; among the rest, the one further back (the smaller
 * x + y on the floor) goes first.
 */
function paintOrder(boxes: Box[]): number[] {
  const slack = 1e-6;
  const behind = (a: Box, b: Box) =>
    a.x1 <= b.x0 + slack || a.y1 <= b.y0 + slack || a.z1 <= b.z0 + slack;
  // Two parts apart both ways never cover each other, so neither waits.
  const before = (a: Box, b: Box) => behind(a, b) && !behind(b, a);
  const depth = (box: Box) => box.x0 + box.x1 + box.y0 + box.y1;
  const waiting = boxes.map((box, index) =>
    boxes.filter((other, at) => at !== index && before(other, box)).length,
  );
  const nearer = (a: number, b: number) =>
    depth(boxes[a]) - depth(boxes[b]) || boxes[a].z0 - boxes[b].z0 || a - b;
  const left = new Set(boxes.map((_, index) => index));
  const order: number[] = [];
  while (left.size) {
    const free = [...left].filter((index) => waiting[index] === 0);
    // Parts that wait on each other in a ring fall back to floor depth.
    const next = (free.length ? free : [...left]).reduce((best, index) =>
      nearer(index, best) < 0 ? index : best,
    );
    left.delete(next);
    order.push(next);
    for (const index of left)
      if (before(boxes[next], boxes[index])) waiting[index] -= 1;
  }
  return order;
}

function Rug({ item }: { item: FloorplanItem }) {
  const { width, depth } = itemSize(item);
  const rect: Rect = [-width / 2, -depth / 2, width / 2, depth / 2];
  const border = Math.min(0.14, width * 0.1, depth * 0.1);
  const outline = (inner: number) => {
    const [x0, y0, x1, y1] = inset(rect, inner);
    return points([
      localIso(item, x0, y0, 0.3),
      localIso(item, x1, y0, 0.3),
      localIso(item, x1, y1, 0.3),
      localIso(item, x0, y1, 0.3),
    ]);
  };
  return (
    <g data-item={item.id} data-kind="rug">
      <polygon
        points={outline(0)}
        fill="#f4ecdf"
        stroke="#f4ecdf"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <polygon
        points={outline(border)}
        fill="#ebe0cf"
        stroke="#ebe0cf"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <polygon
        data-part="stitch"
        points={outline(border * 1.9)}
        fill="none"
        stroke="#d3c5b0"
        strokeWidth="0.6"
        strokeDasharray="1.6 1.4"
        strokeLinejoin="round"
      />
    </g>
  );
}

/**
 * One piece of furniture, standing on its point of the isometric floor.
 * `contact` names the blur filter that softens the shadow under it.
 */
export function FloorplanItemArt({
  item,
  contact,
}: {
  item: FloorplanItem;
  contact?: string;
}) {
  const size = itemSize(item);
  const sprite = sprites[item.kind];
  if (sprite) {
    const [px, py] = isoPoint(item.x, item.y);
    const scale = (size.width + size.depth) / (2 * itemDefaultSize(item.kind).width);
    const width = Math.round(sprite.width * scale * 10) / 10;
    const height = Math.round(sprite.height * scale * 10) / 10;
    return (
      <image
        data-item={item.id}
        data-kind={item.kind}
        href={sprite.href}
        x={Math.round((px - width / 2) * 10) / 10}
        y={Math.round((py - height * sprite.foot) * 10) / 10}
        width={width}
        height={height}
        transform={item.flip ? `matrix(-1 0 0 1 ${2 * px} 0)` : undefined}
      />
    );
  }
  const piece = pieces[item.kind]?.(size.width, size.depth);
  if (!piece) return <Rug item={item} />;
  const parts = piece.parts.filter((part) => part !== null);
  const order = paintOrder(
    parts.map(({ rect, z0, z1 }) => {
      const [x0, y0, x1, y1] = worldRect(item, rect);
      return { x0, y0, x1, y1, z0, z1 };
    }),
  );
  return (
    <g data-item={item.id} data-kind={item.kind} data-rotation={item.rotation ?? 0}>
      <g data-part="shadow" filter={contact ? `url(#${contact})` : undefined}>
        {piece.shadows.map((rect, index) => {
          const [x0, y0, x1, y1] = worldRect(item, rect);
          return (
            <polygon
              key={index}
              points={flat([x0 + 0.05, y0 + 0.05, x1 + 0.06, y1 + 0.06], 0)}
              fill="var(--plan-contact)"
            />
          );
        })}
      </g>
      {order.map((index) => (
        <g key={index}>{parts[index].draw(item)}</g>
      ))}
    </g>
  );
}
