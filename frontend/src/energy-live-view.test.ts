import { describe, expect, it, vi } from "vitest";
import {
  buildEnergyLiveView,
  computeNightlyBaseload,
  resolveLivePricePerKwh,
} from "./energy-live-view";
import type { EnergyPrefs, StatisticPoint } from "./energy-view";
import type { DashboardConfig, HassEntity, HassLike } from "./types";
import { loadNightlyBaseload } from "./use-energy-live";

function fixture(loads: number[]) {
  const hass = {
    states: {},
    entities: {},
    devices: {},
    areas: {},
    language: "en",
  } as HassLike;
  const config: DashboardConfig = { rooms: [], home_cards: null };
  function sensor(
    id: string,
    device: string,
    value: string,
    attrs: HassEntity["attributes"] = {},
  ) {
    hass.entities[id] = { entity_id: id, device_id: device };
    hass.states[id] = {
      entity_id: id,
      state: value,
      attributes: attrs,
    } as HassEntity;
  }
  loads.forEach((value, i) => {
    const id = "load" + i;
    hass.areas[id] = { area_id: id, name: "Room " + i, icon: null };
    hass.devices[id] = { id, area_id: id, name: id, name_by_user: null };
    sensor("switch." + id, id, "on");
    sensor("sensor." + id, id, String(value), {
      device_class: "power",
      unit_of_measurement: "W",
    });
  });
  return { hass, config, sensor };
}
const prefs: EnergyPrefs = {
  energy_sources: [
    {
      type: "grid",
      stat_energy_from: "sensor.import",
      number_energy_price: 0.3,
    },
  ],
};
describe("live flow", () => {
  it("counts a running cycle once, combines room loads and excludes hidden switches", () => {
    const { hass, config } = fixture([100, 8, 2, 500]);
    hass.devices.load2.area_id = "load1";
    config.rooms = [
      {
        area_id: "load0",
        entities: [
          { entity_id: "switch.load0", name: "Washer", display: "cycle" },
        ],
      },
      {
        area_id: "load3",
        entities: [{ entity_id: "switch.load3", display: "hidden" }],
      },
    ];
    const view = buildEnergyLiveView(
      hass,
      config,
      prefs,
      { "switch.load0": { status: "running", since: 0, watts: 99, kwh: 2 } },
      null,
    );
    expect(view).toMatchObject({
      source: "plugs",
      totalWatts: 110,
      branches: [
        {
          kind: "cycle",
          label: "Washer",
          watts: 100,
          cycle: { kwh: 2, cost: 0.6 },
        },
        {
          kind: "room",
          label: "Room 1",
          watts: 10,
          plugs: [
            { name: "load1", watts: 8 },
            { name: "load2", watts: 2 },
          ],
        },
      ],
    });
  });
  it("rolls smaller rooms into the fourth branch", () => {
    const { hass, config } = fixture([1, 2, 3, 4, 5]);
    const view = buildEnergyLiveView(hass, config, null, {}, null);
    expect(view.branches.map((b) => b.watts)).toEqual([5, 4, 3, 3]);
    expect(view.branches[3]).toMatchObject({
      kind: "other_rooms",
      roomCount: 2,
      share: 20,
    });
  });
  it("merges plugs without a room into the single overflow branch", () => {
    const { hass, config } = fixture([1, 2, 3, 4, 50]);
    hass.devices.load4.area_id = null;
    const view = buildEnergyLiveView(hass, config, null, {}, null);
    const other = view.branches.filter((b) => b.label === "Other rooms");
    expect(other).toHaveLength(1);
    expect(view.branches.map((b) => [b.kind, b.watts])).toEqual([
      ["room", 4],
      ["room", 3],
      ["room", 2],
      ["other_rooms", 51],
    ]);
    expect(other[0]).toMatchObject({
      roomCount: 1,
      plugs: [
        { name: "load0", watts: 1 },
        { name: "load4", watts: 50 },
      ],
    });
  });
  it("keeps plugs without a room as one branch when every room fits", () => {
    const { hass, config } = fixture([1, 2, 50]);
    hass.devices.load2.area_id = null;
    const view = buildEnergyLiveView(hass, config, null, {}, null);
    expect(view.branches.map((b) => [b.kind, b.label, b.watts])).toEqual([
      ["room", "Other rooms", 50],
      ["room", "Room 1", 2],
      ["room", "Room 0", 1],
    ]);
  });
  it("uses only the positive grid remainder", () => {
    const { hass, config, sensor } = fixture([10, 20, 30, 40]);
    sensor("sensor.import", "meter", "4", { device_class: "energy" });
    sensor("sensor.power", "meter", ".2", {
      device_class: "power",
      unit_of_measurement: "kW",
    });
    const read = () => buildEnergyLiveView(hass, config, prefs, {}, null);
    expect(read()).toMatchObject({
      source: "grid",
      totalWatts: 200,
      branches: [
        { watts: 40 },
        { watts: 30 },
        { kind: "other_rooms", watts: 30 },
        { kind: "unmeasured", watts: 100, share: 50 },
      ],
    });
    hass.states["sensor.power"].state = ".09";
    expect(read().source).toBe("plugs");
    // Sub-1 W remainder stays in plugs mode instead of adding a 0 W branch.
    hass.states["sensor.power"].state = ".1004";
    expect(read().source).toBe("plugs");
    // Ambiguous multi-sensor meter falls back to measured plugs.
    hass.states["sensor.power"].state = ".2";
    sensor("sensor.export_power", "meter", "0", {
      device_class: "power",
      unit_of_measurement: "W",
    });
    expect(read().source).toBe("plugs");
  });
  it("sums sub-watt plugs and returns an empty flow below one watt total", () => {
    const { hass, config } = fixture([0.8, 0.8, 0.8, 0.8, 0.8]);
    expect(buildEnergyLiveView(hass, config, null, {}, null).totalWatts).toBeCloseTo(
      4,
    );
    const small = fixture([0.4, 0.4]);
    expect(
      buildEnergyLiveView(small.hass, small.config, null, {}, null),
    ).toMatchObject({
      totalWatts: 0,
      branches: [],
    });
  });
  it("requires a uniform tariff after unit conversion", () => {
    const { hass, sensor } = fixture([]);
    sensor("sensor.price", "meter", "350", { unit_of_measurement: "EUR/MWh" });
    const mixed = {
      energy_sources: [
        { ...prefs.energy_sources![0], number_energy_price: 0.35 },
        {
          type: "grid",
          stat_energy_from: "b",
          entity_energy_price: "sensor.price",
        },
      ],
    };
    expect(resolveLivePricePerKwh(mixed, hass)).toBeCloseTo(0.35);
    hass.states["sensor.price"].state = "400";
    expect(resolveLivePricePerKwh(mixed, hass)).toBeNull();
  });
});
describe("nightly baseload", () => {
  const point = (
    day: number,
    hour: number,
    change: number | null,
  ): StatisticPoint => {
    const start = Date.UTC(2026, 9, day, hour);
    return { start, end: start + 3600000, change };
  };
  it("counts both repeated local hours and uses the nearest-rank tenth percentile", () => {
    const points = [23, 24, 25, 26].flatMap((day) =>
      [0, 1, 2, 3, 4].map((hour) => point(day, hour, 1)),
    );
    // Before the fall-back, 03:00 UTC is already 05:00 local.
    points.find((p) => p.start === point(23, 3, 0).start)!.change = 0;
    points.find((p) => p.start === point(25, 0, 0).start)!.change = 0;
    points.find((p) => p.start === point(25, 1, 0).start)!.change = 0.1;
    const bPoints = points.map((p) => ({
      ...p,
      change: p.start === point(25, 1, 0).start ? 0.05 : 0,
    }));
    const result = computeNightlyBaseload(
      { a: points, b: bPoints },
      ["a", "b"],
      "Europe/Brussels",
      0.25,
      "grid",
    );
    expect(result).toMatchObject({ days: 4, source: "grid" });
    expect(result?.watts).toBeCloseTo(150);
    expect(result?.annualCost).toBeCloseTo(0.15 * 8760 * 0.25);
  });
  it("skips hours with incomplete source coverage so missing plugs do not lower baseload", () => {
    const full = [23, 24].flatMap((day) =>
      [0, 1, 2].map((hour) => point(day, hour, 0.2)),
    );
    const partial = full.slice(0, 1);
    expect(
      computeNightlyBaseload(
        { a: full, b: partial },
        ["a", "b"],
        "Europe/Brussels",
        0.25,
        "plugs",
      ),
    ).toBeNull();
  });
  it("requires six valid hours and skips negative and all-null buckets", () => {
    const a = [23, 24].flatMap((day) =>
      [0, 1, 2].map((hour) => point(day, hour, 0.05)),
    );
    const run = () =>
      computeNightlyBaseload({ a }, ["a"], "Europe/Brussels", null, "plugs");
    expect(run()).toEqual({
      watts: 50,
      days: 2,
      source: "plugs",
      annualCost: null,
    });
    a[0].change = null;
    a[1].change = -1;
    expect(run()).toBeNull();
  });
});

describe("loadNightlyBaseload", () => {
  const minute = 60_000;
  const now = Date.UTC(2026, 10, 8, 9, 0);
  const connection = () =>
    vi.fn(async () => ({})) as unknown as HassLike["callWS"];

  it("shares one Recorder read across visits for fifteen minutes", async () => {
    const callWS = connection();
    const first = loadNightlyBaseload(callWS, "sensor.grid", "", "UTC", now);
    // A second visit while the first read is still in flight.
    const second = loadNightlyBaseload(callWS, "sensor.grid", "", "UTC", now);
    expect(second).toBe(first);
    await first;
    await loadNightlyBaseload(
      callWS,
      "sensor.grid",
      "",
      "UTC",
      now + 14 * minute,
    );
    expect(callWS).toHaveBeenCalledTimes(1);
    await loadNightlyBaseload(
      callWS,
      "sensor.grid",
      "",
      "UTC",
      now + 15 * minute,
    );
    expect(callWS).toHaveBeenCalledTimes(2);
  });

  it("reads again for other sources, another time zone, or another connection", async () => {
    const callWS = connection();
    await loadNightlyBaseload(callWS, "sensor.grid", "", "UTC", now);
    await loadNightlyBaseload(callWS, "sensor.other", "", "UTC", now);
    await loadNightlyBaseload(callWS, "sensor.grid", "", "Europe/Paris", now);
    expect(callWS).toHaveBeenCalledTimes(3);
    const reconnected = connection();
    await loadNightlyBaseload(reconnected, "sensor.grid", "", "UTC", now);
    expect(reconnected).toHaveBeenCalledTimes(1);
  });

  it("does not keep a failed read", async () => {
    const callWS = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({}) as unknown as HassLike["callWS"];
    await expect(
      loadNightlyBaseload(callWS, "sensor.grid", "", "UTC", now),
    ).rejects.toThrow("offline");
    await expect(
      loadNightlyBaseload(callWS, "sensor.grid", "", "UTC", now),
    ).resolves.toBeNull();
    expect(callWS).toHaveBeenCalledTimes(2);
  });
});
