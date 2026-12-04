import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  RoomCard as RoomTile,
  RoomLightButton,
  RoomMarks,
  type MarkDetail,
} from "./components/room-card";
import type { RoomCard } from "./room-card";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  vi.restoreAllMocks();
});

const room = {
  id: "living",
  name: "Living",
  icon: null,
  offline: 1,
  battery: { level: 5, value: "5 %" },
  lighting: {
    entityId: "light.living",
    on: false,
    available: true,
    toggle: {
      domain: "light",
      service: "toggle",
      entityId: "light.living",
      label: "Living",
    },
  },
} as unknown as RoomCard;

async function render(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(node));
}
const battery = () =>
  container.querySelector<HTMLElement>('[aria-label="Battery 5 %"]')!;

it.each<[MarkDetail, boolean]>([
  ["full", true],
  ["count", true],
  ["icons", true],
])(
  "tints the low battery in every presentation (%s)",
  async (detail, tinted) => {
    await render(<RoomMarks room={room} language="en" detail={detail} />);
    expect(battery().textContent).toBe("5 %");
    expect(battery().className.includes("text-destructive")).toBe(tinted);
  },
);

it("keeps the critical percentage ahead of the offline icon", async () => {
  await render(<RoomMarks room={room} language="en" detail="bare" />);
  expect(battery().textContent).toBe("5 %");
  expect(container.querySelectorAll("svg")).toHaveLength(1);
  expect(battery().querySelector("svg")).not.toBeNull();
  expect(battery().className).toContain("text-destructive");
});

it("shows a CO₂ alert whole beside an offline device and a critical battery", async () => {
  // A Home tile on a 390 px phone: a 173 px tray line with 10 px paddings.
  const marksWidths = [80, 70, 66, 38];
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(173);
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    paddingLeft: "10px",
    paddingRight: "10px",
    columnGap: "12px",
  } as CSSStyleDeclaration);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const forms = this.querySelector('[role="img"]')
        ? [...this.parentElement!.children].indexOf(this)
        : -1;
      // The CO₂ reading is 80 px wide.
      return { width: forms < 0 ? 80 : marksWidths[forms] } as DOMRect;
    },
  );
  await render(
    <RoomTile
      room={{
        ...room,
        size: "small",
        temperature: "18.9",
        humidity: null,
        co2: { value: "1,338", ppm: 1338, level: "poor" },
        status: null,
        pm25: null,
        hasLights: true,
        lightsOn: 0,
        plugs: [],
        heaters: [],
      }}
      today={null}
      language="en"
      isBusy={() => false}
      onAction={vi.fn()}
    />,
  );
  const line = container.querySelector(".tray")!.lastElementChild!;
  const [readings, marks] = line.children;
  // 80 + 12 + 66 px overflows the 153 px line, so the offline icon goes.
  expect(
    [...readings.children]
      .filter((child) => !child.hasAttribute("aria-hidden"))
      .map((child) => child.textContent),
  ).toEqual(["1,338 ppm"]);
  expect(marks.textContent).toBe("5 %");
  expect(marks.querySelectorAll("svg")).toHaveLength(1);
  expect(
    marks.querySelector('[aria-label="Battery 5 %"]')!.className,
  ).toContain("text-destructive");
});

it("toggles the room's lights from a 44 px tap area around its icon", async () => {
  const onAction = vi.fn();
  await render(
    <RoomLightButton
      room={room}
      language="en"
      isBusy={() => false}
      onAction={onAction}
    />,
  );
  const button = container.querySelector("button")!;
  // A 36 px icon reaching 4 px further on every side.
  expect(button.className).toContain("border-border/80");
  expect(button.className).toContain("size-9");
  expect(button.className).toContain("after:-inset-1");
  await act(async () => button.click());
  expect(onAction).toHaveBeenCalledExactlyOnceWith(room.lighting!.toggle);
});
