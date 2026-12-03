import { DoorOpen, Map as MapIcon, Pencil, ZoomOut } from "lucide-react";
import { useId, useRef, useState, type CSSProperties } from "react";
import { cn } from "cn";
import {
  buildFloorplanView,
  defaultFloorplan,
  floorplanLayers,
  formatMeters,
  frameRect,
  frameSize,
  markerLayer,
  roomAt,
  thermalTint,
  type FloorplanFloorView,
  type FloorplanLayer,
  type FloorplanMarkerView,
  type FloorplanRoomView,
} from "../floorplan-view";
import { messages } from "../i18n";
import type {
  DashboardConfig,
  FloorplanConfig,
  HassLike,
  ServiceAction,
} from "../types";
import { BackLink } from "./back-link";
import { FloorplanEditor } from "./floorplan-editor";
import { markerIcons } from "./floorplan-icons";
import { RouteLink } from "./route-link";
import { Tray } from "./tray";
import { Button } from "./ui/button";
import { Segmented, SegmentedItem } from "./ui/segmented";
import { useMapZoom } from "./vacuum";

type Act = (action: ServiceAction) => Promise<boolean>;

export function Floorplan({
  hass,
  config,
  busy,
  error,
  onAction,
  onSave,
}: {
  hass: HassLike;
  config: DashboardConfig;
  busy: boolean;
  error: string | null;
  onAction: Act;
  /** Saves the plan; absent for non-admins. */
  onSave?: (floorplan: FloorplanConfig) => Promise<void>;
}) {
  const t = messages(hass.language);
  const [draft, setDraft] = useState<FloorplanConfig | null>(null);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [layer, setLayer] = useState<FloorplanLayer>("lights");
  if (draft && onSave)
    return (
      <FloorplanEditor
        hass={hass}
        config={config}
        initial={draft}
        initialFloorId={floorId}
        onCancel={() => setDraft(null)}
        onSave={async (floorplan) => {
          await onSave(floorplan);
          setDraft(null);
        }}
      />
    );
  const view = buildFloorplanView(hass, config);
  const floor =
    view.floors.find((entry) => entry.id === floorId) ?? view.floors[0];
  return (
    <>
      <header className="space-y-2">
        <BackLink fallback={{ screen: "more" }} language={hass.language} />
        <div className="flex items-center justify-between gap-2">
          <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight">
            {t.floorplan}
          </h1>
          {onSave && floor && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 text-muted-foreground"
              aria-label={t.floorplanEdit}
              title={t.floorplanEdit}
              onClick={() => setDraft(config.floorplan ?? { floors: [] })}
            >
              <Pencil />
            </Button>
          )}
        </div>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!floor ? (
        <Tray>
          <div className="tray-card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid size-11 place-items-center rounded-xl bg-muted text-muted-foreground">
              <MapIcon className="size-5" />
            </span>
            <h2 className="text-base font-semibold tracking-tight">
              {t.floorplanEmptyTitle}
            </h2>
            <p className="max-w-sm text-sm text-pretty text-muted-foreground">
              {t.floorplanEmptyDescription}
              {!onSave && ` ${t.floorplanEmptyViewer}`}
            </p>
            {onSave && (
              <Button
                className="mt-1 min-h-11"
                onClick={() => setDraft(defaultFloorplan(hass))}
              >
                {t.floorplanCreate}
              </Button>
            )}
          </div>
        </Tray>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {view.floors.length > 1 && (
              <Segmented
                className="max-w-full flex-wrap"
                aria-label={t.floorplanFloors}
                value={floor.id}
                onValueChange={setFloorId}
              >
                {view.floors.map((entry) => (
                  <SegmentedItem
                    key={entry.id}
                    value={entry.id}
                    className="min-h-9 flex-none"
                  >
                    {entry.name}
                  </SegmentedItem>
                ))}
              </Segmented>
            )}
            <Segmented
              className="max-w-full flex-wrap"
              aria-label={t.floorplanLayer}
              value={layer}
              onValueChange={(value) => setLayer(value as FloorplanLayer)}
            >
              {floorplanLayers.map((value) => (
                <SegmentedItem
                  key={value}
                  value={value}
                  className="min-h-9 flex-none"
                >
                  {t.floorplanLayers[value]}
                </SegmentedItem>
              ))}
            </Segmented>
          </div>
          <FloorCanvas
            floor={floor}
            layer={layer}
            language={hass.language}
            busy={busy}
            onAction={onAction}
          />
        </>
      )}
    </>
  );
}

const thermalColors = {
  cool: "oklch(0.68 0.13 245)",
  warm: "oklch(0.7 0.17 45)",
};

function roomTone(room: FloorplanRoomView): "open" | "motion" | null {
  return room.open ? "open" : room.motion ? "motion" : null;
}

function roomFill(room: FloorplanRoomView, layer: FloorplanLayer): string {
  const tint = (color: string, percent: number) =>
    `color-mix(in oklab, ${color} ${percent}%, var(--card))`;
  if (layer === "climate") {
    const thermal = thermalTint(room.temperature?.value ?? null);
    if (thermal)
      return tint(
        thermalColors[thermal.tone],
        Math.round(6 + 26 * thermal.strength),
      );
  }
  if (layer === "security") {
    const tone = roomTone(room);
    if (tone === "open") return tint("var(--destructive)", 16);
    if (tone === "motion") return tint("var(--air-fair)", 20);
  }
  return "var(--card)";
}

function FloorCanvas({
  floor,
  layer,
  language,
  busy,
  onAction,
}: {
  floor: FloorplanFloorView;
  layer: FloorplanLayer;
  language: string;
  busy: boolean;
  onAction: Act;
}) {
  const t = messages(language);
  const ref = useRef<HTMLDivElement>(null);
  const [resets, setResets] = useState(0);
  const zoom = useMapZoom(ref, true, `${floor.id}:${resets}`);
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { bounds } = floor;
  const markers = floor.markers.filter(
    (marker) => (markerLayer[marker.kind] ?? layer) === layer,
  );
  const glows =
    layer === "lights"
      ? floor.markers.flatMap((marker, index) =>
          marker.kind === "light" && marker.active && marker.brightness
            ? [{ marker, index, brightness: marker.brightness }]
            : [],
        )
      : [];
  return (
    <Tray>
      <div
        ref={ref}
        className="tray-card relative overflow-hidden bg-muted/60 select-none"
        style={{ touchAction: zoom.scale > 1 ? "none" : "pan-y" }}
      >
        <div
          className="origin-top-left"
          style={{
            transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
          }}
        >
          <div className="relative mx-auto w-full" style={frameSize(bounds, "70dvh")}>
            <svg
              role="img"
              aria-label={floor.name}
              viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
              className="absolute inset-0 size-full"
            >
              <defs>
                {floor.rooms.map((room, index) => (
                  <clipPath key={room.id} id={`${id}-room-${index}`}>
                    <rect
                      x={room.x}
                      y={room.y}
                      width={room.width}
                      height={room.height}
                    />
                  </clipPath>
                ))}
                {glows.map(({ marker, index, brightness }) => (
                  <radialGradient key={marker.entityId} id={`${id}-glow-${index}`}>
                    <stop
                      offset="0"
                      stopColor={marker.lightColor ?? undefined}
                      stopOpacity={0.3 + 0.5 * brightness}
                    />
                    <stop
                      offset="1"
                      stopColor={marker.lightColor ?? undefined}
                      stopOpacity="0"
                    />
                  </radialGradient>
                ))}
              </defs>
              {floor.rooms.map((room) => (
                <rect
                  key={room.id}
                  x={room.x}
                  y={room.y}
                  width={room.width}
                  height={room.height}
                  fill={roomFill(room, layer)}
                />
              ))}
              {glows.map(({ marker, index, brightness }) => {
                const room = roomAt(floor.rooms, marker.x, marker.y);
                return (
                  <circle
                    key={marker.entityId}
                    data-glow={marker.entityId}
                    cx={marker.x}
                    cy={marker.y}
                    r={1.5 + 2.5 * brightness}
                    fill={`url(#${id}-glow-${index})`}
                    // A wall stops the light, so the glow stays in its room.
                    clipPath={
                      room
                        ? `url(#${id}-room-${floor.rooms.indexOf(room)})`
                        : undefined
                    }
                  />
                );
              })}
              {floor.rooms.map((room) => {
                const tone = layer === "security" ? roomTone(room) : null;
                return (
                  <rect
                    key={room.id}
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    fill="none"
                    stroke={
                      tone === "open"
                        ? "var(--destructive)"
                        : tone === "motion"
                          ? "var(--air-fair)"
                          : "var(--foreground)"
                    }
                    strokeOpacity={tone ? 1 : 0.75}
                    strokeWidth="2"
                    strokeLinejoin="miter"
                    vectorEffect="non-scaling-stroke"
                    shapeRendering="crispEdges"
                  />
                );
              })}
            </svg>
            {floor.rooms.map((room) => (
              <div
                key={room.id}
                className="pointer-events-none absolute"
                style={frameRect(bounds, room)}
              >
                <div
                  className="flex origin-top-left flex-col items-center justify-center gap-0.5 overflow-hidden p-1 text-center"
                  // The zoom is undone on the text, so a closer look fits more of it.
                  style={{
                    width: `${zoom.scale * 100}%`,
                    height: `${zoom.scale * 100}%`,
                    transform: `scale(${1 / zoom.scale})`,
                  }}
                >
                  <RoomLabel room={room} layer={layer} language={language} />
                </div>
              </div>
            ))}
            {markers.map((marker) => (
              <div
                key={marker.entityId}
                className="absolute"
                style={{
                  left: `${((marker.x - bounds.minX) / bounds.width) * 100}%`,
                  top: `${((marker.y - bounds.minY) / bounds.height) * 100}%`,
                  transform: `translate(-50%, -50%) scale(${1 / zoom.scale})`,
                }}
              >
                <Marker
                  marker={marker}
                  language={language}
                  busy={busy}
                  onAction={onAction}
                />
              </div>
            ))}
            {!floor.rooms.length && !floor.markers.length && (
              <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-muted-foreground">
                {t.floorplanEmptyFloor}
              </p>
            )}
          </div>
        </div>
        {zoom.scale > 1 && (
          // The panel's button rule sets its own position, so a wrapper places it.
          <div className="absolute top-2 right-2">
            <Button
              variant="secondary"
              size="icon"
              className="rounded-full shadow-sm"
              aria-label={t.floorplanResetZoom}
              title={t.floorplanResetZoom}
              onClick={() => setResets((count) => count + 1)}
            >
              <ZoomOut />
            </Button>
          </div>
        )}
      </div>
    </Tray>
  );
}

const pill =
  "max-w-full truncate rounded-full border bg-card/90 px-1.5 text-[0.6875rem] leading-5 font-medium tabular-nums";

function RoomLabel({
  room,
  layer,
  language,
}: {
  room: FloorplanRoomView;
  layer: FloorplanLayer;
  language: string;
}) {
  const t = messages(language);
  const name = "max-w-full shrink-0 truncate px-1 text-xs leading-5 font-medium";
  const secondary =
    layer === "climate" ? (room.co2?.text ?? room.humidity) : null;
  return (
    <>
      {room.areaId ? (
        <RouteLink
          route={{ screen: "room", areaId: room.areaId }}
          className={cn(
            name,
            "pointer-events-auto rounded-md underline-offset-2 hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
          )}
        >
          {room.name}
        </RouteLink>
      ) : (
        <span className={name}>{room.name}</span>
      )}
      {layer === "lights" && (
        <span className="max-w-full truncate text-[0.6875rem] leading-4 text-muted-foreground">
          {room.lightsOn
            ? t.roomLightsOn(room.lightsOn)
            : t.floorplanDimensions(
                formatMeters(room.width, language),
                formatMeters(room.height, language),
              )}
        </span>
      )}
      {layer === "climate" && (room.temperature || secondary) && (
        <span className="flex max-w-full flex-wrap justify-center gap-1">
          {room.temperature && (
            <span className={pill}>{room.temperature.text}</span>
          )}
          {secondary && (
            <span
              className={cn(
                pill,
                room.co2?.level === "poor" && "border-air-poor text-air-poor",
                room.co2?.level === "fair" && "border-air-fair",
              )}
            >
              {secondary}
            </span>
          )}
        </span>
      )}
      {layer === "security" && room.alerts > 0 && (
        <span className="flex max-w-full flex-wrap justify-center gap-1">
          {room.open > 0 && (
            <span
              className={cn(pill, "border-destructive bg-destructive text-white")}
            >
              {t.floorplanOpen(room.open)}
            </span>
          )}
          {room.motion && (
            <span className={cn(pill, "border-air-fair")}>
              {t.floorplanMotion}
            </span>
          )}
        </span>
      )}
    </>
  );
}

function Marker({
  marker,
  language,
  busy,
  onAction,
}: {
  marker: FloorplanMarkerView;
  language: string;
  busy: boolean;
  onAction: Act;
}) {
  const t = messages(language);
  if (marker.value !== null && !marker.action)
    return (
      <span
        role="img"
        aria-label={`${marker.name} ${marker.value}`}
        title={marker.name}
        className={cn(pill, "block shadow-sm")}
      >
        {marker.value}
      </span>
    );
  const Icon =
    marker.kind === "opening" && marker.active
      ? DoorOpen
      : markerIcons[marker.kind];
  const lit = marker.kind === "light" && marker.active && marker.lightColor;
  const className = cn(
    "grid size-8 place-items-center rounded-full border bg-card text-muted-foreground shadow-sm transition-[background-color,color,box-shadow,scale] duration-150",
    marker.active &&
      (marker.kind === "opening"
        ? "border-destructive bg-destructive text-white"
        : marker.kind === "motion"
          ? "border-air-fair bg-air-fair text-black"
          : !lit && "border-primary bg-primary text-primary-foreground"),
    !marker.available && "opacity-50",
  );
  const style: CSSProperties | undefined = lit
    ? {
        backgroundColor: lit,
        borderColor: lit,
        color: "oklch(0.25 0.03 60)",
        boxShadow: `0 0 0 3px color-mix(in oklab, ${lit} 35%, transparent)`,
      }
    : undefined;
  if (!marker.action) {
    const state = !marker.available
      ? t.unavailable
      : marker.active
        ? marker.kind === "opening"
          ? t.floorplanOpen(1)
          : marker.kind === "motion"
            ? t.floorplanMotion
            : t.floorplanActive
        : t.floorplanInactive;
    return (
      <span
        role="img"
        aria-label={`${marker.name}, ${state}`}
        title={marker.name}
        className={className}
        style={style}
      >
        <Icon className="size-4" />
      </span>
    );
  }
  const { action } = marker;
  return (
    <button
      type="button"
      data-slot="button"
      aria-label={action.label}
      aria-pressed={marker.active}
      title={marker.name}
      disabled={busy}
      className={cn(
        className,
        "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-60",
      )}
      style={style}
      onClick={() => onAction(action)}
    >
      <Icon className="size-4" />
    </button>
  );
}
