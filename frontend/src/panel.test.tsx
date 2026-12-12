import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import "./panel";
import type { ClacamieuPanel } from "./panel";
import type { HassLike } from "./types";

vi.mock("./index.css?inline", () => ({ default: ":host {color: white}" }));
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function fixture(): HassLike {
  return {
    states: {},
    entities: {},
    devices: {},
    panels: {},
    areas: { room_a: { area_id: "room_a", name: "Room A", icon: null } },
    user: { id: "user_a", name: "Alex Example", is_admin: true },
    language: "en",
    callService: vi.fn().mockResolvedValue(null),
    callWS: vi.fn().mockImplementation((message) => {
      if (message.type === "clacamieu/dashboard/config")
        return Promise.reject(new Error("not deployed"));
      return Promise.resolve({ value: {} });
    }),
  };
}
const panels: ClacamieuPanel[] = [];
const routeListeners: (() => void)[] = [];
afterEach(async () => {
  routeListeners
    .splice(0)
    .forEach((listener) =>
      window.removeEventListener("location-changed", listener),
    );
  history.replaceState(null, "", "/clacamieu");
  await act(async () => {
    panels.splice(0).forEach((panel) => panel.remove());
  });
  vi.unstubAllGlobals();
});
async function mount(hass: HassLike) {
  const panel = document.createElement("clacamieu-panel") as ClacamieuPanel;
  panel.hass = hass;
  const updateRoute = () => {
    panel.route = {
      prefix: "/clacamieu",
      path: location.pathname.replace(/^\/clacamieu/, ""),
    };
  };
  history.replaceState(null, "", "/clacamieu");
  window.addEventListener("location-changed", updateRoute);
  routeListeners.push(updateRoute);
  panel.narrow = true;
  panel.route = { path: "" };
  panel.panel = { url_path: "clacamieu", title: "Maison", config: {} };
  panels.push(panel);
  await act(async () => {
    document.body.append(panel);
  });
  return panel;
}

describe("panel lifecycle and screens", () => {
  it("publishes the first hass snapshot immediately and only the latest in a frame", () => {
    const panel = document.createElement("clacamieu-panel") as ClacamieuPanel;
    const frame = vi.fn<Window["requestAnimationFrame"]>().mockReturnValue(7);
    vi.stubGlobal("requestAnimationFrame", frame);
    const first = fixture();
    const latest = { ...first, language: "fr" };
    panel.hass = first;
    expect(panel.store.get().hass).toBe(first);
    panel.hass = { ...first };
    panel.hass = latest;
    expect(frame).toHaveBeenCalledTimes(1);
    expect(panel.store.get().hass).toBe(first);
    frame.mock.calls[0][0](0);
    expect(panel.store.get().hass).toBe(latest);
  });
  it("cancels a pending frame when it leaves the page, keeping the latest hass", async () => {
    const panel = await mount(fixture());
    const frame = vi.fn<Window["requestAnimationFrame"]>().mockReturnValue(7);
    const cancel = vi.fn<Window["cancelAnimationFrame"]>();
    vi.stubGlobal("requestAnimationFrame", frame);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const latest = { ...fixture(), language: "fr" };
    panel.hass = latest;
    expect(frame).toHaveBeenCalledTimes(1);
    await act(async () => panel.remove());
    expect(cancel).toHaveBeenCalledExactlyOnceWith(7);
    expect(panel.store.get().hass).toBe(latest);
    // The next tick asks for a frame of its own.
    panel.hass = { ...latest };
    expect(frame).toHaveBeenCalledTimes(2);
  });
  it("accepts properties before connection and falls back to all rooms when config fails", async () => {
    const panel = await mount(fixture());
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toContain(
      "Home",
    );
    expect(panel.shadowRoot?.textContent).not.toContain("Room A");
    expect(
      panel.shadowRoot?.querySelectorAll(".nav-inner button:disabled"),
    ).toHaveLength(0);
  });
  it("renders saved card order and calls homeassistant.toggle from an entity row", async () => {
    const hass = fixture();
    hass.states["switch.example"] = {
      entity_id: "switch.example",
      state: "off",
      attributes: { friendly_name: "Example switch" },
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    hass.callWS = vi.fn().mockResolvedValue({
      home_cards: [
        {
          id: "e",
          type: "entities",
          title: "Devices",
          entity_ids: ["switch.example", "sensor.missing", "light.missing"],
        },
        { id: "s", type: "power" },
      ],
      rooms: [],
    });
    const panel = await mount(hass);
    const content = panel.shadowRoot!.querySelector(".page-content")!;
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(content.querySelector("section h2")?.textContent).toBe("Devices");
    expect(content.textContent).toContain("sensor.missing");
    expect(content.textContent).toContain("Unavailable");
    expect(
      panel
        .shadowRoot!.querySelector('[aria-label="light.missing"]')
        ?.getAttribute("aria-disabled"),
    ).toBe("true");
    expect(content.querySelectorAll("h2")).toHaveLength(1);
    await act(async () => {
      (
        panel.shadowRoot!.querySelector("label[for]") as HTMLLabelElement
      ).click();
    });
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
      "homeassistant",
      "toggle",
      {},
      { entity_id: "switch.example" },
    );
  });
  it("uses new hass snapshots and preserves the root and tab across reconnects", async () => {
    const hass = fixture();
    const panel = await mount(hass);
    const root = panel.shadowRoot?.querySelector("#root");
    await act(async () => {
      panel.hass = { ...hass, language: "fr" };
      await new Promise(requestAnimationFrame);
    });
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toContain(
      "Home",
    );
    await act(async () => {
      (
        panel.shadowRoot?.querySelectorAll(
          ".nav-inner button",
        )[4] as HTMLButtonElement
      ).click();
    });
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toBe("Plus");
    await act(async () => {
      panel.remove();
      document.body.append(panel);
    });
    expect(panel.shadowRoot?.querySelector("#root")).toBe(root);
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toBe("Plus");
  });
  it("dispatches the composed HA menu event and hides admin settings for non-admins", async () => {
    const hass = fixture();
    hass.user.is_admin = false;
    hass.panels.lovelace = {
      url_path: "lovelace",
      title: null,
      icon: null,
      component_name: "lovelace",
    };
    hass.panels.other = {
      url_path: "other",
      title: "Other",
      icon: null,
      component_name: "custom",
    };
    const panel = await mount(hass);
    await act(async () => {
      (
        panel.shadowRoot?.querySelectorAll(
          ".nav-inner button",
        )[4] as HTMLButtonElement
      ).click();
    });
    expect(panel.shadowRoot?.querySelector('a[href="/config"]')).toBeNull();
    expect(
      panel.shadowRoot?.querySelector('a[href="/lovelace"]')?.textContent,
    ).toBe("Overview");
    expect(panel.shadowRoot?.querySelector('a[href="/other"]')).toBeNull();
    const listener = vi.fn();
    panel.addEventListener("hass-toggle-menu", listener);
    await act(async () => {
      (
        panel.shadowRoot?.querySelector(
          "button[data-slot=item]",
        ) as HTMLButtonElement
      ).click();
    });
    expect(listener).toHaveBeenCalledOnce();
    expect(listener.mock.calls[0][0]).toMatchObject({
      bubbles: true,
      composed: true,
    });
  });
  it("shows a blocked preference error inline and keeps the switch unchanged", async () => {
    const hass = fixture();
    hass.callWS = vi.fn().mockImplementation((message) => {
      if (message.type === "frontend/set_user_data")
        return Promise.reject(
          Object.assign(new Error("blocked"), {
            name: "DevelopmentWriteBlocked",
          }),
        );
      return Promise.resolve(
        message.type === "clacamieu/dashboard/config"
          ? { home_cards: null, rooms: null }
          : { value: { theme: "dark" } },
      );
    });
    const panel = await mount(hass);
    await act(async () => {
      (
        panel.shadowRoot?.querySelectorAll(
          ".nav-inner button",
        )[4] as HTMLButtonElement
      ).click();
    });
    const toggle = panel.shadowRoot?.querySelector(
      "[role=switch]",
    ) as HTMLButtonElement;
    await act(async () => {
      toggle.closest("label")!.click();
    });
    expect(panel.shadowRoot?.querySelector('[role="alert"]')?.textContent).toBe(
      "This action is blocked in development.",
    );
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
  it("goes back to the page that opened a room, or to Rooms when opened directly", async () => {
    const hass = fixture();
    hass.states["sensor.room_a_temperature"] = {
      entity_id: "sensor.room_a_temperature",
      state: "20",
      attributes: { device_class: "temperature" },
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    hass.entities["sensor.room_a_temperature"] = {
      entity_id: "sensor.room_a_temperature",
      area_id: "room_a",
    };
    const panel = await mount(hass);
    const shadow = panel.shadowRoot!;
    const back = () =>
      Array.from(shadow.querySelectorAll("a")).find((link) =>
        link.querySelector("svg.lucide-chevron-left"),
      )!;
    await act(async () => {
      (shadow.querySelector('[aria-label="Open Room A"]') as HTMLElement).click();
    });
    expect(shadow.querySelector("h1")?.textContent).toBe("Room A");
    expect(back().textContent).toBe("Home");
    // The dev adapter and Home Assistant both turn popstate into a route update.
    const popped = new Promise((resolve) =>
      window.addEventListener(
        "popstate",
        () => {
          window.dispatchEvent(new CustomEvent("location-changed"));
          resolve(null);
        },
        { once: true },
      ),
    );
    await act(async () => {
      back().click();
      await popped;
    });
    expect(location.pathname).toBe("/clacamieu");
    expect(shadow.querySelector("h1")?.textContent).toBe("Home");
    await act(async () => {
      history.replaceState(null, "", "/clacamieu/pieces/room_a");
      panel.route = { prefix: "/clacamieu", path: "/pieces/room_a" };
    });
    expect(back().textContent).toBe("Rooms");
    expect(back().getAttribute("href")).toBe("/clacamieu/pieces");
  });
  it("reads HA routes, says when a room is gone, and prevents non-admin configuration", async () => {
    const hass = fixture();
    const panel = await mount(hass);
    await act(async () => {
      panel.route = { prefix: "/clacamieu", path: "/pieces/room_a" };
    });
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toBe("Room A");
    expect(panel.shadowRoot?.querySelectorAll("section")).toHaveLength(0);
    await act(async () => {
      panel.route = { prefix: "/clacamieu", path: "/pieces/deleted" };
    });
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toBe(
      "Room not found",
    );
    const rooms = panel.shadowRoot!.querySelector<HTMLAnchorElement>(
      ".page-content a",
    )!;
    expect(rooms.textContent).toBe("See all rooms");
    expect(rooms.getAttribute("href")).toBe("/clacamieu/pieces");
    expect(
      panel.shadowRoot?.querySelector('.bottom-nav [aria-current="page"]')
        ?.textContent,
    ).toBe("Rooms");
    await act(async () => {
      panel.hass = { ...hass, user: { ...hass.user, is_admin: false } };
      await new Promise(requestAnimationFrame);
      panel.route = { prefix: "/clacamieu", path: "/configuration" };
    });
    expect(panel.shadowRoot?.querySelector("h1")?.textContent).toBe("Home");
  });
  it("calls room services, keeps scenes unpressed, and preserves light state after a blocked action", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const hass = fixture();
    for (const [id, state, attributes] of [
      [
        "light.example",
        "on",
        {
          friendly_name: "Example lamp",
          brightness: 128,
          supported_color_modes: ["brightness"],
        },
      ],
      ["scene.example", "unknown", { friendly_name: "Example scene" }],
      ["cover.example", "closed", { friendly_name: "Example blind" }],
      ["switch.plug", "off", { friendly_name: "Example plug" }],
      ["sensor.co2", "1400", { device_class: "carbon_dioxide" }],
    ] as const) {
      hass.states[id] = {
        entity_id: id,
        state,
        attributes,
        last_changed: "",
        last_updated: "",
        context: { id: "test", parent_id: null, user_id: null },
      };
      hass.entities[id] = { entity_id: id, area_id: "room_a" };
    }
    const panel = await mount(hass);
    await act(async () => {
      panel.route = { prefix: "/clacamieu", path: "/pieces/room_a" };
    });
    const shadow = panel.shadowRoot!;
    const scene = Array.from(shadow.querySelectorAll("button")).find(
      (button) => button.textContent === "Example scene",
    )!;
    await act(async () => {
      scene.click();
    });
    expect(hass.callService).toHaveBeenLastCalledWith(
      "scene",
      "turn_on",
      {},
      { entity_id: "scene.example" },
    );
    expect(scene.hasAttribute("aria-pressed")).toBe(false);
    await act(async () => {
      (
        shadow.querySelector(
          '[aria-label="Open Example blind"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(hass.callService).toHaveBeenLastCalledWith(
      "cover",
      "open_cover",
      {},
      { entity_id: "cover.example" },
    );
    await act(async () => {
      (
        shadow.querySelector('[aria-label="Example plug"]') as HTMLButtonElement
      ).click();
    });
    expect(hass.callService).toHaveBeenLastCalledWith(
      "homeassistant",
      "toggle",
      {},
      { entity_id: "switch.plug" },
    );
    const slider = shadow.querySelector(
      'input[type="range"]',
    ) as HTMLInputElement;
    expect(slider.getAttribute("aria-label")).toBe("Room A brightness");
    await act(async () => {
      slider.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(hass.callService).toHaveBeenLastCalledWith(
      "light",
      "turn_on",
      { brightness_pct: 51 },
      { entity_id: "light.example" },
    );
    expect(slider.value).toBe("51");
    expect(shadow.textContent).toContain("Poor air");
    expect(shadow.textContent).toContain("Open a window for ten minutes.");
    let reject!: (error: Error) => void;
    hass.callService = vi.fn(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    await act(async () => {
      (
        shadow.querySelector('[aria-label="Example lamp"]') as HTMLButtonElement
      ).click();
    });
    expect(hass.callService).toHaveBeenLastCalledWith(
      "light",
      "toggle",
      {},
      { entity_id: "light.example" },
    );
    expect(
      shadow
        .querySelector('[aria-label="Example lamp"]')
        ?.getAttribute("aria-disabled"),
    ).toBe("true");
    await act(async () => {
      reject(
        Object.assign(new Error("blocked"), {
          name: "DevelopmentWriteBlocked",
        }),
      );
    });
    expect(shadow.querySelector('[role="alert"]')?.textContent).toBe(
      "This action is blocked in development.",
    );
    expect(
      shadow
        .querySelector('[aria-label="Example lamp"]')
        ?.getAttribute("aria-checked"),
    ).toBe("true");
    await act(async () => {
      shadow
        .querySelector('input[type="range"]')!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
        );
    });
    await act(async () => {
      reject(
        Object.assign(new Error("blocked"), {
          name: "DevelopmentWriteBlocked",
        }),
      );
    });
    expect(
      (shadow.querySelector('input[type="range"]') as HTMLInputElement | null)
        ?.value,
    ).toBe("50");
  });
  it("follows Home Assistant dark mode and otherwise tracks the system scheme", async () => {
    let matches = true;
    const listeners = new Set<() => void>();
    const remove = vi.fn((_: string, listener: () => void) =>
      listeners.delete(listener),
    );
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return matches;
        },
        addEventListener: (_: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: remove,
      })),
    );
    const hass = fixture();
    const panel = await mount(hass);
    expect(panel.dataset.theme).toBe("dark");
    expect(
      panel.shadowRoot
        ?.querySelector("#portal-container")
        ?.classList.contains("dark"),
    ).toBe(true);
    await act(async () => {
      panel.hass = { ...hass, themes: { darkMode: false } };
      await new Promise(requestAnimationFrame);
    });
    expect(panel.dataset.theme).toBe("light");
    listeners.forEach((listener) => listener());
    expect(panel.dataset.theme).toBe("light");
    await act(async () => {
      panel.hass = { ...hass, themes: { darkMode: true } };
      await new Promise(requestAnimationFrame);
    });
    matches = false;
    listeners.forEach((listener) => listener());
    expect(panel.dataset.theme).toBe("dark");
    await act(async () => {
      panel.hass = hass;
      await new Promise(requestAnimationFrame);
      const updateRoute = () => {
        panel.route = {
          prefix: "/clacamieu",
          path: location.pathname.replace(/^\/clacamieu/, ""),
        };
      };
      history.replaceState(null, "", "/clacamieu");
      window.addEventListener("location-changed", updateRoute);
      routeListeners.push(updateRoute);
    });
    expect(panel.dataset.theme).toBe("light");
    matches = true;
    listeners.forEach((listener) => listener());
    expect(panel.dataset.theme).toBe("dark");
    expect(
      panel.shadowRoot?.querySelector("#root")?.classList.contains("dark"),
    ).toBe(true);
    await act(async () => {
      panel.remove();
    });
    expect(remove).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    await act(async () => {
      document.body.append(panel);
    });
    expect(listeners.size).toBe(1);
  });
  it.each([true, false])(
    "links urgent alerts to Security with alarm card %s",
    async (withAlarm) => {
      const hass = fixture();
      for (const [id, state, attributes] of [
        ["alarm_control_panel.example", "triggered", { supported_features: 2 }],
        [
          "binary_sensor.smoke",
          "on",
          { device_class: "smoke", friendly_name: "Hall" },
        ],
        [
          "binary_sensor.gas",
          "unknown",
          { device_class: "gas", friendly_name: "Kitchen" },
        ],
        [
          "binary_sensor.door",
          "on",
          { device_class: "door", friendly_name: "Patio door" },
        ],
        ["binary_sensor.leak", "on", { device_class: "moisture" }],
      ] as const)
        hass.states[id] = {
          entity_id: id,
          state,
          attributes,
          last_changed: "",
          last_updated: "",
          context: { id: "test", parent_id: null, user_id: null },
        };
      if (!withAlarm) delete hass.states["alarm_control_panel.example"];
      const panel = await mount(hass);
      const shadow = panel.shadowRoot!;
      const link = shadow.querySelector(
        'header a[href="/clacamieu/securite"]',
      )!;
      const urgent = link.querySelector('[role="alert"]')!;
      expect(urgent.textContent).toContain("Smoke");
      expect(urgent.textContent).toContain("Hall");
      expect(urgent.textContent).toContain("1 leak detected");
      expect(urgent.textContent).not.toContain("Kitchen");
      expect(link.textContent).toContain("Kitchen");
      expect(link.querySelector(".truncate")).toBeNull();
      expect(shadow.textContent?.match(/1 leak detected/g)).toHaveLength(1);
      if (withAlarm) {
        expect(shadow.textContent?.match(/Alarm triggered/g)).toHaveLength(1);
        expect(shadow.textContent).toContain("Patio door open");
      }
      expect(hass.callService).not.toHaveBeenCalled();
    },
  );
});

it("navigates to Security and emits a composed camera event from the panel", async () => {
  const hass = fixture();
  hass.states["camera.example"] = {
    entity_id: "camera.example",
    state: "unavailable",
    attributes: { friendly_name: "Example camera" },
    last_changed: "",
    last_updated: "",
    context: { id: "test", parent_id: null, user_id: null },
  };
  const panel = await mount(hass);
  const events: CustomEvent[] = [];
  const listener = (event: Event) => events.push(event as CustomEvent);
  document.body.addEventListener("hass-more-info", listener);
  try {
    await act(async () => {
      Array.from(
        panel.shadowRoot!.querySelectorAll<HTMLButtonElement>("nav button"),
      )
        .find((button) => button.textContent?.includes("Security"))!
        .click();
    });
    expect(location.pathname).toBe("/clacamieu/securite");
    expect(panel.shadowRoot!.querySelector("h1")?.textContent).toBe("Security");
    await act(async () => {
      Array.from(
        panel.shadowRoot!.querySelectorAll<HTMLButtonElement>("button"),
      )
        .find((button) => button.ariaLabel === "Example camera")!
        .click();
    });
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ entityId: "camera.example" });
    expect(events[0].bubbles).toBe(true);
    expect(events[0].composed).toBe(true);
    expect(events[0].target).toBe(panel);
  } finally {
    document.body.removeEventListener("hass-more-info", listener);
  }
});

describe("app shell resilience", () => {
  const roomHass = () => {
    const hass = fixture();
    hass.states["sensor.room_a_temperature"] = {
      entity_id: "sensor.room_a_temperature",
      state: "20",
      attributes: { device_class: "temperature" },
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    hass.entities["sensor.room_a_temperature"] = {
      entity_id: "sensor.room_a_temperature",
      area_id: "room_a",
    };
    return hass;
  };
  it("opens a new screen at the top and returns to the scroll position on Back", async () => {
    const panel = await mount(roomHass());
    const shadow = panel.shadowRoot!;
    const scroller = shadow.querySelector<HTMLElement>(".page-scroll")!;
    await act(async () => {
      scroller.scrollTop = 240;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await act(async () => {
      (shadow.querySelector('[aria-label="Open Room A"]') as HTMLElement).click();
    });
    expect(shadow.querySelector("h1")?.textContent).toBe("Room A");
    expect(scroller.scrollTop).toBe(0);
    const popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    await act(async () => {
      history.back();
      await popped;
      panel.route = { prefix: "/clacamieu", path: "" };
    });
    expect(shadow.querySelector("h1")?.textContent).toBe("Home");
    expect(scroller.scrollTop).toBe(240);
    // Tapping through to the room again is a new visit, from the top.
    await act(async () => {
      (shadow.querySelector('[aria-label="Open Room A"]') as HTMLElement).click();
    });
    expect(scroller.scrollTop).toBe(0);
  });
  it("closes an action error by itself after six seconds", async () => {
    vi.useFakeTimers();
    try {
      const hass = fixture();
      hass.states["switch.example"] = {
        entity_id: "switch.example",
        state: "off",
        attributes: { friendly_name: "Example switch" },
        last_changed: "",
        last_updated: "",
        context: { id: "test", parent_id: null, user_id: null },
      };
      hass.callWS = vi.fn().mockResolvedValue({
        home_cards: [
          {
            id: "e",
            type: "entities",
            title: "Devices",
            entity_ids: ["switch.example"],
          },
        ],
        rooms: [],
      });
      hass.callService = vi.fn().mockRejectedValue(new Error("offline"));
      const panel = await mount(hass);
      const shadow = panel.shadowRoot!;
      await act(async () => {
        (shadow.querySelector("label[for]") as HTMLLabelElement).click();
      });
      const toast = () => shadow.querySelector(".action-toast");
      expect(toast()?.textContent).toContain("The action failed");
      expect(toast()?.querySelector('[aria-label="Close"]')).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(5900));
      expect(toast()).not.toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(200));
      expect(toast()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it("keeps the tab bar when a screen crashes, and recovers on retry", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const hass = fixture();
    hass.states["camera.example"] = {
      entity_id: "camera.example",
      state: "idle",
      attributes: {
        friendly_name: "Example camera",
        entity_picture: "/api/camera_proxy/camera.example",
      },
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    hass.hassUrl = () => {
      throw new Error("boom");
    };
    const panel = await mount(hass);
    const shadow = panel.shadowRoot!;
    const tab = (name: string) =>
      Array.from(shadow.querySelectorAll<HTMLButtonElement>("nav button")).find(
        (button) => button.textContent?.includes(name),
      )!;
    await act(async () => tab("Security").click());
    const alert = shadow.querySelector('.page-content [role="alert"]')!;
    expect(alert.textContent).toContain("Maison ran into a problem");
    expect(shadow.querySelectorAll("nav button")).toHaveLength(5);
    expect(log).toHaveBeenCalled();
    // Leaving the broken screen clears the failure.
    await act(async () => tab("Home").click());
    expect(shadow.querySelector('[role="alert"]')).toBeNull();
    expect(shadow.querySelector("h1")?.textContent).toBe("Home");
    await act(async () => tab("Security").click());
    await act(async () => {
      panel.hass = { ...hass, hassUrl: (path: string) => path };
      await new Promise(requestAnimationFrame);
    });
    await act(async () =>
      Array.from(shadow.querySelectorAll('[role="alert"] button'))
        .find((button) => button.textContent === "Try again")!
        .dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    expect(shadow.querySelector('[role="alert"]')).toBeNull();
    expect(shadow.querySelector("h1")?.textContent).toBe("Security");
    log.mockRestore();
  });
});

// The app loads these screens on demand; a loaded module renders at once.
beforeAll(async () => {
  await import("./components/more");
  await import("./components/room");
  await import("./components/security");
});
