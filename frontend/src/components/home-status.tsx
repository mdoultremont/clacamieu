import {
  Bot,
  ChevronRight,
  DoorClosed,
  Shield,
  ShieldCheck,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "cn";
import { messages } from "../i18n";
import type { Route } from "../navigation";
import type { SecurityView } from "../security-view";
import { buildPlugPowerView } from "../plug-power-view";
import type { HassLike, HomeData, Tone } from "../types";
import { useEnergyToday } from "../use-energy-today";
import type { homeVacuumSummary } from "../home-vacuum-summary";
import { RouteLink } from "./route-link";
import { PartsLine } from "./parts-line";
import { Tray } from "./tray";

export const toneClass: Record<Tone, string> = {
  idle: "bg-muted text-muted-foreground",
  active: "bg-primary text-primary-foreground",
  alert: "bg-destructive text-white",
};

function StatusCard({
  icon: Icon,
  tone,
  title,
  description,
  route,
  alert,
  info,
  children,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: string;
  /** Several parts wrap between parts, never inside one. */
  description?: string | readonly string[] | null;
  route: Route;
  alert?: ReactNode;
  info?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Tray alert={alert} info={info}>
      <RouteLink
        route={route}
        className="tray-card block space-y-3 p-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-muted/60"
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-lg",
              toneClass[tone],
            )}
          >
            <Icon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{title}</p>
            {typeof description === "string" && description ? (
              <p className="truncate text-sm text-muted-foreground">
                {description}
              </p>
            ) : (
              Array.isArray(description) &&
              description.length > 0 && (
                <PartsLine parts={description} />
              )
            )}
          </div>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </div>
        {children}
      </RouteLink>
    </Tray>
  );
}

function LineText({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <>
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{text}</span>
    </>
  );
}

export function SecurityNotices({
  security,
  language,
}: {
  security: SecurityView;
  language: string;
}) {
  const t = messages(language);
  const { triggeredAlarms, detectors, leaks } = security;
  const urgent = detectors.sensors
    .filter((sensor) => sensor.active)
    .map(
      (sensor) =>
        `${t.detectorAlerts[sensor.deviceClass as keyof typeof t.detectorAlerts]} · ${sensor.name}`,
    );
  urgent.unshift(...triggeredAlarms.map((alarm) => alarm.label));
  if (leaks.alert) urgent.push(leaks.stateSummary);
  const missing = [...detectors.sensors, ...leaks.sensors]
    .filter((sensor) => !sensor.available)
    .map((sensor) => sensor.name);
  if (!urgent.length && !missing.length) return null;
  return (
    <RouteLink
      route={{ screen: "security" }}
      className="block space-y-1 rounded-lg text-sm"
    >
      {urgent.length > 0 && (
        <div
          role="alert"
          className="rounded-lg bg-destructive/10 px-3 py-2 font-semibold text-destructive"
        >
          {urgent.join(" · ")}
        </div>
      )}
      {missing.length > 0 && (
        <div className="rounded-lg bg-muted px-3 py-2">
          {t.securityUnavailable(missing.length)} · {missing.join(", ")}
        </div>
      )}
    </RouteLink>
  );
}

export function AlarmCard({
  summary,
  security,
  language,
}: {
  summary: NonNullable<HomeData["alarm"]>;
  security: SecurityView;
  language: string;
}) {
  const t = messages(language);
  const { openings } = security;
  const open = openings.sensors.filter((sensor) => sensor.active);
  return (
    <StatusCard
      icon={summary.tone === "idle" ? Shield : ShieldCheck}
      tone={summary.tone}
      title={
        security.triggeredAlarms.some((alarm) => alarm.id === summary.id)
          ? t.alarmLabel
          : `${t.alarmLabel} · ${summary.status}`
      }
      description={
        security.alarm?.id === summary.id ? security.alarm.description : null
      }
      route={{ screen: "security" }}
      alert={
        openings.alert && (
          <span className="truncate">
            {open.length === 1
              ? t.namedOpening(open[0].name)
              : openings.stateSummary}
            {openings.unavailableSummary && (
              <span className="text-muted-foreground">
                {" "}
                · {openings.unavailableSummary}
              </span>
            )}
          </span>
        )
      }
      info={
        !openings.alert &&
        openings.sensors.length > 0 && (
          <LineText icon={DoorClosed} text={openings.summary} />
        )
      }
    />
  );
}

export function VacuumCard({
  summary,
  vacuum,
  language,
}: {
  summary: NonNullable<HomeData["vacuum"]>;
  vacuum: ReturnType<typeof homeVacuumSummary>;
  language: string;
}) {
  const t = messages(language);
  const description = [
    summary.battery !== null ? t.battery(summary.battery) : null,
    summary.tone === "active" ? vacuum?.currentRoom : null,
    summary.tone !== "active" && vacuum?.lastCleaned
      ? t.lastCleaned(vacuum.lastCleaned)
      : null,
  ].filter((part): part is string => !!part);
  const low = vacuum?.maintenance.items.filter((item) => item.flagged) ?? [];
  const alert = [
    summary.tone === "alert" ? summary.state : null,
    vacuum?.station?.alert,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <StatusCard
      icon={Bot}
      tone={summary.tone}
      title={`${summary.name} · ${summary.state}`}
      description={description}
      route={{ screen: "vacuum" }}
      alert={alert && <span className="truncate">{alert}</span>}
      info={
        low.length > 0 && (
          <LineText
            icon={Wrench}
            text={[
              t.maintenance,
              ...low.map((item) => `${item.name} ${item.value}`),
            ].join(" · ")}
          />
        )
      }
    >
      {vacuum?.progress != null && (
        <div className="space-y-1.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${vacuum.progress}%` }}
            />
          </div>
          <p className="text-xs tabular-nums text-muted-foreground">
            {t.cleaningProgress(vacuum.progress)}
          </p>
        </div>
      )}
    </StatusCard>
  );
}

export function PowerCard({
  power,
  hass,
}: {
  power: NonNullable<HomeData["plugPower"]>;
  hass: HassLike;
}) {
  const t = messages(hass.language);
  const today = useEnergyToday(
    hass,
    power.plugs.flatMap((plug) => (plug.energyId ? [plug.energyId] : [])),
  );
  const view = buildPlugPowerView(power.plugs, today, hass.language);
  const rows = [
    ...view.rows,
    ...(view.others
      ? [{ ...view.others, name: `+ ${t.otherPlugs(view.others.count)}` }]
      : []),
  ];
  return (
    <Tray>
      <RouteLink
        route={{ screen: "energy" }}
        className="tray-card block space-y-3 p-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-muted/60"
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-lg",
              toneClass.idle,
            )}
          >
            <Zap className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{t.energy}</p>
            <p className="truncate text-sm tabular-nums text-muted-foreground">
              {view.today
                ? t.todayEnergy(view.today)
                : view.watts
                  ? t.plugsRunning(view.running)
                  : t.unavailable}
            </p>
          </div>
          <p className="shrink-0 text-xl font-semibold tracking-tight tabular-nums">
            {view.watts ?? "—"}
          </p>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </div>
        {rows.length > 0 && (
          <div
            className={cn(
              "grid items-center gap-x-3 text-sm tabular-nums",
              view.tracksEnergy
                ? "grid-cols-[auto_minmax(0,1fr)_auto_auto]"
                : "grid-cols-[auto_minmax(0,1fr)_auto]",
            )}
          >
            {view.tracksEnergy && (
              <>
                <span className="col-span-2" />
                <span className="text-right text-xs text-muted-foreground">
                  {t.plugsNow}
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  {t.today}
                </span>
              </>
            )}
            {rows.map((row, index) => (
              <Fragment key={index}>
                <span
                  aria-hidden
                  className={cn(
                    "mt-2 size-1.5 rounded-full",
                    row.running ? "bg-running" : "bg-muted-foreground/30",
                  )}
                />
                <span
                  className={cn(
                    "mt-2 truncate",
                    "count" in row && "text-muted-foreground",
                  )}
                >
                  {row.name}
                </span>
                <span
                  className={cn(
                    "mt-2 text-right",
                    !row.running && "text-muted-foreground",
                  )}
                >
                  {row.watts ?? "—"}
                </span>
                {view.tracksEnergy && (
                  <span className="mt-2 text-right text-muted-foreground">
                    {row.today ?? "—"}
                  </span>
                )}
                {view.tracksEnergy && (
                  <span
                    aria-hidden
                    className="col-start-2 col-end-[-1] mt-1 h-1 overflow-hidden rounded-full bg-muted"
                  >
                    <span
                      className={cn(
                        "block h-full rounded-full transition-[width] duration-500",
                        row.running ? "bg-glow" : "bg-muted-foreground/30",
                      )}
                      style={{ width: `${(row.share ?? 0) * 100}%` }}
                    />
                  </span>
                )}
              </Fragment>
            ))}
          </div>
        )}
      </RouteLink>
    </Tray>
  );
}
