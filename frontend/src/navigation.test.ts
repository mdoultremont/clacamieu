import { afterEach, describe, expect, it, vi } from "vitest";
import {
  keepOriginThroughDialog,
  navigate,
  parseRoute,
  previousPath,
  routePath,
  type Route,
} from "./navigation";

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
describe("Maison routes", () => {
  it.each<[string, Route]>([
    ["/clacamieu", { screen: "home" }],
    ["/clacamieu/", { screen: "home" }],
    ["/clacamieu/pieces", { screen: "rooms" }],
    ["/clacamieu/pieces/room_a", { screen: "room", areaId: "room_a" }],
    ["/clacamieu/pieces/room%20a", { screen: "room", areaId: "room a" }],
    ["/clacamieu/securite", { screen: "security" }],
    ["/clacamieu/energie", { screen: "energy" }],
    ["/clacamieu/plus", { screen: "more" }],
    ["/clacamieu/plus/aspirateur", { screen: "vacuum" }],
    ["/clacamieu/plus/systeme", { screen: "system" }],
    ["/clacamieu/plus/confort", { screen: "comfort" }],
    ["/clacamieu/plus/jardin", { screen: "garden" }],
    ["/clacamieu/plus/plan", { screen: "floorplan" }],
    ["/clacamieu/configuration", { screen: "configuration" }],
  ])("parses %s and round trips through its canonical path", (path, route) => {
    expect(parseRoute(path)).toEqual(route);
    expect(parseRoute(routePath(route))).toEqual(route);
  });
  it.each([
    "/",
    "/other",
    "/clacamieu/unknown",
    "/clacamieu/pieces/a/extra",
    "/clacamieu/pieces/%ZZ",
  ])("falls back to Home for %s", (path) => {
    expect(parseRoute(path)).toEqual({ screen: "home" });
  });
  it("pushes navigation and replaces the editor history entry on return", () => {
    history.replaceState(null, "", "/clacamieu/plus");
    const push = vi.spyOn(history, "pushState");
    const replace = vi.spyOn(history, "replaceState");
    const events: boolean[] = [];
    const listener = (event: Event) =>
      events.push((event as CustomEvent).detail.replace);
    window.addEventListener("location-changed", listener);
    navigate("/clacamieu/configuration");
    expect(location.pathname).toBe("/clacamieu/configuration");
    expect(previousPath()).toBe("/clacamieu/plus");
    navigate("/clacamieu", { replace: true });
    const from = { clacamieuFrom: "/clacamieu/plus" };
    expect(push).toHaveBeenCalledExactlyOnceWith(
      from,
      "",
      "/clacamieu/configuration",
    );
    expect(replace).toHaveBeenLastCalledWith(from, "", "/clacamieu");
    expect(events).toEqual([false, true]);
    window.removeEventListener("location-changed", listener);
  });
  it("keeps the back-link origin through a Home Assistant dialog", async () => {
    history.replaceState(null, "", "/clacamieu");
    navigate("/clacamieu/pieces/room_a");
    keepOriginThroughDialog();
    // Home Assistant's dialog manager replaces the entry, then pushes its own.
    history.replaceState({ dialog: "more-info", open: false }, "");
    history.pushState({ dialog: "more-info", open: true }, "");
    const closed = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    history.back();
    await closed;
    expect(location.pathname).toBe("/clacamieu/pieces/room_a");
    expect(previousPath()).toBe("/clacamieu");
    expect(history.state).toMatchObject({ dialog: "more-info" });
  });
});
