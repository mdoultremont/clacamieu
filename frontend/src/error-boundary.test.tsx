import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary, isChunkLoadError } from "./components/error-boundary";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function mount(language: string, broken: { current: boolean }) {
  function Screen() {
    if (broken.current) throw new Error("boom");
    return <p>Home</p>;
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <ErrorBoundary language={() => language}>
        <Screen />
      </ErrorBoundary>,
    ),
  );
}
const button = (text: string) =>
  [...container.querySelectorAll("button")].find(
    (element) => element.textContent === text,
  )!;

describe("root error boundary", () => {
  it("shows a translated fallback when a screen throws, and recovers on retry", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { current: true };
    await mount("en", broken);
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("Maison ran into a problem");
    expect(button("Reload the page")).toBeDefined();
    expect(log).toHaveBeenCalledWith(
      "Maison failed to render",
      expect.objectContaining({ message: "boom" }),
      expect.any(String),
    );
    broken.current = false;
    await act(async () => button("Try again").click());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toBe("Home");
  });
  it("speaks French to a French user", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mount("fr", { current: true });
    expect(container.textContent).toContain("Maison a rencontré un problème");
    expect(button("Réessayer")).toBeDefined();
    expect(button("Recharger la page")).toBeDefined();
  });
  it("offers only a reload when a screen's code failed to download", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Screen(): never {
      throw new TypeError(
        "Failed to fetch dynamically imported module: /clacamieu_static/assets/energy-old.js",
      );
    }
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        <ErrorBoundary inline language={() => "en"}>
          <Screen />
        </ErrorBoundary>,
      ),
    );
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("Maison may have been updated");
    expect(alert.classList.contains("min-h-dvh")).toBe(false);
    expect(button("Try again")).toBeUndefined();
    expect(button("Reload the page")).toBeDefined();
  });
  it("recognizes a failed chunk download in each browser's wording", () => {
    for (const message of [
      "Failed to fetch dynamically imported module: /a.js",
      "error loading dynamically imported module: /a.js",
      "Importing a module script failed.",
      "Unable to preload CSS for /a.css",
    ])
      expect(isChunkLoadError(new TypeError(message))).toBe(true);
    expect(isChunkLoadError(new Error("boom"))).toBe(false);
    // A failed data request is not a failed download: Retry can fix it.
    expect(isChunkLoadError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch")).toBe(false);
  });
  it("renders its children untouched when nothing throws", async () => {
    await mount("en", { current: false });
    expect(container.textContent).toBe("Home");
  });
});
