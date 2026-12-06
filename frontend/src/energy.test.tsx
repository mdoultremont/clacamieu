import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsumptionChart, Energy } from "./components/energy";
import type { DashboardConfig, HassEntity, HassLike } from "./types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
let hass: HassLike;
const now = new Date("2026-10-21T12:00:00Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  hass = {
    states: {},
    entities: {},
    devices: {},
    areas: {},
    panels: {},
    user: { id: "reader", name: "Reader", is_admin: false },
    language: "en",
    config: { time_zone: "Europe/Brussels" },
    callService: vi.fn(),
    callWS: vi.fn().mockImplementation(async (message) => {
      if (message.type === "energy/get_prefs")
        return {
          energy_sources: [
            {
              type: "grid",
              stat_energy_from: "external:grid",
              number_energy_price: 0.4,
            },
          ],
        };
      if (message.type === "recorder/get_statistics_metadata")
        return [
          {
            statistic_id: "external:grid",
            name: "Grid",
            unit_of_measurement: "kWh",
          },
        ];
      if (message.type === "recorder/statistics_during_period")
        return {
          "external:grid": [
            {
              start: Date.parse(message.start_time),
              end: Date.parse(message.start_time) + 3_600_000,
              change: 2,
            },
          ],
        };
      throw new Error("Unexpected call");
    }),
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});
const mount = () => act(async () => root.render(<Energy hass={hass} />));
type Message = { type: string } & Record<string, unknown>;
// The live flow reads its nightly baseload over fourteen days.
const isBaseload = (message: Message) =>
  message.type === "recorder/statistics_during_period" &&
  Date.parse(String(message.end_time)) -
    Date.parse(String(message.start_time)) ===
    14 * 86_400_000;
const requests = () =>
  vi
    .mocked(hass.callWS)
    .mock.calls.map(([message]) => message)
    .filter(
      (message) =>
        message.type === "recorder/statistics_during_period" &&
        !isBaseload(message),
    );

describe("energy screen and loading", () => {
  it("keeps ready content and tapped selection during and after refresh", async () => {
    await mount();
    const bar = container.querySelector<SVGGElement>('svg [role="button"]')!;
    await act(async () =>
      bar.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.mocked(hass.callWS).mockImplementationOnce(async (message) => {
      await pending;
      return original(message);
    });
    await act(async () => vi.advanceTimersByTime(300_000));
    expect(container.textContent).toContain("2 kWh");
    expect(container.querySelector('svg [aria-pressed="true"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Loading energy statistics");
    await act(async () => release());
    expect(container.querySelector('svg [aria-pressed="true"]')).not.toBeNull();
  });
  it("shows loading on first load and on a period change", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    let release!: () => void;
    const pause = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    let pending = pause();
    vi.mocked(hass.callWS).mockImplementation(async (message) => {
      if (message.type === "energy/get_prefs") await pending;
      return original(message);
    });
    await mount();
    expect(container.textContent).toContain("Loading energy statistics");
    await act(async () => release());
    expect(container.textContent).toContain("2 kWh");
    pending = pause();
    const month = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Month")!;
    await act(async () => month.click());
    // The day's totals and chart stay in place, dimmed, while the month loads.
    const status = container.querySelector('[role="status"]')!;
    expect(status.textContent).toBe("Loading energy statistics…");
    expect(status.classList.contains("sr-only")).toBe(true);
    const held = [...container.querySelectorAll("[data-energy-period]")];
    expect(held).toHaveLength(2);
    for (const block of held) {
      expect(block.getAttribute("data-energy-period")).toBe("day");
      expect(block.classList.contains("opacity-60")).toBe(true);
    }
    expect(held[1].getAttribute("aria-busy")).toBe("true");
    expect(container.textContent).toContain("2 kWh");
    expect(container.querySelector("svg")).not.toBeNull();
    await act(async () => release());
    const loaded = [...container.querySelectorAll("[data-energy-period]")];
    expect(loaded).toHaveLength(2);
    for (const block of loaded) {
      expect(block.getAttribute("data-energy-period")).toBe("month");
      expect(block.classList.contains("opacity-60")).toBe(false);
    }
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
  it("combines previous complete days with an hourly tail without counting Recorder's rounded extra day", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    hass.callWS = vi.fn().mockImplementation(async (message) => {
      if (message.type !== "recorder/statistics_during_period")
        return original(message);
      const start = Date.parse(message.start_time);
      const end = Date.parse(message.end_time);
      const isPrevious = end <= Date.parse("2026-09-21T12:00:00Z");
      const point = (start: number, end: number, change: number) => ({
        start,
        end,
        change,
      });
      if (!isPrevious)
        return { "external:grid": [point(start, start + 86400000, 4)] };
      return {
        "external:grid":
          message.period === "day"
            ? [
                point(start, start + 86400000, 1),
                point(end, end + 86400000, 100),
              ]
            : [
                point(start, start + 3600000, 1),
                point(end, end + 3600000, 100),
              ],
      };
    });
    await mount();
    const month = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Month")!;
    await act(async () => month.click());
    expect(container.textContent).toContain("+100 %");
    const previous = requests().slice(3);
    expect(previous.map((request) => request.period)).toEqual(["day", "hour"]);
    expect(previous[0].end_time).toBe(previous[1].start_time);
    expect(previous[1].end_time).toBe("2026-09-21T12:00:00.000Z");
  });
  it("labels nested devices without a second share", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    hass.callWS = vi.fn().mockImplementation(async (message) => {
      if (message.type === "energy/get_prefs")
        return {
          device_consumption: [
            { stat_consumption: "external:grid", name: "Parent" },
            {
              stat_consumption: "child",
              name: "Child",
              included_in_stat: "external:grid",
            },
          ],
        };
      return original(message);
    });
    await mount();
    expect(container.textContent).toContain("Included in Parent");
    expect(container.textContent).toContain("No kWh recorded");
    hass.language = "fr";
    await mount();
    expect(container.textContent).toContain("Inclus dans Parent");
    expect(container.textContent).toContain("Aucun relevé kWh");
  });
  it("draws an empty current bucket in the foreground", async () => {
    await mount();
    const current = container.querySelector(
      'svg g[role="button"].text-foreground',
    )!;
    expect(current).not.toBeNull();
    expect(
      Number(current.querySelectorAll("rect")[1].getAttribute("height")),
    ).toBeGreaterThan(0);
  });

  it("loads both ranges in kWh, metadata, and refreshes after five minutes for a non-admin", async () => {
    await mount();
    expect(requests()).toHaveLength(2);
    expect(requests()[0]).toEqual({
      type: "recorder/statistics_during_period",
      statistic_ids: ["external:grid"],
      start_time: "2026-10-20T22:00:00.000Z",
      end_time: "2026-10-21T22:00:00.000Z",
      period: "hour",
      types: ["change"],
      units: { energy: "kWh" },
    });
    expect(requests()[1].end_time).toBe("2026-10-20T12:00:00.000Z");
    expect(container.textContent).toContain("2 kWh");
    expect(container.textContent).toContain("€0.80");
    expect(container.textContent).toContain("+0 %");
    await act(async () => vi.advanceTimersByTime(300_000));
    expect(requests()).toHaveLength(4);
    expect(hass.callService).not.toHaveBeenCalled();
  });
  it.each([
    ["Week", "day", 7],
    ["Month", "day", 31],
    ["Year", "month", 12],
  ])("reloads %s buckets on period change", async (label, period, count) => {
    await mount();
    const button = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === label)!;
    await act(async () => button.click());
    expect(requests()).toHaveLength(label === "Week" ? 4 : 5);
    expect(requests()[2].period).toBe(period);
    expect(container.querySelectorAll('svg [role="button"]')).toHaveLength(
      count,
    );
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
  it("offers a retry when the energy preferences fail to load", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    let fails = true;
    vi.mocked(hass.callWS).mockImplementation(async (message) => {
      if (fails && message.type === "energy/get_prefs")
        throw new Error("Connection lost");
      return original(message);
    });
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "Unable to load energy statistics.",
    );
    expect(container.querySelector('a[href="/config/energy"]')).toBeNull();
    fails = false;
    const retry = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again",
    )!;
    await act(async () => retry.click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("2 kWh");
  });
  it("names the unit and marks a lower consumption on the totals", async () => {
    await mount();
    expect(container.querySelector("[data-chart-unit]")?.textContent).toBe(
      "kWh",
    );
    const change = [...container.querySelectorAll("h2")]
      .find((heading) => heading.textContent === "Change")!
      .parentElement!.querySelector("p")!;
    expect(change.className).not.toContain("text-muted-foreground");
  });
  it.each(["empty", "failure"])(
    "links to HA Energy settings for %s preferences",
    async (mode) => {
      vi.mocked(hass.callWS).mockImplementation(async () => {
        // Home Assistant answers this until energy is set up.
        if (mode === "failure") throw { code: "not_found", message: "No prefs" };
        return {} as never;
      });
      await mount();
      expect(container.querySelector("a")?.getAttribute("href")).toBe(
        "/config/energy",
      );
      expect(requests()).toHaveLength(0);
    },
  );
  it("formats costs in the instance currency", async () => {
    hass.config = { ...hass.config, currency: "CHF" };
    await mount();
    expect(container.textContent).toMatch(/CHF\s0\.80/);
    expect(container.textContent).not.toContain("€");
  });

  it("keeps the statistics on screen when a refresh fails", async () => {
    await mount();
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    vi.mocked(hass.callWS).mockImplementation(async (message) => {
      if (message.type === "recorder/statistics_during_period")
        throw new Error("Offline");
      return original(message);
    });
    await act(async () => vi.advanceTimersByTime(300_000));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("2 kWh");
    vi.mocked(hass.callWS).mockImplementation(async (message) => {
      if (message.type === "energy/get_prefs") throw new Error("Offline");
      return original(message);
    });
    await act(async () => vi.advanceTimersByTime(300_000));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("2 kWh");
  });
  it("leaves out the devices-only note while the period has nothing recorded", async () => {
    const note = "No grid meter";
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    const withStatistics = (statistics: (message: Message) => unknown) =>
      vi.mocked(hass.callWS).mockImplementation(async (message) =>
        message.type === "energy/get_prefs"
          ? {
              energy_sources: [],
              device_consumption: [{ stat_consumption: "external:grid" }],
            }
          : message.type === "recorder/statistics_during_period"
            ? statistics(message)
            : original(message),
      );
    withStatistics(original);
    await mount();
    expect(container.textContent).toContain(note);
    await act(async () => root.unmount());
    root = createRoot(container);
    withStatistics(() => ({}));
    await mount();
    expect(container.querySelector("[data-energy-nothing]")).not.toBeNull();
    expect(container.textContent).not.toContain(note);
    expect(container.textContent).not.toContain("No kWh recorded");
  });
  it("offers retry after a statistics failure", async () => {
    const original = hass.callWS;
    hass.callWS = vi.fn().mockImplementation(async (message) => {
      if (message.type === "recorder/statistics_during_period")
        throw new Error("Offline");
      return original(message);
    });
    await mount();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Unable to load",
    );
    const retry = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Try again")!;
    const count = requests().length;
    await act(async () => retry.click());
    expect(requests()).toHaveLength(count + 2);
  });
  it("shows a selected bar's value with tap and keyboard access", async () => {
    await mount();
    const bar = container.querySelector<SVGGElement>('svg [role="button"]')!;
    expect(bar.getAttribute("aria-label")).toContain("2 kWh");
    await act(async () =>
      bar.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    expect(bar.getAttribute("aria-pressed")).toBe("true");
    expect(
      container.querySelector('[aria-live="polite"]')?.textContent,
    ).toContain("2 kWh");
    const nextBar = container.querySelectorAll('svg [role="button"]')[1];
    await act(async () =>
      nextBar.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(nextBar.getAttribute("aria-pressed")).toBe("true");
    expect(
      container.querySelector('[aria-live="polite"]')?.textContent,
    ).toContain("No data");
  });
  it("says once that the period has nothing recorded yet, in place of the totals and the chart", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    vi.mocked(hass.callWS).mockImplementation(async (message) =>
      message.type === "recorder/statistics_during_period"
        ? {}
        : original(message),
    );
    await mount();
    const card = container.querySelector("[data-energy-nothing]")!;
    expect(card.querySelector("h2")?.textContent).toBe(
      "No consumption recorded yet today",
    );
    expect(container.querySelector("[data-chart-unit]")).toBeNull();
    expect(container.textContent).not.toContain("Change");
    // It sits right under the period selector.
    expect(
      container.querySelector('[aria-label="Consumption period"]')!
        .nextElementSibling!.contains(card),
    ).toBe(true);
    hass.language = "fr";
    await mount();
    expect(container.querySelector("[data-energy-nothing]")?.textContent).toBe(
      "Aucune consommation enregistrée aujourd’hui pour l’instant" +
        "Les totaux et le graphique apparaîtront dès le premier relevé enregistré.",
    );
  });
  it("keeps the comparison card when only the previous period is missing", async () => {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    // Today starts at 22:00 UTC the day before in Brussels.
    const today = Date.parse("2026-10-20T22:00:00Z");
    vi.mocked(hass.callWS).mockImplementation(async (message) =>
      message.type === "recorder/statistics_during_period" &&
      Date.parse(String(message.start_time)) < today
        ? {}
        : original(message),
    );
    await mount();
    expect(container.querySelector("[data-energy-nothing]")).toBeNull();
    expect(container.querySelector("[data-chart-unit]")).not.toBeNull();
    const change = [...container.querySelectorAll("h2")]
      .find((heading) => heading.textContent === "Change")!
      .parentElement!.querySelector("p")!;
    expect(change.getAttribute("aria-label")).toBe("No data");
  });
  it("scrubs the bars with a dragged pointer", async () => {
    await mount();
    const chart = container
      .querySelector("[data-chart-unit]")!
      .closest("section")!
      .querySelector("svg")!;
    const bars = chart.querySelectorAll('[role="button"]');
    // A 360 px chart: the bars start 42 px in and share the next 314 px.
    chart.getBoundingClientRect = () =>
      ({ left: 10, width: 360 }) as DOMRect;
    const step = 314 / bars.length;
    const pointer = (type: string, bar: number, init: MouseEventInit = {}) =>
      act(async () =>
        chart.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            clientX: 10 + 42 + step * (bar + 0.5),
            ...init,
          }),
        ),
      );
    const pressed = () =>
      [...bars].findIndex(
        (bar) => bar.getAttribute("aria-pressed") === "true",
      );
    await pointer("pointerdown", 3);
    expect(pressed()).toBe(3);
    await pointer("pointermove", 7);
    expect(pressed()).toBe(7);
    // Past either end, the nearest bar stays selected.
    await pointer("pointermove", bars.length + 4);
    expect(pressed()).toBe(bars.length - 1);
    await pointer("pointermove", -9);
    expect(pressed()).toBe(0);
  });
  it("centers the empty label on the measured plot", async () => {
    const width = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ width: 300 } as DOMRect);
    await act(async () =>
      root.render(
        <ConsumptionChart
          language="en"
          summary="Consumption"
          buckets={[0, 1].map((hour) => ({
            start: hour,
            end: hour + 1,
            label: String(hour),
            description: `${hour}:00`,
            kwh: null,
            current: false,
          }))}
        />,
      ),
    );
    width.mockRestore();
    const label = [...container.querySelectorAll("svg text")].find(
      (text) => text.textContent === "No data",
    )!;
    // The plot runs from 42 px to 4 px short of the 300 px width.
    expect(label.getAttribute("x")).toBe("169");
  });
  it("ignores a response that arrives after leaving the screen", async () => {
    let resolve!: (value: unknown) => void;
    hass.callWS = vi.fn().mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await mount();
    await act(async () => root.render(<p>Other screen</p>));
    await act(async () => resolve({}));
    expect(container.textContent).toBe("Other screen");
    expect(hass.callWS).toHaveBeenCalledTimes(1);
  });
});

describe("live energy flow", () => {
  const config: DashboardConfig = { home_cards: null, rooms: [] };
  const mountLive = async () => {
    await act(async () =>
      root.render(<Energy hass={hass} config={config} now={now} />),
    );
    await act(async () => {});
  };
  const flow = () => container.querySelector('svg[role="img"]');
  function sensor(
    id: string,
    device: string,
    state: string,
    attributes: HassEntity["attributes"] = {},
  ) {
    hass.entities[id] = { entity_id: id, device_id: device };
    hass.states[id] = {
      entity_id: id,
      state,
      attributes,
      last_changed: now.toISOString(),
    } as HassEntity;
  }
  function plug(id: string, room: string, name: string, watts: number) {
    hass.areas[room] = { area_id: room, name: room, icon: null };
    hass.devices[id] = { id, area_id: room, name, name_by_user: null };
    sensor(`switch.${id}`, id, "on");
    sensor(`sensor.${id}_power`, id, String(watts), {
      device_class: "power",
      unit_of_measurement: "W",
    });
  }
  /** Nine quiet hours between 02:00 and 05:00 in Brussels, over three nights. */
  const nights = (id: string) => ({
    [id]: [1, 2, 3].flatMap((day) =>
      [0, 1, 2].map((hour) => {
        const start = Date.UTC(2026, 9, 21 - day, hour);
        return { start, end: start + 3_600_000, change: 0.068 };
      }),
    ),
  });
  function respond(extra: (message: Message) => unknown) {
    const original = vi.mocked(hass.callWS).getMockImplementation()!;
    hass.callWS = vi.fn().mockImplementation(async (message: Message) => {
      const result = extra(message);
      return result === undefined ? original(message) : result;
    });
  }
  beforeEach(() => {
    config.rooms = [];
  });

  it("draws a running cycle and active rooms as proportional branches", async () => {
    plug("washer", "Kitchen", "Washer plug", 1000);
    plug("pc", "Office", "PC", 185);
    plug("screens", "Office", "Screens", 35);
    plug("tv", "Living room", "TV", 92);
    config.rooms = [
      {
        area_id: "Kitchen",
        entities: [
          { entity_id: "switch.washer", name: "Washer", display: "cycle" },
        ],
      },
    ];
    respond((message) =>
      message.type === "history/history_during_period"
        ? {
            "sensor.washer_power": [
              { s: "1000", lu: now.getTime() / 1000 - 3600 },
            ],
          }
        : undefined,
    );
    await mountLive();
    const svg = flow()!;
    expect(svg).not.toBeNull();
    expect(container.textContent).toContain("Live measured flow");
    expect(container.textContent).toContain("Plugs · €0.40/kWh");
    const texts = [...svg.querySelectorAll("text")].map(
      (text) => text.textContent,
    );
    expect(texts).toEqual([
      "Measured",
      "1,312 W",
      "Washer · Cycle",
      "1,000 W",
      "Running · 1 kWh · €0.40",
      "Office",
      "220 W",
      "PC 185 W +1",
      "Living room",
      "92 W",
      "TV 92 W",
    ]);
    const bands = [...svg.querySelectorAll("path")].filter(
      (path) => path.getAttribute("stroke-opacity") === "0.28",
    );
    expect(bands.map((band) => band.parentElement!.getAttribute("stroke"))).toEqual(
      ["var(--running)", "var(--chart-1)", "var(--chart-2)"],
    );
    const widths = bands.map((band) => Number(band.getAttribute("stroke-width")));
    expect(widths[0]).toBeGreaterThan(widths[1]);
    expect(widths[1]).toBeGreaterThan(widths[2]);
    expect(svg.querySelector('[role="button"]')).toBeNull();
  });

  it("prices the live flow in the instance currency", async () => {
    hass.config = { ...hass.config, currency: "USD" };
    plug("tv", "Living room", "TV", 92);
    await mountLive();
    expect(container.textContent).toContain("Plugs · $0.40/kWh");
    expect(container.textContent).not.toContain("€");
  });

  it("truncates a long room name inside its card", async () => {
    plug("tv", "A very long living room name that cannot fit", "TV", 92);
    await mountLive();
    const name = flow()!.querySelectorAll("text")[2].textContent!;
    expect(name.endsWith("…")).toBe(true);
    expect(name.length).toBeLessThan(30);
  });

  it("shows 0 W without a diagram when no plug draws power", async () => {
    plug("tv", "Living room", "TV", 0);
    await mountLive();
    expect(flow()).toBeNull();
    expect(container.textContent).toContain("0 W");
    expect(container.textContent).toContain("No active plug right now");
    hass.language = "fr";
    await mountLive();
    expect(container.textContent).toContain("Flux mesuré en direct");
    expect(container.textContent).toContain("Aucune prise active en ce moment");
  });

  it("shows the measured nightly baseload under the flow", async () => {
    plug("tv", "Living room", "TV", 92);
    sensor("sensor.tv_energy", "tv", "12", {
      device_class: "energy",
      state_class: "total_increasing",
    });
    respond((message) =>
      message.type === "energy/get_prefs"
        ? { device_consumption: [{ stat_consumption: "sensor.tv_energy" }] }
        : isBaseload(message)
          ? nights("sensor.tv_energy")
          : undefined,
    );
    await mountLive();
    const line = container.querySelector(".tray > :last-child")!;
    expect(line.textContent).toBe("Measured baseload (2-5 am, 3 d) · 68 W");
    expect(container.textContent).not.toContain("/kWh");
    hass.language = "fr";
    await mountLive();
    expect(container.textContent).toContain(
      "Talon mesuré (02h-05h, 3 j) · 68 W",
    );
  });

  it("starts from the grid and adds the unmeasured remainder", async () => {
    plug("tv", "Living room", "TV", 92);
    sensor("sensor.import", "meter", "4", {
      device_class: "energy",
      state_class: "total_increasing",
    });
    sensor("sensor.grid_power", "meter", "0.5", {
      device_class: "power",
      unit_of_measurement: "kW",
    });
    respond((message) =>
      message.type === "energy/get_prefs"
        ? {
            energy_sources: [
              {
                type: "grid",
                stat_energy_from: "sensor.import",
                number_energy_price: 0.4,
              },
            ],
          }
        : isBaseload(message)
          ? nights("sensor.import")
          : undefined,
    );
    await mountLive();
    expect(container.textContent).toContain("Live flow");
    expect(container.textContent).toContain("Grid · €0.40/kWh");
    const texts = [...flow()!.querySelectorAll("text")].map(
      (text) => text.textContent,
    );
    expect(texts).toEqual([
      "Grid",
      "500 W",
      "Living room",
      "92 W",
      "TV 92 W",
      "Standby and unmea…",
      "408 W",
      "Grid minus measured plugs",
    ]);
    expect(flow()?.getAttribute("aria-label")).toContain(
      "Standby and unmeasured 408 W",
    );
    expect(container.textContent).toContain(
      "Grid baseload (2-5 am, 3 d) · 68 W · ~€238/yr",
    );
    hass.language = "fr";
    await mountLive();
    expect(flow()?.getAttribute("aria-label")).toContain(
      "Veille et non mesuré 408 W",
    );
    expect(container.textContent).toMatch(
      /Talon réseau \(02h-05h, 3 j\) · 68 W · ~238\s€\/an/,
    );
  });

  it("keeps the live flow visible with empty Energy prefs and across period switches without refetching baseload", async () => {
    plug("desk", "Office", "PC", 180);
    plug("tv", "Living room", "TV", 60);
    sensor("sensor.desk_energy", "desk", "2", {
      device_class: "energy",
      state_class: "total_increasing",
    });
    let baseloadCalls = 0;
    respond((message) => {
      if (message.type === "energy/get_prefs") return {};
      if (isBaseload(message)) {
        baseloadCalls += 1;
        return nights("sensor.desk_energy");
      }
      return undefined;
    });
    await mountLive();
    expect(container.textContent).toContain("Live measured flow");
    expect(container.textContent).toContain("240 W");
    expect(container.textContent).toContain(
      "Measured baseload (2-5 am, 3 d) · 68 W",
    );
    // 75% vs 25% shares produce strictly wider ribbon for Office than Living room.
    const widths = [
      ...flow()!.querySelectorAll<SVGPathElement>('path[stroke-opacity="0.28"]'),
    ].map((path) => Number(path.getAttribute("stroke-width")));
    expect(widths[0]).toBeGreaterThan(widths[1]);
    const callsBefore = baseloadCalls;
    const month = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent === "Month")!;
    await act(async () => month.click());
    expect(container.textContent).toContain("Live measured flow");
    expect(baseloadCalls).toBe(callsBefore);
  });
});
