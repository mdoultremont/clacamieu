import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { PanelSnapshot } from "./panel";
import type { HassLike } from "./types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  vi.resetModules();
  document.body.replaceChildren();
});

it("downloads a language once and serves its strings afterwards", async () => {
  // A fresh copy of the module, as the test setup has loaded both languages.
  vi.resetModules();
  const i18n = await import("./i18n");
  expect(i18n.hasLocale("fr-BE")).toBe(false);
  expect(() => i18n.messages("fr-BE")).toThrow("Language not loaded");
  // The error screen never waits for a download.
  expect(i18n.crashMessages("fr").crashReload).toBe("Recharger la page");
  const first = i18n.loadLocale("fr-BE");
  expect(i18n.loadLocale("fr")).toBe(first);
  expect((await first).rooms).toBe("Pièces");
  expect(i18n.messages("fr").crashReload).toBe("Recharger la page");
  expect(i18n.hasLocale("en")).toBe(false);
  expect((await i18n.loadLocale("de")).rooms).toBe("Rooms");
});

it("renders Maison only once its language has arrived", async () => {
  vi.resetModules();
  const [{ App }, { createStore }, i18n] = await Promise.all([
    import("./app"),
    import("./store"),
    import("./i18n"),
  ]);
  const hass: HassLike = {
    states: {},
    entities: {},
    devices: {},
    panels: {},
    areas: {},
    user: { id: "user", name: "User", is_admin: false },
    language: "fr",
    callService: vi.fn().mockResolvedValue(null),
    callWS: vi.fn().mockResolvedValue({}),
  };
  const store = createStore<PanelSnapshot>({
    hass,
    narrow: true,
    route: { path: "" },
    panel: { url_path: "clacamieu" },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const host = document.createElement("div") as never;
  act(() => root.render(<App store={store} host={host} />));
  expect(i18n.hasLocale("fr")).toBe(false);
  expect(container.querySelector('[role="status"][aria-busy="true"]')?.textContent).toBe("…");
  await act(async () => {
    await i18n.loadLocale("fr");
  });
  expect(container.querySelector(".bottom-nav")?.textContent).toContain(
    "Pièces",
  );
  await act(async () => root.unmount());
});
