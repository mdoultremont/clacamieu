import { createRoot, type Root } from "react-dom/client";
import css from "./index.css?inline";
import { App } from "./app";
import { ErrorBoundary } from "./components/error-boundary";
import { PortalContainerContext } from "./portal-container";
import { installStyles } from "./shadow-styles";
import { createStore } from "./store";
import type { PanelRoute } from "./navigation";
import type { HassLike, PanelInfo } from "./types";

export interface PanelSnapshot {
  hass: HassLike | null;
  narrow: boolean;
  route: PanelRoute | null;
  panel: PanelInfo;
}
export type PanelStore = ReturnType<typeof createStore<PanelSnapshot>>;

export class ClacamieuPanel extends HTMLElement {
  readonly store: PanelStore = createStore<PanelSnapshot>({
    hass: null,
    narrow: false,
    route: null,
    panel: { url_path: "clacamieu" },
  });
  private root?: Root;
  private media?: MediaQueryList;
  private dark?: boolean;
  private updateTheme = () => {
    const dark = this.hass?.themes?.darkMode ?? this.media?.matches ?? false;
    if (!this.shadowRoot || dark === this.dark) return;
    this.dark = dark;
    this.dataset.theme = dark ? "dark" : "light";
    this.shadowRoot
      ?.querySelectorAll("#root, #portal-container")
      .forEach((element) => element.classList.toggle("dark", dark));
  };

  get hass() {
    return this.store.get().hass;
  }
  set hass(hass: HassLike | null) {
    this.store.set({ ...this.store.get(), hass });
    this.updateTheme();
  }
  get narrow() {
    return this.store.get().narrow;
  }
  set narrow(narrow: boolean) {
    this.store.set({ ...this.store.get(), narrow });
  }
  get route() {
    return this.store.get().route;
  }
  set route(route: PanelRoute | null) {
    this.store.set({ ...this.store.get(), route });
  }
  get panel() {
    return this.store.get().panel;
  }
  set panel(panel: PanelInfo) {
    this.store.set({ ...this.store.get(), panel });
  }

  connectedCallback() {
    this.media ??= window.matchMedia?.("(prefers-color-scheme: dark)");
    this.media?.addEventListener("change", this.updateTheme);
    this.updateTheme();
    if (this.root) return;
    const shadow = this.shadowRoot ?? this.attachShadow({ mode: "open" });
    let container = shadow.querySelector<HTMLElement>("#root");
    let portalContainer =
      shadow.querySelector<HTMLElement>("#portal-container");
    if (!container || !portalContainer) {
      installStyles(shadow, css);
      container = document.createElement("div");
      container.id = "root";
      shadow.append(container);
      portalContainer = document.createElement("div");
      portalContainer.id = "portal-container";
      shadow.append(portalContainer);
    }
    this.updateTheme();
    this.root = createRoot(container);
    this.root.render(
      <PortalContainerContext value={portalContainer}>
        <ErrorBoundary
          language={() => this.hass?.language ?? navigator.language}
        >
          <App store={this.store} host={this} />
        </ErrorBoundary>
      </PortalContainerContext>,
    );
  }
  disconnectedCallback() {
    this.media?.removeEventListener("change", this.updateTheme);
    this.root?.unmount();
    this.root = undefined;
  }
}

if (!customElements.get("clacamieu-panel"))
  customElements.define("clacamieu-panel", ClacamieuPanel);
