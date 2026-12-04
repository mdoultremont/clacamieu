import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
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
  ["full", false],
  ["count", true],
  ["icons", true],
])(
  "tints the low battery once its level is left out (%s)",
  async (detail, tinted) => {
    await render(<RoomMarks room={room} language="en" detail={detail} />);
    expect(battery().textContent).toBe(detail === "full" ? "5 %" : "");
    expect(battery().className.includes("text-destructive")).toBe(tinted);
  },
);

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
  expect(button.className).toContain("size-9");
  expect(button.className).toContain("after:-inset-1");
  await act(async () => button.click());
  expect(onAction).toHaveBeenCalledExactlyOnceWith(room.lighting!.toggle);
});
