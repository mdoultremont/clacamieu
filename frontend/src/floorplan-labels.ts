/** A label to place: its ideal center and its size, in pixels. */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface LabelSize {
  width: number;
  height: number;
}

/** Narrower than this, the plan draws its room labels in their compact form. */
export const compactPlanWidth = 440;

const metrics = {
  regular: { name: 11, summary: 10, lines: [16, 14], padX: 8, max: 128 },
  compact: { name: 10.5, summary: 9.5, lines: [14, 12], padX: 6, max: 112 },
} as const;

/**
 * The box a room label takes. The label is drawn at exactly this width, so
 * the placement and the picture agree without measuring the text.
 */
export function roomLabelSize(
  name: string,
  summary: string | null,
  compact: boolean,
  selected = false,
): LabelSize {
  const m = metrics[compact ? "compact" : "regular"];
  const text = Math.max(
    name.length * m.name * 0.72,
    (summary?.length ?? 0) * m.summary * 0.56,
  );
  return {
    width: Math.min(
      selected ? Infinity : m.max,
      Math.ceil(text) + m.padX * 2 + 6,
    ),
    // Vertical padding and border add 6 px.
    height: m.lines[0] + (summary ? m.lines[1] : 0) + 6,
  };
}

/**
 * Moves overlapping labels apart inside `bounds` and returns each label's
 * center. Two labels that collide slide along the axis that needs the shorter
 * move, half each, which for wide labels stacks them. The same input always
 * gives the same placement.
 */
export function placeLabels(
  labels: readonly LabelBox[],
  bounds: LabelSize,
  gap = 4,
  selectedId?: string,
): Map<string, { x: number; y: number }> {
  const clamp = (value: number, size: number, limit: number) =>
    size >= limit
      ? limit / 2
      : Math.min(limit - size / 2, Math.max(size / 2, value));
  const spots = labels.map((label) => ({
    x: clamp(label.x, label.width, bounds.width),
    y: clamp(label.y, label.height, bounds.height),
  }));
  for (let pass = 0; pass < 200; pass += 1) {
    let moved = false;
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) {
        const a = spots[i];
        const b = spots[j];
        const overlapX =
          (labels[i].width + labels[j].width) / 2 + gap - Math.abs(a.x - b.x);
        const overlapY =
          (labels[i].height + labels[j].height) / 2 + gap - Math.abs(a.y - b.y);
        if (overlapX <= 0.01 || overlapY <= 0.01) continue;
        moved = true;
        const share =
          labels[i].id === selectedId
            ? 0
            : labels[j].id === selectedId
              ? 1
              : 0.5;
        if (overlapY <= overlapX) {
          // Labels at the same height split by their order in the list.
          const up = a.y < b.y || (a.y === b.y && i < j) ? -1 : 1;
          a.y += up * overlapY * share;
          b.y -= up * overlapY * (1 - share);
        } else {
          const left = a.x < b.x || (a.x === b.x && i < j) ? -1 : 1;
          a.x += left * overlapX * share;
          b.x -= left * overlapX * (1 - share);
        }
      }
    }
    labels.forEach((label, index) => {
      spots[index].x = clamp(spots[index].x, label.width, bounds.width);
      spots[index].y = clamp(spots[index].y, label.height, bounds.height);
    });
    if (!moved) break;
  }
  return new Map(labels.map((label, index) => [label.id, spots[index]]));
}
