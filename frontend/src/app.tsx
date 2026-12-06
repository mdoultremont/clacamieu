import { pollWhileVisible } from "./use-visibility-polling";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Ellipsis, House, LayoutGrid, Shield, X, Zap } from "lucide-react";
import { createKeyedQueue } from "./action-queue";
import { Home } from "./components/home";
import { ErrorBoundary } from "./components/error-boundary";
import { buildSecurityView } from "./security-view";
import { homeVacuumSummary } from "./home-vacuum-summary";
import type { ServiceCatalog } from "./vacuum-view";

import { RouteLink } from "./components/route-link";
import { Tray } from "./components/tray";
import { Button } from "./components/ui/button";
import { buildRoomCards } from "./room-card";
import {
  keepOriginThroughDialog,
  navigate,
  parseRoute,
  routePath,
} from "./navigation";
import { parseDashboardConfig } from "./dashboard-config";
import { loadRoom } from "./prefetch";
import { pruneMissingFloorplanAreas } from "./floorplan-limits";
import { buildHomeView } from "./home-view";
import { buildRoomLighting, lightingControllers } from "./room-lighting";
import { useRoomScenes } from "./use-room-scenes";
import { browserLanguage, hasLocale, loadLocale, messages } from "./i18n";
import type { ClacamieuPanel, PanelStore } from "./panel";
import type { DashboardConfig, ServiceAction } from "./types";

const loadRooms = () =>
  import("./components/rooms").then((module) => ({ default: module.Rooms }));
const Rooms = lazy(loadRooms);
const Room = lazy(loadRoom);

const loadSecurity = () =>
  import("./components/security").then((module) => ({
    default: module.Security,
  }));
const Security = lazy(loadSecurity);

const loadMore = () =>
  import("./components/more").then((module) => ({
    default: module.MoreScreen,
  }));
const More = lazy(loadMore);

const toastMs = 6000;

const Configuration = lazy(() =>
  import("./components/configuration").then((module) => ({
    default: module.Configuration,
  })),
);

const Floorplan = lazy(() =>
  import("./components/floorplan").then((module) => ({
    default: module.Floorplan,
  })),
);

const loadEnergy = () =>
  import("./components/energy").then((module) => ({ default: module.Energy }));
const Energy = lazy(loadEnergy);

const Vacuum = lazy(() =>
  import("./components/vacuum").then((module) => ({ default: module.Vacuum })),
);

const Comfort = lazy(() =>
  import("./components/comfort").then((module) => ({
    default: module.ComfortScreen,
  })),
);

const Garden = lazy(() =>
  import("./components/garden").then((module) => ({
    default: module.GardenScreen,
  })),
);

const System = lazy(() =>
  import("./components/system").then((module) => ({ default: module.System })),
);

/** Maison, once the language it shows has downloaded. */
export function App(props: { store: PanelStore; host: ClacamieuPanel }) {
  const language = useSyncExternalStore(
    props.store.subscribe,
    () => props.store.get().hass?.language ?? browserLanguage(),
  );
  const [, setLoaded] = useState(0);
  const [failure, setFailure] = useState<unknown>(null);
  const ready = hasLocale(language);
  useEffect(() => {
    if (ready) return;
    let current = true;
    loadLocale(language).then(
      () => current && setLoaded((count) => count + 1),
      (reason: unknown) => current && setFailure(reason),
    );
    return () => {
      current = false;
    };
  }, [language, ready]);
  // The error screen offers a reload, which fetches the language again.
  if (failure) throw failure;
  return ready ? <Maison {...props} /> : (
    <div className="loading" role="status" aria-busy="true">…</div>
  );
}

/** Stands in for a screen while its code downloads, in the shape of its trays. */
function ScreenSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" className="skeleton flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <div aria-hidden className="h-7 w-32 rounded-md bg-muted" />
      {[5.5, 9, 5.5].map((height, index) => (
        <div key={index} aria-hidden className="tray">
          <div className="tray-card" style={{ height: `${height}rem` }} />
        </div>
      ))}
    </div>
  );
}

function Maison({
  store,
  host,
}: {
  store: PanelStore;
  host: ClacamieuPanel;
}) {
  const {
    hass,
    panel,
    narrow,
    route: panelRoute,
  } = useSyncExternalStore(store.subscribe, store.get);
  const requestedRoute = parseRoute(
    `${panelRoute?.prefix ?? "/clacamieu"}${panelRoute?.path ?? ""}`,
  );
  const route =
    requestedRoute.screen === "configuration" && !hass?.user.is_admin
      ? { screen: "home" as const }
      : requestedRoute;
  const [configError, setConfigError] = useState(false);
  const [configAttempt, retryConfig] = useState(0);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [config, setConfig] = useState<DashboardConfig>({
    home_cards: null,
    rooms: null,
  });
  const [now, setNow] = useState(() => new Date());
  const [services, setServices] = useState<ServiceCatalog>({});
  const [servicesError, setServicesError] = useState(false);
  const controllers = useMemo(() => lightingControllers(services), [services]);
  const openedInPanel = useRef(false);
  // Calls in flight, by entity. One entity's calls queue; others run alongside.
  const [inFlight, setInFlight] = useState<ReadonlySet<string>>(new Set());
  const [actions] = useState(() => createKeyedQueue(setInFlight));
  const isBusy = (entityId: string) => inFlight.has(entityId);
  const hassRef = useRef(hass);
  hassRef.current = hass;
  const [error, setError] = useState<string | null>(null);
  // A Configuration draft built on settings another device has since changed.
  const [staleDraft, setStaleDraft] = useState(false);
  const [draftKey, setDraftKey] = useState(0);
  const configRef = useRef(config);
  configRef.current = config;
  const editing = route.screen === "configuration";
  const t = messages(hass?.language ?? browserLanguage());
  const path = panelRoute?.path ?? "";
  // Where each screen was scrolled to, so Back returns to the same place.
  const scrollPositions = useRef(new Map<string, number>());
  const scrolledPath = useRef(path);
  const poppedTo = useRef<string | null>(null);
  const settledPathname = useRef(location.pathname);
  useEffect(() => {
    // Home Assistant dialogs also pop history, without leaving the screen.
    const popped = () => {
      if (location.pathname !== settledPathname.current)
        poppedTo.current = location.pathname;
    };
    window.addEventListener("popstate", popped);
    return () => window.removeEventListener("popstate", popped);
  }, []);
  useLayoutEffect(() => {
    scrolledPath.current = path;
    settledPathname.current = location.pathname;
    const back = poppedTo.current === location.pathname;
    poppedTo.current = null;
    const scroller = host.shadowRoot?.querySelector<HTMLElement>(".page-scroll");
    if (!scroller) return;
    const target = back ? (scrollPositions.current.get(path) ?? 0) : 0;
    scroller.scrollTop = target;
    const content = scroller.firstElementChild;
    if (
      scroller.scrollTop >= target ||
      !content ||
      typeof ResizeObserver === "undefined"
    )
      return;
    // A lazy screen is still short; scroll again as its content arrives.
    const observer = new ResizeObserver(() => {
      scroller.scrollTop = target;
      if (scroller.scrollTop >= target) observer.disconnect();
    });
    observer.observe(content);
    const timer = window.setTimeout(() => observer.disconnect(), 2000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [path, host]);
  useEffect(() => {
    setError(null);
    setStaleDraft(false);
  }, [path]);
  // The conflict toast offers a reload, so it stays until the user answers.
  useEffect(() => {
    if (!error || staleDraft) return;
    const timer = window.setTimeout(() => setError(null), toastMs);
    return () => window.clearTimeout(timer);
  }, [error, staleDraft]);
  useEffect(() => {
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean };
    }).connection;
    if (connection?.saveData) return;
    const timer = window.setTimeout(() => {
      for (const load of [loadRooms, loadSecurity, loadRoom])
        void load().catch(() => {});
    }, 2000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!hass) return;
    let current = true;
    setConfigLoaded(false);
    setConfigError(false);
    hass
      .callWS<unknown>({ type: "clacamieu/dashboard/config" })
      .then((value) => {
        if (current) {
          setConfig(parseDashboardConfig(value));
          setConfigLoaded(true);
        }
      })
      .catch(() => {
        // Editing without the stored settings would overwrite them on save.
        if (current) setConfigError(true);
      });
    return () => {
      current = false;
    };
  }, [hass?.callWS, configAttempt]);
  useEffect(() => {
    // Another phone may have changed the settings while this one slept.
    if (editing || !configLoaded) return;
    const refresh = () => {
      if (document.visibilityState === "visible")
        void fetchConfig().catch(() => {});
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [editing, configLoaded]);
  useEffect(() => {
    if (!hass) return;
    let current = true;
    setServicesError(false);
    hass
      .callWS<ServiceCatalog>({ type: "get_services" })
      .then((catalog) => {
        if (current) setServices(catalog);
      })
      .catch(() => {
        if (current) setServicesError(true);
      });
    return () => {
      current = false;
    };
  }, [hass?.callWS]);
  useEffect(() => {
    return pollWhileVisible(() => setNow(new Date()), 60_000, false);
  }, []);
  async function fetchConfig(apply = true): Promise<DashboardConfig> {
    const source = hassRef.current;
    if (!source) throw new Error("No connection");
    const latest = parseDashboardConfig(
      await source.callWS<unknown>({ type: "clacamieu/dashboard/config" }),
    );
    if (apply) {
      configRef.current = latest;
      setConfig(latest);
    }
    return latest;
  }
  async function runAction(action: ServiceAction): Promise<boolean> {
    if (!hass) return false;
    return actions.run(action.entityId, async () => {
      // A queued call goes out on the connection that is current by then.
      const current = hassRef.current;
      if (!current) return false;
      setError(null);
      try {
        if (action.domain === "clacamieu") {
          await current.callService(action.domain, action.service, action.data);
          void roomScenes.refresh();
        } else {
          await current.callService(
            action.domain,
            action.service,
            "data" in action ? action.data : {},
            { entity_id: action.entityId },
          );
        }
        return true;
      } catch (reason) {
        setError(
          reason instanceof Error && reason.name === "DevelopmentWriteBlocked"
            ? t.blockedError
            : t.actionError,
        );
        return false;
      }
    });
  }
  function openMoreInfo(entityId: string) {
    keepOriginThroughDialog();
    host.dispatchEvent(
      new CustomEvent("hass-more-info", {
        bubbles: true,
        composed: true,
        detail: { entityId },
      }),
    );
  }
  const screen = route.screen;
  const areaId = route.screen === "room" ? route.areaId : null;
  const roomScenes = useRoomScenes(hass, areaId);
  const lighting = useMemo(
    () =>
      hass && areaId
        ? buildRoomLighting(hass, areaId, controllers, roomScenes.data)
        : null,
    [hass, areaId, controllers, roomScenes.data],
  );
  const home = useMemo(
    () =>
      hass && screen === "home"
        ? buildHomeView(hass, config, now, controllers)
        : null,
    [hass, screen, config, now, controllers],
  );
  const security = useMemo(
    () =>
      hass && (screen === "home" || screen === "security")
        ? buildSecurityView(hass, config)
        : null,
    [hass, screen, config],
  );
  const vacuum = useMemo(
    () =>
      hass && home?.cards.some((card) => card.type === "vacuum")
        ? homeVacuumSummary(hass, config)
        : null,
    [hass, home, config],
  );
  const cards = useMemo(
    () =>
      hass && screen === "rooms"
        ? buildRoomCards(hass, config, controllers)
        : null,
    [hass, screen, config, controllers],
  );
  if (!hass)
    return (
      <div className="loading" role="status">
        {t.loading}
      </div>
    );
  const tabs = [
    { key: "home", label: t.home, icon: House },
    { key: "rooms", label: t.rooms, icon: LayoutGrid },
    { key: "security", label: t.security, icon: Shield },
    { key: "energy", label: t.energy, icon: Zap },
    { key: "more", label: t.more, icon: Ellipsis },
  ] as const;
  const saveConfig = async (next: DashboardConfig) => {
    const cleaned = next.floorplan
      ? {
          ...next,
          floorplan: pruneMissingFloorplanAreas(next.floorplan, hass.areas),
        }
      : next;
    const { revision, ...sections } = cleaned;
    const saved = await hass
      .callWS<unknown>({
        type: "clacamieu/dashboard/config/update",
        ...sections,
        expected_revision: revision ?? configRef.current.revision ?? 0,
        rooms: next.rooms?.filter((room) => hass.areas[room.area_id]) ?? null,
        home_cards:
          next.home_cards?.map((card) =>
            card.type === "rooms" && card.area_ids
              ? {
                  ...card,
                  area_ids: card.area_ids.filter((id) => hass.areas[id]),
                }
              : card,
          ) ?? null,
      })
      .catch((reason) => {
        if (reason?.code === "conflict") setError(t.configConflict);
        throw reason;
      });
    const parsed = parseDashboardConfig(saved);
    configRef.current = parsed;
    setConfig(parsed);
  };
  const saveSection = async (
    section: "security" | "rooms" | "vacuum" | "floorplan",
    merge: (latest: DashboardConfig) => DashboardConfig,
    base = config,
  ) => {
    try {
      await saveConfig({ ...merge(base), revision: base.revision ?? 0 });
    } catch (reason) {
      if ((reason as { code?: unknown } | null)?.code !== "conflict")
        throw reason;
      const latest = await fetchConfig(false);
      if (JSON.stringify(base[section]) !== JSON.stringify(latest[section])) {
        setStaleDraft(true);
        throw reason;
      }
      try {
        await saveConfig(merge(latest));
      } catch (retryError) {
        if ((retryError as { code?: unknown } | null)?.code === "conflict")
          setStaleDraft(true);
        throw retryError;
      }
      setError(null);
    }
  };
  async function reloadDraft() {
    try {
      await fetchConfig();
      setDraftKey((value) => value + 1);
      setStaleDraft(false);
      setError(null);
    } catch {
      setError(t.configLoadError);
    }
  }
  function openConfiguration() {
    openedInPanel.current = true;
    navigate(routePath({ screen: "configuration" }));
  }
  function leaveConfiguration() {
    // Going back keeps one Home entry in history, so the next Back leaves the panel.
    if (openedInPanel.current) {
      openedInPanel.current = false;
      history.back();
    } else navigate(routePath({ screen: "home" }), { replace: true });
  }
  return (
    <div
      className={`panel-shell ${narrow ? "narrow" : "wide"}`}
      lang={hass.language}
    >
      {route.screen === "configuration" &&
      hass.user.is_admin &&
      configLoaded ? (
        <ErrorBoundary inline language={() => hass.language}>
          <Suspense
            fallback={
              <div className="page-content">
                <ScreenSkeleton label={t.loadingScreen} />
              </div>
            }
          >
            <Configuration
              key={draftKey}
              hass={hass}
              config={config}
              onCancel={leaveConfiguration}
              onSave={async (draft) => {
                try {
                  await saveConfig(draft);
                } catch (reason) {
                  if ((reason as { code?: unknown } | null)?.code === "conflict")
                    setStaleDraft(true);
                  throw reason;
                }
                setError(null);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      ) : (
        <>
          <main
            className="page-scroll"
            onScroll={(event) =>
              scrollPositions.current.set(
                scrolledPath.current,
                event.currentTarget.scrollTop,
              )
            }
          >
            <div
              className={`page-content ${route.screen === "energy" ? "energy-page" : ""}`}
            >
              {configError && (
                <div
                  role={route.screen === "configuration" ? "alert" : "status"}
                  className="tray-card flex items-center justify-between gap-3 px-4 py-2"
                >
                  {t.configLoadError}
                  <button
                    className="min-h-11 font-medium"
                    onClick={() => retryConfig((value) => value + 1)}
                  >
                    {t.retry}
                  </button>
                </div>
              )}
              <ErrorBoundary key={`${path}:${draftKey}`} inline language={() => hass.language}>
                <Suspense
                  fallback={<ScreenSkeleton label={t.loadingScreen} />}
                >
                  {route.screen === "configuration" ? (
                    <header>
                      <h1>{t.configuration}</h1>
                      {!configError && <p role="status">{t.loading}</p>}
                    </header>
                  ) : route.screen === "home" ? (
                    <Home
                      view={home!}
                      now={now}
                      hass={hass}
                      security={security!}
                      vacuum={vacuum!}
                      language={hass.language}
                      onAction={runAction}
                      isBusy={isBusy}
                    />
                  ) : route.screen === "security" ? (
                    <Security
                      view={security!}
                      hass={hass}
                      now={now}
                      onMoreInfo={openMoreInfo}
                      onCustomize={
                        hass.user.is_admin && configLoaded
                          ? (hidden) =>
                              saveSection("security", (latest) => ({
                                ...latest,
                                security: { hidden_entity_ids: hidden },
                              }))
                          : undefined
                      }
                    />
                  ) : route.screen === "room" && !hass.areas[route.areaId] ? (
                    <Tray>
                      <div className="tray-card flex flex-col items-center gap-3 px-6 py-10 text-center">
                        <h1 className="text-base font-semibold tracking-tight">
                          {t.roomNotFound}
                        </h1>
                        <p className="max-w-sm text-sm text-pretty text-muted-foreground">
                          {t.roomNotFoundDescription}
                        </p>
                        <Button className="mt-1 min-h-11" asChild>
                          <RouteLink route={{ screen: "rooms" }}>
                            {t.roomNotFoundBack}
                          </RouteLink>
                        </Button>
                      </div>
                    </Tray>
                  ) : route.screen === "rooms" ? (
                    <Rooms
                      rooms={cards!}
                      hass={hass}
                      onAction={runAction}
                      isBusy={isBusy}
                    />
                  ) : route.screen === "room" ? (
                    <Room
                      key={route.areaId}
                      areaId={route.areaId}
                      config={config}
                      hass={hass}
                      now={now}
                      onMoreInfo={openMoreInfo}
                      lighting={lighting!}
                      scenesApi={roomScenes}
                      language={hass.language}
                      onAction={runAction}
                      isBusy={isBusy}
                      onCustomize={
                        hass.user.is_admin && configLoaded
                          ? async (entities) => {
                              const { withRoomEntities } = await import(
                                "./config-editor"
                              );
                              await saveSection("rooms", (latest) =>
                                withRoomEntities(
                                  latest,
                                  hass,
                                  route.areaId,
                                  entities,
                                ),
                              );
                            }
                          : undefined
                      }
                    />
                  ) : route.screen === "energy" ? (
                    <Energy hass={hass} config={config} now={now} />
                  ) : route.screen === "vacuum" ? (
                    <Vacuum
                      services={services}
                      servicesError={servicesError}
                      hass={hass}
                      config={config}
                      now={now}
                      onAction={runAction}
                      isBusy={isBusy}
                      onMoreInfo={openMoreInfo}
                      onCustomize={
                        hass.user.is_admin && configLoaded
                          ? (sections) =>
                              saveSection("vacuum", (latest) => ({
                                ...latest,
                                vacuum: { sections },
                              }))
                          : undefined
                      }
                    />
                  ) : route.screen === "system" ? (
                    <System hass={hass} now={now} onMoreInfo={openMoreInfo} />
                  ) : route.screen === "comfort" ? (
                    <Comfort hass={hass} config={config} />
                  ) : route.screen === "garden" ? (
                    <Garden hass={hass} onAction={runAction} isBusy={isBusy} />
                  ) : route.screen === "floorplan" ? (
                    <Floorplan
                      hass={hass}
                      config={config}
                      controllers={controllers}
                      onAction={runAction}
                      isBusy={isBusy}
                      onSave={
                        hass.user.is_admin && configLoaded
                          ? (floorplan, base) =>
                              saveSection("floorplan", (latest) => ({ ...latest, floorplan }), base)
                          : undefined
                      }
                    />
                  ) : (
                    <More
                      hass={hass}
                      config={config}
                      panel={panel}
                      onConfigure={
                        configLoaded || configError
                          ? openConfiguration
                          : undefined
                      }
                      toggleMenu={() =>
                        host.dispatchEvent(
                          new Event("hass-toggle-menu", {
                            bubbles: true,
                            composed: true,
                          }),
                        )
                      }
                    />
                  )}
                </Suspense>
              </ErrorBoundary>
            </div>
          </main>
          <nav className="bottom-nav" aria-label={panel.title ?? t.home}>
            <div className="nav-inner">
              {tabs.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  aria-current={
                    (route.screen === "room"
                      ? "rooms"
                      : route.screen === "vacuum" ||
                          route.screen === "system" ||
                          route.screen === "comfort" ||
                          route.screen === "garden" ||
                          route.screen === "floorplan"
                        ? "more"
                        : route.screen) === key
                      ? "page"
                      : undefined
                  }
                  onClick={() => {
                    navigate(routePath({ screen: key }));
                    setError(null);
                  }}
                >
                  <Icon size={24} strokeWidth={1.7} />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </nav>
        </>
      )}
      {error && (
        <div
          role="alert"
          className="action-toast tray-card flex items-center gap-3 px-4 shadow-lg"
        >
          {error}
          {staleDraft && (
            <button
              type="button"
              className="min-h-11 shrink-0 font-medium underline underline-offset-2"
              onClick={reloadDraft}
            >
              {t.configReloadLatest}
            </button>
          )}
          <button
            type="button"
            className="grid size-11 shrink-0 place-items-center"
            aria-label={t.close}
            onClick={() => setError(null)}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
