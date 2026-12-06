import { WeatherIcon } from "./weather-icon";
import { lazy, Suspense, useId, type ReactNode } from "react";
import { messages } from "../i18n";
import type { HassLike, HomeView, HomeCardView, ServiceAction } from "../types";
import { AlarmCard, PowerCard, VacuumCard } from "./home-status";
import type { SecurityView } from "../security-view";
import type { homeVacuumSummary } from "../home-vacuum-summary";
import { useRoomsEnergyToday } from "./room-grid";
import { RoomLargeCard } from "./room-large-card";
import { hasHomeContent } from "../room-card";
import { cn } from "cn";

const EntitiesCard = lazy(() => import("./home-entities"));
const HomeCycles = lazy(() =>
  import("./cycle-island").then((module) => ({ default: module.HomeCycles })),
);

type ActionProps = {
  language: string;
  onAction: (action: ServiceAction) => void;
  isBusy: (entityId: string) => boolean;
};

type StatusProps = {
  hass: HassLike;
  security: SecurityView;
  vacuum: ReturnType<typeof homeVacuumSummary>;
};

export function Home({
  view,
  now,
  ...props
}: { view: HomeView; now: Date } & ActionProps & StatusProps) {
  const t = messages(props.language);
  return (
    <>
      <header className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <h1 className="text-xl font-semibold tracking-tight">{t.home}</h1>
            <p className="text-muted-foreground">{view.date}</p>
          </div>
          {view.weather && (
            <div className="shrink-0 text-right" aria-label={t.outside}>
              <p className="flex items-center justify-end gap-1.5 text-xl font-semibold tabular-nums">
                <WeatherIcon
                  state={view.weather.state}
                  className="size-5 text-muted-foreground"
                />
                {view.weather.temperature != null
                  ? `${view.weather.temperature}°`
                  : "—"}
              </p>
              <p className="text-muted-foreground">{view.weather.condition}</p>
            </div>
          )}
        </div>
        {view.cycleAppliances.length > 0 && (
          <Suspense fallback={null}>
            <HomeCycles
              hass={props.hass}
              appliances={view.cycleAppliances}
              now={now}
            />
          </Suspense>
        )}
      </header>
      {view.cards.map((card) => (
        <HomeCard key={card.id} view={card} {...props} />
      ))}
    </>
  );
}

function HomeCard({
  view,
  language,
  onAction,
  isBusy,
  hass,
  security,
  vacuum,
}: { view: HomeCardView } & ActionProps & StatusProps) {
  switch (view.type) {
    case "alarm":
      return (
        <AlarmCard
          summary={view.alarm}
          security={security}
          language={language}
        />
      );
    case "vacuum":
      return (
        <VacuumCard summary={view.vacuum} vacuum={vacuum} language={language} />
      );
    case "power":
      return <PowerCard power={view.plugPower} hass={hass} />;
    case "rooms":
      return (
        <RoomsSection
          view={view}
          hass={hass}
          isBusy={isBusy}
          onAction={onAction}
        />
      );
    case "entities":
      return (
        <Suspense fallback={null}>
          <EntitiesCard view={view} isBusy={isBusy} onAction={onAction} />
        </Suspense>
      );
  }
}

function RoomsSection({
  view,
  hass,
  isBusy,
  onAction,
}: { view: Extract<HomeCardView, { type: "rooms" }>; hass: HassLike } & Omit<
  ActionProps,
  "language"
>) {
  const t = messages(hass.language);
  // Automatic selection skips rooms with nothing to show; favorites are explicit.
  const rooms = view.areaIds ? view.rooms : view.rooms.filter(hasHomeContent);
  const toAirOut = rooms.filter((room) => room.co2?.level === "poor").length;
  const today = useRoomsEnergyToday(hass, rooms);
  if (!rooms.length) return null;
  return (
    <Section
      title={t.rooms}
      description={
        toAirOut ? t.roomsToAirOut(toAirOut) : t.lightsOn(view.lightsOn)
      }
      alert={toAirOut > 0}
    >
      <div className="space-y-2">
        {rooms.map((room) => (
          <RoomLargeCard
            key={room.id}
            room={room}
            today={today}
            language={hass.language}
            isBusy={isBusy}
            onAction={onAction}
          />
        ))}
      </div>
    </Section>
  );
}

function Section({
  title,
  description,
  alert,
  children,
}: {
  title: string;
  description?: string;
  alert?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex items-baseline justify-between gap-3 px-1 text-xs text-muted-foreground">
        <h2 id={id} className="font-medium">
          {title}
        </h2>
        {description && (
          <p className={cn("text-right", alert && "font-medium text-air-poor")}>
            {description}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}
