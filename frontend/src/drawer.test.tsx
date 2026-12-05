import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "./components/ui/drawer";
import { PortalContainerContext } from "./portal-container";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});

it("keeps wheel scrolling inside a drawer rendered in a shadow root", async () => {
  host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  const portal = document.createElement("div");
  shadow.append(container, portal);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalContainerContext value={portal}>
        <Drawer open>
          <DrawerContent>
            <DrawerTitle>Title</DrawerTitle>
            <DrawerDescription>Description</DrawerDescription>
            <DrawerBody>
              <p data-testid="row">Long list</p>
            </DrawerBody>
          </DrawerContent>
        </Drawer>
      </PortalContainerContext>,
    ),
  );
  const body = shadow.querySelector<HTMLElement>('[data-slot="drawer-body"]')!;
  body.style.overflowY = "auto";
  Object.defineProperties(body, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 400 },
  });
  const row = shadow.querySelector('[data-testid="row"]')!;
  const init = { bubbles: true, cancelable: true, composed: true };
  const wheel = new WheelEvent("wheel", { ...init, deltaY: 100 });
  row.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(false);
});

it("closes on backdrop press and explicit close button inside a shadow root", async () => {
  host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  const portal = document.createElement("div");
  shadow.append(container, portal);
  root = createRoot(container);

  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <PortalContainerContext value={portal}>
        <button type="button" onClick={() => setOpen(true)}>
          Reopen
        </button>
        <Drawer open={open} onOpenChange={setOpen}>
          <DrawerContent>
            <DrawerTitle>Title</DrawerTitle>
            <DrawerDescription>Description</DrawerDescription>
            <DrawerClose aria-label="Close">Close</DrawerClose>
          </DrawerContent>
        </Drawer>
      </PortalContainerContext>
    );
  }

  await act(async () => root.render(<Harness />));
  expect(shadow.querySelector('[data-slot="drawer-content"]')).not.toBeNull();

  // Close button dismisses the drawer.
  await act(async () => {
    (shadow.querySelector('[aria-label="Close"]') as HTMLButtonElement).click();
  });
  expect(shadow.querySelector('[data-slot="drawer-content"]')).toBeNull();

  // Reopen, then dismiss via outside pointerdown on the backdrop.
  await act(async () => {
    (shadow.querySelector("button") as HTMLButtonElement).click();
  });
  expect(shadow.querySelector('[data-slot="drawer-content"]')).not.toBeNull();
  const overlay = shadow.querySelector('[data-slot="drawer-overlay"]')!;
  await act(async () => {
    const init = { bubbles: true, cancelable: true, composed: true, button: 0 };
    overlay.dispatchEvent(new PointerEvent("pointerdown", init));
    overlay.dispatchEvent(new PointerEvent("pointerup", init));
    overlay.dispatchEvent(new MouseEvent("click", init));
  });
  expect(shadow.querySelector('[data-slot="drawer-content"]')).toBeNull();
});
