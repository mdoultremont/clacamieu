import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Security } from "./components/security";
import { DevelopmentWriteBlocked } from "./dev-hass";
import { PortalContainerContext } from "./portal-container";
import { useActivity } from "./use-activity";
import { buildSecurityView } from "./security-view";
import type { HassLike } from "./types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let portal: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  portal?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function fixture(): HassLike {
  return {
    states: {
      "alarm_control_panel.example": {
        entity_id: "alarm_control_panel.example",
        state: "disarmed",
        attributes: {
          supported_features: 4,
          code_format: "number",
          code_arm_required: true,
        },
        last_changed: "2026-10-21T15:00:00Z",
        last_updated: "2026-10-21T15:00:00Z",
        context: { id: "test", parent_id: null, user_id: null },
      },
      "camera.example": {
        entity_id: "camera.example",
        state: "idle",
        attributes: {
          friendly_name: "Entry camera",
          entity_picture: "/api/camera_proxy/camera.example?token=example",
        },
        last_changed: "",
        last_updated: "",
        context: { id: "test", parent_id: null, user_id: null },
      },
    },
    entities: {},
    devices: {},
    areas: {},
    panels: {},
    user: { id: "example", name: "Example", is_admin: false },
    language: "en",
    callService: vi.fn().mockResolvedValue(null),
    callWS: vi.fn().mockResolvedValue([]),
    hassUrl: (path) => `https://example.test${path}`,
  };
}
async function mount(hass: HassLike) {
  container = document.createElement("div");
  portal = document.createElement("div");
  document.body.append(container, portal);
  root = createRoot(container);
  const onMoreInfo = vi.fn();
  await act(async () =>
    root.render(
      <PortalContainerContext value={portal}>
        <Security
          hass={hass}
          now={new Date()}
          view={buildSecurityView(hass, { home_cards: null, rooms: null })}
          onMoreInfo={onMoreInfo}
        />
      </PortalContainerContext>,
    ),
  );
  return onMoreInfo;
}
const button = (scope: ParentNode, name: string) =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent === name,
  )!;
async function enterCode(code: string) {
  const input = portal.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, code);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("security controls", () => {
  it("lifts what is open above the cameras and shows its whole name", async () => {
    const hass = fixture();
    const sensor = (id: string, name: string, state: string) => {
      hass.states[id] = {
        entity_id: id,
        state,
        attributes: { friendly_name: name, device_class: "window" },
        last_changed: "2026-10-21T15:00:00Z",
        last_updated: "2026-10-21T15:00:00Z",
        context: { id: "test", parent_id: null, user_id: null },
      };
    };
    sensor("binary_sensor.bedroom_right", "Bedroom right-hand window", "on");
    sensor("binary_sensor.office", "Office window", "off");
    sensor("binary_sensor.garage", "Garage door", "unavailable");
    await mount(hass);
    const sections = [...container.querySelectorAll("section")];
    const attention = container.querySelector("[data-attention]")!;
    const cameras = container.querySelector('section[aria-label="Cameras"]')!;
    expect(sections.indexOf(attention as HTMLElement)).toBeLessThan(
      sections.indexOf(cameras as HTMLElement),
    );
    expect(attention.querySelector("h2")?.textContent).toBe("Needs attention");
    expect(attention.textContent).toContain("Bedroom right-hand window");
    expect(attention.textContent).not.toContain("Office window");
    expect(attention.querySelector("summary")?.textContent).toBe(
      "1 unavailable",
    );
    expect(attention.querySelector("details")?.textContent).toContain(
      "Garage door",
    );
    // The unavailable door shows once, in the fold, and not under Openings.
    expect(container.textContent!.split("Garage door")).toHaveLength(2);
    const name = [...attention.querySelectorAll("span")].find(
      (span) => span.textContent === "Bedroom right-hand window",
    )!;
    expect(name.className).toContain("line-clamp-2");
    expect(name.className).not.toContain("truncate");
    // The open window shows once, and the closed one stays under Openings.
    expect(
      container.textContent!.split("Bedroom right-hand window"),
    ).toHaveLength(2);
    const openings = sections.find(
      (section) => section.querySelector("h2")?.textContent === "Openings",
    )!;
    expect(openings.textContent).toContain("Office window");
    expect(openings.textContent).toContain("1 open");
  });
  it("folds the unavailable sensors of every group into one styled line", async () => {
    const hass = fixture();
    for (const [id, name, deviceClass, state] of [
      ["binary_sensor.garage", "Garage door", "door", "unavailable"],
      ["binary_sensor.sink", "Sink leak", "moisture", "unknown"],
      ["binary_sensor.smoke", "Hall smoke", "smoke", "unavailable"],
      ["binary_sensor.bath", "Bath leak", "moisture", "off"],
    ])
      hass.states[id] = {
        entity_id: id,
        state,
        attributes: { friendly_name: name, device_class: deviceClass },
        last_changed: "2026-10-21T15:00:00Z",
        last_updated: "2026-10-21T15:00:00Z",
        context: { id: "test", parent_id: null, user_id: null },
      };
    await mount(hass);
    const fold = container.querySelector("[data-attention] details")!;
    const summary = fold.querySelector("summary")!;
    expect(summary.textContent).toBe("3 unavailable");
    // The browser's triangle gives way to the chevrons of the room page.
    expect(summary.className).toContain("list-none");
    expect(summary.querySelectorAll("svg")).toHaveLength(2);
    expect(fold.parentElement!.className).toContain("tray");
    expect(fold.closest(".tray-card")).toBeNull();
    // One card of rows inside the tray, never a card inside a card.
    expect(fold.querySelectorAll(".tray-card")).toHaveLength(1);
    expect(fold.querySelector(".tray-card .tray-card")).toBeNull();
    for (const name of ["Garage door", "Sink leak", "Hall smoke"]) {
      expect(fold.textContent).toContain(name);
      expect(container.textContent!.split(name)).toHaveLength(2);
    }
    const leaks = [...container.querySelectorAll("section")].find(
      (section) => section.querySelector("h2")?.textContent === "Water leaks",
    )!;
    expect(leaks.textContent).toContain("Bath leak");
    expect(leaks.textContent).not.toContain("Sink leak");
  });
  it("shows no attention section while everything is closed", async () => {
    await mount(fixture());
    expect(container.querySelector("[data-attention]")).toBeNull();
  });
  it("coalesces hidden activity changes into one read on return", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    function Activity({ hass }: { hass: HassLike }) {
      useActivity(hass);
      return null;
    }
    container = document.createElement("div");
    root = createRoot(container);
    const render = (changed: string) => {
      const door = {
        ...hass.states["alarm_control_panel.example"],
        entity_id: "binary_sensor.door",
        attributes: { device_class: "door" },
        last_changed: changed,
      };
      return act(async () => root.render(
        <Activity hass={{ ...hass, states: { [door.entity_id]: door } }} />,
      ));
    };
    await render("first");
    expect(hass.callWS).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("hidden");
    await render("second");
    await act(async () => vi.advanceTimersByTime(1500));
    await render("third");
    await act(async () => vi.advanceTimersByTime(1500));
    expect(hass.callWS).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(hass.callWS).toHaveBeenCalledTimes(2);
  });
  it("retries an initial activity read from the Security screen", async () => {
    const hass = fixture();
    vi.mocked(hass.callWS).mockRejectedValueOnce(new Error("Disconnected"));
    await mount(hass);
    expect(container.textContent).toContain("Unable to load activity.");
    await act(async () => button(container, "Try again").click());
    expect(container.textContent).not.toContain("Unable to load activity.");
    expect(container.textContent).toContain("Activity");
  });

  it("lists recent activity, shows more on demand and opens more-info", async () => {
    const hass = fixture();
    hass.states["binary_sensor.door"] = {
      entity_id: "binary_sensor.door",
      state: "off",
      attributes: { device_class: "door", friendly_name: "Front door" },
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    const now = Date.now() / 1000;
    vi.mocked(hass.callWS).mockImplementation(async (message) =>
      message.type === "logbook/get_events"
        ? Array.from({ length: 12 }, (_, index) => ({
            entity_id: "binary_sensor.door",
            state: index % 2 ? "off" : "on",
            when: now - index * 60,
          }))
        : [],
    );
    const onMoreInfo = await mount(hass);
    const rows = () =>
      container.querySelectorAll<HTMLButtonElement>("ol button");
    expect(rows()).toHaveLength(10);
    await act(async () => {
      button(container, "Show 2 more").click();
    });
    expect(rows()).toHaveLength(12);
    await act(async () => {
      rows()[0].click();
    });
    expect(onMoreInfo).toHaveBeenCalledExactlyOnceWith("binary_sensor.door");
    const seeAll = Array.from(container.querySelectorAll("a")).find(
      (link) => link.textContent === "See all",
    )!;
    expect(seeAll.getAttribute("href")).toBe(
      "https://example.test/logbook?entity_id=alarm_control_panel.example,binary_sensor.door",
    );
    const opening = Array.from(
      container.querySelectorAll<HTMLButtonElement>("ul button"),
    ).find((row) => row.textContent?.startsWith("Front door"))!;
    await act(async () => {
      opening.click();
    });
    expect(onMoreInfo).toHaveBeenLastCalledWith("binary_sensor.door");
  });
  it("opens a panel-container dialog and sends a code only after confirmation", async () => {
    const hass = fixture();
    await mount(hass);
    expect(container.querySelector('[data-state="on"]')?.textContent).toBe(
      "Disarmed",
    );
    await act(async () => button(container, "Night").click());
    expect(hass.callService).not.toHaveBeenCalled();
    expect(portal.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(portal.textContent).toContain("Arm in Night mode?");
    expect(portal.querySelector("input")?.type).toBe("password");
    expect(portal.querySelector("input")?.inputMode).toBe("numeric");
    expect(button(portal, "Confirm").disabled).toBe(true);
    await enterCode("1234");
    await act(async () => button(portal, "Confirm").click());
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
      "alarm_control_panel",
      "alarm_arm_night",
      { code: "1234" },
      { entity_id: "alarm_control_panel.example" },
    );
    expect(portal.querySelector('[role="alertdialog"]')).toBeNull();
    expect(container.querySelector('[data-state="on"]')?.textContent).toBe(
      "Disarmed",
    );
  });
  it.each([
    [new Error("Invalid alarm code"), "Check the code"],
    [{ code: "invalid_code", message: "Invalid alarm code" }, "Check the code"],
    [new DevelopmentWriteBlocked("blocked"), "blocked in development"],
  ])(
    "keeps rejected confirmations inline for retry",
    async (reason, message) => {
      const hass = fixture();
      hass.callService = vi.fn().mockRejectedValue(reason);
      await mount(hass);
      await act(async () => button(container, "Night").click());
      await enterCode("9999");
      await act(async () => button(portal, "Confirm").click());
      expect(portal.querySelector('[role="alert"]')?.textContent).toContain(
        message,
      );
      expect(button(portal, "Confirm").disabled).toBe(false);
      await act(async () => button(portal, "Cancel").click());
      await act(async () => button(container, "Night").click());
      expect(portal.querySelector("input")?.value).toBe("");
      expect(portal.querySelector('[role="alert"]')).toBeNull();
    },
  );
  it("sends the code when disarming", async () => {
    const hass = fixture();
    hass.states["alarm_control_panel.example"].state = "armed_night";
    await mount(hass);
    await act(async () => button(container, "Disarmed").click());
    expect(portal.textContent).toContain("Disarm the alarm?");
    await enterCode("1234");
    await act(async () => button(portal, "Confirm").click());
    expect(hass.callService).toHaveBeenLastCalledWith(
      "alarm_control_panel",
      "alarm_disarm",
      { code: "1234" },
      { entity_id: "alarm_control_panel.example" },
    );
  });
  it("confirms code-free arming and disables an unavailable alarm", async () => {
    const hass = fixture();
    hass.states["alarm_control_panel.example"].attributes.code_format = null;
    hass.states["alarm_control_panel.example"].attributes.code_arm_required =
      false;
    await mount(hass);
    await act(async () => button(container, "Night").click());
    expect(portal.querySelector("input")).toBeNull();
    await act(async () => button(portal, "Confirm").click());
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
      "alarm_control_panel",
      "alarm_arm_night",
      {},
      { entity_id: "alarm_control_panel.example" },
    );
    hass.states["alarm_control_panel.example"].state = "unavailable";
    await act(async () =>
      root.render(
        <PortalContainerContext value={portal}>
          <Security
            hass={hass}
            now={new Date()}
            view={buildSecurityView(hass, { home_cards: null, rooms: null })}
            onMoreInfo={vi.fn()}
          />
        </PortalContainerContext>,
      ),
    );
    expect(button(container, "Night").disabled).toBe(true);
  });
  it("resolves camera URLs, refreshes only while visible and handles failed images", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const onMoreInfo = await mount(hass);
    let image = container.querySelector("img")!;
    expect(image.src).toMatch(
      /^https:\/\/example.test\/api\/camera_proxy\/camera.example\?token=example&_clacamieu=/,
    );
    expect(container.textContent).toContain("Loading image");
    await act(async () => image.dispatchEvent(new Event("load")));
    expect(container.textContent).not.toContain("Loading image");
    const initial = image.src;
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(image.src).not.toBe(initial);
    const refreshed = image.src;
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(image.src).toBe(refreshed);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    await act(async () =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    expect(image.src).not.toBe(refreshed);
    // A missed refresh keeps the picture that loaded, and waits longer.
    await act(async () => image.dispatchEvent(new Event("error")));
    image = container.querySelector("img")!;
    expect(image.src).toBe(initial);
    expect(container.textContent).not.toContain("Unavailable");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Entry camera"]')!
        .click(),
    );
    expect(onMoreInfo).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(image.src).toBe(initial);
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(image.src).not.toBe(initial);
  });
  it("shows a camera as unavailable when its first picture fails, then tries again", async () => {
    vi.useFakeTimers();
    const probe = document.createElement("img");
    vi.spyOn(window, "Image").mockImplementation(function () { return probe; });
    await mount(fixture());
    await act(async () =>
      container.querySelector("img")!.dispatchEvent(new Event("error")),
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("Unavailable");
    const camerasSection = container.querySelector(
      'section[aria-label="Cameras"]',
    )!;
    const cameraButton = camerasSection.querySelector<HTMLButtonElement>(
      '[aria-label="Entry camera"]',
    )!;
    expect(camerasSection.className).toContain("@container");
    expect(cameraButton.className).toContain("min-h-12");
    expect(cameraButton.className).toContain("@[32.75rem]:aspect-video");
    expect(cameraButton.nextElementSibling?.textContent).toBe("Entry camera");
    expect(cameraButton.nextElementSibling?.className).toContain(
      "@[32.75rem]:flex",
    );
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(container.querySelector("img")).toBeNull();
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(container.querySelector("img")).toBeNull();
    expect(probe.src).toContain("_clacamieu=");
    await act(async () => probe.dispatchEvent(new Event("load")));
    expect(container.querySelector("img")).not.toBeNull();
  });
});
