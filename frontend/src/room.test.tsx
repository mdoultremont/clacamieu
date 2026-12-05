import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Room } from "./components/room";
import { PortalContainerContext } from "./portal-container";
import { buildRoomView } from "./room-view";
import type {
  DashboardConfig,
  HassEntity,
  HassLike,
  RoomEntityConfig,
} from "./types";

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
});

function fixture(): HassLike {
  const states: HassLike["states"] = {};
  const entities: HassLike["entities"] = {};
  const add = (
    id: string,
    state: string,
    attributes: HassEntity["attributes"],
    device: string,
  ) => {
    states[id] = {
      entity_id: id,
      state,
      attributes,
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    entities[id] = { entity_id: id, device_id: device };
  };
  add(
    "sensor.air",
    "1312",
    { device_class: "carbon_dioxide", unit_of_measurement: "ppm" },
    "lamp",
  );
  add("light.lamp", "on", { friendly_name: "Lamp" }, "lamp");
  add("switch.oven", "on", { friendly_name: "Oven" }, "oven");
  add(
    "sensor.oven_power",
    "1250",
    { device_class: "power", unit_of_measurement: "W" },
    "oven",
  );
  add(
    "sensor.oven_energy",
    "12.5",
    { device_class: "energy", state_class: "total_increasing" },
    "oven",
  );
  add("switch.kettle", "off", { friendly_name: "Kettle" }, "kettle");
  add("switch.toaster", "off", { friendly_name: "Toaster" }, "toaster");
  add(
    "binary_sensor.window",
    "off",
    { friendly_name: "Window", device_class: "window" },
    "window",
  );
  return {
    states,
    entities,
    devices: Object.fromEntries(
      ["lamp", "oven", "kettle", "toaster", "window"].map((id) => [
        id,
        { id, area_id: "kitchen", name: id, name_by_user: null },
      ]),
    ),
    areas: { kitchen: { area_id: "kitchen", name: "Kitchen", icon: null } },
    panels: {},
    language: "en",
    user: { id: "admin", name: "Example", is_admin: true },
    callWS: vi.fn(async () => ({
      "sensor.oven_energy": [{ change: 0.2 }, { change: 0.25 }],
    })) as HassLike["callWS"],
    callService: vi.fn(),
  };
}

const config: DashboardConfig = {
  home_cards: null,
  rooms: [
    {
      area_id: "kitchen",
      entities: [
        { entity_id: "switch.oven", display: "power" },
        { entity_id: "switch.toaster", display: "hidden" },
        { entity_id: "switch.kettle", display: "control" },
        { entity_id: "binary_sensor.window", display: "hidden" },
      ],
    },
  ],
};

async function mount(
  onCustomize?: (entities: RoomEntityConfig[]) => Promise<void>,
  hass = fixture(),
) {
  container = document.createElement("div");
  portal = document.createElement("div");
  document.body.append(container, portal);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalContainerContext value={portal}>
        <Room
          view={buildRoomView(hass, config, "kitchen")!}
          hass={hass}
          now={new Date()}
          lighting={null}
          language="en"
          onMoreInfo={vi.fn()}
          isBusy={() => false}
          onAction={vi.fn()}
          onCustomize={onCustomize}
        />
      </PortalContainerContext>,
    ),
  );
}
const switches = () =>
  Array.from(container.querySelectorAll('[role="switch"]')).map((element) =>
    element.getAttribute("aria-label"),
  );

it("places CO₂ thresholds on the indicator's linear scale", async () => {
  await mount();
  for (const [label, left] of [
    ["800", "25%"],
    ["1200", "50%"],
  ]) {
    const tick = [...container.querySelectorAll("span")].find(
      (node) => node.textContent === label,
    );
    expect(tick?.style.left).toBe(left);
  }
});

it("keeps every CO₂ tick on one line, with the last one inside the scale", async () => {
  await mount();
  const ticks = ["400", "800", "1200", "2000"].map(
    (label) =>
      [...container.querySelectorAll("span")].find(
        (node) => node.textContent === label,
      )!,
  );
  for (const tick of ticks)
    expect(tick.classList.contains("whitespace-nowrap")).toBe(true);
  expect(ticks[3].style.left).toBe("100%");
  expect(ticks[3].classList.contains("last:-translate-x-full")).toBe(true);
});

it("folds unavailable sensors below working sensors and omits the conflicting comfort footer", async () => {
  const hass = fixture();
  for (const [id, state] of [
    ["door", "off"],
    ["offline_a", "unavailable"],
    ["offline_b", "unknown"],
  ]) {
    const entity_id = `binary_sensor.${id}`;
    hass.states[entity_id] = {
      ...hass.states["binary_sensor.window"],
      entity_id,
      state,
      attributes: { device_class: "door", friendly_name: id },
    };
    hass.entities[entity_id] = { entity_id, area_id: "kitchen" };
  }
  hass.states["sensor.humidity"] = {
    ...hass.states["sensor.air"],
    entity_id: "sensor.humidity",
    state: "50",
    attributes: { device_class: "humidity" },
  };
  hass.entities["sensor.humidity"] = {
    entity_id: "sensor.humidity",
    area_id: "kitchen",
  };
  await mount(undefined, hass);
  const section = container.querySelector('section[aria-label="Sensors"]')!;
  expect(section.querySelector("button")?.textContent).toContain("door");
  const folded = section.querySelector("details")!;
  expect(folded.open).toBe(false);
  const summary = folded.querySelector("summary")!;
  expect(summary.textContent).toBe("2 unavailable");
  expect(summary.classList.contains("min-h-11")).toBe(true);
  expect(summary.classList.contains("list-none")).toBe(true);
  expect(summary.querySelectorAll("svg")).toHaveLength(2);
  expect(folded.querySelectorAll("button")).toHaveLength(2);
  expect(container.textContent).not.toContain("Comfortable");
});

describe("room customization", () => {
  it("shows a power reading in place of a toggle and leaves hidden elements out", async () => {
    await mount();
    expect(switches()).toEqual(["Lamp", "Kettle"]);
    expect(container.textContent).toContain("1,250 W");
    expect(container.textContent).toContain("Today · 450 Wh");
    expect(container.textContent).not.toContain("Toaster");
    expect(container.textContent).not.toContain("Window");
    expect(
      container.querySelector('[aria-label="Customize room"]'),
    ).toBeNull();
  });
  it("lets an admin change an element's display and saves every element in order", async () => {
    const onCustomize = vi.fn(async () => {});
    await mount(onCustomize);
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>('[aria-label="Customize room"]')!
        .click();
    });
    // The editor is a lazy chunk, loaded on the first open.
    await vi.waitFor(() =>
      expect(portal.querySelector('[aria-label="How Kettle shows"]')).not.toBeNull(),
    );
    const group = (name: string) =>
      portal.querySelector(`[aria-label="How ${name} shows"]`)!;
    expect(
      Array.from(group("Kettle").querySelectorAll("button")).map(
        (button) => button.textContent,
      ),
    ).toEqual(["Control", "Hidden"]);
    expect(
      Array.from(group("Oven").querySelectorAll("button")).map(
        (button) => button.textContent,
      ),
    ).toEqual(["Control", "Power", "Cycle", "Hidden"]);
    await act(async () => {
      Array.from(group("Kettle").querySelectorAll("button"))
        .find((button) => button.textContent === "Hidden")!
        .click();
    });
    await act(async () => {
      Array.from(portal.querySelectorAll("button"))
        .find((button) => button.textContent === "Done")!
        .click();
    });
    expect(onCustomize).toHaveBeenCalledWith([
      { entity_id: "light.lamp", display: "control" },
      { entity_id: "switch.oven", display: "power" },
      { entity_id: "switch.toaster", display: "hidden" },
      { entity_id: "switch.kettle", display: "hidden" },
      { entity_id: "binary_sensor.window", display: "hidden" },
    ]);
  });
});
