import { Flame, Power, Thermometer } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { cn } from "cn";
import { messages } from "../i18n";
import type { RoomHeater } from "../room-heating";
import type { ServiceAction } from "../types";

// The drawer and its controls load on the first tap, off the Home bundle.
const RoomHeaterDrawer = lazy(() =>
  import("./room-heating").then((module) => ({
    default: module.RoomHeaterDrawer,
  })),
);

export function heaterStatusLabel(heater: RoomHeater, language: string): string {
  const t = messages(language);
  if (!heater.available) return t.unavailable;
  if (heater.off) return t.heatingOff;
  if (heater.heating) return t.heatingActive;
  if (heater.away) return t.heatingAway;
  if (heater.hvacAction === "idle") return t.heatingIdle;
  return t.heatingOn;
}

function summarizeHeaters(heaters: RoomHeater[], language: string) {
  const t = messages(language);
  const available = heaters.filter((h) => h.available);
  if (!available.length) {
    return {
      heating: false,
      off: false,
      unavailable: true,
      text: "—",
    };
  }
  const anyHeating = available.some((h) => h.heating);
  const allOff = available.every((h) => h.off);
  const primary =
    available.find((h) => h.heating) ??
    available.find((h) => !h.off) ??
    available[0];
  const baseText = allOff
    ? t.heatingOff
    : primary.targetDisplay !== null
      ? `→ ${primary.targetDisplay}°`
      : heaterStatusLabel(primary, language);
  const text =
    heaters.length > 1 && !allOff ? `${baseText} · ${heaters.length}` : baseText;
  return {
    heating: anyHeating,
    off: allOff,
    unavailable: false,
    text,
  };
}

/**
 * Compact heating target chip for Home tiles and Pièces large cards.
 * Tapping opens a bottom drawer with large +/- controls and mode selection.
 */
export function RoomHeaterChip({
  roomId,
  roomName,
  roomTemperature,
  heaters,
  language,
  isBusy,
  onAction,
  className,
}: {
  roomId: string;
  roomName: string;
  roomTemperature: string | null;
  heaters: RoomHeater[];
  language: string;
  className?: string;
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => unknown;
}) {
  const [open, setOpen] = useState(false);
  // Stays mounted after the first open, so the drawer can animate closed.
  const [opened, setOpened] = useState(false);
  if (!heaters.length) return null;
  const t = messages(language);
  const summary = summarizeHeaters(heaters, language);
  return (
    <>
      <button
        type="button"
        aria-label={`${t.heatingControls(roomName)} (${summary.text})`}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
        className={cn(
          "relative z-20 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums outline-none transition-[background-color,color,scale] focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 after:absolute after:-inset-x-1.5 after:-inset-y-2.5 after:content-['']",
          summary.heating
            ? "border-heat/20 bg-heat-soft text-heat"
            : "border-border/60 bg-muted text-muted-foreground",
          summary.unavailable && "opacity-60",
          className,
        )}
      >
        {summary.heating ? (
          <Flame className="size-3.5 shrink-0" aria-hidden />
        ) : summary.off ? (
          <Power className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <Thermometer className="size-3.5 shrink-0" aria-hidden />
        )}
        <span>{summary.text}</span>
      </button>
      {opened && (
        <Suspense fallback={null}>
          <RoomHeaterDrawer
            roomId={roomId}
            roomName={roomName}
            roomTemperature={roomTemperature}
            heaters={heaters}
            language={language}
            isBusy={isBusy}
            onAction={onAction}
            open={open}
            onOpenChange={setOpen}
          />
        </Suspense>
      )}
    </>
  );
}
