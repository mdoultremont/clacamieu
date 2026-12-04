import { act } from "react";
import { beforeAll, afterEach, expect, it, vi } from "vitest";
import "./panel";
import type { ClacamieuPanel } from "./panel";
import type { HassLike } from "./types";

vi.mock("./index.css?inline", () => ({ default: "" }));
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
const panels: ClacamieuPanel[] = [];
afterEach(async () => {
  await act(async () => {
    panels.splice(0).forEach((panel) => panel.remove());
  });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function mount(path: string, admin = false, vacuum = true) {
  const hass: HassLike = {
    states: {
      "vacuum.example": {
        entity_id: "vacuum.example",
        state: "docked",
        attributes: {
          supported_features: 8192,
          battery_level: 100,
          rooms: [{ id: 1, name: "Study" }],
        },
        last_changed: "",
        last_updated: "",
        context: { id: "t", parent_id: null, user_id: null },
      },
    },
    entities: {},
    devices: {},
    areas: {},
    panels: {},
    language: "en",
    user: { id: "u", name: "Example", is_admin: admin },
    callService: vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("blocked"), {
          name: "DevelopmentWriteBlocked",
        }),
      ),
    callWS: vi.fn().mockImplementation(async ({ type }) => {
      if (type === "get_services")
        return { dreame_vacuum: { vacuum_clean_segment: {} } };
      if (type === "repairs/list_issues")
        return { issues: [{ ignored: false }, { ignored: true }] };
      if (type === "clacamieu/dashboard/config")
        return { home_cards: null, rooms: null };
      return { value: {} };
    }),
  };
  if (!vacuum) hass.states = {};
  const panel = document.createElement("clacamieu-panel") as ClacamieuPanel;
  panel.hass = hass;
  panel.route = { path };
  panels.push(panel);
  await act(async () => {
    document.body.append(panel);
  });
  return { panel, hass, shadow: panel.shadowRoot! };
}
it("offers both Maison routes and hides the vacuum page when no vacuum exists", async () => {
  const { shadow } = await mount("/plus");
  expect(
    shadow.querySelector('a[href="/clacamieu/plus/aspirateur"]')?.textContent,
  ).toContain("Status, rooms and maintenance");
  expect(
    shadow.querySelector('a[href="/clacamieu/plus/systeme"]'),
  ).not.toBeNull();
  const absent = await mount("/plus", false, false);
  expect(
    absent.shadow.querySelector('a[href="/clacamieu/plus/aspirateur"]'),
  ).toBeNull();
});
it("starts a docked vacuum from its status card", async () => {
  const { shadow, hass } = await mount("/plus/aspirateur");
  const quick = shadow.querySelector<HTMLButtonElement>(
    '.tray-card button[aria-label="Clean everything"]',
  )!;
  await act(async () => quick.click());
  expect(hass.callService).toHaveBeenCalledWith(
    "vacuum",
    "start",
    {},
    { entity_id: "vacuum.example" },
  );
});
it("cleans the chosen rooms through the shared action path and shows its inline error", async () => {
  const { shadow, hass } = await mount("/plus/aspirateur");
  expect(
    shadow.querySelector('.bottom-nav [aria-current="page"]')?.textContent,
  ).toBe("More");
  const button = (text: string) =>
    [...shadow.querySelectorAll("button")].find((element) =>
      element.textContent?.includes(text),
    )!;
  expect(shadow.textContent).toContain("Tap rooms to choose them");
  // The status has the card's width: its actions sit on their own row, and
  // its parts wrap whole.
  const status = shadow.querySelector(".tray-card .tabular-nums")!;
  expect(status.textContent).toBe("Battery 100 %");
  expect(status.querySelector("p")!.className).toContain("flex-wrap");
  const actions = shadow.querySelector<HTMLButtonElement>(
    '.tray-card button[aria-label="Clean everything"]',
  )!.parentElement!;
  expect(actions.contains(status)).toBe(false);
  expect(actions.previousElementSibling!.contains(status)).toBe(true);
  expect(actions.querySelector("button")!.textContent).toBe(
    "Clean everything",
  );
  for (const action of actions.querySelectorAll("button"))
    expect(action.className).toMatch(/\b(h|size)-11\b/);
  expect(button("Clean everything")).toBeDefined();
  await act(async () => {
    button("Study").click();
  });
  expect(button("Study").getAttribute("aria-pressed")).toBe("true");
  expect(shadow.textContent).toContain("1 Study");
  await act(async () => {
    button("Clean 1 room").click();
  });
  expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
    "dreame_vacuum",
    "vacuum_clean_segment",
    { segments: [1] },
    { entity_id: "vacuum.example" },
  );
  expect(shadow.querySelector('[role="alert"]')?.textContent).toBe(
    "This action is blocked in development.",
  );
});
it("shows repairs to non-admins but reserves configuration links for admins", async () => {
  const { shadow, hass } = await mount("/plus/systeme");
  expect(hass.callWS).toHaveBeenCalledWith({ type: "repairs/list_issues" });
  expect(shadow.textContent).toContain("Repairs1");
  expect(shadow.querySelector('a[href="/config/updates"]')).toBeNull();
  expect(shadow.querySelector('a[href="/config/repairs"]')).toBeNull();
  const admin = await mount("/plus/systeme", true);
  expect(
    admin.shadow.querySelector('a[href="/config/updates"]'),
  ).not.toBeNull();
  expect(
    admin.shadow.querySelector('a[href="/config/repairs"]'),
  ).not.toBeNull();
});
it("dispatches more-info from system entity rows", async () => {
  const { panel, hass, shadow } = await mount("/plus/systeme");
  const opened = vi.fn();
  panel.addEventListener("hass-more-info", opened);
  await act(async () => {
    panel.hass = {
      ...hass,
      states: {
        "vacuum.example": {
          ...hass.states["vacuum.example"],
          state: "unavailable",
        },
      },
    };
    await new Promise(requestAnimationFrame);
  });
  await act(async () => {
    (shadow.querySelector("section button") as HTMLButtonElement).click();
  });
  expect(opened).toHaveBeenCalledOnce();
  const event = opened.mock.calls[0][0] as CustomEvent;
  expect(event.detail).toEqual({ entityId: "vacuum.example" });
  expect(event.composed).toBe(true);
});
it("refreshes the visible map every ten seconds and cleans up on leaving", async () => {
  vi.useFakeTimers();
  let visibility: (entries: { isIntersecting: boolean }[]) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof visibility) {
        visibility = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const { panel, hass, shadow } = await mount("/plus/aspirateur");
  const camera = {
    ...hass.states["vacuum.example"],
    entity_id: "camera.map",
    attributes: { entity_picture: "/map" },
  };
  await act(async () => {
    panel.hass = {
      ...hass,
      states: { ...hass.states, "camera.map": camera },
      entities: {
        "vacuum.example": { entity_id: "vacuum.example", device_id: "robot" },
        "camera.map": { entity_id: "camera.map", device_id: "robot" },
      },
    };
  });
  await act(async () => vi.advanceTimersToNextFrame());
  await act(async () => {
    visibility([{ isIntersecting: true }]);
  });
  const before = shadow.querySelector("img")!.getAttribute("src");
  await act(async () => {
    vi.advanceTimersByTime(10_000);
  });
  expect(shadow.querySelector("img")!.getAttribute("src")).not.toBe(before);
  const after = shadow.querySelector("img")!.getAttribute("src");
  await act(async () => {
    visibility([{ isIntersecting: false }]);
    vi.advanceTimersByTime(10_000);
  });
  expect(shadow.querySelector("img")!.getAttribute("src")).toBe(after);
  const info = vi.fn();
  panel.addEventListener("hass-more-info", info);
  await act(async () => {
    (shadow.querySelector('[aria-label="Map"]') as HTMLButtonElement).click();
  });
  expect(info.mock.calls[0][0].detail).toEqual({ entityId: "camera.map" });
  await act(async () => {
    panel.route = { path: "/plus" };
  });
  expect(disconnect).toHaveBeenCalledOnce();
});
async function mountReorderable(confirms: boolean) {
  const { panel, hass, shadow } = await mount("/plus/aspirateur");
  const robot = (sequence: number[]) => ({
    ...hass.states["vacuum.example"],
    attributes: {
      supported_features: 8192,
      rooms: [
        { id: 1, name: "Study" },
        { id: 2, name: "Kitchen" },
        { id: 3, name: "Hall" },
      ],
      cleaning_sequence: sequence,
      started: false,
    },
  });
  const callService = vi.fn().mockImplementation(async (_domain, service, data) => {
    if (service === "vacuum_set_cleaning_sequence" && confirms)
      setTimeout(() => {
        panel.hass = {
          ...panel.hass!,
          states: { "vacuum.example": robot(data.cleaning_sequence) },
        };
      }, 1000);
  });
  await act(async () => {
    panel.hass = {
      ...hass,
      states: { "vacuum.example": robot([1, 2, 3]) },
      callService,
      callWS: vi.fn().mockImplementation(async ({ type }) =>
        type === "get_services"
          ? {
              dreame_vacuum: {
                vacuum_clean_segment: {},
                vacuum_set_cleaning_sequence: {},
              },
            }
          : type === "clacamieu/dashboard/config"
            ? { home_cards: null, rooms: null }
            : { value: {} },
      ),
    };
    await new Promise(requestAnimationFrame);
  });
  const button = (text: string) =>
    [...shadow.querySelectorAll("button")].find((element) =>
      element.textContent?.includes(text),
    )!;
  await act(async () => button("Kitchen").click());
  await act(async () => button("Study").click());
  expect(shadow.textContent).toContain("1 Kitchen, 2 Study");
  vi.useFakeTimers();
  await act(async () => button("Clean 2 rooms").click());
  return { shadow, callService };
}
const reorderCall = [
  "dreame_vacuum",
  "vacuum_set_cleaning_sequence",
  { cleaning_sequence: [2, 1, 3] },
  { entity_id: "vacuum.example" },
];
it("cleans rooms in tap order after the rewritten sequence has had time to reach the robot", async () => {
  const { shadow, callService } = await mountReorderable(true);
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  const button = (text: string) =>
    [...shadow.querySelectorAll("button")].find((element) =>
      element.textContent?.startsWith(text),
    )!;
  expect(button("Clear").disabled).toBe(true);
  await act(async () => button("Hall").click());
  expect(shadow.textContent).toContain("1 Kitchen, 2 Study");
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(callService.mock.calls).toEqual([reorderCall]);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(callService.mock.calls).toEqual([
    reorderCall,
    [
      "dreame_vacuum",
      "vacuum_clean_segment",
      { segments: [2, 1] },
      { entity_id: "vacuum.example" },
    ],
  ]);
});
it("starts nothing when the rewritten sequence doesn't hold", async () => {
  const { shadow, callService } = await mountReorderable(false);
  await act(async () => vi.advanceTimersByTimeAsync(3500));
  expect(callService.mock.calls).toEqual([reorderCall]);
  expect(shadow.querySelector('[role="alert"]')?.textContent).toBe(
    "The new cleaning order didn't apply, so nothing started.",
  );
  expect(shadow.textContent).toContain("1 Kitchen, 2 Study");
});

beforeAll(async () => {
  await import("./components/more");
  await import("./components/room");
  await import("./components/security");
  await import("./components/system");
  await import("./components/vacuum");
});
