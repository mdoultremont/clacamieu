import {
  ArrowRight,
  DoorOpen,
  Map as MapIcon,
  Pencil,
  Power,
  ZoomOut,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "cn";
import lampSprite from "../assets/floorplan/lamp.webp";
import {
  backWalls,
  buildFloorplanView,
  defaultFloorplan,
  floorplanLayers,
  isoPoint,
  markerLayer,
  openingWall,
  openingWidth,
  roomAt,
  thermalTint,
  type FloorplanFloorView,
  type FloorplanLayer,
  type FloorplanMarkerView,
  type FloorplanRoomView,
  type IsoFrame,
  type OpeningWall,
} from "../floorplan-view";
import {
  compactPlanWidth,
  placeLabels,
  roomLabelSize,
} from "../floorplan-labels";
import { messages } from "../i18n";
import type {
  DashboardConfig,
  FloorplanConfig,
  FloorplanItem,
  FloorplanOpening,
  HassLike,
  ServiceAction,
} from "../types";
import { BackLink } from "./back-link";

import { markerIcons } from "./floorplan-icons";
import { FloorplanItemArt, points } from "./floorplan-items";
import { RouteLink } from "./route-link";
import { Tray } from "./tray";
import { Button } from "./ui/button";
import { Segmented, SegmentedItem } from "./ui/segmented";
import { useMapZoom } from "../use-map-zoom";

const FloorplanEditor = lazy(() =>
  import("./floorplan-editor").then((module) => ({
    default: module.FloorplanEditor,
  })),
);

type Act = (action: ServiceAction) => Promise<boolean>;

export function Floorplan({
  hass,
  config,
  controllers,
  isBusy,
  onAction,
  onSave,
}: {
  hass: HassLike;
  config: DashboardConfig;
  /** The scripts that run a room's lighting, from `lightingControllers`. */
  controllers: ReadonlySet<string>;
  isBusy: (entityId: string) => boolean;
  onAction: Act;
  /** Saves the plan; absent for non-admins. */
  onSave?: (floorplan: FloorplanConfig, base: DashboardConfig) => Promise<void>;
}) {
  const t = messages(hass.language);
  const [draft, setDraft] = useState<{ plan: FloorplanConfig; base: DashboardConfig } | null>(null);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [layer, setLayer] = useState<FloorplanLayer>("lights");
  const editing = Boolean(draft && onSave);
  // The editor derives its own view from the draft.
  const view = useMemo(
    () => (editing ? null : buildFloorplanView(hass, config, controllers)),
    [editing, hass, config, controllers],
  );
  if (draft && onSave)
    return (
      <Suspense fallback={<div role="status">{t.loading}</div>}>
        <FloorplanEditor
          hass={hass}
          config={config}
          controllers={controllers}
          initial={draft.plan}
          initialFloorId={floorId}
          onCancel={() => setDraft(null)}
          onSave={async (floorplan) => {
            await onSave(floorplan, draft.base);
            setDraft(null);
          }}
        />
      </Suspense>
    );
  if (!view) return null;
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
              onClick={() => setDraft({ plan: config.floorplan ?? { floors: [] }, base: config })}
            >
              <Pencil />
            </Button>
          )}
        </div>
      </header>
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
                onClick={() => setDraft({ plan: defaultFloorplan(hass), base: config })}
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
                className="w-full flex-wrap"
                aria-label={t.floorplanFloors}
                value={floor.id}
                onValueChange={setFloorId}
              >
                {view.floors.map((entry) => (
                  <SegmentedItem
                    key={entry.id}
                    value={entry.id}
                    className="min-h-11"
                  >
                    {entry.name}
                  </SegmentedItem>
                ))}
              </Segmented>
            )}
            <Segmented
              className="w-full flex-wrap"
              aria-label={t.floorplanLayer}
              value={layer}
              onValueChange={(value) => setLayer(value as FloorplanLayer)}
            >
              {floorplanLayers.map((value) => (
                <SegmentedItem
                  key={value}
                  value={value}
                  className="min-h-11"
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
            isBusy={isBusy}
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

function floorFill(
  room: FloorplanRoomView,
  index: number,
  layer: FloorplanLayer,
): string {
  const base = `var(--plan-floor-${(index % 3) + 1})`;
  const tint = (color: string, percent: number) =>
    `color-mix(in oklab, ${color} ${percent}%, ${base})`;
  if (layer === "climate") {
    const thermal = thermalTint(room.temperature?.value ?? null);
    if (thermal)
      return tint(
        thermalColors[thermal.tone],
        Math.round(10 + 40 * thermal.strength),
      );
  }
  if (layer === "security") {
    const tone = roomTone(room);
    if (tone === "open") return tint("var(--destructive)", 30);
    if (tone === "motion") return tint("var(--air-fair)", 34);
  }
  return base;
}

type Mood = "lit" | "unlit" | "neutral";
type Lamp = FloorplanMarkerView & { brightness: number };
type PlacedOpening = {
  opening: FloorplanOpening;
  wall: OpeningWall<FloorplanRoomView>;
};

function FloorCanvas({
  floor,
  layer,
  language,
  isBusy,
  onAction,
}: {
  floor: FloorplanFloorView;
  layer: FloorplanLayer;
  language: string;
  isBusy: (entityId: string) => boolean;
  onAction: Act;
}) {
  const t = messages(language);
  const ref = useRef<HTMLDivElement>(null);
  const [resets, setResets] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const zoom = useMapZoom(ref, true, `${floor.id}:${resets}`);
  const plan = useRef<HTMLDivElement>(null);
  const [planWidth, setPlanWidth] = useState(0);
  // The backdrop above and below the plan, which the labels may spread into.
  const [planMargin, setPlanMargin] = useState(0);
  useLayoutEffect(() => {
    const element = plan.current;
    if (!element) return;
    const measure = () => {
      setPlanWidth(element.clientWidth);
      // Read from the zoomed boxes, then brought back to the plan's own scale.
      const parent = element.parentElement!;
      const box = parent.getBoundingClientRect();
      const scale = box.height / parent.offsetHeight;
      const top = (element.getBoundingClientRect().top - box.top) / scale;
      setPlanMargin(Number.isFinite(top) ? Math.max(0, top) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { frame } = floor;
  const selected =
    floor.rooms.find((room) => room.id === selectedId) ?? floor.rooms[0];
  const place = (x: number, y: number) => {
    const [px, py] = isoPoint(x, y);
    return {
      left: `${((px - frame.x) / frame.width) * 100}%`,
      top: `${((py - frame.y) / frame.height) * 100}%`,
    };
  };
  const inRoom = <T extends { x: number; y: number }>(
    entries: readonly T[],
    room: FloorplanRoomView | null,
  ) =>
    entries.filter((entry) => roomAt(floor.rooms, entry.x, entry.y) === room);
  const lamps =
    layer === "lights"
      ? floor.markers.flatMap((marker): Lamp[] =>
          marker.kind === "light"
            ? [{ ...marker, brightness: marker.brightness ?? 0 }]
            : [],
        )
      : [];
  const markers = floor.markers.filter(
    (marker) =>
      marker.kind !== "light" &&
      (markerLayer[marker.kind] ?? layer) === layer,
  );
  async function toggle(room: FloorplanRoomView) {
    for (const action of room.toggle) if (!(await onAction(action))) return;
  }
  // A first tap only selects, so a thumb landing on the plan switches nothing.
  function pick(room: FloorplanRoomView) {
    if (room !== selected) {
      setSelectedId(room.id);
      return;
    }
    if (
      layer === "lights" &&
      !room.toggle.some((action) => isBusy(action.entityId))
    )
      void toggle(room);
  }
  const openings = floor.openings.map(
    (opening): PlacedOpening => ({
      opening,
      wall: openingWall(floor.rooms, opening),
    }),
  );
  const compact = planWidth > 0 && planWidth < compactPlanWidth;
  const labels = floor.rooms.map((room) => {
    // Near the front edge, clear of what stands in the room.
    const [px, py] = isoPoint(
      room.x + room.width * 0.52,
      room.y + Math.max(room.height / 2, room.height - 0.55),
    );
    // On a phone only the selected room spells its state out on a second line.
    const chip = compact && room !== selected;
    return {
      room,
      chip,
      // Until the plan is zoomed, a phone leaves the other rooms to a dot and
      // to the strip under the plan, so the labels don't cover the house.
      dot: chip && zoom.scale <= 1,
      size: chip
        ? roomLabelSize(roomChipText(room, layer), null, true)
        : roomLabelSize(
            room.name,
            roomSummary(room, layer, language),
            compact,
            room === selected,
          ),
      // Shares of the frame, so they hold at any size.
      x: (px - frame.x) / frame.width,
      y: (py - frame.y) / frame.height,
    };
  });
  // Labels keep their size while the plan zooms, so they are spread on the
  // plan as it shows on screen. Without a layout, they stay on their rooms.
  const screen = {
    width: planWidth * zoom.scale,
    height: ((planWidth * frame.height) / frame.width) * zoom.scale,
  };
  const margin = planMargin * zoom.scale;
  const spots =
    planWidth > 0
      ? placeLabels(
          labels
            .filter(({ dot }) => !dot)
            .map(({ room, size, x, y }) => ({
              id: room.id,
              x: x * screen.width,
              y: y * screen.height + margin - (compact && room === selected ? size.height / 2 + 8 : 0),
              ...size,
            })),
          { width: screen.width, height: screen.height + margin * 2 },
          // Wide enough that the chips' enlarged tap areas never meet.
          compact ? 8 : 4,
          selected?.id,
        )
      : null;
  // Back rooms are painted first, so a nearer wall covers what stands behind it.
  const ordered = floor.rooms
    .map((room, index) => ({ room, index }))
    .sort((a, b) => a.room.x + a.room.y - (b.room.x + b.room.y));
  return (
    <>
      <Tray>
        <div
          ref={ref}
          className="tray-card plan-scene relative overflow-hidden select-none"
          style={{ touchAction: zoom.scale > 1 ? "none" : "pan-y" }}
        >
          <div
            className="flex min-h-[inherit] origin-top-left flex-col justify-center"
            style={{
              transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
            }}
          >
            <div
              ref={plan}
              className="relative mx-auto w-full"
              style={{
                aspectRatio: `${frame.width} / ${frame.height}`,
                maxWidth: `calc(var(--plan-height, 70dvh) * ${frame.width / frame.height})`,
              }}
            >
              <svg
                role="img"
                aria-label={floor.name}
                viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`}
                className="absolute inset-0 size-full overflow-visible"
              >
                <defs>
                  <filter
                    id={`${id}-soft`}
                    x="-40%"
                    y="-40%"
                    width="180%"
                    height="180%"
                  >
                    <feGaussianBlur stdDeviation="5" />
                  </filter>
                  <filter
                    id={`${id}-contact`}
                    x="-30%"
                    y="-30%"
                    width="160%"
                    height="160%"
                  >
                    <feGaussianBlur stdDeviation="1.6" />
                  </filter>
                  {/* Drawn in meters and laid on the floor, boards along x. */}
                  <pattern
                    id={`${id}-planks`}
                    width="1.6"
                    height="0.36"
                    patternUnits="userSpaceOnUse"
                    patternTransform="matrix(33.5 18.8 -33.5 18.8 0 0)"
                  >
                    <rect width="1.6" height="0.18" fill="var(--plan-plank)" />
                    <path
                      d="M0 0H1.6M0 0.18H1.6M0.5 0V0.18M1.3 0.18V0.36"
                      fill="none"
                      stroke="var(--plan-seam)"
                      strokeWidth="0.016"
                    />
                  </pattern>
                  {lamps.map(
                    (lamp, index) =>
                      lamp.brightness > 0 && (
                        <radialGradient
                          key={lamp.entityId}
                          id={`${id}-glow-${index}`}
                        >
                          {[
                            [0, 1],
                            [0.55, 0.42],
                            [1, 0],
                          ].map(([offset, share]) => (
                            <stop
                              key={offset}
                              offset={offset}
                              stopColor={lamp.lightColor ?? undefined}
                              stopOpacity={
                                Math.round(
                                  (0.3 + 0.5 * lamp.brightness) * share * 100,
                                ) / 100
                              }
                            />
                          ))}
                        </radialGradient>
                      ),
                  )}
                </defs>
                {ordered.map(({ room }) => (
                  <polygon
                    key={room.id}
                    points={points([
                      isoPoint(room.x + 0.3, room.y + 0.3, -17),
                      isoPoint(room.x + room.width + 0.4, room.y + 0.3, -17),
                      isoPoint(
                        room.x + room.width + 0.4,
                        room.y + room.height + 0.4,
                        -17,
                      ),
                      isoPoint(room.x + 0.3, room.y + room.height + 0.4, -17),
                    ])}
                    fill="var(--plan-shadow)"
                    filter={`url(#${id}-soft)`}
                  />
                ))}
                {ordered.map(({ room, index }) => {
                  const roomLamps = inRoom(lamps, room);
                  return (
                    <RoomScene
                      key={room.id}
                      id={id}
                      room={room}
                      index={index}
                      rooms={floor.rooms}
                      layer={layer}
                      selected={room === selected}
                      mood={
                        layer !== "lights"
                          ? "neutral"
                          : room.lightsOn > 0 ||
                              room.lighting?.on ||
                              roomLamps.some((lamp) => lamp.brightness > 0)
                            ? "lit"
                            : "unlit"
                      }
                      lamps={roomLamps}
                      glowId={(lamp) => `${id}-glow-${lamps.indexOf(lamp)}`}
                      items={inRoom(floor.items, room)}
                      openings={openings.filter(
                        ({ wall }) => wall.room === room,
                      )}
                      frame={frame}
                      onPick={() => pick(room)}
                    />
                  );
                })}
                <Standing
                  id={id}
                  mood="neutral"
                  lamps={inRoom(lamps, null)}
                  glowId={(lamp) => `${id}-glow-${lamps.indexOf(lamp)}`}
                  items={inRoom(floor.items, null)}
                />
                {openings.map(
                  (placed) =>
                    !placed.wall.room && (
                      <OpeningArt
                        key={placed.opening.id}
                        id={`${id}-opening-${placed.opening.id}`}
                        placed={placed}
                        mood="neutral"
                      />
                    ),
                )}
                {labels.map(({ room, x, y }) => {
                  const spot = spots?.get(room.id);
                  if (!spot) return null;
                  const endX = frame.x + (spot.x / screen.width) * frame.width;
                  const endY =
                    frame.y +
                    ((spot.y - margin) / screen.height) * frame.height;
                  const [unitX, unitY] = isoPoint(1, 0);
                  const floorX = (endX / unitX + endY / unitY) / 2;
                  const floorY = (endY / unitY - endX / unitX) / 2;
                  if (
                    !(compact && room === selected) &&
                    floorX >= room.x &&
                    floorX <= room.x + room.width &&
                    floorY >= room.y &&
                    floorY <= room.y + room.height
                  )
                    return null;
                  const anchorX = frame.x + x * frame.width;
                  const anchorY = frame.y + y * frame.height;
                  return (
                    <g key={room.id} pointerEvents="none" opacity={0.65}>
                      <line
                        x1={anchorX}
                        y1={anchorY}
                        x2={endX}
                        y2={endY}
                        stroke="currentColor"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={anchorX}
                        cy={anchorY}
                        r={(2 * frame.width) / screen.width}
                        fill="currentColor"
                      />
                    </g>
                  );
                })}
              </svg>
              {labels.map(({ room, chip, dot, size, x, y }) => {
                const spot = spots?.get(room.id);
                const share = (value: number) =>
                  `${Math.round(value * 10000) / 100}%`;
                if (dot)
                  return (
                    // Taps fall through to the room drawn underneath.
                    <span
                      key={room.id}
                      aria-hidden
                      data-room-dot={room.id}
                      className={cn(
                        "pointer-events-none absolute size-2 rounded-full plan-room-dot",
                        roomDotTone(room, layer),
                      )}
                      style={{
                        left: share(x),
                        top: share(y),
                        transform: "translate(-50%, -50%)",
                      }}
                    />
                  );
                return (
                  <div
                    key={room.id}
                    data-room-label={room.id}
                    className="absolute"
                    style={{
                      zIndex: room === selected ? 1 : undefined,
                      left: share(spot ? spot.x / screen.width : x),
                      top: share(spot ? (spot.y - margin) / screen.height : y),
                      // The zoom is undone on the text, so a closer look keeps it sharp.
                      transform: `translate(-50%, -50%) scale(${1 / zoom.scale})`,
                    }}
                  >
                    <RoomPill
                      room={room}
                      layer={layer}
                      language={language}
                      selected={room === selected}
                      compact={compact}
                      chip={chip}
                      width={size.width}
                      onPick={() => pick(room)}
                    />
                  </div>
                );
              })}
              {markers.map((marker) => (
                <div
                  key={marker.entityId}
                  className="absolute"
                  style={{
                    ...place(marker.x, marker.y),
                    transform: `translate(-50%, -50%) scale(${1 / zoom.scale})`,
                  }}
                >
                  <Marker
                    marker={marker}
                    language={language}
                    isBusy={isBusy}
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
      {selected && (
        <div className="flex flex-col gap-3">
          {compact && (
            <RoomStrip
              rooms={floor.rooms}
              selected={selected}
              layer={layer}
              label={t.rooms}
              onSelect={(room) => setSelectedId(room.id)}
            />
          )}
          <RoomDock
            room={selected}
            layer={layer}
            language={language}
            isBusy={isBusy}
            onToggle={() => toggle(selected)}
            onAction={onAction}
          />
        </div>
      )}
    </>
  );
}

const objectFilter = (mood: Mood) => ({ filter: `var(--plan-object-${mood})` });

function RoomScene({
  id,
  room,
  index,
  rooms,
  layer,
  selected,
  mood,
  lamps,
  glowId,
  items,
  openings,
  frame,
  onPick,
}: {
  id: string;
  room: FloorplanRoomView;
  index: number;
  rooms: FloorplanRoomView[];
  layer: FloorplanLayer;
  selected: boolean;
  mood: Mood;
  lamps: Lamp[];
  glowId: (lamp: Lamp) => string;
  items: FloorplanItem[];
  /** The doors and windows on this room's edges. */
  openings: PlacedOpening[];
  frame: IsoFrame;
  onPick: () => void;
}) {
  const { x, y } = room;
  const right = x + room.width;
  const front = y + room.height;
  const walls = backWalls(rooms, room);
  const corner = (px: number, py: number, z = 0) => isoPoint(px, py, z);
  const floor = [corner(x, y), corner(right, y), corner(right, front), corner(x, front)];
  // The wall along the room's left edge, lit from the side, and the one along
  // its top edge.
  const left = [
    corner(x, y),
    corner(x, front),
    corner(x, front, walls.left.height),
    corner(x, y, walls.left.height),
  ];
  const top = [
    corner(x, y),
    corner(right, y),
    corner(right, y, walls.top.height),
    corner(x, y, walls.top.height),
  ];
  const leftOut = x - walls.left.thickness;
  const topOut = y - walls.top.thickness;
  const caps = [
    [
      corner(leftOut, topOut, walls.left.height),
      corner(x, y, walls.left.height),
      corner(x, front, walls.left.height),
      corner(leftOut, front, walls.left.height),
    ],
    [
      corner(leftOut, topOut, walls.top.height),
      corner(right, topOut, walls.top.height),
      corner(right, y, walls.top.height),
      corner(x, y, walls.top.height),
    ],
  ];
  const ends = [
    [
      corner(leftOut, front, walls.left.height),
      corner(x, front, walls.left.height),
      corner(x, front),
      corner(leftOut, front),
    ],
    [
      corner(right, topOut, walls.top.height),
      corner(right, y, walls.top.height),
      corner(right, y),
      corner(right, topOut),
    ],
  ];
  const tone = layer === "security" ? roomTone(room) : null;
  const clip = (surface: string) => `${id}-${surface}-${index}`;
  // A door takes its piece out of the wall, so the room behind shows through.
  const doors = openings.filter(
    ({ opening, wall }) => wall.back && opening.kind === "door",
  );
  const art = (placed: PlacedOpening) => (
    <OpeningArt
      key={placed.opening.id}
      id={clip(`opening-${placed.opening.id}`)}
      placed={placed}
      mood={mood}
      floorClip={clip("floor")}
      soft={`${id}-contact`}
    />
  );
  // Daylight on a wall fades from its cap to the floor. The gradient runs
  // square to the wall's slanted edges, so it stays level along the wall.
  const sheen = (surface: "left" | "top", height: number) => {
    const [sx, sy] = corner(x, y, height);
    const round = (value: number) => Math.round(value * 10) / 10;
    return (
      <linearGradient
        id={clip(`${surface}-sheen`)}
        gradientUnits="userSpaceOnUse"
        x1={sx}
        y1={sy}
        x2={round(sx + (surface === "left" ? 0.427 : -0.427) * height)}
        y2={round(sy + 0.761 * height)}
      >
        <stop offset="0" stopColor="#fffdf8" stopOpacity="0.24" />
        <stop offset="1" stopColor="#5c4c3a" stopOpacity="0.07" />
      </linearGradient>
    );
  };
  return (
    <g data-room={room.id} className="cursor-pointer" onClick={onPick}>
      <defs>
        <clipPath id={clip("floor")}>
          <polygon points={points(floor)} />
        </clipPath>
        <clipPath id={clip("left")}>
          <polygon points={points(left)} />
        </clipPath>
        <clipPath id={clip("top")}>
          <polygon points={points(top)} />
        </clipPath>
        {sheen("left", walls.left.height)}
        {sheen("top", walls.top.height)}
        {doors.length > 0 && (
          <mask
            id={clip("doors")}
            maskUnits="userSpaceOnUse"
            x={frame.x}
            y={frame.y}
            width={frame.width}
            height={frame.height}
          >
            <rect
              x={frame.x}
              y={frame.y}
              width={frame.width}
              height={frame.height}
              fill="#fff"
            />
            {doors.map((placed) => (
              <polygon
                key={placed.opening.id}
                data-door-cut={placed.opening.id}
                points={points(doorway(placed))}
                fill="#000"
              />
            ))}
          </mask>
        )}
      </defs>
      <g mask={doors.length ? `url(#${clip("doors")})` : undefined}>
        <polygon
          points={points([
            floor[3],
            floor[2],
            corner(right, front, -12),
            corner(x, front, -12),
          ])}
          fill="var(--plan-plinth-light)"
        />
        <polygon
          points={points([
            floor[1],
            floor[2],
            corner(right, front, -12),
            corner(right, y, -12),
          ])}
          fill="var(--plan-plinth-dark)"
        />
        <polygon
          data-wall="left"
          data-height={walls.left.height}
          points={points(left)}
          fill="var(--plan-wall-light)"
        />
        <polygon
          data-wall="top"
          data-height={walls.top.height}
          points={points(top)}
          fill="var(--plan-wall-dark)"
        />
        <polygon
          data-floor={room.id}
          points={points(floor)}
          fill={floorFill(room, index, layer)}
        />
        {/* Oak and sand floors are boarded; the pale third one stays plain. */}
        {index % 3 !== 1 && (
          <polygon
            data-planks={room.id}
            points={points(floor)}
            fill={`url(#${id}-planks)`}
          />
        )}
        <polygon points={points(left)} fill={`url(#${clip("left-sheen")})`} />
        <polygon points={points(top)} fill={`url(#${clip("top-sheen")})`} />
        <polygon
          points={points([floor[0], floor[3], corner(x + 0.35, front), corner(x + 0.35, y)])}
          fill="var(--plan-occlusion)"
        />
        <polygon
          points={points([floor[0], floor[1], corner(right, y + 0.35), corner(x, y + 0.35)])}
          fill="var(--plan-occlusion)"
        />
        {ends.map((end, side) => (
          <polygon key={side} points={points(end)} fill="var(--plan-wall-end)" />
        ))}
        {caps.map((cap, side) => (
          <polygon key={side} points={points(cap)} fill="var(--plan-wall-cap)" />
        ))}
        {[left, top, floor, ...ends, ...caps].map((face, faceIndex) => (
          <polygon
            key={faceIndex}
            points={points(face)}
            fill={`var(--plan-shade-${mood})`}
            style={{ transition: "fill 240ms" }}
          />
        ))}
        <g style={{ opacity: "var(--plan-glow)" }}>
          {lamps.map((lamp) => {
            if (!lamp.brightness) return null;
            // The light reaches further the brighter it burns.
            const reach = 1.5 + 2.5 * lamp.brightness;
            const [cx, cy] = corner(lamp.x, lamp.y);
            const wash = (distance: number) =>
              Math.round(Math.min(1, Math.max(0.2, 1 - distance / (reach * 1.3))) * 100) / 100;
            const onLeft = corner(x, lamp.y, walls.left.height * 0.45);
            const onTop = corner(lamp.x, y, walls.top.height * 0.45);
            const fill = `url(#${glowId(lamp)})`;
            return (
              <g key={lamp.entityId}>
                <ellipse
                  data-glow={lamp.entityId}
                  data-surface="floor"
                  cx={cx}
                  cy={cy}
                  rx={Math.round(reach * 40)}
                  ry={Math.round(reach * 22.5)}
                  fill={fill}
                  clipPath={`url(#${clip("floor")})`}
                />
                <ellipse
                  data-glow={lamp.entityId}
                  data-surface="left"
                  cx={onLeft[0]}
                  cy={onLeft[1]}
                  rx={Math.round(reach * 30)}
                  ry={Math.round(walls.left.height * 1.3)}
                  fill={fill}
                  opacity={wash(lamp.x - x)}
                  clipPath={`url(#${clip("left")})`}
                />
                <ellipse
                  data-glow={lamp.entityId}
                  data-surface="top"
                  cx={onTop[0]}
                  cy={onTop[1]}
                  rx={Math.round(reach * 30)}
                  ry={Math.round(walls.top.height * 1.3)}
                  fill={fill}
                  opacity={wash(lamp.y - y)}
                  clipPath={`url(#${clip("top")})`}
                />
              </g>
            );
          })}
        </g>
      </g>
      {(selected || tone) && (
        <polygon
          data-outline={tone ?? "selected"}
          points={points(floor)}
          fill="none"
          stroke={
            tone === "open"
              ? "var(--destructive)"
              : tone === "motion"
                ? "var(--air-fair)"
                : "var(--plan-select)"
          }
          strokeOpacity={tone ? 1 : 0.75}
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <g className="pointer-events-none">
        {openings.filter(({ wall }) => wall.back).map(art)}
      </g>
      <Standing id={id} mood={mood} lamps={lamps} glowId={glowId} items={items} />
      {/* A front edge has no wall, so what stands on it is nearer than the room. */}
      <g className="pointer-events-none">
        {openings.filter(({ wall }) => !wall.back).map(art)}
      </g>
    </g>
  );
}

/**
 * A point of an opening: `s` meters along its wall from its middle, `d` into
 * the wall's thickness away from the room, `z` drawing units up.
 */
const openingPoint =
  ({ x, y, axis }: FloorplanOpening) =>
  (s: number, d: number, z = 0) =>
    axis === "horizontal" ? isoPoint(x + s, y - d, z) : isoPoint(x - d, y + s, z);

/** The piece of wall a door removes, as seen: its face and the cap above it. */
function doorway({ opening, wall }: PlacedOpening) {
  const at = openingPoint(opening);
  const half = openingWidth(opening) / 2;
  const { height, thickness } = wall;
  return [
    at(-half, 0),
    at(half, 0),
    at(half, 0, height),
    at(half, thickness, height),
    at(-half, thickness, height),
    at(-half, 0, height),
  ];
}

/**
 * A door or a window in its wall. A door is a gap with a warm threshold and
 * the one jamb that faces the viewer; a window is glass set back in the wall
 * behind slim mullions. On an edge without a wall, each stands as a low frame.
 */
function OpeningArt({
  id,
  placed,
  mood,
  floorClip,
  soft,
}: {
  id: string;
  placed: PlacedOpening;
  mood: Mood;
  /** The room's floor, which catches a window's daylight. */
  floorClip?: string;
  soft?: string;
}) {
  const { opening, wall } = placed;
  const at = openingPoint(opening);
  const width = openingWidth(opening);
  const half = width / 2;
  const { height, thickness } = wall;
  // The jamb faces the same way as the wall that runs across this one.
  const jambFill =
    opening.axis === "horizontal"
      ? "var(--plan-wall-light)"
      : "var(--plan-wall-dark)";
  const shade = `var(--plan-shade-${mood})`;
  const group = {
    "data-opening": opening.id,
    "data-kind": opening.kind,
    "data-height": height,
  };
  const frameStroke = {
    fill: "none",
    stroke: "var(--plan-frame)",
    strokeLinejoin: "round",
    strokeLinecap: "round",
  } as const;
  if (opening.kind === "door") {
    const threshold = [
      at(-half, 0),
      at(half, 0),
      at(half, thickness),
      at(-half, thickness),
    ];
    if (!wall.back) {
      const mid = thickness / 2;
      return (
        <g {...group}>
          <polygon points={points(threshold)} fill="var(--plan-threshold)" />
          <polyline
            points={points([
              at(-half, mid),
              at(-half, mid, height),
              at(half, mid, height),
              at(half, mid),
            ])}
            {...frameStroke}
            strokeWidth="1.6"
          />
          <polygon points={points(threshold)} fill={shade} />
        </g>
      );
    }
    const jamb = [
      at(-half, 0),
      at(-half, thickness),
      at(-half, thickness, height),
      at(-half, 0, height),
    ];
    return (
      <g {...group}>
        <clipPath id={id}>
          <polygon points={points(doorway(placed))} />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          <polygon points={points(threshold)} fill="var(--plan-threshold)" />
          {/* The wall's own shadow lies across the sill it left. */}
          <polygon points={points(threshold)} fill="var(--plan-occlusion)" />
          <polygon points={points(jamb)} fill={jambFill} />
          <polygon points={points(jamb)} fill="var(--plan-occlusion)" />
          <polygon points={points(threshold)} fill={shade} />
          <polygon points={points(jamb)} fill={shade} />
        </g>
        {[-half, half].map((s) => (
          <line
            key={s}
            x1={at(s, 0)[0]}
            y1={at(s, 0)[1]}
            x2={at(s, 0, height)[0]}
            y2={at(s, 0, height)[1]}
            stroke="var(--plan-wall-end)"
            strokeWidth="0.7"
            strokeLinecap="round"
          />
        ))}
      </g>
    );
  }
  // On a wall the glass starts above a sill and stops under the cap.
  const sill = wall.back ? Math.round(height * 0.22) : 0;
  const head = wall.back ? Math.round(height * 0.86) : height;
  const recess = wall.back ? Math.min(thickness * 0.6, 0.1) : thickness / 2;
  const pane = (from: number, to: number, low = sill, high = head) => [
    at(from, recess, low),
    at(to, recess, low),
    at(to, recess, high),
    at(from, recess, high),
  ];
  const face = [
    at(-half, 0, sill),
    at(half, 0, sill),
    at(half, 0, head),
    at(-half, 0, head),
  ];
  const glass = pane(-half, half);
  const [topX, topY] = at(0, recess, head);
  const [bottomX, bottomY] = at(0, recess, sill);
  const panes = Math.max(1, Math.round(width / 0.7));
  const mullions = Array.from(
    { length: panes - 1 },
    (_, index) => -half + ((index + 1) * width) / panes,
  );
  const jamb = [
    at(-half, 0, sill),
    at(-half, recess, sill),
    at(-half, recess, head),
    at(-half, 0, head),
  ];
  return (
    <g {...group}>
      <defs>
        <clipPath id={id}>
          <polygon points={points(wall.back ? face : glass)} />
        </clipPath>
        <linearGradient
          id={`${id}-glass`}
          gradientUnits="userSpaceOnUse"
          x1={topX}
          y1={topY}
          x2={bottomX}
          y2={bottomY}
        >
          <stop offset="0" style={{ stopColor: "var(--plan-glass-top)" }} />
          <stop offset="1" style={{ stopColor: "var(--plan-glass-bottom)" }} />
        </linearGradient>
      </defs>
      {wall.back && floorClip && (
        <polygon
          data-daylight={opening.id}
          points={points([
            at(-half, 0),
            at(half, 0),
            at(half + 0.2, -1.1),
            at(-half + 0.2, -1.1),
          ])}
          fill="var(--plan-daylight)"
          filter={soft && `url(#${soft})`}
          clipPath={`url(#${floorClip})`}
        />
      )}
      <g clipPath={`url(#${id})`}>
        <polygon
          data-glass={opening.id}
          points={points(glass)}
          fill={`url(#${id}-glass)`}
        />
        <polygon
          points={points([
            at(-half * 0.55, recess, sill),
            at(-half * 0.15, recess, sill),
            at(half * 0.35, recess, head),
            at(-half * 0.05, recess, head),
          ])}
          fill="#fff"
          style={{ opacity: "var(--plan-glass-shine)" }}
        />
        {mullions.map((s) => (
          <line
            key={s}
            data-mullion
            x1={at(s, recess, sill)[0]}
            y1={at(s, recess, sill)[1]}
            x2={at(s, recess, head)[0]}
            y2={at(s, recess, head)[1]}
            {...frameStroke}
            strokeWidth="0.7"
          />
        ))}
        <polygon points={points(glass)} {...frameStroke} strokeWidth="1.1" />
        {wall.back && (
          <>
            <polygon
              points={points([
                at(-half, 0, sill),
                at(half, 0, sill),
                at(half, recess, sill),
                at(-half, recess, sill),
              ])}
              fill="var(--plan-wall-cap)"
            />
            <polygon points={points(jamb)} fill={jambFill} />
            <polygon points={points(jamb)} fill="var(--plan-occlusion)" />
          </>
        )}
      </g>
      <polygon
        points={points(wall.back ? face : glass)}
        {...frameStroke}
        strokeWidth="0.9"
      />
      <polygon points={points(wall.back ? face : glass)} fill={shade} />
    </g>
  );
}

/** Furniture and lamps, the ones further back painted first. */
function Standing({
  id,
  mood,
  lamps,
  glowId,
  items,
}: {
  id: string;
  mood: Mood;
  lamps: Lamp[];
  glowId: (lamp: Lamp) => string;
  items: FloorplanItem[];
}) {
  const depth = (entry: { x: number; y: number }) => entry.x + entry.y;
  const standing = [
    ...items.map((item) => ({
      key: `item:${item.id}`,
      // A rug lies under everything else.
      depth: item.kind === "rug" ? -Infinity : depth(item),
      node: <FloorplanItemArt item={item} contact={`${id}-contact`} />,
    })),
    ...lamps.map((lamp) => ({
      key: `lamp:${lamp.entityId}`,
      depth: depth(lamp),
      node: <LampArt id={id} lamp={lamp} glow={glowId(lamp)} />,
    })),
  ].sort((a, b) => a.depth - b.depth);
  return (
    <g className="pointer-events-none">
      {standing.map(({ key, node }) => (
        <g
          key={key}
          style={key.startsWith("item:") ? objectFilter(mood) : undefined}
        >
          {node}
        </g>
      ))}
    </g>
  );
}

const lampSize = { width: 30, height: 31 };

function LampArt({ id, lamp, glow }: { id: string; lamp: Lamp; glow: string }) {
  const [px, py] = isoPoint(lamp.x, lamp.y);
  const lit = lamp.brightness > 0;
  return (
    <g data-lamp={lamp.entityId} data-lit={lit}>
      {lit && (
        <circle
          cx={px}
          cy={py - 16}
          r="14"
          fill={`url(#${glow})`}
          filter={`url(#${id}-soft)`}
        />
      )}
      <image
        href={lampSprite}
        x={px - lampSize.width * 0.44}
        y={py - lampSize.height * 0.89}
        width={lampSize.width}
        height={lampSize.height}
        opacity={lamp.available ? (lit ? 1 : 0.6) : 0.3}
        style={lit ? undefined : { filter: "grayscale(0.7) brightness(0.85)" }}
      />
    </g>
  );
}

const pill =
  "max-w-full truncate rounded-full border bg-card/90 px-1.5 text-[0.6875rem] leading-5 font-medium tabular-nums";

function roomSummary(
  room: FloorplanRoomView,
  layer: FloorplanLayer,
  language: string,
): string | null {
  const t = messages(language);
  if (layer === "lights")
    return room.lightsOn
      ? t.roomLightsOn(room.lightsOn)
      : room.lightsTotal
        ? t.roomOff
        : null;
  if (layer === "climate")
    return (
      [room.temperature?.text, room.co2?.text ?? room.humidity]
        .filter(Boolean)
        .join(" · ") || null
    );
  return (
    [room.open > 0 && t.floorplanOpen(room.open), room.motion && t.floorplanMotion]
      .filter(Boolean)
      .join(" · ") || null
  );
}

/** A chip's single line: the room, and its temperature on the Climate layer. */
function roomChipText(room: FloorplanRoomView, layer: FloorplanLayer): string {
  return layer === "climate" && room.temperature
    ? `${room.name} ${room.temperature.text}`
    : room.name;
}

function RoomPill({
  room,
  layer,
  language,
  selected,
  compact,
  chip,
  width,
  onPick,
}: {
  room: FloorplanRoomView;
  layer: FloorplanLayer;
  language: string;
  selected: boolean;
  /** The smaller form a narrow plan uses. */
  compact: boolean;
  /** One line without the state, for the rooms that are not selected. */
  chip: boolean;
  /** From `roomLabelSize`, so the label fills the box it was placed with. */
  width: number;
  onPick: () => void;
}) {
  const summary = chip ? null : roomSummary(room, layer, language);
  const alert = layer === "security" && room.open > 0;
  const lit =
    layer === "lights" && (room.lightsOn > 0 || !!room.lighting?.on);
  return (
    <button
      type="button"
      data-slot="button"
      data-room-pill={room.id}
      aria-pressed={selected}
      className={cn(
        // The tap area reaches past the label by less than the gap between two.
        "relative box-border flex flex-col items-center rounded-[0.6rem] border border-foreground/8 bg-card/88 py-0.5 text-center shadow-[0_1px_2px_rgb(0_0_0/0.05),0_3px_10px_rgb(0_0_0/0.09)] backdrop-blur-sm outline-none after:absolute after:-inset-1 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.97]",
        compact ? "px-1.5" : "px-2",
        // Without their state line, chips carry it in their border.
        chip && lit && "border-glow",
        chip && alert && "border-destructive text-destructive",
        selected &&
          "border-[var(--plan-select)] bg-card shadow-[0_0_0_2px_color-mix(in_oklab,var(--plan-select)_35%,transparent),0_3px_10px_rgb(0_0_0/0.14)]",
      )}
      style={{ minWidth: width, width: "max-content", maxWidth: selected ? undefined : width }}
      onClick={onPick}
    >
      <span
        className={cn(
          "max-w-full truncate font-semibold",
          compact
            ? "text-[0.65625rem] leading-3.5"
            : "text-[0.6875rem] leading-4",
        )}
      >
        {chip ? roomChipText(room, layer) : room.name}
      </span>
      {summary && (
        <span
          className={cn(
            "max-w-full truncate font-medium text-muted-foreground tabular-nums",
            compact
              ? "text-[0.59375rem] leading-3"
              : "text-[0.625rem] leading-3.5",
            alert && "text-destructive",
            layer === "climate" && room.co2?.level === "poor" && "text-air-poor",
          )}
        >
          {summary}
        </span>
      )}
    </button>
  );
}

/** The state a room shows without its label: lit, open, or stuffy. */
function roomDotTone(room: FloorplanRoomView, layer: FloorplanLayer): string {
  if (layer === "lights")
    return room.lightsOn > 0 || room.lighting?.on
      ? "bg-glow"
      : "bg-muted-foreground/45";
  if (layer === "security")
    return room.open > 0
      ? "bg-destructive"
      : room.motion
        ? "bg-glow"
        : "bg-muted-foreground/45";
  return room.co2?.level === "poor" ? "bg-air-poor" : "bg-muted-foreground/45";
}

/**
 * Every room of the floor as a row of thumb-sized chips under a phone's
 * plan, where the labels on the plan itself are too small to aim at.
 */
function RoomStrip({
  rooms,
  selected,
  layer,
  label,
  onSelect,
}: {
  rooms: FloorplanRoomView[];
  selected: FloorplanRoomView;
  layer: FloorplanLayer;
  label: string;
  onSelect: (room: FloorplanRoomView) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A room picked on the plan brings its chip into view, sideways only.
    const row = strip.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip) return;
    row.scrollTo?.({
      left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2,
      behavior: "smooth",
    });
  }, [selected.id]);
  return (
    <div
      ref={strip}
      role="group"
      aria-label={label}
      data-room-strip
      className="plan-room-strip relative -mx-4 flex gap-2 overflow-x-auto px-4"
    >
      {rooms.map((room) => (
        <button
          key={room.id}
          type="button"
          data-slot="button"
          data-room-chip={room.id}
          aria-pressed={room === selected}
          className={cn(
            "flex min-h-11 shrink-0 items-center gap-2 rounded-full border bg-card px-3.5 text-[0.8125rem] font-medium whitespace-nowrap tabular-nums outline-none transition-[background-color,border-color,scale] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.97]",
            room === selected
              ? "border-[var(--plan-select)] shadow-[0_0_0_2px_color-mix(in_oklab,var(--plan-select)_35%,transparent)]"
              : "text-muted-foreground",
          )}
          onClick={() => onSelect(room)}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              roomDotTone(room, layer),
            )}
          />
          {roomChipText(room, layer)}
        </button>
      ))}
    </div>
  );
}

function RoomDock({
  room,
  layer,
  language,
  isBusy,
  onToggle,
  onAction,
}: {
  room: FloorplanRoomView;
  layer: FloorplanLayer;
  language: string;
  isBusy: (entityId: string) => boolean;
  onToggle: () => void;
  onAction: Act;
}) {
  const t = messages(language);
  const on = room.lightsOn > 0 || !!room.lighting?.on;
  const readings = [room.temperature?.text, room.humidity, room.co2?.text].filter(
    (reading) => reading != null,
  );
  return (
    <section
      aria-label={t.floorplanSelectedRoom}
      data-dock={room.id}
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {layer === "lights" && (
          <button
            type="button"
            data-slot="button"
            aria-label={t.floorplanToggleRoom(room.name)}
            aria-pressed={on}
            disabled={room.toggle.some(action => isBusy(action.entityId)) || !room.toggle.length}
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-full border bg-muted text-muted-foreground outline-none transition-[background-color,color,box-shadow,scale] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-50",
              on &&
                "border-glow bg-glow text-glow-foreground shadow-[0_0_0_3px_color-mix(in_oklab,var(--glow)_30%,transparent)]",
            )}
            onClick={onToggle}
          >
            <Power className="size-4.5" />
          </button>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{room.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {layer === "lights"
              ? (roomSummary(room, layer, language) ?? t.floorplanNoLights)
              : layer === "climate"
                ? readings.length
                  ? readings.join(" · ")
                  : t.floorplanNoReadings
                : (roomSummary(room, layer, language) ?? t.floorplanAllClear)}
          </p>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {layer === "lights" &&
          room.lighting?.scenes.map((scene) => (
            <button
              key={scene.id}
              type="button"
              data-slot="button"
              data-scene={scene.id}
              disabled={isBusy(scene.action.entityId)}
              className="min-h-11 rounded-full border bg-muted px-3.5 text-xs font-medium outline-none transition-[background-color,scale] duration-150 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.97] disabled:opacity-60"
              onClick={() => onAction(scene.action)}
            >
              {scene.name}
            </button>
          ))}
        {room.areaId && (
          <RouteLink
            route={{ screen: "room", areaId: room.areaId }}
            aria-label={t.openRoom(room.name)}
            className="flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t.floorplanOpenRoom}
            <ArrowRight className="size-3.5" />
          </RouteLink>
        )}
      </div>
    </section>
  );
}

function Marker({
  marker,
  language,
  isBusy,
  onAction,
}: {
  marker: FloorplanMarkerView;
  language: string;
  isBusy: (entityId: string) => boolean;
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
  const className = cn(
    "grid size-8 place-items-center rounded-full border bg-card text-muted-foreground shadow-sm transition-[background-color,color,box-shadow,scale] duration-150",
    marker.active &&
      (marker.kind === "opening"
        ? "border-destructive bg-destructive text-white"
        : marker.kind === "motion"
          ? "border-air-fair bg-air-fair text-black"
          : "border-primary bg-primary text-primary-foreground"),
    !marker.available && "opacity-50",
  );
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
      disabled={isBusy(action.entityId)}
      className={cn(
        className,
        // The marker stays 32 px; its tap area reaches 44 px.
        "relative outline-none after:absolute after:-inset-1.5 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-95 disabled:opacity-60",
      )}
      onClick={() => onAction(action)}
    >
      <Icon className="size-4" />
    </button>
  );
}
