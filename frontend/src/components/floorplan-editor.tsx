import {
  Armchair,
  BedDouble,
  Coffee,
  CookingPot,
  FlipHorizontal2,
  LampDesk,
  Leaf,
  LoaderCircle,
  Plus,
  RectangleHorizontal,
  RotateCw,
  Sofa,
  Sprout,
  Trash2,
  Utensils,
  type LucideIcon,
} from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "cn";
import {
  buildFloorplanView,
  clampCoordinate,
  clampDimension,
  clampItemSide,
  floorBounds,
  formatMeters,
  frameRect,
  frameSize,
  freeId,
  itemFootprint,
  itemSize,
  markerKinds,
  maxItemSide,
  minItemSide,
  nextRoomPosition,
  normalizeFloorplan,
  placeableEntities,
  roomAt,
  snapMeters,
  type FloorBounds,
  type FloorplanFloorView,
} from "../floorplan-view";
import { locale, messages } from "../i18n";
import {
  floorplanItemKinds,
  type DashboardConfig,
  type FloorplanConfig,
  type FloorplanFloor,
  type FloorplanItem,
  type FloorplanItemKind,
  type FloorplanRoom,
  type FloorplanRotation,
  type HassLike,
} from "../types";
import { markerIcons } from "./floorplan-icons";
import { Tray } from "./tray";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Segmented, SegmentedItem } from "./ui/segmented";
import { Switch } from "./ui/switch";

// The limits the integration accepts when it saves the plan.
const maxFloors = 20;
const maxRooms = 200;
const maxMarkers = 500;
const maxItems = 500;

const itemIcons: Record<FloorplanItemKind, LucideIcon> = {
  sofa: Sofa,
  l_sofa: Armchair,
  coffee_table: Coffee,
  dining_table: Utensils,
  bed: BedDouble,
  desk: LampDesk,
  kitchen_island: CookingPot,
  monstera: Leaf,
  pilea: Sprout,
  rug: RectangleHorizontal,
};

type Selection =
  | { type: "room"; id: string }
  | { type: "marker"; id: string }
  | { type: "item"; id: string }
  | null;
type EditFloor = (edit: (floor: FloorplanFloor) => FloorplanFloor) => void;

export function FloorplanEditor({
  hass,
  config,
  controllers,
  initial,
  initialFloorId,
  onCancel,
  onSave,
}: {
  hass: HassLike;
  config: DashboardConfig;
  controllers: ReadonlySet<string>;
  initial: FloorplanConfig;
  initialFloorId: string | null;
  onCancel: () => void;
  onSave: (floorplan: FloorplanConfig) => Promise<void>;
}) {
  const t = messages(hass.language);
  const [draft, setDraft] = useState(initial);
  const [floorId, setFloorId] = useState(initialFloorId);
  const [selection, setSelection] = useState<Selection>(null);
  const [saveState, setSaveState] = useState<"ready" | "saving" | "error">(
    "ready",
  );
  const floor =
    draft.floors.find((entry) => entry.id === floorId) ?? draft.floors[0];
  const view = buildFloorplanView(hass, config, controllers, draft).floors.find(
    (entry) => entry.id === floor?.id,
  );
  const editFloor: EditFloor = (edit) =>
    setDraft((current) => ({
      floors: current.floors.map((entry) =>
        entry.id === floor?.id ? edit(entry) : entry,
      ),
    }));
  const openFloor = (id: string) => {
    setFloorId(id);
    setSelection(null);
  };
  async function save() {
    if (saveState === "saving") return;
    setSaveState("saving");
    try {
      await onSave(normalizeFloorplan(draft, hass.language, hass.areas));
    } catch {
      setSaveState("error");
    }
  }
  const room =
    selection?.type === "room"
      ? floor?.rooms.find((entry) => entry.id === selection.id)
      : undefined;
  const marker =
    selection?.type === "marker"
      ? view?.markers.find((entry) => entry.entityId === selection.id)
      : undefined;
  const item =
    selection?.type === "item"
      ? floor?.items?.find((entry) => entry.id === selection.id)
      : undefined;
  const editItems = (edit: (items: FloorplanItem[]) => FloorplanItem[]) =>
    editFloor((entry) => ({ ...entry, items: edit(entry.items ?? []) }));
  // Whatever was just placed keeps its room, so the next thing lands there too.
  const target =
    room ??
    (floor && (marker ?? item)
      ? (roomAt(floor.rooms, (marker ?? item)!.x, (marker ?? item)!.y) ??
        undefined)
      : undefined);
  return (
    <>
      <header className="config-header">
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-2"
          disabled={saveState === "saving"}
          onClick={onCancel}
        >
          {t.cancel}
        </Button>
        <h1 className="text-center text-base font-semibold tracking-tight">
          {t.floorplanEdit}
        </h1>
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-2"
          disabled={saveState === "saving"}
          onClick={save}
        >
          {saveState === "saving" && (
            <LoaderCircle className="size-4 animate-spin" aria-label={t.saving} />
          )}
          {t.floorplanSave}
        </Button>
      </header>
      {saveState === "error" && (
        <p className="error" role="alert">
          {t.saveError}
        </p>
      )}
      <fieldset
        disabled={saveState === "saving"}
        className="flex min-w-0 flex-col gap-6 border-0 p-0"
      >
        <div className="flex flex-wrap items-end gap-2">
          {draft.floors.length > 1 && floor && (
            <Segmented
              className="max-w-full basis-full flex-wrap"
              aria-label={t.floorplanFloors}
              value={floor.id}
              onValueChange={openFloor}
            >
              {draft.floors.map((entry, index) => (
                <SegmentedItem
                  key={entry.id}
                  value={entry.id}
                  className="min-h-9 flex-none"
                >
                  {entry.name.trim() || t.floorplanNewFloor(index + 1)}
                </SegmentedItem>
              ))}
            </Segmented>
          )}
          {floor && (
            <Field label={t.floorplanFloorName} className="min-w-40 flex-1">
              <Input
                value={floor.name}
                maxLength={100}
                onChange={(event) =>
                  editFloor((entry) => ({ ...entry, name: event.target.value }))
                }
              />
            </Field>
          )}
          <Button
            variant="outline"
            disabled={draft.floors.length >= maxFloors}
            onClick={() => {
              const id = freeId(
                "floor",
                draft.floors.map((entry) => entry.id),
              );
              setDraft({
                floors: [
                  ...draft.floors,
                  {
                    id,
                    name: draft.floors.length
                      ? t.floorplanNewFloor(draft.floors.length + 1)
                      : t.floorplanGroundFloor,
                    rooms: [],
                    markers: [],
                  },
                ],
              });
              openFloor(id);
            }}
          >
            <Plus />
            {t.floorplanAddFloor}
          </Button>
          {draft.floors.length > 1 && floor && (
            <Button
              variant="outline"
              size="icon"
              className="text-destructive"
              aria-label={t.floorplanDeleteFloor}
              title={t.floorplanDeleteFloor}
              onClick={() => {
                setDraft({
                  floors: draft.floors.filter((entry) => entry.id !== floor.id),
                });
                setSelection(null);
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
        {floor && view && (
          <>
            <EditorCanvas
              floor={floor}
              view={view}
              selection={selection}
              language={hass.language}
              onSelect={setSelection}
              onEdit={editFloor}
            />
            {room && (
              <SelectedRoom
                key={room.id}
                room={room}
                hass={hass}
                onEdit={(next) =>
                  editFloor((entry) => ({
                    ...entry,
                    rooms: entry.rooms.map((item) =>
                      item.id === room.id ? next : item,
                    ),
                  }))
                }
                onDelete={() => {
                  editFloor((entry) => ({
                    ...entry,
                    rooms: entry.rooms.filter((item) => item.id !== room.id),
                  }));
                  setSelection(null);
                }}
              />
            )}
            {marker && (
              <Panel title={t.floorplanSelectedMarker}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{marker.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {t.floorplanMarkerPosition(
                        formatMeters(marker.x, hass.language),
                        formatMeters(marker.y, hass.language),
                      )}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="text-destructive"
                    onClick={() => {
                      editFloor((entry) => ({
                        ...entry,
                        markers: entry.markers.filter(
                          (item) => item.entity_id !== marker.entityId,
                        ),
                      }));
                      setSelection(null);
                    }}
                  >
                    <Trash2 />
                    {t.floorplanRemoveMarker}
                  </Button>
                </div>
              </Panel>
            )}
            {item && (
              <SelectedItem
                key={item.id}
                item={item}
                language={hass.language}
                onEdit={(next) =>
                  editItems((items) =>
                    items.map((entry) => (entry.id === item.id ? next : entry)),
                  )
                }
                onDelete={() => {
                  editItems((items) =>
                    items.filter((entry) => entry.id !== item.id),
                  );
                  setSelection(null);
                }}
              />
            )}
            <AddRoom
              key={`room:${floor.id}`}
              floor={floor}
              draft={draft}
              hass={hass}
              onAdd={(next) => {
                editFloor((entry) => ({
                  ...entry,
                  rooms: [...entry.rooms, next],
                }));
                setSelection({ type: "room", id: next.id });
              }}
            />
            <PlaceEntity
              floor={floor}
              room={target}
              hass={hass}
              onPlace={(entityId, x, y) => {
                editFloor((entry) => ({
                  ...entry,
                  markers: [...entry.markers, { entity_id: entityId, x, y }],
                }));
                setSelection({ type: "marker", id: entityId });
              }}
            />
            <AddItem
              floor={floor}
              room={target}
              language={hass.language}
              onAdd={(next) => {
                editItems((items) => [...items, next]);
                setSelection({ type: "item", id: next.id });
              }}
            />
          </>
        )}
      </fieldset>
    </>
  );
}

/** Rugs first and large pieces before small ones, so each stays within reach. */
const stacked = (items: readonly FloorplanItem[]) => {
  const area = (item: FloorplanItem) => {
    const { width, depth } = itemFootprint(item);
    return item.kind === "rug" ? Infinity : width * depth;
  };
  return [...items].sort((a, b) => area(b) - area(a));
};

const gridPath = (bounds: FloorBounds, step: number) => {
  const lines: string[] = [];
  for (let x = bounds.minX; x <= bounds.maxX; x += step)
    lines.push(`M${x} ${bounds.minY}V${bounds.maxY}`);
  for (let y = bounds.minY; y <= bounds.maxY; y += step)
    lines.push(`M${bounds.minX} ${y}H${bounds.maxX}`);
  return lines.join("");
};

function EditorCanvas({
  floor,
  view,
  selection,
  language,
  onSelect,
  onEdit,
}: {
  floor: FloorplanFloor;
  view: FloorplanFloorView;
  selection: Selection;
  language: string;
  onSelect: (selection: Selection) => void;
  onEdit: EditFloor;
}) {
  const t = messages(language);
  const frame = useRef<HTMLDivElement>(null);
  // A frame that followed the dragged room would slide the plan under the pointer.
  const [held, setHeld] = useState<FloorBounds | null>(null);
  const drag = useRef<{
    pointer: number;
    x: number;
    y: number;
    metersPerPixel: number;
    apply: (dx: number, dy: number) => void;
  } | null>(null);
  const bounds = held ?? floorBounds(floor, 2);
  const dragHandlers = (
    start: () => (dx: number, dy: number) => void,
  ) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      event.stopPropagation();
      const width = frame.current?.getBoundingClientRect().width;
      if (!width || (event.pointerType === "mouse" && event.button !== 0))
        return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        metersPerPixel: bounds.width / width,
        apply: start(),
      };
      setHeld(bounds);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (current?.pointer !== event.pointerId) return;
      current.apply(
        (event.clientX - current.x) * current.metersPerPixel,
        (event.clientY - current.y) * current.metersPerPixel,
      );
    },
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  });
  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setHeld(null);
  }
  const moveRoom = (room: FloorplanRoom) => () => {
    // Whatever stands in the room moves with it.
    const carried = new Map(
      floor.markers
        .filter((marker) => roomAt([room], marker.x, marker.y))
        .map((marker) => [marker.entity_id, marker]),
    );
    const furniture = new Map(
      (floor.items ?? [])
        .filter((item) => roomAt([room], item.x, item.y))
        .map((item) => [item.id, item]),
    );
    return (dx: number, dy: number) => {
      const x = clampCoordinate(snapMeters(room.x + dx));
      const y = clampCoordinate(snapMeters(room.y + dy));
      onEdit((entry) => ({
        ...entry,
        rooms: entry.rooms.map((item) =>
          item.id === room.id ? { ...item, x, y } : item,
        ),
        markers: entry.markers.map((item) => {
          const from = carried.get(item.entity_id);
          return from
            ? {
                ...item,
                x: clampCoordinate(snapMeters(from.x + x - room.x, 0.05)),
                y: clampCoordinate(snapMeters(from.y + y - room.y, 0.05)),
              }
            : item;
        }),
        ...(entry.items && {
          items: entry.items.map((item) => {
            const from = furniture.get(item.id);
            return from
              ? {
                  ...item,
                  x: clampCoordinate(snapMeters(from.x + x - room.x, 0.05)),
                  y: clampCoordinate(snapMeters(from.y + y - room.y, 0.05)),
                }
              : item;
          }),
        }),
      }));
    };
  };
  const moveItem = (item: FloorplanItem) => () => (dx: number, dy: number) =>
    onEdit((entry) => ({
      ...entry,
      items: entry.items?.map((other) =>
        other.id === item.id
          ? {
              ...other,
              x: clampCoordinate(snapMeters(item.x + dx, 0.1)),
              y: clampCoordinate(snapMeters(item.y + dy, 0.1)),
            }
          : other,
      ),
    }));
  const resizeRoom = (room: FloorplanRoom) => () => (dx: number, dy: number) =>
    onEdit((entry) => ({
      ...entry,
      rooms: entry.rooms.map((item) =>
        item.id === room.id
          ? {
              ...item,
              width: clampDimension(snapMeters(room.width + dx)),
              height: clampDimension(snapMeters(room.height + dy)),
            }
          : item,
      ),
    }));
  const moveMarker =
    (marker: FloorplanFloor["markers"][number]) =>
    () =>
    (dx: number, dy: number) =>
      onEdit((entry) => ({
        ...entry,
        markers: entry.markers.map((item) =>
          item.entity_id === marker.entity_id
            ? {
                ...item,
                x: clampCoordinate(snapMeters(marker.x + dx, 0.1)),
                y: clampCoordinate(snapMeters(marker.y + dy, 0.1)),
              }
            : item,
        ),
      }));
  const selectedRoom =
    selection?.type === "room"
      ? floor.rooms.find((room) => room.id === selection.id)
      : undefined;
  return (
    <section aria-label={t.floorplanCanvas} className="space-y-2">
      <Tray info={<span className="truncate">{t.floorplanEditorHint}</span>}>
        <div className="tray-card overflow-hidden select-none">
          <div
            ref={frame}
            className="relative mx-auto w-full"
            style={frameSize(bounds, "60dvh")}
            onPointerDown={() => onSelect(null)}
          >
            <svg
              aria-hidden
              viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
              className="absolute inset-0 size-full"
            >
              {bounds.width <= 60 && bounds.height <= 60 && (
                <path
                  data-grid="minor"
                  d={gridPath(bounds, 0.25)}
                  fill="none"
                  stroke="var(--border)"
                  strokeOpacity="0.6"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                  shapeRendering="crispEdges"
                />
              )}
              <path
                data-grid="major"
                d={gridPath(bounds, 1)}
                fill="none"
                stroke="var(--muted-foreground)"
                strokeOpacity="0.3"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                shapeRendering="crispEdges"
              />
              {floor.rooms.map((room) => {
                const selected = room === selectedRoom;
                return (
                  <rect
                    key={room.id}
                    x={room.x}
                    y={room.y}
                    width={room.width}
                    height={room.height}
                    fill={
                      selected
                        ? "color-mix(in oklab, var(--foreground) 8%, var(--card))"
                        : "var(--card)"
                    }
                    fillOpacity="0.9"
                    stroke="var(--foreground)"
                    strokeOpacity={selected ? 1 : 0.6}
                    strokeWidth={selected ? 3 : 2}
                    vectorEffect="non-scaling-stroke"
                    shapeRendering="crispEdges"
                  />
                );
              })}
            </svg>
            {floor.rooms.map((room, index) => {
              const name = view.rooms[index].name;
              return (
                <button
                  key={room.id}
                  type="button"
                  data-room={room.id}
                  aria-pressed={room === selectedRoom}
                  className="absolute flex cursor-move flex-col items-center justify-center overflow-hidden p-1 text-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  style={{ ...frameRect(bounds, room), touchAction: "none" }}
                  onClick={() => onSelect({ type: "room", id: room.id })}
                  {...dragHandlers(() => {
                    onSelect({ type: "room", id: room.id });
                    return moveRoom(room)();
                  })}
                >
                  <span className="max-w-full truncate text-xs leading-5 font-medium">
                    {name}
                  </span>
                  <span className="max-w-full truncate text-[0.6875rem] leading-4 text-muted-foreground">
                    {t.floorplanDimensions(
                      formatMeters(room.width, language),
                      formatMeters(room.height, language),
                    )}
                  </span>
                </button>
              );
            })}
            {stacked(floor.items ?? []).map((item) => {
              const Icon = itemIcons[item.kind];
              const name = t.floorplanItemKinds[item.kind];
              const footprint = itemFootprint(item);
              const selected =
                selection?.type === "item" && selection.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-item={item.id}
                  aria-label={name}
                  aria-pressed={selected}
                  title={name}
                  // Dashed, so furniture reads apart from the rooms it stands in.
                  className={cn(
                    "absolute flex min-h-6 min-w-6 -translate-1/2 cursor-move flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md border border-dashed border-foreground/40 bg-card/70 text-muted-foreground shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selected &&
                      "border-solid border-primary bg-primary/90 text-primary-foreground",
                  )}
                  style={{
                    left: `${((item.x - bounds.minX) / bounds.width) * 100}%`,
                    top: `${((item.y - bounds.minY) / bounds.height) * 100}%`,
                    width: `${(footprint.width / bounds.width) * 100}%`,
                    height: `${(footprint.depth / bounds.height) * 100}%`,
                    touchAction: "none",
                  }}
                  onClick={() => onSelect({ type: "item", id: item.id })}
                  {...dragHandlers(() => {
                    onSelect({ type: "item", id: item.id });
                    return moveItem(item)();
                  })}
                >
                  <Icon
                    className="size-3.5 shrink-0"
                    style={{
                      transform: `rotate(${item.rotation ?? 0}deg)${item.flip ? " scaleX(-1)" : ""}`,
                    }}
                  />
                  <span className="max-w-full truncate px-0.5 text-[0.625rem] leading-3 font-medium">
                    {name}
                  </span>
                </button>
              );
            })}
            {selectedRoom && (
              <button
                type="button"
                data-resize={selectedRoom.id}
                aria-label={t.floorplanResize(
                  view.rooms[floor.rooms.indexOf(selectedRoom)].name,
                )}
                className="absolute grid size-9 -translate-1/2 cursor-nwse-resize place-items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                style={{
                  left: `${((selectedRoom.x + selectedRoom.width - bounds.minX) / bounds.width) * 100}%`,
                  top: `${((selectedRoom.y + selectedRoom.height - bounds.minY) / bounds.height) * 100}%`,
                  touchAction: "none",
                }}
                {...dragHandlers(resizeRoom(selectedRoom))}
              >
                <span className="size-3.5 rounded-sm border-2 border-foreground bg-card shadow-sm" />
              </button>
            )}
            {floor.markers.map((marker, index) => {
              const { name, kind } = view.markers[index];
              const Icon = markerIcons[kind];
              const selected =
                selection?.type === "marker" &&
                selection.id === marker.entity_id;
              return (
                <button
                  key={marker.entity_id}
                  type="button"
                  data-marker={marker.entity_id}
                  aria-label={name}
                  aria-pressed={selected}
                  title={name}
                  className={cn(
                    "absolute grid size-8 -translate-1/2 cursor-move place-items-center rounded-full border bg-card text-muted-foreground shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selected &&
                      "border-primary bg-primary text-primary-foreground",
                  )}
                  style={{
                    left: `${((marker.x - bounds.minX) / bounds.width) * 100}%`,
                    top: `${((marker.y - bounds.minY) / bounds.height) * 100}%`,
                    touchAction: "none",
                  }}
                  onClick={() =>
                    onSelect({ type: "marker", id: marker.entity_id })
                  }
                  {...dragHandlers(() => {
                    onSelect({ type: "marker", id: marker.entity_id });
                    return moveMarker(marker)();
                  })}
                >
                  <Icon className="size-4" />
                </button>
              );
            })}
          </div>
        </div>
      </Tray>
    </section>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h2 id={id} className="px-1 text-xs font-medium text-muted-foreground">
        {title}
      </h2>
      <Tray>
        <div className="tray-card space-y-3 p-4">{children}</div>
      </Tray>
    </section>
  );
}

function Field({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("grid min-w-0 gap-1", className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

const selectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:bg-input/30";

/** Shows what is typed as it is typed, and returns to the stored value on blur. */
function NumberField({
  label,
  value,
  step = 0.25,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Field label={label}>
      <Input
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        value={text ?? String(value)}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (event.target.value.trim() && Number.isFinite(next)) onChange(next);
        }}
        onBlur={() => setText(null)}
      />
    </Field>
  );
}

function AreaSelect({
  hass,
  value,
  onChange,
}: {
  hass: HassLike;
  value: string;
  onChange: (areaId: string) => void;
}) {
  const t = messages(hass.language);
  const areas = Object.values(hass.areas).sort((a, b) =>
    a.name.localeCompare(b.name, locale(hass.language)),
  );
  return (
    <Field label={t.floorplanArea}>
      <select
        className={selectClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t.floorplanNoArea}</option>
        {/* An area deleted from Home Assistant stays selectable until replaced. */}
        {value && !hass.areas[value] && <option value={value}>{value}</option>}
        {areas.map((area) => (
          <option key={area.area_id} value={area.area_id}>
            {area.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function AddRoom({
  floor,
  draft,
  hass,
  onAdd,
}: {
  floor: FloorplanFloor;
  draft: FloorplanConfig;
  hass: HassLike;
  onAdd: (room: FloorplanRoom) => void;
}) {
  const t = messages(hass.language);
  const [choice, setChoice] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [width, setWidth] = useState(4);
  const [depth, setDepth] = useState(3);
  const placed = new Set(
    draft.floors.flatMap((entry) => entry.rooms.map((room) => room.area_id)),
  );
  // Until the admin chooses, the next area the plan does not show yet.
  const areaId =
    choice ??
    Object.values(hass.areas)
      .sort((a, b) => a.name.localeCompare(b.name, locale(hass.language)))
      .find((area) => !placed.has(area.area_id))?.area_id ??
    "";
  return (
    <Panel title={t.floorplanAddRoom}>
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <AreaSelect hass={hass} value={areaId} onChange={setChoice} />
        </div>
        {!areaId && (
          <Field label={t.floorplanRoomName} className="col-span-2">
            <Input
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        )}
        <NumberField label={t.floorplanWidth} value={width} onChange={setWidth} />
        <NumberField label={t.floorplanDepth} value={depth} onChange={setDepth} />
      </div>
      <Button
        className="min-h-11 w-full"
        disabled={floor.rooms.length >= maxRooms}
        onClick={() => {
          const size = {
            width: clampDimension(snapMeters(width)),
            height: clampDimension(snapMeters(depth)),
          };
          onAdd({
            id: freeId(
              "room",
              floor.rooms.map((room) => room.id),
            ),
            ...(areaId
              ? { area_id: areaId }
              : { label: name.trim() || t.floorplanRoomFallback }),
            ...nextRoomPosition(floor, size.width, size.height),
            ...size,
          });
          setChoice(null);
          setName("");
        }}
      >
        <Plus />
        {t.floorplanAdd}
      </Button>
    </Panel>
  );
}

function SelectedRoom({
  room,
  hass,
  onEdit,
  onDelete,
}: {
  room: FloorplanRoom;
  hass: HassLike;
  onEdit: (room: FloorplanRoom) => void;
  onDelete: () => void;
}) {
  const t = messages(hass.language);
  return (
    <Panel title={t.floorplanSelectedRoom}>
      <div className="grid grid-cols-2 gap-3">
        <AreaSelect
          hass={hass}
          value={room.area_id ?? ""}
          onChange={(areaId) => {
            const { area_id: _, ...rest } = room;
            onEdit(areaId ? { ...rest, area_id: areaId } : rest);
          }}
        />
        <Field label={t.floorplanRoomName}>
          <Input
            value={room.label ?? ""}
            maxLength={100}
            placeholder={
              (room.area_id && hass.areas[room.area_id]?.name) ||
              t.floorplanRoomFallback
            }
            onChange={(event) => onEdit({ ...room, label: event.target.value })}
          />
        </Field>
        <NumberField
          label={t.floorplanWidth}
          value={room.width}
          onChange={(width) =>
            onEdit({ ...room, width: clampDimension(width) })
          }
        />
        <NumberField
          label={t.floorplanDepth}
          value={room.height}
          onChange={(height) =>
            onEdit({ ...room, height: clampDimension(height) })
          }
        />
        <NumberField
          label={t.floorplanX}
          value={room.x}
          onChange={(x) => onEdit({ ...room, x: clampCoordinate(x) })}
        />
        <NumberField
          label={t.floorplanY}
          value={room.y}
          onChange={(y) => onEdit({ ...room, y: clampCoordinate(y) })}
        />
      </div>
      <Button
        variant="outline"
        className="min-h-11 w-full text-destructive"
        onClick={onDelete}
      >
        <Trash2 />
        {t.floorplanDeleteRoom}
      </Button>
    </Panel>
  );
}

function SelectedItem({
  item,
  language,
  onEdit,
  onDelete,
}: {
  item: FloorplanItem;
  language: string;
  onEdit: (item: FloorplanItem) => void;
  onDelete: () => void;
}) {
  const t = messages(language);
  const size = itemSize(item);
  const footprint = itemFootprint(item);
  const rotation = item.rotation ?? 0;
  // A plant is as deep as it is wide, and looks the same from every side.
  const plant = item.kind === "monstera" || item.kind === "pilea";
  const side = (label: string, key: "width" | "depth") => (
    <NumberField
      label={label}
      value={size[key]}
      step={0.1}
      min={minItemSide}
      max={maxItemSide}
      onChange={(value) => onEdit({ ...item, [key]: clampItemSide(value) })}
    />
  );
  return (
    <Panel title={t.floorplanSelectedItem}>
      <div className="min-w-0">
        <p className="truncate font-medium">{t.floorplanItemKinds[item.kind]}</p>
        <p className="text-sm text-muted-foreground">
          {t.floorplanMarkerPosition(
            formatMeters(item.x, language),
            formatMeters(item.y, language),
          )}
          {" · "}
          {t.floorplanDimensions(
            formatMeters(footprint.width, language),
            formatMeters(footprint.depth, language),
          )}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {plant ? (
          <NumberField
            label={t.floorplanSize}
            value={size.width}
            step={0.1}
            min={minItemSide}
            max={maxItemSide}
            onChange={(value) =>
              onEdit({
                ...item,
                width: clampItemSide(value),
                depth: clampItemSide(value),
              })
            }
          />
        ) : (
          <>
            {side(t.floorplanWidth, "width")}
            {side(t.floorplanDepth, "depth")}
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {!plant && (
          <Button
            variant="outline"
            aria-label={t.floorplanRotate}
            onClick={() => {
              const { rotation: _, ...rest } = item;
              const next = ((rotation + 90) % 360) as FloorplanRotation;
              onEdit(next ? { ...rest, rotation: next } : rest);
            }}
          >
            <RotateCw />
            {t.floorplanRotate}
            <span data-rotation className="text-muted-foreground tabular-nums">
              {rotation}°
            </span>
          </Button>
        )}
        <Button
          variant="outline"
          aria-pressed={!!item.flip}
          onClick={() => {
            const { flip, ...rest } = item;
            onEdit(flip ? rest : { ...rest, flip: true });
          }}
        >
          <FlipHorizontal2 />
          {t.floorplanFlip}
        </Button>
        <Button
          variant="outline"
          className="text-destructive"
          onClick={onDelete}
        >
          <Trash2 />
          {t.floorplanRemoveItem}
        </Button>
      </div>
    </Panel>
  );
}

function PlaceEntity({
  floor,
  room,
  hass,
  onPlace,
}: {
  floor: FloorplanFloor;
  room: FloorplanRoom | undefined;
  hass: HassLike;
  onPlace: (entityId: string, x: number, y: number) => void;
}) {
  const t = messages(hass.language);
  const switchId = useId();
  const [everyRoom, setEveryRoom] = useState(false);
  const [choice, setChoice] = useState("");
  const scoped = !!room?.area_id && !everyRoom;
  const placed = new Set(floor.markers.map((marker) => marker.entity_id));
  const options = placeableEntities(
    hass,
    scoped ? room?.area_id : null,
  ).filter((entity) => !placed.has(entity.id));
  const chosen = options.find((entity) => entity.id === choice) ?? options[0];
  return (
    <Panel title={t.floorplanPlaceEntity}>
      {room?.area_id && (
        <label
          htmlFor={switchId}
          className="flex min-h-11 cursor-pointer items-center justify-between gap-3"
        >
          <span>{t.floorplanAllEntities}</span>
          <Switch
            id={switchId}
            checked={everyRoom}
            onCheckedChange={setEveryRoom}
          />
        </label>
      )}
      {chosen ? (
        <>
          <Field label={t.floorplanEntity}>
            <select
              className={selectClass}
              value={chosen.id}
              onChange={(event) => setChoice(event.target.value)}
            >
              {markerKinds.map((kind) => {
                const group = options.filter((entity) => entity.kind === kind);
                return (
                  group.length > 0 && (
                    <optgroup key={kind} label={t.floorplanKinds[kind]}>
                      {group.map((entity) => (
                        <option key={entity.id} value={entity.id}>
                          {entity.name}
                        </option>
                      ))}
                    </optgroup>
                  )
                );
              })}
            </select>
          </Field>
          <p className="text-sm text-pretty text-muted-foreground">
            {t.floorplanPlaceHint}
          </p>
          <Button
            className="min-h-11 w-full"
            disabled={floor.markers.length >= maxMarkers}
            onClick={() => {
              const bounds = floorBounds(floor, 0);
              const target = room ?? {
                x: bounds.minX,
                y: bounds.minY,
                width: bounds.width,
                height: bounds.height,
              };
              onPlace(
                chosen.id,
                clampCoordinate(snapMeters(target.x + target.width / 2, 0.1)),
                clampCoordinate(snapMeters(target.y + target.height / 2, 0.1)),
              );
            }}
          >
            {t.floorplanPlace}
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t.floorplanNoEntities}</p>
      )}
    </Panel>
  );
}

function AddItem({
  floor,
  room,
  language,
  onAdd,
}: {
  floor: FloorplanFloor;
  room: FloorplanRoom | undefined;
  language: string;
  onAdd: (item: FloorplanItem) => void;
}) {
  const t = messages(language);
  const [kind, setKind] = useState<FloorplanItemKind>("sofa");
  const items = floor.items ?? [];
  return (
    <Panel title={t.floorplanAddItem}>
      <Field label={t.floorplanItem}>
        <select
          className={selectClass}
          value={kind}
          onChange={(event) => setKind(event.target.value as FloorplanItemKind)}
        >
          {floorplanItemKinds.map((value) => (
            <option key={value} value={value}>
              {t.floorplanItemKinds[value]}
            </option>
          ))}
        </select>
      </Field>
      <p className="text-sm text-pretty text-muted-foreground">
        {t.floorplanItemHint}
      </p>
      <Button
        className="min-h-11 w-full"
        disabled={items.length >= maxItems}
        onClick={() => {
          const bounds = floorBounds(floor, 0);
          const target = room ?? {
            x: bounds.minX,
            y: bounds.minY,
            width: bounds.width,
            height: bounds.height,
          };
          onAdd({
            id: freeId(
              "item",
              items.map((item) => item.id),
            ),
            kind,
            x: clampCoordinate(snapMeters(target.x + target.width / 2, 0.1)),
            y: clampCoordinate(snapMeters(target.y + target.height / 2, 0.1)),
          });
        }}
      >
        <Plus />
        {t.floorplanAdd}
      </Button>
    </Panel>
  );
}
