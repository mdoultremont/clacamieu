import { describe, expect, it } from "vitest";
import {
  placeLabels,
  roomLabelSize,
  type LabelBox,
} from "./floorplan-labels";

function overlaps(labels: LabelBox[], spots: Map<string, { x: number; y: number }>) {
  const pairs: string[] = [];
  labels.forEach((a, i) =>
    labels.slice(i + 1).forEach((b) => {
      const p = spots.get(a.id)!;
      const q = spots.get(b.id)!;
      if (
        Math.abs(p.x - q.x) < (a.width + b.width) / 2 &&
        Math.abs(p.y - q.y) < (a.height + b.height) / 2
      )
        pairs.push(`${a.id}/${b.id}`);
    }),
  );
  return pairs;
}
const inside = (
  labels: LabelBox[],
  spots: Map<string, { x: number; y: number }>,
  bounds: { width: number; height: number },
) =>
  labels.every((label) => {
    const { x, y } = spots.get(label.id)!;
    return (
      x - label.width / 2 >= 0 &&
      x + label.width / 2 <= bounds.width &&
      y - label.height / 2 >= 0 &&
      y + label.height / 2 <= bounds.height
    );
  });

/** Seven rooms of a flat on a phone, where the unplaced labels pile up. */
function flat(compact: boolean): LabelBox[] {
  const rooms: [string, string | null, number, number][] = [
    ["Chambre", "Éteint", 205, 150],
    ["Salle de bain", null, 164, 159],
    ["Toilette", null, 151, 171],
    ["Entrée", "Éteint", 149, 200],
    ["Chambre Clara", "Éteint", 89, 215],
    ["Living", "Éteint", 147, 248],
    ["Cuisine", null, 246, 192],
  ];
  return rooms.map(([name, summary, x, y]) => ({
    id: name,
    x,
    y,
    ...roomLabelSize(name, summary, compact),
  }));
}

describe("room label placement", () => {
  it("separates the labels of a crowded phone-sized plan", () => {
    const bounds = { width: 350, height: 300 };
    const labels = flat(true);
    // The anchors alone collide, as on the unplaced plan.
    expect(
      overlaps(labels, new Map(labels.map((label) => [label.id, label]))),
    ).not.toEqual([]);
    const spots = placeLabels(labels, bounds);
    expect(overlaps(labels, spots)).toEqual([]);
    expect(inside(labels, spots, bounds)).toBe(true);
    // Nothing drifts far from the room it names.
    for (const label of labels) {
      const spot = spots.get(label.id)!;
      expect(Math.hypot(spot.x - label.x, spot.y - label.y)).toBeLessThan(48);
    }
  });
  it("leaves labels that already stand apart where they are", () => {
    const labels: LabelBox[] = [
      { id: "a", x: 100, y: 100, width: 60, height: 22 },
      { id: "b", x: 300, y: 200, width: 60, height: 36 },
    ];
    expect([...placeLabels(labels, { width: 700, height: 500 })]).toEqual([
      ["a", { x: 100, y: 100 }],
      ["b", { x: 300, y: 200 }],
    ]);
  });
  it("gives the same placement for the same input", () => {
    const bounds = { width: 350, height: 300 };
    expect([...placeLabels(flat(true), bounds)]).toEqual([
      ...placeLabels(flat(true), bounds),
    ]);
  });
  it("splits two labels on the same spot and keeps both in bounds", () => {
    const labels: LabelBox[] = [
      { id: "a", x: 10, y: 5, width: 60, height: 22 },
      { id: "b", x: 10, y: 5, width: 60, height: 22 },
    ];
    const bounds = { width: 200, height: 200 };
    const spots = placeLabels(labels, bounds);
    expect(overlaps(labels, spots)).toEqual([]);
    expect(inside(labels, spots, bounds)).toBe(true);
    expect(spots.get("a")!.y).toBeLessThan(spots.get("b")!.y);
  });
  it("sizes a compact label smaller and caps a long name", () => {
    const regular = roomLabelSize("Chambre Clara", "Éteint", false);
    const compact = roomLabelSize("Chambre Clara", "Éteint", true);
    expect(compact.width).toBeLessThan(regular.width);
    expect(compact.height).toBeLessThan(regular.height);
    expect(roomLabelSize("Living", null, false).height).toBeLessThan(
      regular.height,
    );
    expect(roomLabelSize("A".repeat(60), null, false).width).toBe(128);
  });
});
