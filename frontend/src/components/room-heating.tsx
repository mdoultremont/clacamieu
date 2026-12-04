import { Flame, Minus, Plus, Power, Thermometer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { messages } from "../i18n";
import {
  buildSetTemperatureAction,
  formatHeaterTemp,
  roundHeaterTemp,
  type HeaterModeOption,
  type RoomHeater,
} from "../room-heating";
import type { ServiceAction } from "../types";
import { RouteLink } from "./route-link";
import { Tray } from "./tray";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "./ui/drawer";

type ActionProps = {
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => unknown;
};

const STEP_DEBOUNCE_MS = 350;
/** How long a sent target stands in for a valve that stays silent. */
const COMMIT_SETTLE_MS = 30_000;

function heaterStatusLabel(heater: RoomHeater, language: string): string {
  const t = messages(language);
  if (!heater.available) return t.unavailable;
  if (heater.off) return t.heatingOff;
  if (heater.heating) return t.heatingActive;
  if (heater.away) return t.heatingAway;
  if (heater.hvacAction === "idle") return t.heatingIdle;
  return t.heatingOn;
}

function modeLabel(mode: HeaterModeOption["key"], language: string): string {
  const t = messages(language);
  switch (mode) {
    case "normal":
      return t.heatingModeNormal;
    case "away":
      return t.heatingModeAway;
    case "off":
      return t.heatingModeOff;
  }
}

function sameTemperature(
  formattedRoomTemp: string | null,
  valveTemp: number | null,
): boolean {
  if (formattedRoomTemp === null || valveTemp === null) return false;
  const parsed = Number(formattedRoomTemp.replace(",", "."));
  return Number.isFinite(parsed) && Math.abs(parsed - valveTemp) < 0.05;
}

/**
 * Accumulates rapid +/- taps locally and commits one debounced set_temperature call,
 * so slow-reporting radiator valves never drop intermediate taps.
 */
function useOptimisticTarget(
  heater: RoomHeater,
  language: string,
  onAction: (action: ServiceAction) => unknown,
) {
  const [pending, setPending] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<{ value: number; dir: "up" | "down" } | null>(null);
  // The target last sent, which the valve has yet to report. Steps build on it.
  const committed = useRef<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;

  const forgetCommit = () => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = null;
    committed.current = null;
  };

  const cancel = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    forgetCommit();
    pendingRef.current = null;
    setPending(null);
  };

  useEffect(() => {
    if (heater.off || !heater.available) {
      cancel();
      return;
    }
    // The valve spoke, so its target is the truth again.
    forgetCommit();
    if (!timer.current) {
      setPending(null);
      pendingRef.current = null;
    }
  }, [heater.targetTemperature, heater.off, heater.available]);

  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current);
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        if (pendingRef.current) {
          const { value, dir } = pendingRef.current;
          pendingRef.current = null;
          onActionRef.current(
            buildSetTemperatureAction(heater, value, dir, language),
          );
        }
      }
    },
    // Flush only on unmount; heater identity is stable for a mounted control.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const effective = pending ?? heater.targetTemperature;
  const canStep = heater.available && !heater.off && effective !== null;
  const lower = canStep
    ? Math.max(heater.minTemp, roundHeaterTemp(effective - heater.step, heater.step))
    : null;
  const higher = canStep
    ? Math.min(heater.maxTemp, roundHeaterTemp(effective + heater.step, heater.step))
    : null;
  const canStepDown = lower !== null && lower < effective!;
  const canStepUp = higher !== null && higher > effective!;

  const step = (direction: "up" | "down") => {
    const base =
      pendingRef.current?.value ?? committed.current ?? heater.targetTemperature;
    if (!heater.available || heater.off || base === null) return;
    const rawNext =
      direction === "up"
        ? Math.min(heater.maxTemp, roundHeaterTemp(base + heater.step, heater.step))
        : Math.max(heater.minTemp, roundHeaterTemp(base - heater.step, heater.step));
    if (rawNext === base) return;
    setPending(rawNext);
    pendingRef.current = { value: rawNext, dir: direction };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const commit = pendingRef.current;
      pendingRef.current = null;
      if (!commit) return;
      const release = () => {
        if (committed.current !== commit.value) return;
        forgetCommit();
        if (!timer.current) setPending(null);
      };
      committed.current = commit.value;
      if (settle.current) clearTimeout(settle.current);
      settle.current = setTimeout(release, COMMIT_SETTLE_MS);
      Promise.resolve(
        onActionRef.current(
          buildSetTemperatureAction(heater, commit.value, commit.dir, language),
        ),
      ).then((ok) => {
        if (ok === false) release();
      });
    }, STEP_DEBOUNCE_MS);
  };

  return {
    display: formatHeaterTemp(effective, language),
    canStepDown,
    canStepUp,
    stepDown: () => step("down"),
    stepUp: () => step("up"),
    cancel,
  };
}

function StatusPill({
  heater,
  language,
}: {
  heater: RoomHeater;
  language: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium",
        heater.heating
          ? "bg-heat-soft text-heat"
          : "bg-muted text-muted-foreground",
      )}
    >
      {heater.heating && <Flame className="size-3.5 shrink-0" aria-hidden />}
      {heaterStatusLabel(heater, language)}
    </span>
  );
}

function ModeBar({
  modes,
  language,
  isBusy,
  onAction,
}: {
  modes: HeaterModeOption[];
  language: string;
} & ActionProps) {
  if (modes.length < 2) return null;
  const t = messages(language);
  return (
    <div
      role="group"
      aria-label={t.heatingModeLabel}
      className="flex gap-1 rounded-[10px] bg-muted p-[3px]"
    >
      {modes.map((option) => (
        <button
          key={option.key}
          type="button"
          aria-pressed={option.active}
          disabled={isBusy(option.action.entityId) || option.active || option.disabled}
          onClick={() => onAction(option.action)}
          className={cn(
            "min-h-10 flex-1 rounded-[8px] px-2 text-[0.8125rem] outline-none transition-[background-color,color,box-shadow] focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default",
            option.active
              ? "bg-card font-medium text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.08)]"
              : "text-muted-foreground hover:text-foreground",
            option.disabled && "opacity-40",
          )}
        >
          {modeLabel(option.key, language)}
        </button>
      ))}
    </div>
  );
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
} & ActionProps) {
  const [open, setOpen] = useState(false);
  if (!heaters.length) return null;
  const t = messages(language);
  const summary = summarizeHeaters(heaters, language);
  const single = heaters.length === 1 ? heaters[0] : null;
  const showValveTemp =
    single &&
    single.currentDisplay !== null &&
    !sameTemperature(roomTemperature, single.currentTemperature);
  const subtitle = single
    ? [
        roomTemperature !== null ? t.heatingRoomTemp(roomTemperature) : null,
        showValveTemp ? t.heatingValveTemp(single.currentDisplay!) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : roomTemperature !== null
      ? t.heatingRoomTemp(roomTemperature)
      : "";

  return (
    <>
      <button
        type="button"
        aria-label={`${t.heatingControls(roomName)} (${summary.text})`}
        onClick={() => setOpen(true)}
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
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent className="config-drawer">
          <DrawerHeader className="group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <DrawerTitle className="truncate text-base">
                  {roomName}
                </DrawerTitle>
                {subtitle && (
                  <DrawerDescription className="mt-0.5 tabular-nums">
                    {subtitle}
                  </DrawerDescription>
                )}
              </div>
              {single && <StatusPill heater={single} language={language} />}
            </div>
          </DrawerHeader>
          <DrawerBody>
            {single ? (
              <DrawerHeaterControls
                heater={single}
                language={language}
                isBusy={isBusy}
                onAction={onAction}
              />
            ) : (
              <div className="space-y-3">
                {heaters.map((heater) => (
                  <div
                    key={heater.id}
                    className="space-y-3 rounded-xl border border-border/60 bg-card p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-medium">
                          {heater.name}
                        </p>
                        {heater.currentDisplay !== null &&
                          !sameTemperature(
                            roomTemperature,
                            heater.currentTemperature,
                          ) && (
                            <p className="text-xs tabular-nums text-muted-foreground">
                              {t.heatingValveTemp(heater.currentDisplay)}
                            </p>
                          )}
                      </div>
                      <StatusPill heater={heater} language={language} />
                    </div>
                    <DrawerHeaterControls
                      heater={heater}
                      language={language}
                      isBusy={isBusy}
                      onAction={onAction}
                    />
                  </div>
                ))}
              </div>
            )}
            <div className="text-center">
              <RouteLink
                route={{ screen: "room", areaId: roomId }}
                onClick={() => setOpen(false)}
                className="inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {t.heatingOpenRoom}
              </RouteLink>
            </div>
          </DrawerBody>
        </DrawerContent>
      </Drawer>
    </>
  );
}

function DrawerHeaterControls({
  heater,
  language,
  isBusy,
  onAction,
}: {
  heater: RoomHeater;
  language: string;
} & ActionProps) {
  const t = messages(language);
  const stepper = useOptimisticTarget(heater, language, onAction);
  const inactive = heater.off || !heater.available;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 py-1">
        <button
          type="button"
          aria-label={t.heatingLower(heater.name)}
          disabled={!stepper.canStepDown}
          onClick={stepper.stepDown}
          className="grid size-16 shrink-0 place-items-center rounded-[18px] border border-border/60 bg-card text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] outline-none transition-[background-color,scale] focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-40"
        >
          <Minus className="size-6" />
        </button>
        <div className="min-w-0 text-center">
          <p
            className={cn(
              "font-semibold leading-none tabular-nums",
              inactive
                ? "text-2xl text-muted-foreground"
                : "text-[2.75rem] tracking-[-0.04em]",
              !inactive && heater.heating && "text-heat",
            )}
          >
            {heater.off
              ? t.heatingOff
              : stepper.display !== null
                ? `${stepper.display}°`
                : "—"}
          </p>
          {!inactive && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              {t.heatingTarget}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-label={t.heatingRaise(heater.name)}
          disabled={!stepper.canStepUp}
          onClick={stepper.stepUp}
          className="grid size-16 shrink-0 place-items-center rounded-[18px] border border-border/60 bg-card text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.06)] outline-none transition-[background-color,scale] focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-40"
        >
          <Plus className="size-6" />
        </button>
      </div>
      <ModeBar
        modes={heater.modes}
        language={language}
        isBusy={isBusy}
        onAction={(action) => {
          stepper.cancel();
          return onAction(action);
        }}
      />
    </div>
  );
}

/**
 * Full heating section for the Room page (Direction A card layout).
 */
export function RoomHeatingSection({
  heaters,
  language,
  isBusy,
  onAction,
  onMoreInfo,
}: {
  heaters: RoomHeater[];
  language: string;
  onMoreInfo: (entityId: string) => void;
} & ActionProps) {
  if (!heaters.length) return null;
  const t = messages(language);
  return (
    <section className="space-y-2" aria-label={t.heating}>
      <h2 className="px-1 text-xs font-medium text-muted-foreground">
        {t.heating}
      </h2>
      <div className="space-y-2">
        {heaters.map((heater) => (
          <RoomHeaterCard
            key={heater.id}
            heater={heater}
            language={language}
            isBusy={isBusy}
            onAction={onAction}
            onMoreInfo={onMoreInfo}
          />
        ))}
      </div>
    </section>
  );
}

function RoomHeaterCard({
  heater,
  language,
  isBusy,
  onAction,
  onMoreInfo,
}: {
  heater: RoomHeater;
  language: string;
  onMoreInfo: (entityId: string) => void;
} & ActionProps) {
  const t = messages(language);
  const stepper = useOptimisticTarget(heater, language, onAction);
  const inactive = heater.off || !heater.available;
  return (
    <Tray>
      <div className="tray-card flex flex-col gap-3.5 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onMoreInfo(heater.id)}
            className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <p className="truncate font-medium">{heater.name}</p>
            {heater.currentDisplay !== null && (
              <p className="truncate text-[0.8125rem] tabular-nums text-muted-foreground">
                {t.heatingValveTemp(heater.currentDisplay)}
              </p>
            )}
          </button>
          <StatusPill heater={heater} language={language} />
        </div>
        <div className="flex items-center justify-between rounded-2xl bg-muted p-1">
          <button
            type="button"
            aria-label={t.heatingLower(heater.name)}
            disabled={!stepper.canStepDown}
            onClick={stepper.stepDown}
            className="grid size-[52px] shrink-0 place-items-center rounded-[14px] bg-card text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.08)] outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-40"
          >
            <Minus className="size-5" />
          </button>
          <span
            className={cn(
              "px-2 font-semibold leading-none tabular-nums",
              inactive
                ? "text-xl text-muted-foreground"
                : "text-[2rem] tracking-[-0.03em]",
              !inactive && heater.heating && "text-heat",
            )}
          >
            {heater.off
              ? t.heatingOff
              : stepper.display !== null
                ? `${stepper.display}°`
                : "—"}
          </span>
          <button
            type="button"
            aria-label={t.heatingRaise(heater.name)}
            disabled={!stepper.canStepUp}
            onClick={stepper.stepUp}
            className="grid size-[52px] shrink-0 place-items-center rounded-[14px] bg-card text-foreground shadow-[0_1px_2px_oklch(0_0_0/0.08)] outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-40"
          >
            <Plus className="size-5" />
          </button>
        </div>
        <ModeBar
          modes={heater.modes}
          language={language}
          isBusy={isBusy}
          onAction={(action) => {
            stepper.cancel();
            return onAction(action);
          }}
        />
      </div>
    </Tray>
  );
}
