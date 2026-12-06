import {
  BatteryLow,
  CloudFog,
  Droplet,
  Lightbulb,
  LightbulbOff,
  Power,
  Wind,
  WifiOff,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { messages } from "../i18n";
import {
  buildRoomFooter,
  hasDeviceMarks,
  type RoomCard as RoomCardData,
  type RoomFooterItem,
  type RoomFooterKind,
} from "../room-card";
import type { ServiceAction } from "../types";
import { areaIcon } from "./area-icon";
import { RoomHeaterChip } from "./room-heater-chip";
import { prefetchRoom } from "../prefetch";
import { RouteLink } from "./route-link";
import { Tray, TrayLine } from "./tray";

export function RoomCard({
  room,
  today,
  language,
  isBusy,
  onAction,
}: {
  room: RoomCardData;
  today: Record<string, number | null> | null;
  language: string;
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => unknown;
}) {
  const t = messages(language);
  return (
    <Tray className="relative">
      <RouteLink
        route={{ screen: "room", areaId: room.id }}
        aria-label={t.openRoom(room.name)}
        onPointerDown={prefetchRoom}
        className="absolute inset-0 z-10 rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-foreground/5"
      />
      <div className="tray-card flex flex-1 flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <RoomLightButton
            room={room}
            language={language}
            isBusy={isBusy}
            onAction={onAction}
          />
          {room.temperature !== null && (
            <span className="text-xl font-semibold tracking-tight tabular-nums">
              {room.temperature}°
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <p className="min-w-24 flex-1 truncate font-medium">{room.name}</p>
          {room.heaters.length > 0 && (
            <RoomHeaterChip
              roomId={room.id}
              roomName={room.name}
              roomTemperature={room.temperature}
              heaters={room.heaters}
              language={language}
              isBusy={isBusy}
              onAction={onAction}
              className="ml-auto"
            />
          )}
        </div>
      </div>
      <RoomFooter
        items={buildRoomFooter(room, today, language)}
        marks={(detail) => (
          <RoomMarks room={room} language={language} detail={detail} />
        )}
        marksKey={`${room.offline}|${room.battery?.value}|${room.battery?.level}`}
      />
    </Tray>
  );
}

/** The room icon, which toggles the room's lights when it has any. */
export function RoomLightButton({
  room,
  language,
  isBusy,
  onAction,
}: {
  room: RoomCardData;
  language: string;
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => unknown;
}) {
  const t = messages(language);
  const { lighting } = room;
  const Icon = areaIcon(room.icon);
  if (!lighting)
    return (
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted/60 text-muted-foreground">
        <Icon className="size-[1.125rem]" />
      </span>
    );
  return (
    <button
      type="button"
      aria-label={t.roomLights(room.name)}
      aria-pressed={lighting.on}
      disabled={isBusy(lighting.entityId) || !lighting.available}
      onClick={() => onAction(lighting.toggle)}
      className={cn(
        // The icon stays 36 px; its tap area reaches 44 px.
        "relative z-20 grid size-9 shrink-0 place-items-center rounded-lg outline-none after:absolute after:-inset-1 transition-[background-color,color,box-shadow,scale] duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-60",
        lighting.on
          ? "bg-glow text-glow-foreground shadow-[0_6px_18px_-8px_var(--glow)]"
          : "border border-border/80 bg-secondary/70 text-muted-foreground",
      )}
    >
      {lighting.available ? (
        <Icon className="size-[1.125rem]" />
      ) : (
        <LightbulbOff className="size-[1.125rem]" />
      )}
      {lighting.available && (
        <span
          data-light-cue
          aria-hidden
          className={cn(
            "absolute -right-1 -bottom-1 grid size-3.5 place-items-center rounded-full border border-card",
            lighting.on
              ? "bg-glow-foreground text-glow"
              : "bg-muted-foreground text-card",
          )}
        >
          <Power className="size-2" strokeWidth={3.5} />
        </span>
      )}
    </button>
  );
}

/** The room's offline devices and low battery, at the end of its tray line. */
export function RoomMarks({
  room,
  language,
  detail = "full",
  className,
}: {
  room: RoomCardData;
  language: string;
  /** How much text sits beside the icons; their labels always say it all. */
  detail?: MarkDetail;
  className?: string;
}) {
  const t = messages(language);
  if (!hasDeviceMarks(room)) return null;
  return (
    <div className={cn("flex shrink-0 items-center gap-2.5", detail === "icons" && "gap-1", className)}>
      {room.offline > 0 && !(detail === "bare" && room.battery && room.battery.level <= 10) && (
        <Mark
          icon={WifiOff}
          label={t.devicesOffline(room.offline)}
          text={detail === "full" ? String(room.offline) : null}
        />
      )}
      {room.battery && (
        <Mark
          icon={BatteryLow}
          label={t.lowBattery(room.battery.value)}
          text={
            room.battery.level <= 10 || (detail !== "bare" && detail !== "icons")
              ? room.battery.value
              : null
          }
          className={
            room.battery.level <= 10 || detail !== "full"
              ? "text-destructive"
              : undefined
          }
        />
      )}
    </div>
  );
}

function Mark({
  icon: Icon,
  label,
  text,
  className,
}: {
  icon: LucideIcon;
  label: string;
  text: string | null;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn("flex items-center gap-1", className)}
    >
      <Icon className="size-3.5" aria-hidden />
      {text !== null && <span aria-hidden>{text}</span>}
    </span>
  );
}

const footerIcons: Partial<Record<RoomFooterKind, LucideIcon>> = {
  humidity: Droplet,
  co2: Wind,
  pm25: CloudFog,
  power: Zap,
  lights: Lightbulb,
  lightsOff: Lightbulb,
};

/**
 * Indices of the items that fit in `available` pixels, in display order.
 * Alerts claim space first; the rest fill in order until one does not fit.
 * The first claimed item always stays, ellipsized if it is too wide.
 */
export function fitFooterItems(
  alerts: boolean[],
  widths: number[],
  gap: number,
  available: number,
): number[] {
  const order = [
    ...alerts.flatMap((alert, index) => (alert ? [index] : [])),
    ...alerts.flatMap((alert, index) => (alert ? [] : [index])),
  ];
  const kept: number[] = [];
  let used = 0;
  for (const index of order) {
    const width = widths[index] + (kept.length ? gap : 0);
    if (kept.length && used + width > available) break;
    kept.push(index);
    used += width;
  }
  return kept.sort((a, b) => a - b);
}

/** The marks from widest to narrowest: all text, no offline count, icons with critical battery levels, then critical battery alone or bare icons. */
export const markDetails = ["full", "count", "icons", "bare"] as const;
export type MarkDetail = (typeof markDetails)[number];

/**
 * The widest form of the marks that leaves the first reading whole, or the
 * narrowest when none does. `free` is the tray line's inner width, `gap` the
 * space it keeps between the readings and the marks, and `markWidths` the
 * width of each form in the order of `markDetails`.
 */
export function fitMarkDetail(
  alerts: boolean[],
  widths: number[],
  free: number,
  markWidths: number[],
  gap = 0,
): MarkDetail {
  if (!widths.length) return "full";
  const first = widths[Math.max(0, alerts.indexOf(true))];
  const index = markWidths.findIndex(
    (marks) => first <= free - marksSpace(marks, gap),
  );
  return markDetails[index < 0 ? markDetails.length - 1 : index];
}

/** What the marks take from the line: their width and the gap before them. */
const marksSpace = (marks: number, gap: number) => (marks > 0 ? marks + gap : 0);

export function RoomFooter({
  items,
  marks,
  marksKey,
}: {
  items: RoomFooterItem[];
  marks: (detail: MarkDetail) => ReactNode;
  /** Changes with what the marks show, so the line is measured again. */
  marksKey: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const markRulers = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<number[] | null>(null);
  const [detail, setDetail] = useState<MarkDetail>("full");
  const key = JSON.stringify(items);
  useLayoutEffect(() => {
    const fit = () => {
      if (!row.current || !ruler.current) return;
      // Rounded up: a reading a fraction of a pixel too wide still gets cut.
      const widths = [...ruler.current.children].map((child) =>
        Math.ceil(child.getBoundingClientRect().width),
      );
      const alerts = items.map((item) => item.alert);
      const markWidths = [...(markRulers.current?.children ?? [])].map(
        (child) => Math.ceil(child.getBoundingClientRect().width),
      );
      // The tray line between its paddings, whichever form the marks show in.
      const style = getComputedStyle(row.current);
      const free =
        row.current.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0);
      const gap = parseFloat(style.columnGap) || 0;
      const nextDetail = fitMarkDetail(alerts, widths, free, markWidths, gap);
      const next = fitFooterItems(
        alerts,
        widths,
        parseFloat(getComputedStyle(ruler.current).columnGap) || 0,
        free -
          marksSpace(markWidths[markDetails.indexOf(nextDetail)] ?? 0, gap),
      );
      setDetail(nextDetail);
      setShown((current) =>
        current?.join() === next.join() ? current : next,
      );
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row.current!);
    observer.observe(ruler.current!);
    observer.observe(markRulers.current!);
    return () => observer.disconnect();
  }, [key, marksKey]);
  const visible = shown
    ? shown.map((index) => items[index]).filter(Boolean)
    : items;
  return (
    <TrayLine ref={row} className="gap-2 tabular-nums">
      <div className="relative flex min-w-0 flex-1 items-center gap-3">
        <div
          ref={ruler}
          aria-hidden
          className="invisible absolute flex gap-3 whitespace-nowrap"
        >
          {items.map((item, index) => (
            <FooterItem key={index} item={item} />
          ))}
        </div>
        <div
          ref={markRulers}
          aria-hidden
          className="invisible absolute flex gap-3 whitespace-nowrap"
        >
          {markDetails.map((form) => (
            <div key={form} className="shrink-0">
              {marks(form)}
            </div>
          ))}
        </div>
        {visible.map((item) => (
          <FooterItem key={item.kind} item={item} />
        ))}
      </div>
      <div className="shrink-0 empty:hidden">
        {marks(detail)}
      </div>
    </TrayLine>
  );
}

export function FooterItem({ item }: { item: RoomFooterItem }) {
  const Icon = footerIcons[item.kind];
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1",
        item.alert && "font-medium text-destructive",
        item.kind === "noSensors" && "opacity-60",
      )}
    >
      {Icon && <Icon className="size-3.5 shrink-0" />}
      <span className="truncate">{item.text}</span>
    </span>
  );
}
