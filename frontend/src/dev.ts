import { createDevHass } from "./dev-hass";
import { loadLocale } from "./i18n";
import "./panel";
import type { ClacamieuPanel } from "./panel";
import { installThemeLab } from "./theme-lab";

const element = document.createElement("clacamieu-panel") as ClacamieuPanel;
const media = window.matchMedia("(max-width: 870px)");
element.narrow = media.matches;
element.panel = { url_path: "clacamieu", title: "Maison", config: {} };
const resize = () => {
  element.narrow = media.matches;
};
media.addEventListener("change", resize);
const updateRoute = () => {
  element.route = {
    prefix: "/clacamieu",
    path: location.pathname.replace(/^\/clacamieu(?=\/|$)/, ""),
  };
};
updateRoute();
window.addEventListener("popstate", updateRoute);
window.addEventListener("location-changed", updateRoute);
document.body.append(element);
const themeLab = installThemeLab(element);

try {
  if (!__CLACAMIEU_DEV__)
    throw new Error("Development connection is not configured.");
  const close = await createDevHass(
    __CLACAMIEU_DEV__.url,
    __CLACAMIEU_DEV__.token,
    __CLACAMIEU_DEV__.services,
    (hass) => {
      document.documentElement.lang = hass.language;
      element.hass = themeLab(hass);
    },
  );
  import.meta.hot?.dispose(() => {
    close();
    media.removeEventListener("change", resize);
    window.removeEventListener("popstate", updateRoute);
    window.removeEventListener("location-changed", updateRoute);
    element.remove();
  });
} catch {
  const error = document.createElement("p");
  error.setAttribute("role", "alert");
  error.textContent = (await loadLocale(navigator.language)).connectionError;
  element.shadowRoot?.querySelector("#root")?.replaceChildren(error);
}
