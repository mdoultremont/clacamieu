import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Floorplan } from "./components/floorplan";
import "./panel";
import type { ClacamieuPanel } from "./panel";
import type {
  DashboardConfig,
  FloorplanConfig,
  HassEntity,
  HassLike,
} from "./types";

vi.mock("./index.css?inline", () => ({ default: "" }));
(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let container: HTMLDivElement;
const panels: ClacamieuPanel[] = [];
afterEach(async () => {
  await act(async () => {
    root?.unmount();
    panels.splice(0).forEach((panel) => panel.remove());
  });
  root = null;
  container?.remove();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

function fixture(admin = true, language = "en"): HassLike {
  const states: HassLike["states"] = {};
  const entities: HassLike["entities"] = {};
  const add = (
    id: string,
    state: string,
    attributes: HassEntity["attributes"],
    area: string,
  ) => {
    states[id] = {
      entity_id: id,
      state,
      attributes,
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    entities[id] = { entity_id: id, area_id: area };
  };
  add(
    "light.lamp",
    "on",
    { friendly_name: "Lamp", brightness: 255, rgb_color: [255, 120, 40] },
    "living",
  );
  add("light.spot", "off", { friendly_name: "Spot" }, "living");
  add("light.hood", "off", { friendly_name: "Hood" }, "kitchen");
  add("switch.kettle", "off", { friendly_name: "Kettle" }, "kitchen");
  add(
    "binary_sensor.window",
    "on",
    { friendly_name: "Window", device_class: "window" },
    "living",
  );
  add(
    "binary_sensor.motion",
    "on",
    { friendly_name: "Motion", device_class: "motion" },
    "kitchen",
  );
  add(
    "sensor.temperature",
    "24.5",
    { device_class: "temperature", unit_of_measurement: "°C" },
    "living",
  );
  add(
    "sensor.co2",
    "900",
    { device_class: "carbon_dioxide", unit_of_measurement: "ppm" },
    "living",
  );
  add(
    "sensor.kitchen_humidity",
    "55",
    { device_class: "humidity", unit_of_measurement: "%" },
    "kitchen",
  );
  return {
    states,
    entities,
    devices: {},
    areas: {
      living: { area_id: "living", name: "Living room", icon: null },
      kitchen: { area_id: "kitchen", name: "Kitchen", icon: null },
      office: { area_id: "office", name: "Office", icon: null },
    },
    panels: {},
    language,
    user: { id: "u", name: "Example", is_admin: admin },
    callService: vi.fn().mockResolvedValue(undefined),
    callWS: vi.fn().mockResolvedValue({}),
  };
}

// Rooms span 0..7 by 0..3 m, so the editor frames -2..9 by -2..5 m.
const plan = (): FloorplanConfig => ({
  floors: [
    {
      id: "ground",
      name: "Ground",
      rooms: [
        { id: "room-1", area_id: "living", x: 0, y: 0, width: 4, height: 3 },
        { id: "room-2", label: "Pantry", x: 4, y: 0, width: 3, height: 3 },
      ],
      markers: [
        { entity_id: "light.lamp", x: 1, y: 1 },
        { entity_id: "light.spot", x: 3, y: 2 },
        { entity_id: "binary_sensor.window", x: 2, y: 0 },
        { entity_id: "sensor.temperature", x: 2, y: 2 },
        { entity_id: "switch.kettle", x: 5.5, y: 1.5 },
      ],
    },
    {
      id: "upstairs",
      name: "Upstairs",
      rooms: [
        { id: "room-1", area_id: "kitchen", x: 0, y: 0, width: 5, height: 4 },
      ],
      markers: [],
    },
  ],
});
const withPlan = (): DashboardConfig => ({
  home_cards: null,
  rooms: null,
  floorplan: plan(),
});

async function mount(
  props: Partial<Parameters<typeof Floorplan>[0]> = {},
) {
  const onAction = vi.fn().mockResolvedValue(true);
  const onSave = vi.fn().mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = (next: Partial<Parameters<typeof Floorplan>[0]> = {}) =>
    act(async () =>
      root!.render(
        <Floorplan
          hass={fixture()}
          config={withPlan()}
          busy={false}
          error={null}
          onAction={onAction}
          onSave={onSave}
          {...props}
          {...next}
        />,
      ),
    );
  await render();
  return { onAction, onSave, render };
}

const button = (text: string) =>
  [...container.querySelectorAll("button")].find(
    (element) =>
      element.textContent?.trim() === text ||
      element.getAttribute("aria-label") === text,
  )!;
const click = (element: Element) =>
  act(async () => (element as HTMLElement).click());
const field = <T extends HTMLElement = HTMLInputElement>(label: string) =>
  [...container.querySelectorAll("label")]
    .find((element) => element.querySelector("span")?.textContent === label)!
    .querySelector("input, select") as unknown as T;
async function type(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype =
    element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      element,
      value,
    );
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
/** Drags at 100 px per meter in the two-room fixture's editor frame. */
async function drag(element: Element, dx: number, dy: number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 1100,
    height: 700,
    left: 0,
    top: 0,
    right: 1100,
    bottom: 700,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  const fire = (type: string, x: number, y: number) =>
    act(async () => {
      element.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          clientX: x,
          clientY: y,
        }),
      );
    });
  await fire("pointerdown", 300, 300);
  await fire("pointermove", 300 + dx / 2, 300 + dy / 2);
  await fire("pointermove", 300 + dx, 300 + dy);
  await fire("pointerup", 300 + dx, 300 + dy);
}
const savedFloor = (onSave: ReturnType<typeof vi.fn>, index = 0) =>
  (onSave.mock.calls[0][0] as FloorplanConfig).floors[index];

describe("the plan", () => {
  it("explains the plan to a viewer and lets only an admin create it", async () => {
    const bare = { home_cards: null, rooms: null };
    await mount({ config: bare, onSave: undefined });
    expect(container.textContent).toContain("No floor plan yet");
    expect(container.textContent).toContain("An administrator can create it.");
    expect(button("Create floor plan")).toBeUndefined();
    expect(button("Edit floor plan")).toBeUndefined();
    await act(async () => root!.unmount());
    container.remove();
    await mount({ config: bare });
    expect(container.textContent).not.toContain("An administrator");
    await click(button("Create floor plan"));
    expect(container.querySelector("h1")?.textContent).toBe("Edit floor plan");
    expect(field("Floor name").value).toBe("Ground floor");
  });
  it("starts the first plan in French for a French user", async () => {
    await mount({
      hass: fixture(true, "fr"),
      config: { home_cards: null, rooms: null },
    });
    await click(button("Créer le plan"));
    expect(field("Nom de l'étage").value).toBe("Rez-de-chaussée");
    expect(button("Enregistrer")).toBeDefined();
  });
  it("draws each room with its walls and links an area's room to its page", async () => {
    await mount();
    const svg = container.querySelector('svg[role="img"]')!;
    expect(svg.getAttribute("aria-label")).toBe("Ground");
    expect(svg.getAttribute("viewBox")).toBe("-1 -1 9 5");
    expect(svg.querySelectorAll("rect[stroke]")).toHaveLength(2);
    const link = container.querySelector<HTMLAnchorElement>(
      'a[href="/clacamieu/pieces/living"]',
    )!;
    expect(link.textContent).toBe("Living room");
    expect(container.querySelectorAll("a")).toHaveLength(2);
    expect(container.textContent).toContain("Pantry");
    expect(container.textContent).toContain("3 × 3 m");
    await click(link);
    expect(location.pathname).toBe("/clacamieu/pieces/living");
  });
  it("glows where a light is on, in the light's own color, inside its room", async () => {
    await mount();
    const glows = container.querySelectorAll("circle[data-glow]");
    expect(glows).toHaveLength(1);
    const glow = glows[0];
    expect(glow.getAttribute("data-glow")).toBe("light.lamp");
    expect(glow.getAttribute("r")).toBe("4");
    const gradient = container.querySelector(
      `radialGradient${glow.getAttribute("fill")!.slice(4, -1)}`,
    )!;
    expect(gradient.querySelector("stop")?.getAttribute("stop-color")).toBe(
      "rgb(255, 120, 40)",
    );
    const clip = container.querySelector(
      `clipPath${glow.getAttribute("clip-path")!.slice(4, -1)} rect`,
    )!;
    expect(clip.getAttribute("width")).toBe("4");
    expect(container.textContent).toContain("1 on");
  });
  it("toggles a light or a switch with one tap", async () => {
    const { onAction } = await mount();
    const lamp = button("Lamp");
    expect(lamp.getAttribute("aria-pressed")).toBe("true");
    expect(lamp.style.backgroundColor).toBe("rgb(255, 120, 40)");
    expect(button("Spot").getAttribute("aria-pressed")).toBe("false");
    await click(lamp);
    await click(button("Kettle"));
    expect(onAction.mock.calls.map(([action]) => action)).toEqual([
      {
        domain: "light",
        service: "toggle",
        entityId: "light.lamp",
        label: "Lamp",
      },
      {
        domain: "homeassistant",
        service: "toggle",
        entityId: "switch.kettle",
        label: "Kettle",
      },
    ]);
  });
  it("holds the markers while an action runs and shows its error", async () => {
    await mount({ busy: true, error: "The action failed." });
    expect(button("Lamp").disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The action failed.",
    );
  });
  it("shows only the chosen layer's markers", async () => {
    await mount();
    expect(button("Lamp")).toBeDefined();
    expect(container.querySelector('[aria-label="Window"]')).toBeNull();
    await click(button("Security"));
    expect(button("Lamp")).toBeUndefined();
    expect(
      container.querySelector('[aria-label="Window, 1 open"]'),
    ).not.toBeNull();
    expect(container.querySelector("circle[data-glow]")).toBeNull();
  });
  it("tints rooms by temperature and shows their readings on the Climate layer", async () => {
    await mount();
    await click(button("Climate"));
    const [living, pantry] = container.querySelectorAll("svg rect[fill]:not([stroke])");
    expect(living.getAttribute("fill")).toContain("oklch(0.7 0.17 45) 24%");
    expect(pantry.getAttribute("fill")).toBe("var(--card)");
    expect(container.textContent).toContain("24.5°");
    expect(container.textContent).toContain("900 ppm");
    expect(
      container.querySelector('[aria-label="sensor.temperature 24.5 °C"]'),
    ).not.toBeNull();
  });
  it("marks rooms with an open window or motion on the Security layer", async () => {
    await mount();
    await click(button("Security"));
    const walls = container.querySelectorAll("svg rect[stroke]");
    expect(walls[0].getAttribute("stroke")).toBe("var(--destructive)");
    expect(walls[1].getAttribute("stroke")).toBe("var(--foreground)");
    expect(container.textContent).toContain("1 open");
    await click(button("Upstairs"));
    expect(
      container.querySelector("svg rect[stroke]")?.getAttribute("stroke"),
    ).toBe("var(--air-fair)");
    expect(container.textContent).toContain("Motion");
    expect(container.textContent).not.toContain("1 open");
  });
  it("switches floors, and hides the floor pills with a single floor", async () => {
    await mount();
    await click(button("Upstairs"));
    expect(
      container.querySelector('svg[role="img"]')?.getAttribute("aria-label"),
    ).toBe("Upstairs");
    expect(container.textContent).toContain("Kitchen");
    expect(container.textContent).not.toContain("Pantry");
    await act(async () => root!.unmount());
    container.remove();
    const single = withPlan();
    single.floorplan!.floors.pop();
    await mount({ config: single });
    expect(container.querySelector('[aria-label="Floors"]')).toBeNull();
    expect(container.querySelector('[aria-label="Layer"]')).not.toBeNull();
  });
  it("zooms on a double tap and returns to the fit from the reset button", async () => {
    await mount();
    const frame = container.querySelector<HTMLElement>(".tray-card")!;
    const scaled = () =>
      (frame.firstElementChild as HTMLElement).style.transform;
    expect(button("Reset zoom")).toBeUndefined();
    const tap = async (timeStamp: number) => {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = new PointerEvent(type, {
          bubbles: true,
          pointerId: 1,
          pointerType: "touch",
          clientX: 10,
          clientY: 10,
        });
        Object.defineProperty(event, "timeStamp", { value: timeStamp });
        await act(async () => {
          frame.dispatchEvent(event);
        });
      }
    };
    await tap(1000);
    await tap(1100);
    expect(scaled()).toContain("scale(2)");
    await click(button("Reset zoom"));
    expect(scaled()).toContain("scale(1)");
    expect(button("Reset zoom")).toBeUndefined();
  });
  it("keeps editing away from viewers", async () => {
    await mount({ onSave: undefined });
    expect(button("Edit floor plan")).toBeUndefined();
    expect(button("Lamp")).toBeDefined();
  });
});

describe("the editor", () => {
  const edit = async (props: Parameters<typeof mount>[0] = {}) => {
    const mounted = await mount(props);
    await click(button("Edit floor plan"));
    return mounted;
  };
  const roomButton = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-room="${id}"]`)!;

  it("draws a 1 m grid over a 0.25 m grid", async () => {
    await edit();
    const major = container.querySelector('path[data-grid="major"]')!;
    const minor = container.querySelector('path[data-grid="minor"]')!;
    // 12 vertical and 8 horizontal lines frame -2..9 by -2..5 m.
    expect(major.getAttribute("d")!.split("M")).toHaveLength(21);
    expect(minor.getAttribute("d")).toContain("M-1.75 -2V5");
    expect(container.textContent).toContain("4 × 3 m");
  });
  it("selects a room on a tap and shows its measurements", async () => {
    await edit();
    expect(container.textContent).not.toContain("Selected room");
    await click(roomButton("room-1"));
    expect(roomButton("room-1").getAttribute("aria-pressed")).toBe("true");
    expect(field("Width (m)").value).toBe("4");
    expect(field("Depth (m)").value).toBe("3");
    expect(field<HTMLSelectElement>("Home Assistant area").value).toBe(
      "living",
    );
    expect(button("Resize Living room")).toBeDefined();
  });
  it("moves a dragged room on the 0.25 m grid and carries what stands in it", async () => {
    const { onSave } = await edit();
    await drag(roomButton("room-1"), 113, -260);
    expect(roomButton("room-1").getAttribute("aria-pressed")).toBe("true");
    expect(field("X (m)").value).toBe("1.25");
    expect(field("Y (m)").value).toBe("-2.5");
    await click(button("Save"));
    const floor = savedFloor(onSave);
    expect(floor.rooms[0]).toMatchObject({ x: 1.25, y: -2.5 });
    expect(floor.rooms[1]).toMatchObject({ x: 4, y: 0 });
    expect(floor.markers).toEqual([
      { entity_id: "light.lamp", x: 2.25, y: -1.5 },
      { entity_id: "light.spot", x: 4.25, y: -0.5 },
      { entity_id: "binary_sensor.window", x: 3.25, y: -2.5 },
      { entity_id: "sensor.temperature", x: 3.25, y: -0.5 },
      { entity_id: "switch.kettle", x: 5.5, y: 1.5 },
    ]);
  });
  it("keeps the frame still while a room is dragged", async () => {
    await edit();
    const viewBox = () =>
      container
        .querySelector("path[data-grid]")!
        .parentElement!.getAttribute("viewBox");
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 1100,
    } as DOMRect);
    const fire = (type: string, x: number) =>
      act(async () => {
        roomButton("room-2").dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: x }),
        );
      });
    await fire("pointerdown", 0);
    await fire("pointermove", 1000);
    expect(viewBox()).toBe("-2 -2 11 7");
    await fire("pointerup", 1000);
    expect(viewBox()).toBe("-2 -2 21 7");
  });
  it("resizes a room from its corner and shows the size as it changes", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-2"));
    await drag(button("Resize Pantry"), 160, -400);
    expect(roomButton("room-2").textContent).toContain("4.5 × 0.5 m");
    expect(field("Width (m)").value).toBe("4.5");
    await click(button("Save"));
    expect(savedFloor(onSave).rooms[1]).toMatchObject({
      x: 4,
      y: 0,
      width: 4.5,
      height: 0.5,
    });
  });
  it("moves a dragged marker in 0.1 m steps and shows where it is", async () => {
    const { onSave } = await edit();
    const marker = container.querySelector('[data-marker="light.lamp"]')!;
    await drag(marker, 127, 44);
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("Selected entity");
    expect(container.textContent).toContain("X 2.3 m · Y 1.4 m");
    await click(button("Remove from plan"));
    expect(container.querySelector('[data-marker="light.lamp"]')).toBeNull();
    await click(button("Save"));
    expect(
      savedFloor(onSave).markers.map((entry) => entry.entity_id),
    ).not.toContain("light.lamp");
  });
  it("edits a selected room's size, position, area, and name", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-2"));
    await type(field("Width (m)"), "60");
    await type(field("Depth (m)"), "2.6");
    await type(field("X (m)"), "-300");
    await type(field("Y (m)"), "");
    await type(field<HTMLSelectElement>("Home Assistant area"), "office");
    await type(field("Name"), " ");
    await click(button("Save"));
    expect(savedFloor(onSave).rooms[1]).toEqual({
      id: "room-2",
      area_id: "office",
      x: -200,
      y: 0,
      width: 50,
      height: 2.6,
    });
  });
  it("names a room without an area or a name Room", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-1"));
    await type(field<HTMLSelectElement>("Home Assistant area"), "");
    await click(button("Save"));
    expect(savedFloor(onSave).rooms[0]).toEqual({
      id: "room-1",
      label: "Room",
      x: 0,
      y: 0,
      width: 4,
      height: 3,
    });
  });
  it("deletes the selected room", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-1"));
    await click(button("Delete room"));
    expect(roomButton("room-1")).toBeNull();
    expect(container.textContent).not.toContain("Selected room");
    await click(button("Save"));
    expect(savedFloor(onSave).rooms.map((room) => room.id)).toEqual(["room-2"]);
  });
  it("adds a room for the next unplaced area beside the others", async () => {
    const { onSave } = await edit();
    const area = () => {
      const panel = [...container.querySelectorAll("section")].find(
        (section) => section.querySelector("h2")?.textContent === "Add a room",
      )!;
      return panel.querySelector("select")!;
    };
    expect(area().value).toBe("office");
    const panel = area().closest("section")!;
    const [width, depth] = panel.querySelectorAll<HTMLInputElement>(
      'input[type="number"]',
    );
    await type(width, "2.6");
    await type(depth, "0.1");
    await click(button("Add"));
    expect(roomButton("room-3").getAttribute("aria-pressed")).toBe("true");
    expect(roomButton("room-3").textContent).toContain("Office");
    expect(area().value).toBe("");
    await type(area(), "");
    await type(
      area().closest("section")!.querySelector<HTMLInputElement>(
        'input:not([type="number"])',
      )!,
      " Hall ",
    );
    await click(button("Add"));
    await click(button("Save"));
    expect(savedFloor(onSave).rooms.slice(2)).toEqual([
      { id: "room-3", area_id: "office", x: 7, y: 0, width: 2.5, height: 0.5 },
      { id: "room-4", label: "Hall", x: 9.5, y: 0, width: 2.5, height: 0.5 },
    ]);
  });
  it("places an entity in the middle of the selected room, lights first", async () => {
    const { onSave } = await edit();
    const picker = () => field<HTMLSelectElement>("Entity");
    const options = () =>
      [...picker().querySelectorAll("option")].map((option) => option.value);
    // Without a room, every entity the floor does not show yet.
    expect(options()).toEqual([
      "light.hood",
      "binary_sensor.motion",
      "sensor.co2",
      "sensor.kitchen_humidity",
    ]);
    expect(
      [...picker().querySelectorAll("optgroup")].map((group) => group.label),
    ).toEqual(["Lights", "Motion", "Climate"]);
    await click(roomButton("room-1"));
    expect(options()).toEqual(["sensor.co2"]);
    await click(container.querySelector('[role="switch"]')!);
    expect(options()).toHaveLength(4);
    await type(picker(), "light.hood");
    await click(button("Place"));
    expect(
      container
        .querySelector('[data-marker="light.hood"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(container.textContent).toContain("X 2 m · Y 1.5 m");
    expect(options()).not.toContain("light.hood");
    await click(button("Save"));
    expect(savedFloor(onSave).markers.at(-1)).toEqual({
      entity_id: "light.hood",
      x: 2,
      y: 1.5,
    });
  });
  it("says so when nothing is left to place", async () => {
    await edit();
    await click(roomButton("room-2"));
    expect(container.querySelector('[role="switch"]')).toBeNull();
    await click(button("Upstairs"));
    await click(roomButton("room-1"));
    await type(field<HTMLSelectElement>("Entity"), "light.hood");
    for (let count = 0; count < 4; count += 1) await click(button("Place"));
    expect(container.textContent).toContain("Nothing left to place here.");
  });
  it("renames, adds, and deletes floors", async () => {
    const { onSave } = await edit();
    await type(field("Floor name"), "Rez");
    expect(button("Rez")).toBeDefined();
    await click(button("Add a floor"));
    expect(field("Floor name").value).toBe("Floor 3");
    expect(container.querySelector("[data-room]")).toBeNull();
    await type(field("Floor name"), "  ");
    await click(button("Upstairs"));
    await click(button("Delete this floor"));
    expect(button("Upstairs")).toBeUndefined();
    await click(button("Save"));
    expect(
      (onSave.mock.calls[0][0] as FloorplanConfig).floors.map(
        ({ id, name }) => [id, name],
      ),
    ).toEqual([
      ["ground", "Rez"],
      ["floor-1", "Floor 2"],
    ]);
  });
  it("offers no way to delete the only floor", async () => {
    const single = withPlan();
    single.floorplan!.floors.pop();
    await edit({ config: single });
    expect(button("Delete this floor")).toBeUndefined();
    expect(container.querySelector('[aria-label="Floors"]')).toBeNull();
  });
  it("discards the draft on Cancel", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-1"));
    await click(button("Delete room"));
    await click(button("Cancel"));
    expect(onSave).not.toHaveBeenCalled();
    expect(container.querySelector("h1")?.textContent).toBe("Floor plan");
    expect(container.textContent).toContain("Living room");
  });
  it("returns to the plan once the save succeeds", async () => {
    const { onSave, render } = await edit();
    await click(button("Save"));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(plan());
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Floor plan");
  });
  it("keeps the draft and says so when the save fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("offline"));
    await edit({ onSave });
    await click(roomButton("room-1"));
    await click(button("Delete room"));
    await click(button("Save"));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Unable to save",
    );
    expect(container.querySelector("h1")?.textContent).toBe("Edit floor plan");
    expect(roomButton("room-1")).toBeNull();
    expect(roomButton("room-2")).not.toBeNull();
  });
});

describe("the Plan page in Maison", () => {
  async function open(path: string, admin: boolean, floorplan?: FloorplanConfig) {
    const stored = {
      home_cards: [{ id: "rooms", type: "rooms" }],
      rooms: [{ area_id: "living", size: "small" }],
      security: { hidden_entity_ids: ["binary_sensor.window"] },
      vacuum: { sections: ["rooms"] },
      ...(floorplan && { floorplan }),
    };
    const hass = fixture(admin);
    hass.callWS = vi.fn().mockImplementation(async (message) => {
      if (message.type === "clacamieu/dashboard/config") return stored;
      if (message.type === "clacamieu/dashboard/config/update") {
        const { type: _, ...saved } = message;
        return saved;
      }
      return {};
    });
    const panel = document.createElement("clacamieu-panel") as ClacamieuPanel;
    panel.hass = hass;
    panel.route = { path };
    panels.push(panel);
    await act(async () => {
      document.body.append(panel);
    });
    return { hass, shadow: panel.shadowRoot!, stored };
  }
  const link = 'a[href="/clacamieu/plus/plan"]';

  it("lists the plan for everyone once it exists, and for admins before", async () => {
    expect((await open("/plus", false)).shadow.querySelector(link)).toBeNull();
    expect(
      (await open("/plus", true)).shadow.querySelector(link)?.textContent,
    ).toContain("Lights, climate and security by room");
    expect(
      (await open("/plus", false, plan())).shadow.querySelector(link),
    ).not.toBeNull();
  });
  it("opens under More and toggles a light through Home Assistant", async () => {
    const { shadow, hass } = await open("/plus/plan", false, plan());
    expect(
      shadow.querySelector('.bottom-nav [aria-current="page"]')?.textContent,
    ).toBe("More");
    expect(shadow.querySelector('[aria-label="Edit floor plan"]')).toBeNull();
    await act(async () => {
      shadow.querySelector<HTMLButtonElement>('[aria-label="Lamp"]')!.click();
    });
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
      "light",
      "toggle",
      {},
      { entity_id: "light.lamp" },
    );
  });
  it("saves the plan with the rest of the settings untouched", async () => {
    const { shadow, hass, stored } = await open("/plus/plan", true, plan());
    const press = (label: string) =>
      act(async () => {
        [...shadow.querySelectorAll("button")]
          .find(
            (element) =>
              element.textContent?.trim() === label ||
              element.getAttribute("aria-label") === label,
          )!
          .click();
      });
    await press("Edit floor plan");
    await act(async () => {
      shadow.querySelector<HTMLButtonElement>('[data-room="room-2"]')!.click();
    });
    await press("Delete room");
    await press("Save");
    const expected = plan();
    expected.floors[0].rooms.pop();
    expect(hass.callWS).toHaveBeenCalledWith({
      type: "clacamieu/dashboard/config/update",
      ...stored,
      floorplan: expected,
    });
    expect(shadow.querySelector("h1")?.textContent).toBe("Floor plan");
    expect(shadow.textContent).not.toContain("Pantry");
  });
});
