import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCameraSnapshot } from "./use-camera-snapshot";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Still({ picture }: { picture: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const snapshot = useCameraSnapshot(
    picture,
    ref,
    (path) => `https://example.test${path}`,
  );
  return (
    <div
      ref={ref}
      data-unavailable={snapshot.unavailable}
      data-stale={snapshot.staleSince}
    >
      {snapshot.src && (
        <img
          src={snapshot.src}
          onLoad={snapshot.onLoad}
          onError={snapshot.onError}
        />
      )}
    </div>
  );
}
const mount = (picture: string | null = "/still") =>
  act(async () => root.render(<Still picture={picture} />));
const image = () => container.querySelector("img");
const fire = (type: "load" | "error") =>
  act(async () => image()!.dispatchEvent(new Event(type)));
const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));

describe("camera snapshot", () => {
  it("waits for the camera to near the screen before fetching", async () => {
    let seen!: IntersectionObserverCallback;
    let options: IntersectionObserverInit | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(
          callback: IntersectionObserverCallback,
          init?: IntersectionObserverInit,
        ) {
          seen = callback;
          options = init;
        }
        observe() {}
        disconnect() {}
      },
    );
    await mount();
    expect(options).toEqual({ rootMargin: "200px" });
    await wait(60_000);
    expect(image()).toBeNull();
    await act(async () =>
      seen(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
    expect(image()!.src).toMatch(
      /^https:\/\/example\.test\/still\?_clacamieu=\d+$/,
    );
  });
  it("fetches at once where the browser cannot observe visibility", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    await mount();
    expect(image()).not.toBeNull();
  });
  it("backs off to thirty then sixty seconds and recovers on a load", async () => {
    await mount();
    await fire("load");
    const received = String(Date.now());
    const stale = () => container.firstElementChild?.getAttribute("data-stale");
    expect(stale()).toBeNull();
    const good = image()!.src;
    await wait(10_000);
    expect(image()!.src).not.toBe(good);
    await fire("error");
    expect(image()!.src).toBe(good);
    expect(stale()).toBe(received);
    await fire("load");
    expect(stale()).toBe(received);
    await wait(29_999);
    expect(image()!.src).toBe(good);
    await wait(1);
    expect(image()!.src).not.toBe(good);
    await fire("error");
    await wait(59_999);
    expect(image()!.src).toBe(good);
    await wait(1);
    const retry = image()!.src;
    expect(retry).not.toBe(good);
    expect(stale()).toBe(received);
    await fire("load");
    await wait(10_000);
    expect(stale()).toBeNull();
    expect(image()!.src).not.toBe(retry);
  });
  it("refreshes every thirty seconds at most when the user saves data", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    await mount();
    await fire("load");
    const first = image()!.src;
    await wait(29_999);
    expect(image()!.src).toBe(first);
    await wait(1);
    expect(image()!.src).not.toBe(first);
  });
  it("leaves an offline camera idle", async () => {
    const observer = vi.fn();
    vi.stubGlobal("IntersectionObserver", observer);
    await mount(null);
    expect(observer).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("keeps the compact row during retries until a frame loads", async () => {
    let probe!: HTMLImageElement;
    vi.stubGlobal("Image", class {
      constructor() { return (probe = document.createElement("img")); }
    });
    await mount();
    await fire("error");
    await wait(30_000);
    expect(container.firstElementChild?.getAttribute("data-unavailable")).toBe("true");
    await act(async () => probe.dispatchEvent(new Event("error")));
    await wait(60_000);
    expect(container.firstElementChild?.getAttribute("data-unavailable")).toBe("true");
    await act(async () => probe.dispatchEvent(new Event("load")));
    expect(container.firstElementChild?.getAttribute("data-unavailable")).toBe("false");
  });
  it("is unavailable without a picture or when the first fetch fails", async () => {
    await mount(null);
    expect(container.querySelector("[data-unavailable=true]")).not.toBeNull();
    await mount();
    expect(container.querySelector("[data-unavailable=false]")).not.toBeNull();
    await fire("error");
    expect(container.querySelector("[data-unavailable=true]")).not.toBeNull();
  });
});
