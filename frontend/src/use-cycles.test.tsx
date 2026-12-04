import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cycleHistoryMs, type CycleState } from "./cycle-view";
import type { HassLike } from "./types";
import { useCycles, withLiveSample } from "./use-cycles";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const minute = 60_000;
const start = Date.UTC(2026, 10, 8, 9, 0);
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start + 20 * minute);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.useRealTimers();
});

describe("withLiveSample", () => {
  it("adds a new reading and drops those older than the history window", () => {
    const now = start + cycleHistoryMs + minute;
    const kept = { at: start + 2 * minute, watts: 40 };
    expect(
      withLiveSample([{ at: start, watts: 3 }, kept], { at: now, watts: 900 }, now),
    ).toEqual([kept, { at: now, watts: 900 }]);
  });
  it("keeps the same list when the reading is already the last one", () => {
    const samples = [{ at: start, watts: 3 }];
    expect(withLiveSample(samples, { at: start, watts: 3 }, start + minute)).toBe(
      samples,
    );
  });
});

describe("useCycles", () => {
  it("keeps the running cycle when a later history read fails", async () => {
    const callWS = vi
      .fn()
      .mockResolvedValueOnce({
        "sensor.washer_power": [
          { s: "0.3", lu: start / 1000 },
          { s: "2000", lu: (start + 10 * minute) / 1000 },
        ],
      })
      .mockRejectedValue(new Error("connection lost"));
    const hass = {
      states: {
        "sensor.washer_power": {
          entity_id: "sensor.washer_power",
          state: "2000",
          attributes: { unit_of_measurement: "W" },
          last_changed: new Date(start + 10 * minute).toISOString(),
          last_updated: "",
          context: { id: "test", parent_id: null, user_id: null },
        },
      },
      callWS,
    } as unknown as HassLike;
    let cycles: Record<string, CycleState> = {};
    function Probe() {
      cycles = useCycles(
        hass,
        [
          {
            entityId: "switch.washer",
            plug: {
              id: "washer",
              powerId: "sensor.washer_power",
              energyId: null,
              watts: 2000,
            } as never,
            tracker: null,
          },
        ],
        new Date(),
      );
      return null;
    }
    const container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root.render(<Probe />));
    expect(cycles["switch.washer"]).toMatchObject({
      status: "running",
      since: start + 10 * minute,
    });
    await act(async () => vi.advanceTimersByTimeAsync(5 * minute));
    expect(callWS).toHaveBeenCalledTimes(2);
    await act(async () => root.render(<Probe />));
    expect(cycles["switch.washer"]).toMatchObject({
      status: "running",
      since: start + 10 * minute,
    });
  });
});
