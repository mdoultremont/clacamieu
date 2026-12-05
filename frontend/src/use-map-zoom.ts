import { useEffect, useState, type RefObject } from "react";
import {
  fitted,
  panBy,
  toggleZoom,
  zoomAt,
  type MapZoom,
  type Point,
} from "./map-zoom";

/**
 * Pinch or Ctrl+scroll zooms the map inside its frame, a drag or scroll pans a
 * zoomed map, and a double tap toggles between the fitted map and a closer look.
 * A fitted map leaves vertical drags to the page.
 */
export function useMapZoom(
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  /** Returns the map to its fit whenever this value changes. */
  resetKey?: unknown,
): MapZoom {
  const [zoom, setZoom] = useState(fitted);
  useEffect(() => {
    const element = ref.current;
    setZoom(fitted);
    if (!element || !enabled) return;
    let current = fitted;
    const update = (next: (zoom: MapZoom) => MapZoom) => {
      current = next(current);
      setZoom(current);
    };
    const frame = () => ({
      width: element.clientWidth,
      height: element.clientHeight,
    });
    const local = (event: PointerEvent | WheelEvent): Point => {
      const box = element.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    };
    const pointers = new Map<number, Point>();
    let start: Point | null = null;
    let moved = false;
    let lastTap: { time: number; point: Point } | null = null;

    const capture = (id: number) => {
      try {
        element.setPointerCapture(id);
      } catch {
        // The browser may already have canceled the pointer.
      }
    };
    const down = (event: PointerEvent) => {
      // A mouse released outside the frame never sent its pointerup here.
      if (event.pointerType !== "touch") pointers.clear();
      pointers.set(event.pointerId, local(event));
      if (pointers.size === 1) {
        start = local(event);
        moved = false;
      }
    };
    const move = (event: PointerEvent) => {
      const previous = pointers.get(event.pointerId);
      if (!previous) return;
      if (event.pointerType !== "touch" && event.buttons === 0) {
        up(event);
        return;
      }
      const point = local(event);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pointers.set(event.pointerId, point);
        const [c, d] = [...pointers.values()];
        const before = Math.hypot(a.x - b.x, a.y - b.y);
        const after = Math.hypot(c.x - d.x, c.y - d.y);
        const from = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const to = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 };
        if (!moved) {
          moved = true;
          for (const id of pointers.keys()) capture(id);
        }
        update((zoom) =>
          panBy(
            zoomAt(zoom, before ? after / before : 1, to, frame()),
            { x: to.x - from.x, y: to.y - from.y },
            frame(),
          ),
        );
        return;
      }
      pointers.set(event.pointerId, point);
      if (pointers.size !== 1 || current.scale === 1 || !start) return;
      if (!moved) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < 6) return;
        moved = true;
        capture(event.pointerId);
      }
      update((zoom) =>
        panBy(
          zoom,
          { x: point.x - previous.x, y: point.y - previous.y },
          frame(),
        ),
      );
    };
    const up = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size) return;
      if (moved) window.setTimeout(() => (moved = false));
      const tapped =
        event.type === "pointerup" &&
        !moved &&
        !(event.target as Element).closest("button, [role='button']");
      if (!tapped) return;
      const point = local(event);
      if (
        lastTap &&
        event.timeStamp - lastTap.time < 300 &&
        Math.hypot(point.x - lastTap.point.x, point.y - lastTap.point.y) < 30
      ) {
        lastTap = null;
        update((zoom) => toggleZoom(zoom, point, frame()));
      } else lastTap = { time: event.timeStamp, point };
    };
    // A drag that ends on a room pin moves the map; it does not choose the room.
    const click = (event: MouseEvent) => {
      if (!moved) return;
      event.stopPropagation();
      event.preventDefault();
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        update((zoom) =>
          zoomAt(zoom, Math.exp(-event.deltaY / 100), local(event), frame()),
        );
      } else if (current.scale > 1) {
        const next = panBy(
          current,
          { x: -event.deltaX, y: -event.deltaY },
          frame(),
        );
        // At the map's edge the page scrolls instead.
        if (next.x === current.x && next.y === current.y) return;
        event.preventDefault();
        update(() => next);
      }
    };
    // Focusing an off-screen pin scrolls the clipped frame; pan there instead.
    const scroll = () => {
      const offset = { x: -element.scrollLeft, y: -element.scrollTop };
      element.scrollLeft = 0;
      element.scrollTop = 0;
      update((zoom) => panBy(zoom, offset, frame()));
    };
    const resize = new ResizeObserver(() =>
      update((zoom) => panBy(zoom, { x: 0, y: 0 }, frame())),
    );
    resize.observe(element);
    element.addEventListener("scroll", scroll);
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener("click", click, true);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => {
      resize.disconnect();
      element.removeEventListener("scroll", scroll);
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
      element.removeEventListener("click", click, true);
      element.removeEventListener("wheel", wheel);
    };
  }, [ref, enabled, resetKey]);
  return zoom;
}
