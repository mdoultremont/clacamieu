import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { Floorplan } from "./components/floorplan";
import { navigate } from "./navigation";
import "./panel";
import type { ClacamieuPanel } from "./panel";
import { PortalContainerContext } from "./portal-container";
import {
  floorplanItemKinds,
  floorplanRotations,
  type FloorplanItem,
} from "./types";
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
// Holds the page and, after it, the element the drawers mount in.
let container: HTMLDivElement;
let portal: HTMLDivElement;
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
  const page = document.createElement("div");
  portal = document.createElement("div");
  container.append(page, portal);
  document.body.append(container);
  root = createRoot(page);
  const render = (next: Partial<Parameters<typeof Floorplan>[0]> = {}) =>
    act(async () =>
      root!.render(
        <PortalContainerContext value={portal}>
          <Floorplan
            hass={fixture()}
            config={withPlan()}
            controllers={new Set()}
            isBusy={() => false}
            onAction={onAction}
            onSave={onSave}
            {...props}
            {...next}
          />
        </PortalContainerContext>,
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
// SVG elements have no `click()` in jsdom.
const click = (element: Element) =>
  act(async () => {
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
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
  // A browser follows a pointer gesture on one element with a click.
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
  });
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
    expect(container.querySelector("[data-floor-name]")?.textContent).toBe(
      "Ground floor",
    );
  });
  it("starts the first plan in French for a French user", async () => {
    await mount({
      hass: fixture(true, "fr"),
      config: { home_cards: null, rooms: null },
    });
    await click(button("Créer le plan"));
    expect(container.querySelector("[data-floor-name]")?.textContent).toBe(
      "Rez-de-chaussée",
    );
    expect(button("Enregistrer")).toBeDefined();
    await click(button("Renommer ou supprimer cet étage"));
    expect(field("Nom de l'étage").value).toBe("Rez-de-chaussée");
  });
  it("draws the floor as an isometric diorama with low partitions between rooms", async () => {
    await mount();
    const svg = container.querySelector('svg[role="img"]')!;
    expect(svg.getAttribute("aria-label")).toBe("Ground");
    expect(svg.getAttribute("viewBox")).toBe("-118.5 -80 371 304");
    // The living room spans 4 by 3 m from the origin.
    expect(
      svg.querySelector('[data-floor="room-1"]')?.getAttribute("points"),
    ).toBe("0,0 134,75.2 33.5,131.6 -100.5,56.4");
    const heights = (id: string) =>
      [...svg.querySelectorAll(`[data-room="${id}"] [data-wall]`)].map(
        (wall) => [wall.getAttribute("data-wall"), wall.getAttribute("data-height")],
      );
    expect(heights("room-1")).toEqual([
      ["left", "28"],
      ["top", "28"],
    ]);
    // The pantry's left wall parts it from the living room.
    expect(heights("room-2")).toEqual([
      ["left", "15"],
      ["top", "28"],
    ]);
    expect(svg.querySelector("[stroke='var(--foreground)']")).toBeNull();
  });
  it("labels every room above the walls, outside the drawing", async () => {
    await mount();
    const pills = [...container.querySelectorAll("[data-room-pill]")];
    expect(pills.map((pill) => pill.textContent)).toEqual([
      "Living room1 on",
      "Pantry",
    ]);
    expect(pills.every((pill) => !pill.closest("svg"))).toBe(true);
    expect(pills[0].getAttribute("aria-pressed")).toBe("true");
  });
  it("washes a lit light over the floor and both back walls, in its own color", async () => {
    await mount();
    const glows = [...container.querySelectorAll("[data-glow]")];
    expect(
      glows.map((glow) => [
        glow.getAttribute("data-glow"),
        glow.getAttribute("data-surface"),
      ]),
    ).toEqual([
      ["light.lamp", "floor"],
      ["light.lamp", "left"],
      ["light.lamp", "top"],
    ]);
    const [floor, left] = glows;
    expect(floor.getAttribute("rx")).toBe("160");
    const gradient = container.querySelector(
      `radialGradient${floor.getAttribute("fill")!.slice(4, -1)}`,
    )!;
    expect(gradient.querySelector("stop")?.getAttribute("stop-color")).toBe(
      "rgb(255, 120, 40)",
    );
    expect(gradient.querySelector("stop")?.getAttribute("stop-opacity")).toBe(
      "0.8",
    );
    // A wall stops the light, so each wash stays on its own surface.
    const clip = (glow: Element) =>
      container
        .querySelector(`clipPath${glow.getAttribute("clip-path")!.slice(4, -1)} polygon`)!
        .getAttribute("points");
    expect(clip(floor)).toBe("0,0 134,75.2 33.5,131.6 -100.5,56.4");
    expect(clip(left)).toBe("0,0 -100.5,56.4 -100.5,28.4 0,-28");
  });
  it("draws lights as lamps, glowing when on, and not as buttons", async () => {
    await mount();
    const lamps = [...container.querySelectorAll("[data-lamp]")];
    expect(
      lamps.map((lamp) => [
        lamp.getAttribute("data-lamp"),
        lamp.getAttribute("data-lit"),
      ]),
    ).toEqual([
      ["light.lamp", "true"],
      ["light.spot", "false"],
    ]);
    expect(lamps[0].querySelector("image")?.getAttribute("href")).toContain(
      "lamp.webp",
    );
    expect(lamps[0].querySelector("circle")).not.toBeNull();
    expect(lamps[1].querySelector("circle")).toBeNull();
    expect(button("Lamp")).toBeUndefined();
    expect(button("Spot")).toBeUndefined();
  });
  it("draws furniture as sprites or illustrations, mirrored when flipped", async () => {
    const config = withPlan();
    config.floorplan!.floors[0].items = [
      { id: "item-1", kind: "sofa", x: 2, y: 1.5 },
      { id: "item-2", kind: "monstera", x: 1, y: 0.5, flip: true },
      { id: "item-3", kind: "bed", x: 5.5, y: 1.5 },
      { id: "item-4", kind: "rug", x: 2, y: 1.5 },
      { id: "item-5", kind: "pilea", x: 9, y: 1 },
    ];
    await mount({ config });
    const item = (id: string) => container.querySelector(`[data-item="${id}"]`)!;
    expect(item("item-1").tagName).toBe("g");
    expect(item("item-1").querySelector("image")).toBeNull();
    expect(item("item-2").tagName).toBe("image");
    expect(item("item-2").getAttribute("href")).toContain("monstera.webp");
    expect(item("item-5").getAttribute("transform")).toBeNull();
    // (1, 0.5) projects to x = 16.8, so the mirror turns around it.
    expect(item("item-2").getAttribute("transform")).toBe(
      "matrix(-1 0 0 1 33.6 0)",
    );
    expect(item("item-3").tagName).toBe("g");
    expect(item("item-3").querySelectorAll("polygon").length).toBeGreaterThan(6);
    expect(item("item-3").querySelector("[stroke='#000'], [stroke='black']")).toBeNull();
    // Each stands in its own room; the rug lies under the sofa.
    const inLiving = [
      ...container.querySelectorAll('[data-room="room-1"] [data-item]'),
    ].map((entry) => entry.getAttribute("data-item"));
    expect(inLiving).toEqual(["item-4", "item-2", "item-1"]);
    expect(item("item-3").closest("[data-room]")?.getAttribute("data-room")).toBe(
      "room-2",
    );
    expect(item("item-5").closest("[data-room]")).toBeNull();
  });
  const drawn = async (items: FloorplanItem[]) => {
    const config = withPlan();
    config.floorplan!.floors[0].items = items;
    await mount({ config });
    return (id: string) => container.querySelector(`[data-item="${id}"]`)!;
  };
  const partNames = (element: Element) =>
    [...element.querySelectorAll("[data-part]")].map((part) =>
      part.getAttribute("data-part"),
    );
  const count = (element: Element, part: string) =>
    element.querySelectorAll(`[data-part="${part}"]`).length;
  it("draws every kind of furniture in all four rotations", async () => {
    const items = floorplanItemKinds.flatMap((kind) =>
      floorplanRotations.map(
        (rotation): FloorplanItem => ({
          id: `${kind}-${rotation}`,
          kind,
          x: 2,
          y: 1.5,
          rotation,
        }),
      ),
    );
    const item = await drawn(items);
    for (const { id, kind } of items) {
      const element = item(id);
      expect(element, id).not.toBeNull();
      if (element.tagName === "image") continue;
      const shapes = [...element.querySelectorAll("polygon, polyline")];
      expect(shapes.length, id).toBeGreaterThan(2);
      for (const shape of shapes)
        expect(shape.getAttribute("points"), id).toMatch(
          /^(-?\d+(\.\d)?,-?\d+(\.\d)?)( -?\d+(\.\d)?,-?\d+(\.\d)?)+$/,
        );
      expect(
        element.querySelector("[stroke='#000'], [stroke='black'], [stroke='#000000']"),
        id,
      ).toBeNull();
      // Every solid piece rests on a contact shadow.
      if (kind !== "rug")
        expect(element.querySelector('[data-part="shadow"] polygon'), id).not.toBeNull();
    }
    // No sprite is left for the pieces that are now drawn.
    expect(
      [...container.querySelectorAll("image[data-item]")].map((image) =>
        image.getAttribute("data-kind"),
      ),
    ).toEqual(expect.arrayContaining(["monstera", "pilea"]));
    expect(container.querySelector('image[data-kind="sofa"]')).toBeNull();
    expect(container.querySelector('image[data-kind="coffee_table"]')).toBeNull();
  });
  it("paints a piece's parts back to front whichever way it faces", async () => {
    const sofa = { kind: "sofa" as const, x: 2, y: 1.5 };
    const item = await drawn([
      { ...sofa, id: "front" },
      { ...sofa, id: "back", rotation: 180 },
      { id: "table", kind: "dining_table", x: 2, y: 1.5, rotation: 90 },
    ]);
    const first = (id: string, part: string) => partNames(item(id)).indexOf(part);
    const last = (id: string, part: string) => partNames(item(id)).lastIndexOf(part);
    // Facing the viewer, the backrest stands behind the seats.
    expect(last("front", "back-frame")).toBeLessThan(first("front", "seat-cushion"));
    // A back cushion rests on its seat cushion.
    expect(first("front", "seat-cushion")).toBeLessThan(first("front", "back-cushion"));
    // Turned around, the seats are behind it.
    expect(last("back", "seat-cushion")).toBeLessThan(first("back", "back-frame"));
    expect(last("back", "pillow")).toBeLessThan(first("back", "back-frame"));
    // A top covers its legs, and the chairs on the near side cover the top.
    const table = partNames(item("table"));
    expect(table.lastIndexOf("leg")).toBeLessThan(table.indexOf("tabletop"));
    expect(table.indexOf("chair-back")).toBeLessThan(table.indexOf("tabletop"));
    expect(table.lastIndexOf("chair-back")).toBeGreaterThan(table.indexOf("tabletop"));
  });
  it("fits cushions, chairs, and pillows to a piece's size", async () => {
    const at = { x: 2, y: 1.5 };
    const item = await drawn([
      { ...at, id: "sofa-2", kind: "sofa", width: 1.6 },
      { ...at, id: "sofa-3", kind: "sofa" },
      { ...at, id: "sofa-4", kind: "sofa", width: 3 },
      { ...at, id: "table-2", kind: "dining_table", width: 1 },
      { ...at, id: "table-4", kind: "dining_table" },
      { ...at, id: "table-6", kind: "dining_table", width: 2.4 },
      { ...at, id: "table-8", kind: "dining_table", width: 3.2 },
      { ...at, id: "table-tall", kind: "dining_table", width: 0.9, depth: 2.4 },
      { ...at, id: "bed-1", kind: "bed", width: 0.9 },
      { ...at, id: "bed-2", kind: "bed" },
      { ...at, id: "desk", kind: "desk" },
      { ...at, id: "island", kind: "kitchen_island" },
    ]);
    expect(
      ["sofa-2", "sofa-3", "sofa-4"].map((id) => count(item(id), "seat-cushion")),
    ).toEqual([2, 3, 4]);
    expect(count(item("sofa-3"), "pillow")).toBe(2);
    expect(count(item("sofa-3"), "armrest")).toBe(2);
    expect(
      ["table-2", "table-4", "table-6", "table-8", "table-tall"].map((id) =>
        count(item(id), "chair-back"),
      ),
    ).toEqual([2, 4, 6, 8, 6]);
    expect(count(item("bed-1"), "bed-pillow")).toBe(1);
    expect(count(item("bed-2"), "bed-pillow")).toBe(2);
    expect(count(item("bed-2"), "headboard")).toBe(1);
    expect(count(item("desk"), "chair-back")).toBe(1);
    expect(count(item("desk"), "laptop")).toBe(1);
    expect(partNames(item("island"))).toEqual(
      expect.arrayContaining(["cabinet", "countertop", "sink", "hob"]),
    );
  });
  it("puts a corner sofa's chaise on the other side when flipped", async () => {
    const sofa = { kind: "l_sofa" as const, x: 2, y: 1.5 };
    const item = await drawn([
      { ...sofa, id: "right" },
      { ...sofa, id: "left", flip: true },
    ]);
    const middle = (id: string) => {
      const xs = item(id)
        .querySelector('[data-part="chaise"] polygon')!
        .getAttribute("points")!
        .split(" ")
        .map((point) => Number(point.split(",")[0]));
      return xs.reduce((sum, x) => sum + x, 0) / xs.length;
    };
    // (2, 1.5) projects to x = 16.8; the chaise sits right of it, then left.
    expect(middle("right")).toBeGreaterThan(16.8);
    expect(middle("left")).toBeLessThan(16.8);
    expect(count(item("right"), "seat-cushion")).toBe(2);
    expect(count(item("right"), "pillow")).toBe(2);
  });
  it("scales a rug and a plant to their size", async () => {
    const item = await drawn([
      { id: "rug", kind: "rug", x: 2, y: 1.5, width: 2, depth: 1, rotation: 90 },
      { id: "small", kind: "pilea", x: 1, y: 1 },
      { id: "large", kind: "pilea", x: 1, y: 1, width: 0.8, depth: 0.8 },
    ]);
    // Turned a quarter, the rug covers x 1.5..2.5 and y 0.5..2.5 on the plan.
    expect(item("rug").querySelector("polygon")!.getAttribute("points")).toBe(
      "67,56.1 0,93.7 -33.5,74.9 33.5,37.3",
    );
    expect(item("rug").querySelector('[data-part="stitch"]')).not.toBeNull();
    expect(item("small").getAttribute("width")).toBe("34");
    expect(item("large").getAttribute("width")).toBe("68");
  });
  it("sets doors and windows into the walls they stand on", async () => {
    const config = withPlan();
    config.floorplan!.floors[0].openings = [
      // The living room's outside wall, the partition, a front edge, and nowhere.
      { id: "opening-1", kind: "window", x: 2, y: 0, axis: "horizontal" },
      { id: "opening-2", kind: "door", x: 4, y: 1.6, axis: "vertical" },
      { id: "opening-3", kind: "door", x: 2, y: 3, axis: "horizontal" },
      { id: "opening-4", kind: "window", x: 9, y: 1, axis: "vertical", width: 2.8 },
    ];
    await mount({ config });
    const svg = container.querySelector('svg[role="img"]')!;
    const opening = (id: string) =>
      svg.querySelector<SVGGElement>(`[data-opening="opening-${id}"]`)!;
    expect(svg.querySelectorAll("[data-opening]")).toHaveLength(4);
    expect(opening("1").dataset).toMatchObject({ kind: "window", height: "28" });
    expect(opening("2").dataset).toMatchObject({ kind: "door", height: "15" });
    expect(opening("3").dataset).toMatchObject({ kind: "door", height: "12" });
    expect(opening("4").dataset).toMatchObject({ kind: "window", height: "12" });
    // Each is drawn with the room whose wall holds it.
    expect(opening("1").closest("[data-room]")?.getAttribute("data-room")).toBe(
      "room-1",
    );
    expect(opening("2").closest("[data-room]")?.getAttribute("data-room")).toBe(
      "room-2",
    );
    expect(opening("3").closest("[data-room]")?.getAttribute("data-room")).toBe(
      "room-1",
    );
    expect(opening("4").closest("[data-room]")).toBeNull();
    // The door on the partition is cut out of the pantry's wall, 0.8 m wide.
    const cut = svg.querySelector('[data-door-cut="opening-2"]')!;
    expect(cut.getAttribute("points")).toContain("93.8,97.8 67,112.8");
    expect(cut.closest("mask")!.id).toBe(
      svg
        .querySelector('[data-room="room-2"] > g[mask]')!
        .getAttribute("mask")!
        .slice(5, -1),
    );
    expect(svg.querySelector('[data-room="room-1"] > g[mask]')).toBeNull();
    expect(svg.querySelector('[data-door-cut="opening-3"]')).toBeNull();
    // A 1.4 m window has two panes of glass, a 2.8 m one four.
    expect(opening("1").querySelectorAll("[data-mullion]")).toHaveLength(1);
    expect(opening("4").querySelectorAll("[data-mullion]")).toHaveLength(3);
    const glass = opening("1").querySelector('[data-glass="opening-1"]')!;
    expect(
      svg.querySelector(`#${glass.getAttribute("fill")!.slice(5, -1)}`)!
        .tagName,
    ).toBe("linearGradient");
    // Daylight falls on the floor under a window in a wall.
    expect(svg.querySelector('[data-daylight="opening-1"]')).not.toBeNull();
    expect(svg.querySelector('[data-daylight="opening-4"]')).toBeNull();
  });
  it("draws no openings on a plan saved without any", async () => {
    await mount();
    expect(container.querySelector("[data-opening]")).toBeNull();
    expect(container.querySelector("mask")).toBeNull();
  });
  it("boards the warm floors and softens the room labels", async () => {
    await mount();
    expect(container.querySelector("pattern rect")).not.toBeNull();
    expect(container.querySelector('[data-planks="room-1"]')).not.toBeNull();
    expect(container.querySelector('[data-planks="room-2"]')).toBeNull();
    expect(
      container.querySelector('[data-room-pill="room-1"]')!.className,
    ).toContain("border");
  });
  it("selects a room on the first tap and toggles its lights on the next", async () => {
    const { onAction } = await mount();
    const dock = () => container.querySelector("[data-dock]")!;
    expect(dock().getAttribute("data-dock")).toBe("room-1");
    await click(container.querySelector('[data-room="room-2"]')!);
    // The pantry has no lights, so the tap only selects it.
    expect(dock().getAttribute("data-dock")).toBe("room-2");
    expect(dock().textContent).toContain("No lights");
    expect(onAction).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-room="room-2"] [data-outline="selected"]'),
    ).not.toBeNull();
    await click(container.querySelector('[data-room="room-1"]')!);
    expect(dock().getAttribute("data-dock")).toBe("room-1");
    // Coming back to the living room selects it and leaves its lamps alone.
    expect(onAction).not.toHaveBeenCalled();
    await click(container.querySelector('[data-room="room-1"]')!);
    // Without a group, the lamps that are on turn off.
    expect(onAction.mock.calls.map(([action]) => action)).toEqual([
      {
        domain: "light",
        service: "toggle",
        entityId: "light.lamp",
        label: "Lamp",
      },
    ]);
    await click(container.querySelector('[data-room-pill="room-1"]')!);
    expect(onAction).toHaveBeenCalledTimes(2);
    await click(container.querySelector('[data-room-pill="room-2"]')!);
    await click(container.querySelector('[data-room-pill="room-1"]')!);
    expect(onAction).toHaveBeenCalledTimes(2);
    await click(container.querySelector('[data-dock] [aria-pressed]')!);
    expect(onAction).toHaveBeenCalledTimes(3);
  });
  it("selects without toggling on the Climate layer, however often a room is tapped", async () => {
    const { onAction } = await mount();
    await click(button("Climate"));
    await click(container.querySelector('[data-room-pill="room-1"]')!);
    await click(container.querySelector('[data-room-pill="room-1"]')!);
    expect(onAction).not.toHaveBeenCalled();
  });
  it("gives the dock's scenes, its room link, and switch markers a 44 px tap area", async () => {
    await mount();
    const dock = container.querySelector("[data-dock]")!;
    expect(dock.querySelector("a")!.className).toContain("min-h-11");
    for (const scene of dock.querySelectorAll("[data-scene]"))
      expect(scene.className).toContain("min-h-11");
    const kettle = [...container.querySelectorAll("button[title]")].find(
      (button) => button.getAttribute("title") === "Kettle",
    )!;
    // A 32 px marker reaching 6 px further on every side.
    expect(kettle.className).toContain("size-8");
    expect(kettle.className).toContain("after:-inset-1.5");
  });
  it("docks the selected room's power, scenes, and a link to its page", async () => {
    const hass = fixture();
    const add = (id: string, state: string, attributes: HassEntity["attributes"]) => {
      hass.states[id] = { ...hass.states["light.lamp"], entity_id: id, state, attributes };
      hass.entities[id] = { entity_id: id, area_id: "living" };
    };
    add("light.living", "on", {
      friendly_name: "Living lights",
      entity_id: ["light.lamp", "light.spot"],
    });
    add("scene.evening", "unknown", { friendly_name: "Evening" });
    add("scene.movie", "unknown", { friendly_name: "Movie" });
    add("script.living_lighting", "off", { friendly_name: "Living lighting" });
    const { onAction } = await mount({
      hass,
      controllers: new Set(["script.living_lighting"]),
    });
    const dock = container.querySelector("[data-dock]")!;
    expect(dock.getAttribute("aria-label")).toBe("Selected room");
    expect(dock.textContent).toContain("Living room");
    expect(dock.textContent).toContain("1 on");
    const power = button("Toggle the lights in Living room");
    expect(power.getAttribute("aria-pressed")).toBe("true");
    await click(power);
    expect(
      [...dock.querySelectorAll("[data-scene]")].map((scene) => scene.textContent),
    ).toEqual(["Evening", "Movie"]);
    await click(button("Movie"));
    expect(onAction.mock.calls.map(([action]) => action)).toEqual([
      {
        domain: "script",
        service: "turn_on",
        entityId: "script.living_lighting",
        label: "Living lights",
        data: { variables: { command: "toggle" } },
      },
      {
        domain: "script",
        service: "turn_on",
        entityId: "script.living_lighting",
        label: "Movie",
        data: { variables: { command: "set_scene", scene: "scene.movie" } },
      },
    ]);
    const link = dock.querySelector<HTMLAnchorElement>("a")!;
    expect(link.getAttribute("href")).toBe("/clacamieu/pieces/living");
    expect(link.textContent).toBe("Open");
    expect(link.getAttribute("aria-label")).toBe("Open Living room");
    await click(link);
    expect(location.pathname).toBe("/clacamieu/pieces/living");
  });
  it("offers no power or page for a room without lights or an area", async () => {
    await mount();
    await click(container.querySelector('[data-room-pill="room-2"]')!);
    expect(button("Toggle the lights in Pantry").disabled).toBe(true);
    expect(container.querySelector("[data-dock] a")).toBeNull();
    expect(container.querySelector("[data-scene]")).toBeNull();
  });
  it("still toggles a switch from its marker", async () => {
    const { onAction } = await mount();
    await click(button("Kettle"));
    expect(onAction).toHaveBeenCalledExactlyOnceWith({
      domain: "homeassistant",
      service: "toggle",
      entityId: "switch.kettle",
      label: "Kettle",
    });
  });
  it("holds only the control whose action is running", async () => {
    const { onAction } = await mount({ isBusy: (id) => id === "switch.kettle" });
    expect(button("Kettle").disabled).toBe(true);
    expect(button("Toggle the lights in Living room").disabled).toBe(false);
    await click(button("Kettle"));
    expect(onAction).not.toHaveBeenCalled();
  });
  it("shows only the chosen layer's markers, and lamps only on Lights", async () => {
    await mount();
    expect(button("Kettle")).toBeDefined();
    expect(container.querySelector('[aria-label="Window"]')).toBeNull();
    await click(button("Security"));
    expect(button("Kettle")).toBeUndefined();
    expect(
      container.querySelector('[aria-label="Window, 1 open"]'),
    ).not.toBeNull();
    expect(container.querySelector("[data-glow]")).toBeNull();
    expect(container.querySelector("[data-lamp]")).toBeNull();
  });
  it("tints rooms by temperature and docks their readings on the Climate layer", async () => {
    const { onAction } = await mount();
    await click(button("Climate"));
    const fill = (id: string) =>
      container.querySelector(`[data-floor="${id}"]`)!.getAttribute("fill");
    expect(fill("room-1")).toBe(
      "color-mix(in oklab, oklch(0.7 0.17 45) 38%, var(--plan-floor-1))",
    );
    expect(fill("room-2")).toBe("var(--plan-floor-2)");
    expect(
      container.querySelector('[data-room-pill="room-1"]')?.textContent,
    ).toBe("Living room24.5° · 900 ppm");
    expect(
      container.querySelector('[aria-label="sensor.temperature 24.5 °C"]'),
    ).not.toBeNull();
    const dock = () => container.querySelector("[data-dock]")!;
    expect(dock().textContent).toContain("24.5° · 900 ppm");
    expect(button("Toggle the lights in Living room")).toBeUndefined();
    expect(dock().querySelector("a")?.getAttribute("href")).toBe(
      "/clacamieu/pieces/living",
    );
    // Off the Lights layer a tap only selects.
    await click(container.querySelector('[data-room="room-2"]')!);
    expect(dock().textContent).toContain("No readings");
    await click(container.querySelector('[data-room="room-1"]')!);
    expect(onAction).not.toHaveBeenCalled();
  });
  it("marks rooms with an open window or motion on the Security layer", async () => {
    await mount();
    await click(button("Security"));
    const outline = (id: string) =>
      container.querySelector(`[data-room="${id}"] [data-outline]`);
    expect(outline("room-1")?.getAttribute("stroke")).toBe("var(--destructive)");
    expect(outline("room-2")).toBeNull();
    const dock = () => container.querySelector("[data-dock]")!;
    expect(dock().textContent).toContain("1 open");
    await click(container.querySelector('[data-room-pill="room-2"]')!);
    expect(dock().textContent).toContain("All clear");
    await click(button("Upstairs"));
    expect(outline("room-1")?.getAttribute("stroke")).toBe("var(--air-fair)");
    expect(dock().textContent).toContain("Motion");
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
    expect(button("Toggle the lights in Living room")).toBeDefined();
  });
});

describe("room labels on a measured plan", () => {
  const crowded = (): DashboardConfig => ({
    ...withPlan(),
    floorplan: {
      floors: [
        {
          id: "ground",
          name: "Ground floor",
          rooms: [
            { id: "a", label: "Bathroom", x: 0, y: 0, width: 1.2, height: 1 },
            { id: "b", label: "Toilet", x: 1.2, y: 0, width: 1, height: 1 },
            { id: "c", label: "Entrance hall", x: 0, y: 1, width: 1.2, height: 1 },
            { id: "d", label: "Storage room", x: 1.2, y: 1, width: 1, height: 1 },
            { id: "e", label: "Living room", x: 2.2, y: 0, width: 4, height: 4 },
          ],
          markers: [],
        },
      ],
    },
  });
  const boxes = () =>
    [...container.querySelectorAll<HTMLElement>("[data-room-label]")].map(
      (label) => {
        const pill = label.querySelector<HTMLElement>("[data-room-pill]")!;
        return {
          id: label.dataset.roomLabel!,
          left: parseFloat(label.style.left),
          top: parseFloat(label.style.top),
          width: parseFloat(pill.style.minWidth),
          compact: pill.className.includes("px-1.5"),
        };
      },
    );
  const measured = (width: number) =>
    vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(width);
  /** Pairs of labels whose boxes meet, on a plan `width` pixels wide. */
  function collisions(width: number) {
    const frame = container.querySelector("svg")!.getAttribute("viewBox")!;
    const [, , frameWidth, frameHeight] = frame.split(" ").map(Number);
    const height = (width * frameHeight) / frameWidth;
    const all = boxes();
    return all.flatMap((a, i) =>
      all.slice(i + 1).flatMap((b) =>
        Math.abs(a.left - b.left) * (width / 100) < (a.width + b.width) / 2 &&
        // A name-only label is at least 20 px tall.
        Math.abs(a.top - b.top) * (height / 100) < 20
          ? [`${a.id}/${b.id}`]
          : [],
      ),
    );
  }
  const chip = (id: string) =>
    container.querySelector<HTMLElement>(`[data-room-chip="${id}"]`)!;
  const pill = (id: string) =>
    container.querySelector<HTMLElement>(`[data-room-pill="${id}"]`);
  /** Two quick touches on the plan, which zoom it in. */
  const doubleTap = async () => {
    const frame = container.querySelector<HTMLElement>(".tray-card")!;
    for (const timeStamp of [1000, 1100])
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
  it("keeps every room name apart on a desktop, without the phone's strip", async () => {
    measured(760);
    await mount({ config: crowded() });
    expect(boxes()).toHaveLength(5);
    expect(boxes().every((box) => !box.compact)).toBe(true);
    expect(collisions(760)).toEqual([]);
    expect(container.textContent).toContain("Entrance hall");
    expect(container.querySelector("[data-room-strip]")).toBeNull();
    expect(container.querySelector("[data-room-dot]")).toBeNull();
  });
  it("leaves a phone's plan to the selected room's label and a dot per other room", async () => {
    measured(350);
    await mount({ config: crowded() });
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]).toMatchObject({ id: "a", compact: true });
    const dots = [...container.querySelectorAll<HTMLElement>("[data-room-dot]")];
    expect(dots.map((dot) => dot.dataset.roomDot)).toEqual(["b", "c", "d", "e"]);
    for (const dot of dots) {
      // A dot never takes the tap meant for the room under it.
      expect(dot.classList.contains("pointer-events-none")).toBe(true);
      expect(dot.getAttribute("aria-hidden")).toBe("true");
    }
    await click(container.querySelector('[data-room="e"]')!);
    expect(boxes().map((box) => box.id)).toEqual(["e"]);
    expect(container.querySelector('[data-room-dot="a"]')).not.toBeNull();
    expect(container.querySelector('[data-dock="e"]')).not.toBeNull();
  });
  it("offers every room as a 44 px chip in a scrolling strip under a phone's plan", async () => {
    measured(350);
    await mount({ config: crowded() });
    const strip = container.querySelector<HTMLElement>("[data-room-strip]")!;
    expect(strip.getAttribute("role")).toBe("group");
    expect(strip.getAttribute("aria-label")).toBe("Rooms");
    expect(strip.classList.contains("overflow-x-auto")).toBe(true);
    const chips = [...strip.querySelectorAll<HTMLElement>("[data-room-chip]")];
    expect(chips.map((item) => item.textContent)).toEqual([
      "Bathroom",
      "Toilet",
      "Entrance hall",
      "Storage room",
      "Living room",
    ]);
    for (const item of chips) {
      expect(item.classList.contains("min-h-11")).toBe(true);
      expect(item.classList.contains("shrink-0")).toBe(true);
    }
    // The strip sits between the plan and the selected room's dock.
    const dock = container.querySelector<HTMLElement>("[data-dock]")!;
    expect(strip.nextElementSibling).toBe(dock);
    expect(chip("a").getAttribute("aria-pressed")).toBe("true");
    await click(chip("d"));
    expect(chip("d").getAttribute("aria-pressed")).toBe("true");
    expect(chip("a").getAttribute("aria-pressed")).toBe("false");
    expect(container.querySelector('[data-dock="d"]')).not.toBeNull();
    expect(boxes().map((box) => box.id)).toEqual(["d"]);
  });
  it("selects from the strip without switching the lights", async () => {
    measured(350);
    const hass = fixture();
    await mount({ hass });
    await click(chip("room-2"));
    await click(chip("room-2"));
    expect(hass.callService).not.toHaveBeenCalled();
  });
  it("spells out only the selected room's state on a phone", async () => {
    measured(350);
    await mount();
    // The living room is selected: its name, then its lights.
    expect(pill("room-1")!.querySelectorAll("span")).toHaveLength(2);
    expect(pill("room-1")!.getAttribute("aria-pressed")).toBe("true");
    expect(pill("room-2")).toBeNull();
    expect(chip("room-2").textContent).toBe("Pantry");
    await click(chip("room-2"));
    expect(pill("room-1")).toBeNull();
    expect(pill("room-2")!.getAttribute("aria-pressed")).toBe("true");
    // Its lamp is on, which the living room's dots keep in their color.
    for (const dot of [
      container.querySelector('[data-room-dot="room-1"]')!,
      chip("room-1").querySelector("span")!,
    ])
      expect(dot.className).toContain("bg-glow");
    expect(chip("room-2").querySelector("span")!.className).not.toContain(
      "bg-glow",
    );
  });
  it("keeps a room's temperature on its chip on the Climate layer", async () => {
    measured(350);
    await mount();
    await click(chip("room-2"));
    await click(button("Climate"));
    expect(chip("room-1").textContent).toMatch(/^Living room 24[.,]5/);
  });
  it("brings every room's label back once a phone's plan is zoomed in", async () => {
    measured(350);
    await mount({ config: crowded() });
    await doubleTap();
    expect(boxes()).toHaveLength(5);
    expect(boxes().every((box) => box.compact)).toBe(true);
    // Placed on the plan as it shows on screen, twice as wide.
    expect(collisions(700)).toEqual([]);
    expect(container.querySelector("[data-room-dot]")).toBeNull();
    expect(container.querySelector("[data-room-strip]")).not.toBeNull();
    // Unselected rooms are one-line chips, as wide as their name needs.
    expect(pill("b")!.querySelectorAll("span")).toHaveLength(1);
  });
  it("keeps the state line on every room of a wide plan", async () => {
    measured(760);
    await mount();
    await click(container.querySelector('[data-room-pill="room-2"]')!);
    expect(
      container
        .querySelector('[data-room-pill="room-1"]')!
        .querySelectorAll("span"),
    ).toHaveLength(2);
  });
  it("would collide on a phone without the placement", async () => {
    await mount({ config: crowded() });
    // jsdom reports no width, so the labels stay on their rooms.
    expect(collisions(350)).not.toEqual([]);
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
  const sheet = () =>
    portal.querySelector<HTMLElement>('[data-slot="drawer-content"]');
  const sheetTitle = () =>
    sheet()?.querySelector('[data-slot="drawer-title"]')?.textContent ?? null;
  /** A button of the open drawer; the page has a Cancel of its own. */
  const sheetButton = (text: string) =>
    [...sheet()!.querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === text,
    )!;
  const tool = (name: "room" | "opening" | "item" | "entity") =>
    container.querySelector<HTMLButtonElement>(`[data-tool="${name}"]`)!;
  const handle = (room: string, corner: string) =>
    container.querySelector<HTMLButtonElement>(
      `[data-resize="${room}-${corner}"]`,
    )!;
  /** Selects a room and closes its drawer, as before a resize. */
  const pick = async (id: string) => {
    await click(roomButton(id));
    await click(sheetButton("Done"));
  };

  it("draws a 1 m grid over a 0.2 m grid", async () => {
    await edit();
    const major = container.querySelector('path[data-grid="major"]')!;
    const minor = container.querySelector('path[data-grid="minor"]')!;
    // 12 vertical and 8 horizontal lines frame -2..9 by -2..5 m.
    expect(major.getAttribute("d")!.split("M")).toHaveLength(21);
    expect(minor.getAttribute("d")).toContain("M-1.8 -2V5");
    expect(container.textContent).toContain("4 × 3 m");
  });
  it("opens on the canvas and a toolbar, with no form under them", async () => {
    await edit();
    expect(sheet()).toBeNull();
    expect(container.querySelector("input, select, label")).toBeNull();
    expect(container.querySelector("h2")).toBeNull();
    expect(container.querySelector("[data-resize]")).toBeNull();
    const toolbar = container.querySelector('[role="toolbar"]')!;
    expect(toolbar.getAttribute("aria-label")).toBe("Add to the plan");
    expect(
      [...toolbar.querySelectorAll("button")].map((element) => [
        element.textContent,
        element.getAttribute("aria-label"),
      ]),
    ).toEqual([
      ["Room", "Add a room"],
      ["Opening", "Add door or window"],
      ["Furniture", "Add furniture or an object"],
      ["Entity", "Place a light or an entity"],
    ]);
  });
  it("opens a tapped room in a drawer and keeps it selected once closed", async () => {
    await edit();
    await click(roomButton("room-1"));
    expect(sheetTitle()).toBe("Selected room");
    expect(roomButton("room-1").getAttribute("aria-pressed")).toBe("true");
    expect(field("Width (m)").value).toBe("4");
    expect(field("Depth (m)").value).toBe("3");
    expect(field<HTMLSelectElement>("Home Assistant area").value).toBe(
      "living",
    );
    expect(field("Width (m)").closest("[data-base-ui-swipe-ignore]")).not.toBeNull();
    await click(sheetButton("Done"));
    expect(sheet()).toBeNull();
    expect(roomButton("room-1").getAttribute("aria-pressed")).toBe("true");
    expect(
      [...container.querySelectorAll("[data-resize]")].map((element) =>
        element.getAttribute("aria-label"),
      ),
    ).toEqual([
      "Resize Living room from its top left corner",
      "Resize Living room from its top right corner",
      "Resize Living room from its bottom left corner",
      "Resize Living room from its bottom right corner",
    ]);
  });
  it("opens the drawer on a press that moves 5 px or less", async () => {
    await edit();
    await drag(roomButton("room-2"), 3, -4);
    expect(sheetTitle()).toBe("Selected room");
    expect(field("X (m)").value).toBe("4");
    expect(field("Y (m)").value).toBe("0");
  });
  it("moves a dragged room on the 0.2 m grid and carries what stands in it", async () => {
    const { onSave } = await edit();
    await drag(roomButton("room-1"), 113, -260);
    expect(roomButton("room-1").getAttribute("aria-pressed")).toBe("true");
    expect(sheet()).toBeNull();
    expect(container.querySelectorAll("[data-resize]")).toHaveLength(4);
    await click(button("Save"));
    const floor = savedFloor(onSave);
    expect(floor.rooms[0]).toMatchObject({ x: 1.2, y: -2.6 });
    expect(floor.rooms[1]).toMatchObject({ x: 4, y: 0 });
    expect(floor.markers).toEqual([
      { entity_id: "light.lamp", x: 2.2, y: -1.6 },
      { entity_id: "light.spot", x: 4.2, y: -0.6 },
      { entity_id: "binary_sensor.window", x: 3.2, y: -2.6 },
      { entity_id: "sensor.temperature", x: 3.2, y: -0.6 },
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
  it.each([
    ["nw", { x: 1.2, y: -0.8, width: 2.8, height: 3.8 }, "2.8 × 3.8 m"],
    ["ne", { x: 0, y: -0.8, width: 5.2, height: 3.8 }, "5.2 × 3.8 m"],
    ["sw", { x: 1.2, y: 0, width: 2.8, height: 2.2 }, "2.8 × 2.2 m"],
    ["se", { x: 0, y: 0, width: 5.2, height: 2.2 }, "5.2 × 2.2 m"],
  ])(
    "resizes a room from its %s corner and holds the opposite one",
    async (corner, expected, size) => {
      const { onSave } = await edit();
      await pick("room-1");
      await drag(handle("room-1", corner), 120, -80);
      expect(sheet()).toBeNull();
      expect(roomButton("room-1").textContent).toContain(size);
      expect(container.querySelectorAll("[data-resize]")).toHaveLength(4);
      await click(button("Save"));
      expect(savedFloor(onSave).rooms[0]).toMatchObject(expected);
      expect(savedFloor(onSave).rooms[1]).toEqual(plan().floors[0].rooms[1]);
    },
  );
  it("stops a resized room at its smallest side, and shows which way each handle drags", async () => {
    const { onSave } = await edit();
    await pick("room-2");
    await drag(handle("room-2", "se"), 160, -400);
    expect(roomButton("room-2").textContent).toContain("4.6 × 0.5 m");
    await click(handle("room-2", "nw"));
    expect(sheet()).toBeNull();
    for (const [corner, cursor] of [
      ["nw", "cursor-nwse-resize"],
      ["se", "cursor-nwse-resize"],
      ["ne", "cursor-nesw-resize"],
      ["sw", "cursor-nesw-resize"],
    ]) {
      const classes = handle("room-2", corner).className;
      expect(classes).toContain(cursor);
      expect(classes).toContain("focus-visible:ring-2 focus-visible:ring-ring");
    }
    await click(button("Save"));
    expect(savedFloor(onSave).rooms[1]).toMatchObject({
      x: 4,
      y: 0,
      width: 4.6,
      height: 0.5,
    });
  });
  it("moves a dragged marker on the 0.2 m grid, and removes it from its drawer", async () => {
    const { onSave } = await edit();
    const marker = container.querySelector('[data-marker="light.lamp"]')!;
    await drag(marker, 127, 44);
    expect(marker.getAttribute("aria-pressed")).toBe("true");
    expect(sheet()).toBeNull();
    await click(marker);
    expect(sheetTitle()).toBe("Selected entity");
    expect(sheet()!.textContent).toContain("Lamp");
    expect(sheet()!.textContent).toContain("X 2.2 m · Y 1.4 m");
    await click(sheetButton("Remove from plan"));
    expect(sheet()).toBeNull();
    expect(container.querySelector('[data-marker="light.lamp"]')).toBeNull();
    await click(button("Save"));
    expect(
      savedFloor(onSave).markers.map((entry) => entry.entity_id),
    ).not.toContain("light.lamp");
  });
  const furnished = () => {
    const config = withPlan();
    config.floorplan!.floors[0].items = [
      { id: "item-1", kind: "sofa", x: 2, y: 1.5 },
      { id: "item-2", kind: "bed", x: 5.5, y: 1.5, flip: true },
    ];
    return config;
  };
  const itemButton = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-item="${id}"]`)!;

  it("shows furniture on the canvas and carries it with its room", async () => {
    const { onSave } = await edit({ config: furnished() });
    expect(itemButton("item-1").getAttribute("aria-label")).toBe("Sofa");
    expect(itemButton("item-2").getAttribute("aria-label")).toBe("Bed");
    await drag(roomButton("room-1"), 113, -260);
    await click(button("Save"));
    expect(savedFloor(onSave).items).toEqual([
      { id: "item-1", kind: "sofa", x: 3.2, y: -1.1 },
      { id: "item-2", kind: "bed", x: 5.5, y: 1.5, flip: true },
    ]);
  });
  it("moves a dragged item on the 0.2 m grid without opening its drawer", async () => {
    const { onSave } = await edit({ config: furnished() });
    await drag(itemButton("item-1"), 127, 44);
    expect(itemButton("item-1").getAttribute("aria-pressed")).toBe("true");
    expect(sheet()).toBeNull();
    await click(itemButton("item-1"));
    expect(sheetTitle()).toBe("Selected object");
    expect(sheet()!.textContent).toContain("X 3.2 m · Y 2 m");
    await click(button("Save"));
    expect(savedFloor(onSave).items![0]).toEqual({
      id: "item-1",
      kind: "sofa",
      x: 3.2,
      y: 2,
    });
    expect(savedFloor(onSave).markers).toEqual(plan().floors[0].markers);
  });
  it("flips and removes the selected item", async () => {
    const { onSave } = await edit({ config: furnished() });
    await click(itemButton("item-1"));
    expect(button("Flip").getAttribute("aria-pressed")).toBe("false");
    await click(button("Flip"));
    expect(button("Flip").getAttribute("aria-pressed")).toBe("true");
    await click(itemButton("item-2"));
    await click(button("Flip"));
    expect(button("Flip").getAttribute("aria-pressed")).toBe("false");
    await click(sheetButton("Remove"));
    expect(itemButton("item-2")).toBeNull();
    expect(sheet()).toBeNull();
    await click(button("Save"));
    expect(savedFloor(onSave).items).toEqual([
      { id: "item-1", kind: "sofa", x: 2, y: 1.5, flip: true },
    ]);
  });
  it("draws each item as its footprint in meters, turned with it", async () => {
    const config = furnished();
    config.floorplan!.floors[0].items!.push({
      id: "item-3",
      kind: "l_sofa",
      x: 2,
      y: 1.5,
      width: 3,
      depth: 2,
      rotation: 90,
    });
    await edit({ config });
    // The frame shows 11 by 7 m.
    const size = (id: string) =>
      (["width", "height"] as const).map((side) =>
        Number.parseFloat(itemButton(id).style[side]),
      );
    expect(size("item-1")[0]).toBeCloseTo((2.2 / 11) * 100);
    expect(size("item-1")[1]).toBeCloseTo((1 / 7) * 100);
    expect(size("item-2")[0]).toBeCloseTo((1.6 / 11) * 100);
    expect(size("item-2")[1]).toBeCloseTo((2 / 7) * 100);
    expect(size("item-3")[0]).toBeCloseTo((2 / 11) * 100);
    expect(size("item-3")[1]).toBeCloseTo((3 / 7) * 100);
    expect(itemButton("item-3").textContent).toBe("Corner sofa");
    expect(itemButton("item-3").querySelector("svg")).not.toBeNull();
  });
  it("rotates the selected item a quarter turn at a time", async () => {
    const { onSave } = await edit({ config: furnished() });
    await click(itemButton("item-1"));
    const angle = () => container.querySelector("[data-rotation]")!.textContent;
    const height = () => Number.parseFloat(itemButton("item-1").style.height);
    expect(angle()).toBe("0°");
    expect(sheet()!.textContent).toContain("2.2 × 1 m");
    await click(button("Rotate 90°"));
    expect(angle()).toBe("90°");
    expect(sheet()!.textContent).toContain("1 × 2.2 m");
    expect(height()).toBeCloseTo((2.2 / 7) * 100);
    await click(button("Rotate 90°"));
    await click(button("Rotate 90°"));
    expect(angle()).toBe("270°");
    await click(button("Save"));
    expect(savedFloor(onSave).items![0]).toEqual({
      id: "item-1",
      kind: "sofa",
      x: 2,
      y: 1.5,
      rotation: 270,
    });
  });
  it("returns to 0° after four turns and saves no rotation", async () => {
    const { onSave } = await edit({ config: furnished() });
    await click(itemButton("item-2"));
    for (let turn = 0; turn < 4; turn += 1) await click(button("Rotate 90°"));
    expect(container.querySelector("[data-rotation]")!.textContent).toBe("0°");
    await click(button("Save"));
    expect(savedFloor(onSave).items![1]).toEqual({
      id: "item-2",
      kind: "bed",
      x: 5.5,
      y: 1.5,
      flip: true,
    });
  });
  it("resizes the selected item within 0.2 to 20 m", async () => {
    const { onSave } = await edit({ config: furnished() });
    await click(itemButton("item-1"));
    const width = field("Width (m)");
    expect(width.value).toBe("2.2");
    expect(field("Depth (m)").value).toBe("1");
    expect([width.min, width.max, width.step]).toEqual(["0.2", "20", "0.2"]);
    await type(width, "3");
    expect(Number.parseFloat(itemButton("item-1").style.width)).toBeCloseTo(
      (3 / 11) * 100,
    );
    await type(field("Depth (m)"), "45");
    await click(itemButton("item-2"));
    await type(field("Width (m)"), "0.05");
    await click(button("Save"));
    expect(savedFloor(onSave).items).toEqual([
      { id: "item-1", kind: "sofa", x: 2, y: 1.5, width: 3, depth: 20 },
      { id: "item-2", kind: "bed", x: 5.5, y: 1.5, flip: true, width: 0.2 },
    ]);
  });
  it("sizes a plant with one field and offers it no rotation", async () => {
    const config = furnished();
    config.floorplan!.floors[0].items = [
      { id: "item-1", kind: "monstera", x: 2, y: 1.5 },
    ];
    const { onSave } = await edit({ config });
    await click(itemButton("item-1"));
    expect(button("Rotate 90°")).toBeUndefined();
    expect(field("Size (m)").value).toBe("0.6");
    await type(field("Size (m)"), "0.8");
    await click(button("Save"));
    expect(savedFloor(onSave).items).toEqual([
      { id: "item-1", kind: "monstera", x: 2, y: 1.5, width: 0.8, depth: 0.8 },
    ]);
  });
  it("adds furniture from the toolbar, in the middle of the selected room or of the floor", async () => {
    const { onSave } = await edit();
    const kinds = () => field<HTMLSelectElement>("Object");
    await click(tool("item"));
    expect(sheetTitle()).toBe("Add furniture or an object");
    expect(
      [...kinds().querySelectorAll("option")].map((option) => option.textContent),
    ).toEqual([
      "Sofa",
      "Corner sofa",
      "Coffee table",
      "Dining table",
      "Bed",
      "Desk",
      "Kitchen island",
      "Monstera",
      "Pilea",
      "Rug",
    ]);
    await click(sheetButton("Add"));
    // The drawer closes on the new piece, selected and ready to drag.
    expect(sheet()).toBeNull();
    expect(itemButton("item-1").getAttribute("aria-pressed")).toBe("true");
    await pick("room-2");
    await click(tool("item"));
    await type(kinds(), "monstera");
    await click(sheetButton("Add"));
    // The next one lands in the room the last one stands in.
    await click(tool("item"));
    await type(kinds(), "rug");
    await click(sheetButton("Add"));
    await click(button("Save"));
    expect(savedFloor(onSave).items).toEqual([
      { id: "item-1", kind: "sofa", x: 3.6, y: 1.6 },
      { id: "item-2", kind: "monstera", x: 5.6, y: 1.6 },
      { id: "item-3", kind: "rug", x: 5.6, y: 1.6 },
    ]);
  });
  it("leaves the plan alone when an add drawer is cancelled", async () => {
    const { onSave } = await edit();
    for (const name of ["room", "opening", "item", "entity"] as const) {
      await click(tool(name));
      expect(sheet()).not.toBeNull();
      await click(sheetButton("Cancel"));
      expect(sheet()).toBeNull();
    }
    await click(button("Save"));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(plan(), expect.objectContaining({ floorplan: plan() }));
  });
  it("names furniture in French for a French user", async () => {
    await mount({ hass: fixture(true, "fr"), config: furnished() });
    await click(button("Modifier le plan"));
    await click(itemButton("item-1"));
    expect(itemButton("item-1").getAttribute("aria-label")).toBe("Canapé");
    expect(sheetTitle()).toBe("Objet sélectionné");
    expect(button("Inverser")).toBeDefined();
    expect(button("Pivoter de 90°")).toBeDefined();
    expect(sheetButton("Terminé")).toBeDefined();
    await click(tool("item"));
    expect(sheetTitle()).toBe("Ajouter un meuble ou un objet");
    expect(sheet()!.textContent).toContain("Canapé d'angle");
    expect(sheet()!.textContent).toContain("Îlot de cuisine");
  });
  it("edits a selected room's size, position, area, and name", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-2"));
    await type(field("Width (m)"), "60");
    await type(field("Depth (m)"), "2.6");
    await type(field("X (m)"), "-300");
    await type(field("Y (m)"), "");
    await type(field<HTMLSelectElement>("Home Assistant area"), "office");
    await type(field("Name"), "");
    // Each edit is on the plan before the drawer closes.
    expect(roomButton("room-2").textContent).toContain("Office");
    expect(roomButton("room-2").textContent).toContain("50 × 2.6 m");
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
    await click(sheetButton("Delete room"));
    expect(roomButton("room-1")).toBeNull();
    expect(sheet()).toBeNull();
    await click(button("Save"));
    expect(savedFloor(onSave).rooms.map((room) => room.id)).toEqual(["room-2"]);
  });
  it("adds a room for the next unplaced area beside the others", async () => {
    const { onSave } = await edit();
    const area = () => field<HTMLSelectElement>("Home Assistant area");
    await click(tool("room"));
    expect(sheetTitle()).toBe("Add a room");
    expect(area().value).toBe("office");
    await type(field("Width (m)"), "2.6");
    await type(field("Depth (m)"), "0.1");
    await click(sheetButton("Add"));
    expect(sheet()).toBeNull();
    expect(roomButton("room-3").getAttribute("aria-pressed")).toBe("true");
    expect(roomButton("room-3").textContent).toContain("Office");
    expect(container.querySelectorAll('[data-resize^="room-3-"]')).toHaveLength(
      4,
    );
    await click(tool("room"));
    expect(area().value).toBe("");
    await type(field("Name"), " Hall ");
    await type(field("Width (m)"), "2.6");
    await type(field("Depth (m)"), "0.1");
    await click(sheetButton("Add"));
    await click(button("Save"));
    expect(savedFloor(onSave).rooms.slice(2)).toEqual([
      { id: "room-3", area_id: "office", x: 7, y: 0, width: 2.6, height: 0.5 },
      { id: "room-4", label: "Hall", x: 9.6, y: 0, width: 2.6, height: 0.5 },
    ]);
  });
  it("places an entity in the middle of the selected room, lights first", async () => {
    const { onSave } = await edit();
    const picker = () => field<HTMLSelectElement>("Entity");
    const options = () =>
      [...picker().querySelectorAll("option")].map((option) => option.value);
    await click(tool("entity"));
    expect(sheetTitle()).toBe("Place a light or an entity");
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
    await click(sheetButton("Cancel"));
    await pick("room-1");
    await click(tool("entity"));
    expect(options()).toEqual(["sensor.co2"]);
    await click(sheet()!.querySelector('[role="switch"]')!);
    expect(options()).toHaveLength(4);
    await type(picker(), "light.hood");
    await click(sheetButton("Place"));
    expect(sheet()).toBeNull();
    const placed = container.querySelector('[data-marker="light.hood"]')!;
    expect(placed.getAttribute("aria-pressed")).toBe("true");
    await click(placed);
    expect(sheet()!.textContent).toContain("X 2 m · Y 1.6 m");
    await click(tool("entity"));
    await click(sheet()!.querySelector('[role="switch"]')!);
    expect(options()).not.toContain("light.hood");
    await click(button("Save"));
    expect(savedFloor(onSave).markers.at(-1)).toEqual({
      entity_id: "light.hood",
      x: 2,
      y: 1.6,
    });
  });
  it("says so when nothing is left to place", async () => {
    await edit();
    await pick("room-2");
    await click(tool("entity"));
    expect(sheet()!.querySelector('[role="switch"]')).toBeNull();
    await click(sheetButton("Cancel"));
    await click(button("Upstairs"));
    await pick("room-1");
    for (let count = 0; count < 4; count += 1) {
      await click(tool("entity"));
      await click(sheetButton("Place"));
    }
    await click(tool("entity"));
    expect(sheet()!.textContent).toContain("Nothing left to place here.");
    expect(sheetButton("Place").disabled).toBe(true);
  });
  it("renames, adds, and deletes floors from the floor drawer", async () => {
    const { onSave } = await edit();
    await click(button("Rename or delete this floor"));
    expect(sheetTitle()).toBe("Floor");
    await type(field("Floor name"), "Rez");
    expect(button("Rez")).toBeDefined();
    await click(sheetButton("Done"));
    await click(button("Add a floor"));
    // The new floor opens on its name.
    expect(field("Floor name").value).toBe("Floor 3");
    expect(container.querySelector("[data-room]")).toBeNull();
    await type(field("Floor name"), "  ");
    await click(sheetButton("Done"));
    await click(button("Upstairs"));
    await click(button("Rename or delete this floor"));
    await click(sheetButton("Delete this floor"));
    expect(sheet()).toBeNull();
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
    expect(container.querySelector('[aria-label="Floors"]')).toBeNull();
    expect(container.querySelector("[data-floor-name]")?.textContent).toBe(
      "Ground",
    );
    await click(button("Rename or delete this floor"));
    expect(field("Floor name").value).toBe("Ground");
    expect(button("Delete this floor")).toBeUndefined();
  });

  const opened = () => {
    const config = withPlan();
    config.floorplan!.floors[0].openings = [
      { id: "opening-1", kind: "door", x: 4, y: 1.6, axis: "vertical" },
      { id: "opening-2", kind: "window", x: 2, y: 0, axis: "horizontal" },
    ];
    return config;
  };
  const openingButton = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-opening="${id}"]`)!;
  const bar = (id: string) =>
    container.querySelector<SVGGElement>(`[data-opening-bar="${id}"]`)!;

  it("draws doors and windows as bars along their walls, sized in meters", async () => {
    await edit({ config: opened() });
    expect(openingButton("opening-1").getAttribute("aria-label")).toBe("Door");
    expect(openingButton("opening-2").getAttribute("aria-label")).toBe("Window");
    expect(bar("opening-1").dataset).toMatchObject({
      kind: "door",
      axis: "vertical",
    });
    // A 0.8 m door on the wall at x = 4, with the sweep of its leaf.
    const leaf = bar("opening-1").querySelector("line:last-of-type")!;
    const ends = ["x1", "y1", "x2", "y2"].map((name) =>
      Number(leaf.getAttribute(name)),
    );
    [4, 1.2, 4, 2].forEach((value, index) =>
      expect(ends[index]).toBeCloseTo(value),
    );
    expect(bar("opening-1").querySelector("path")!.getAttribute("d")).toContain(
      "A0.8 0.8",
    );
    // A 1.4 m window on the wall at y = 0, as a glazed double line.
    const pane = bar("opening-2").querySelector("rect")!;
    expect(bar("opening-2").dataset).toMatchObject({
      kind: "window",
      axis: "horizontal",
    });
    expect(Number(pane.getAttribute("x"))).toBeCloseTo(1.3);
    expect(Number(pane.getAttribute("width"))).toBeCloseTo(1.4);
    expect(bar("opening-2").querySelectorAll("line")).toHaveLength(1);
    // The frame shows 11 by 7 m.
    expect(
      Number.parseFloat(openingButton("opening-2").style.width),
    ).toBeCloseTo((1.4 / 11) * 100);
    expect(
      Number.parseFloat(openingButton("opening-1").style.height),
    ).toBeCloseTo((0.8 / 7) * 100);
  });
  it("edits a tapped opening's type, width, and wall in its drawer", async () => {
    const { onSave } = await edit({ config: opened() });
    await click(openingButton("opening-1"));
    expect(sheetTitle()).toBe("Selected opening");
    expect(openingButton("opening-1").getAttribute("aria-pressed")).toBe("true");
    expect(sheet()!.textContent).toContain("X 4 m · Y 1.6 m");
    const width = field("Opening width (m)");
    expect(width.value).toBe("0.8");
    expect([width.min, width.max, width.step]).toEqual(["0.4", "10", "0.2"]);
    expect(
      [
        ...field<HTMLSelectElement>("Wall orientation").querySelectorAll(
          "option",
        ),
      ].map((option) => option.textContent),
    ).toEqual(["Horizontal", "Vertical"]);
    await click(sheetButton("Window"));
    expect(bar("opening-1").dataset.kind).toBe("window");
    // A window is 1.4 m wide until a width is set.
    expect(field("Opening width (m)").value).toBe("1.4");
    await type(field("Opening width (m)"), "25");
    await type(field<HTMLSelectElement>("Wall orientation"), "horizontal");
    expect(bar("opening-1").dataset.axis).toBe("horizontal");
    await click(sheetButton("Done"));
    await click(openingButton("opening-2"));
    await type(field("Opening width (m)"), "0.1");
    await click(button("Save"));
    expect(savedFloor(onSave).openings).toEqual([
      {
        id: "opening-1",
        kind: "window",
        x: 4,
        y: 1.6,
        axis: "horizontal",
        width: 10,
      },
      {
        id: "opening-2",
        kind: "window",
        x: 2,
        y: 0,
        axis: "horizontal",
        width: 0.4,
      },
    ]);
  });
  it("removes an opening from its drawer", async () => {
    const { onSave } = await edit({ config: opened() });
    await click(openingButton("opening-2"));
    await click(sheetButton("Remove"));
    expect(sheet()).toBeNull();
    expect(openingButton("opening-2")).toBeNull();
    await click(button("Save"));
    expect(savedFloor(onSave).openings).toEqual([
      { id: "opening-1", kind: "door", x: 4, y: 1.6, axis: "vertical" },
    ]);
  });
  it("snaps a dragged opening onto the nearest wall and turns it along it", async () => {
    const { onSave } = await edit({ config: opened() });
    // From the partition at x = 4 to 0.2 m under the top wall.
    await drag(openingButton("opening-1"), -210, -140);
    expect(sheet()).toBeNull();
    expect(openingButton("opening-1").getAttribute("aria-pressed")).toBe("true");
    expect(bar("opening-1").dataset.axis).toBe("horizontal");
    // Away from every wall it keeps its orientation and lands on the grid.
    await drag(openingButton("opening-2"), 40, -160);
    await click(button("Save"));
    expect(savedFloor(onSave).openings).toEqual([
      { id: "opening-1", kind: "door", x: 1.8, y: 0, axis: "horizontal" },
      { id: "opening-2", kind: "window", x: 2.4, y: -1.6, axis: "horizontal" },
    ]);
  });
  it("carries the openings on a room's walls when the room is dragged", async () => {
    const { onSave } = await edit({ config: opened() });
    await drag(roomButton("room-1"), 113, -260);
    await click(button("Save"));
    expect(savedFloor(onSave).openings).toEqual([
      { id: "opening-1", kind: "door", x: 5.2, y: -1, axis: "vertical" },
      { id: "opening-2", kind: "window", x: 3.2, y: -2.6, axis: "horizontal" },
    ]);
  });
  it("adds a door, then a window, on the next free wall of the room", async () => {
    const { onSave } = await edit();
    await click(tool("opening"));
    expect(sheetTitle()).toBe("Add door or window");
    expect(
      [...sheet()!.querySelectorAll('[data-slot="segmented-item"]')].map(
        (element) => [element.textContent, element.getAttribute("aria-pressed")],
      ),
    ).toEqual([
      ["Door", "true"],
      ["Window", "false"],
    ]);
    await click(sheetButton("Add"));
    expect(sheet()).toBeNull();
    expect(openingButton("opening-1").getAttribute("aria-pressed")).toBe("true");
    await click(tool("opening"));
    await click(sheetButton("Window"));
    await click(sheetButton("Add"));
    await click(button("Save"));
    expect(savedFloor(onSave).openings).toEqual([
      { id: "opening-1", kind: "door", x: 2, y: 0, axis: "horizontal" },
      { id: "opening-2", kind: "window", x: 0, y: 1.6, axis: "vertical" },
    ]);
  });
  it("names openings in French for a French user", async () => {
    await mount({ hass: fixture(true, "fr"), config: opened() });
    await click(button("Modifier le plan"));
    expect(openingButton("opening-1").getAttribute("aria-label")).toBe("Porte");
    expect(openingButton("opening-2").getAttribute("aria-label")).toBe(
      "Fenêtre",
    );
    await click(openingButton("opening-1"));
    expect(sheetTitle()).toBe("Ouverture sélectionnée");
    expect(field("Largeur de l'ouverture (m)").value).toBe("0.8");
    expect(field<HTMLSelectElement>("Orientation du mur").value).toBe(
      "vertical",
    );
    await click(tool("opening"));
    expect(sheetTitle()).toBe("Ajouter une porte ou fenêtre");
    await click(sheetButton("Annuler"));
    await click(roomButton("room-1"));
    await click(sheetButton("Terminé"));
    expect(
      container
        .querySelector('[data-resize="room-1-nw"]')!
        .getAttribute("aria-label"),
    ).toBe("Redimensionner Living room par le coin supérieur gauche");
  });
  const question = () =>
    portal.querySelector<HTMLElement>('[data-slot="alert-dialog-content"]');
  it("leaves an untouched draft on Cancel without asking", async () => {
    const { onSave } = await edit();
    await click(button("Cancel"));
    expect(question()).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    expect(container.querySelector("h1")?.textContent).toBe("Floor plan");
  });
  it("asks before Cancel discards a changed draft", async () => {
    const { onSave } = await edit();
    await click(roomButton("room-1"));
    await click(sheetButton("Delete room"));
    await click(button("Cancel"));
    expect(question()?.textContent).toContain("Discard your changes?");
    expect(container.querySelector("h1")?.textContent).toBe("Edit floor plan");
    await click(button("Keep editing"));
    expect(question()).toBeNull();
    expect(roomButton("room-1")).toBeNull();
    await click(button("Cancel"));
    await click(button("Discard changes"));
    expect(onSave).not.toHaveBeenCalled();
    expect(container.querySelector("h1")?.textContent).toBe("Floor plan");
    expect(container.textContent).toContain("Living room");
  });
  it("asks in French", async () => {
    await mount({ hass: fixture(true, "fr") });
    await click(button("Modifier le plan"));
    await click(roomButton("room-1"));
    await click(sheetButton("Supprimer la pièce"));
    await click(button("Annuler"));
    expect(question()?.textContent).toContain("Abandonner vos modifications ?");
    expect(button("Continuer la modification")).toBeDefined();
    expect(button("Abandonner les modifications")).toBeDefined();
  });
  it("holds navigation away from a changed draft until it is discarded", async () => {
    await edit();
    await click(roomButton("room-1"));
    await click(sheetButton("Delete room"));
    history.replaceState(null, "", "/clacamieu/plus/plan");
    await act(async () => navigate("/clacamieu/energie"));
    expect(location.pathname).toBe("/clacamieu/plus/plan");
    expect(question()).not.toBeNull();
    await click(button("Discard changes"));
    expect(location.pathname).toBe("/clacamieu/energie");
  });
  it("lets navigation through once the editor is closed", async () => {
    await edit();
    await click(button("Cancel"));
    await act(async () => navigate("/clacamieu/energie"));
    expect(location.pathname).toBe("/clacamieu/energie");
  });
  it("warns before the page unloads with a changed draft", async () => {
    await edit();
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);
    await click(roomButton("room-1"));
    await click(sheetButton("Delete room"));
    expect(unload()).toBe(true);
  });
  it("returns to the plan once the save succeeds", async () => {
    const { onSave, render } = await edit();
    await click(button("Save"));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(plan(), expect.objectContaining({ floorplan: plan() }));
    await render();
    expect(container.querySelector("h1")?.textContent).toBe("Floor plan");
  });
  it("keeps the draft and says so when the save fails", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("offline"));
    await edit({ onSave });
    await click(roomButton("room-1"));
    await click(sheetButton("Delete room"));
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
  it("opens under More and toggles a room's lights through Home Assistant", async () => {
    const { shadow, hass } = await open("/plus/plan", false, plan());
    expect(
      shadow.querySelector('.bottom-nav [aria-current="page"]')?.textContent,
    ).toBe("More");
    expect(shadow.querySelector('[aria-label="Edit floor plan"]')).toBeNull();
    await act(async () => {
      shadow
        .querySelector<HTMLButtonElement>('[data-room-pill="room-1"]')!
        .click();
    });
    expect(hass.callService).toHaveBeenCalledExactlyOnceWith(
      "light",
      "toggle",
      {},
      { entity_id: "light.lamp" },
    );
  });
  it.each(["security", "floorplan"])("handles a concurrent %s edit while saving the floor plan", async (section) => {
    const { shadow, hass, stored } = await open("/plus/plan", true, plan());
    const latest = {
      ...stored,
      revision: 3,
      ...(section === "floorplan" ? { floorplan: { floors: [] } } : {}),
      security: { hidden_entity_ids: [] },
    };
    const updates: Record<string, unknown>[] = [];
    let current: Record<string, unknown> = stored;
    vi.mocked(hass.callWS).mockImplementation(async (message) => {
      if (message.type === "clacamieu/dashboard/config") return current;
      if (message.type === "clacamieu/dashboard/config/update") {
        updates.push(message);
        if (updates.length === 1) {
          current = latest;
          throw { code: "conflict" };
        }
        return message;
      }
      return {};
    });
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
    if (section === "floorplan") {
      expect(updates).toHaveLength(1);
      expect(shadow.querySelector(".action-toast")?.textContent).toContain("Reload latest");
      await press("Reload latest");
      expect(shadow.querySelector(".action-toast")).toBeNull();
      expect(shadow.querySelector('[data-room="room-1"]')).toBeNull();
      return;
    }
    expect(updates).toHaveLength(2);
    expect(updates[0]).toMatchObject({ expected_revision: 0 });
    // The retry keeps the other device's Security change and adds the plan.
    expect(updates[1]).toMatchObject({
      expected_revision: 3,
      security: { hidden_entity_ids: [] },
      floorplan: expected,
    });
    expect(shadow.querySelector(".action-toast")).toBeNull();
    expect(shadow.querySelector("h1")?.textContent).toBe("Floor plan");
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
      expected_revision: 0,
      ...stored,
      floorplan: expected,
    });
    expect(shadow.querySelector("h1")?.textContent).toBe("Floor plan");
    expect(shadow.textContent).not.toContain("Pantry");
  });
});

beforeAll(async () => {
  await import("./components/more");
  await import("./components/room");
  await import("./components/security");
  await import("./components/floorplan-editor");
});
