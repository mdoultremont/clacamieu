export type Route =
  | {
      screen:
        | "home"
        | "rooms"
        | "security"
        | "energy"
        | "more"
        | "configuration"
        | "vacuum"
        | "system"
        | "comfort"
        | "garden"
        | "floorplan";
    }
  | { screen: "room"; areaId: string };

export interface PanelRoute {
  prefix?: string;
  path: string;
}

export function parseRoute(path: string): Route {
  const parts = path.replace(/\/$/, "").split("/");
  if (parts[0] !== "" || parts[1] !== "clacamieu") return { screen: "home" };
  if (parts.length === 3) {
    if (parts[2] === "securite") return { screen: "security" };
    if (parts[2] === "pieces") return { screen: "rooms" };
    if (parts[2] === "energie") return { screen: "energy" };
    if (parts[2] === "plus") return { screen: "more" };
    if (parts[2] === "configuration") return { screen: "configuration" };
  }
  if (parts.length === 4 && parts[2] === "pieces" && parts[3]) {
    try {
      return { screen: "room", areaId: decodeURIComponent(parts[3]) };
    } catch {
      return { screen: "home" };
    }
  }
  if (parts.length === 4 && parts[2] === "plus") {
    if (parts[3] === "aspirateur") return { screen: "vacuum" };
    if (parts[3] === "systeme") return { screen: "system" };
    if (parts[3] === "confort") return { screen: "comfort" };
    if (parts[3] === "jardin") return { screen: "garden" };
    if (parts[3] === "plan") return { screen: "floorplan" };
  }
  return { screen: "home" };
}

export function routePath(route: Route): string {
  switch (route.screen) {
    case "home":
      return "/clacamieu";
    case "security":
      return "/clacamieu/securite";
    case "rooms":
      return "/clacamieu/pieces";
    case "room":
      return `/clacamieu/pieces/${encodeURIComponent(route.areaId)}`;
    case "energy":
      return "/clacamieu/energie";
    case "more":
      return "/clacamieu/plus";
    case "configuration":
      return "/clacamieu/configuration";
    case "vacuum":
      return "/clacamieu/plus/aspirateur";
    case "system":
      return "/clacamieu/plus/systeme";
    case "comfort":
      return "/clacamieu/plus/confort";
    case "garden":
      return "/clacamieu/plus/jardin";
    case "floorplan":
      return "/clacamieu/plus/plan";
  }
}

/** The panel path the current history entry was opened from, if any. */
export function previousPath(): string | null {
  const from = (history.state as { clacamieuFrom?: unknown } | null)
    ?.clacamieuFrom;
  return typeof from === "string" ? from : null;
}

/**
 * Home Assistant's dialogs, such as more-info, replace the current history
 * state with their own. Put the panel origin back when the dialog closes, so
 * the page's back link still returns where it came from.
 */
export function keepOriginThroughDialog() {
  const from = previousPath();
  if (!from) return;
  const path = location.pathname;
  const restore = () => {
    if (location.pathname !== path) {
      window.removeEventListener("popstate", restore);
      return;
    }
    if (previousPath() === from) return;
    const state = history.state as Record<string, unknown> | null;
    history.replaceState({ ...state, clacamieuFrom: from }, "");
    if (!state?.open) window.removeEventListener("popstate", restore);
  };
  window.addEventListener("popstate", restore);
}

/** Takes over a navigation and returns true, or lets it through with false. */
type NavigationGuard = (proceed: () => void) => boolean;
let guard: NavigationGuard | null = null;

/**
 * Lets a screen with unsaved work hold back navigation inside Maison until
 * the user confirms. Returns the function that removes the guard.
 */
export function guardNavigation(next: NavigationGuard): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}

export function navigate(path: string, options: { replace?: boolean } = {}) {
  if (guard?.(() => go(path, options))) return;
  go(path, options);
}

function go(path: string, { replace = false }: { replace?: boolean }) {
  // A replaced entry keeps its origin so Back still returns there.
  const clacamieuFrom = replace ? previousPath() : location.pathname;
  history[replace ? "replaceState" : "pushState"](
    clacamieuFrom ? { clacamieuFrom } : null,
    "",
    path,
  );
  window.dispatchEvent(
    new CustomEvent("location-changed", { detail: { replace } }),
  );
}
