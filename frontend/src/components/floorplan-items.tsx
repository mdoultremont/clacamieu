import coffeeTableSprite from "../assets/floorplan/coffee_table.webp";
import monsteraSprite from "../assets/floorplan/monstera.webp";
import pileaSprite from "../assets/floorplan/pilea.webp";
import sofaSprite from "../assets/floorplan/sofa.webp";
import { isoPoint, type IsoPoint } from "../floorplan-view";
import type { FloorplanItem, FloorplanItemKind } from "../types";

export const points = (corners: IsoPoint[]) =>
  corners.map(([x, y]) => `${x},${y}`).join(" ");

/** A sprite's size in drawing units, and how far down it the floor point sits. */
const sprites: Partial<
  Record<
    FloorplanItemKind,
    { href: string; width: number; height: number; foot: number }
  >
> = {
  sofa: { href: sofaSprite, width: 148, height: 95, foot: 0.62 },
  coffee_table: { href: coffeeTableSprite, width: 64, height: 53, foot: 0.62 },
  monstera: { href: monsteraSprite, width: 50, height: 59, foot: 0.84 },
  pilea: { href: pileaSprite, width: 34, height: 40, foot: 0.84 },
};

// Top, the face toward +x, and the darker face toward +y.
const tones = {
  oak: ["#dcb98f", "#c9a377", "#b78f63"],
  cream: ["#f6f0e6", "#e6dccd", "#d8ccba"],
  white: ["#fffdf9", "#efe9df", "#e2dacd"],
  terracotta: ["#cf8a66", "#bb7654", "#a66648"],
} as const;

/** A box around an offset from the item's center: meters across, units high. */
type Part = [
  dx: number,
  dy: number,
  width: number,
  depth: number,
  from: number,
  to: number,
  tone: keyof typeof tones,
];

// Each list is in painting order, back to front.
const furniture: Partial<Record<FloorplanItemKind, Part[]>> = {
  dining_table: [
    [0, -0.7, 1.4, 0.32, 0, 8, "cream"],
    [-0.8, -0.35, 0.08, 0.08, 0, 13, "oak"],
    [0.8, -0.35, 0.08, 0.08, 0, 13, "oak"],
    [-0.8, 0.35, 0.08, 0.08, 0, 13, "oak"],
    [0.8, 0.35, 0.08, 0.08, 0, 13, "oak"],
    [0, 0, 1.8, 0.9, 13, 15.5, "oak"],
    [0, 0.7, 1.4, 0.32, 0, 8, "cream"],
  ],
  bed: [
    [0, -1, 1.6, 0.1, 0, 20, "oak"],
    [0, 0, 1.6, 2, 0, 5, "oak"],
    [0, 0.02, 1.5, 1.9, 5, 11, "white"],
    [-0.38, -0.65, 0.6, 0.38, 11, 14, "cream"],
    [0.38, -0.65, 0.6, 0.38, 11, 14, "cream"],
    [0, 0.35, 1.52, 1.25, 11, 12.5, "terracotta"],
  ],
  desk: [
    [-0.62, -0.28, 0.08, 0.08, 0, 13, "oak"],
    [-0.62, 0.28, 0.08, 0.08, 0, 13, "oak"],
    [0.45, 0, 0.4, 0.6, 0, 13, "cream"],
    [0, 0, 1.4, 0.7, 13, 15.5, "oak"],
    [0, 0.65, 0.42, 0.42, 0, 8, "terracotta"],
  ],
  kitchen_island: [
    [0, 0, 1.7, 0.8, 0, 16, "cream"],
    [0, 0, 1.9, 1, 16, 18.5, "oak"],
  ],
};

const rug = { width: 2.4, depth: 1.6 };

function rectangle(
  item: FloorplanItem,
  [dx, dy, width, depth]: readonly [number, number, number, number],
) {
  // Mirroring the drawing left to right swaps the two floor axes.
  const [ox, oy, w, d] = item.flip
    ? [dy, dx, depth, width]
    : [dx, dy, width, depth];
  return {
    x0: item.x + ox - w / 2,
    x1: item.x + ox + w / 2,
    y0: item.y + oy - d / 2,
    y1: item.y + oy + d / 2,
  };
}

const outline = (
  { x0, x1, y0, y1 }: ReturnType<typeof rectangle>,
  z: number,
) =>
  points([
    isoPoint(x0, y0, z),
    isoPoint(x1, y0, z),
    isoPoint(x1, y1, z),
    isoPoint(x0, y1, z),
  ]);

/** One piece of furniture, standing on its point of the isometric floor. */
export function FloorplanItemArt({ item }: { item: FloorplanItem }) {
  const sprite = sprites[item.kind];
  const [px, py] = isoPoint(item.x, item.y);
  if (sprite)
    return (
      <image
        data-item={item.id}
        href={sprite.href}
        x={px - sprite.width / 2}
        y={py - sprite.height * sprite.foot}
        width={sprite.width}
        height={sprite.height}
        transform={item.flip ? `matrix(-1 0 0 1 ${2 * px} 0)` : undefined}
      />
    );
  if (item.kind === "rug")
    return (
      <g data-item={item.id}>
        <polygon
          points={outline(rectangle(item, [0, 0, rug.width, rug.depth]), 0.3)}
          fill="#f7f0e4"
          stroke="#f7f0e4"
          strokeWidth="3"
          strokeLinejoin="round"
        />
        <polygon
          points={outline(
            rectangle(item, [0, 0, rug.width - 0.4, rug.depth - 0.4]),
            0.3,
          )}
          fill="#ecdcc6"
          stroke="#ecdcc6"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </g>
    );
  const parts = furniture[item.kind] ?? [];
  return (
    <g data-item={item.id}>
      {parts.map((part, index) => {
        if (part[4] > 0) return null;
        const { x0, x1, y0, y1 } = rectangle(item, [
          part[0],
          part[1],
          part[2],
          part[3],
        ]);
        return (
          <polygon
            key={index}
            points={outline(
              { x0: x0 + 0.1, x1: x1 + 0.1, y0: y0 + 0.1, y1: y1 + 0.1 },
              0,
            )}
            fill="var(--plan-shadow)"
          />
        );
      })}
      {parts.map(([dx, dy, width, depth, from, to, tone], index) => {
        const box = rectangle(item, [dx, dy, width, depth]);
        const [top, light, dark] = tones[tone];
        const faces = [
          [
            dark,
            points([
              isoPoint(box.x0, box.y1, to),
              isoPoint(box.x1, box.y1, to),
              isoPoint(box.x1, box.y1, from),
              isoPoint(box.x0, box.y1, from),
            ]),
          ],
          [
            light,
            points([
              isoPoint(box.x1, box.y0, to),
              isoPoint(box.x1, box.y1, to),
              isoPoint(box.x1, box.y1, from),
              isoPoint(box.x1, box.y0, from),
            ]),
          ],
          [top, outline(box, to)],
        ];
        return faces.map(([fill, shape], face) => (
          // A stroke in the face's own color rounds its corners.
          <polygon
            key={`${index}-${face}`}
            points={shape}
            fill={fill}
            stroke={fill}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        ));
      })}
    </g>
  );
}
