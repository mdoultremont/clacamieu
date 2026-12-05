import {
  Armchair,
  BedDouble,
  Coffee,
  CookingPot,
  FlipHorizontal2,
  LampDesk,
  Leaf,
  LoaderCircle,
  Pencil,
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
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { cn } from "cn";
import { guardNavigation } from "../navigation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import {
  buildFloorplanView,
  clampCoordinate,
  clampDimension,
  clampItemSide,
  clampOpeningWidth,
  floorBounds,
  formatMeters,
  frameRect,
  frameSize,
  freeId,
  itemFootprint,
  itemSize,
  markerKinds,
  maxItemSide,
  maxOpeningWidth,
  minItemSide,
  minOpeningWidth,
  nextRoomPosition,
  normalizeFloorplan,
  openingWidth,
  placeableEntities,
  resizeRoomFromCorner,
  roomAt,
  snapMeters,
  snapOpeningToWall,
  type FloorBounds,
  type FloorplanFloorView,
  type FloorplanMarkerView,
  type RoomCorner,
} from "../floorplan-view";
import { locale, messages } from "../i18n";
import {
  floorplanItemKinds,
  floorplanOpeningKinds,
  floorplanWallAxes,
  type DashboardConfig,
  type FloorplanConfig,
  type FloorplanFloor,
  type FloorplanItem,
  type FloorplanItemKind,
  type FloorplanOpening,
  type FloorplanOpeningKind,
  type FloorplanRoom,
  type FloorplanRotation,
  type FloorplanWallAxis,
  type HassLike,
} from "../types";
import { markerIcons } from "./floorplan-icons";
import { Tray } from "./tray";
import { Button } from "./ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "./ui/drawer";
import { Input } from "./ui/input";
import { Segmented, SegmentedItem } from "./ui/segmented";
import { Switch } from "./ui/switch";

// The limits the integration accepts when it saves the plan.
const maxFloors = 20;
const maxRooms = 200;
const maxMarkers = 500;
const maxItems = 500;
const maxOpenings = 200;

/** How far a pointer travels, in pixels, before a press becomes a drag. */
const dragThreshold = 5;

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

type Selected =
  | { type: "room"; id: string }
  | { type: "marker"; id: string }
  | { type: "item"; id: string }
  | { type: "opening"; id: string };
type Selection = Selected | null;
/** The open drawer: the selected element's, a floor's, or one that adds. */
type Sheet = "selection" | "floor" | "room" | "opening" | "item" | "entity";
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
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [saveState, setSaveState] = useState<"ready" | "saving" | "error">(
    "ready",
  );
  // What to do once the user agrees to lose the draft, while the question is open.
  const [leave, setLeave] = useState<(() => void) | null>(null);
  // Compared by content, so a move that is put back does not count.
  const dirty = useRef(false);
  dirty.current = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    const removeGuard = guardNavigation((proceed) => {
      if (!dirty.current) return false;
      setLeave(() => proceed);
      return true;
    });
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      removeGuard();
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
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
  const select = (next: Selection, open: Sheet | null = null) => {
    setSelection(next);
    setSheet(open);
  };
  const close = () => setSheet(null);
  const openFloor = (id: string, open: Sheet | null = null) => {
    setFloorId(id);
    select(null, open);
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
  const opening =
    selection?.type === "opening"
      ? floor?.openings?.find((entry) => entry.id === selection.id)
      : undefined;
  const editItems = (edit: (items: FloorplanItem[]) => FloorplanItem[]) =>
    editFloor((entry) => ({ ...entry, items: edit(entry.items ?? []) }));
  const editOpenings = (
    edit: (openings: FloorplanOpening[]) => FloorplanOpening[],
  ) =>
    editFloor((entry) => ({ ...entry, openings: edit(entry.openings ?? []) }));
  // Whatever was just placed keeps its room, so the next thing lands there too.
  const placed = marker ?? item ?? opening;
  const target =
    room ??
    (floor && placed
      ? (roomAt(floor.rooms, placed.x, placed.y) ?? undefined)
      : undefined);
  const floorName = (entry: FloorplanFloor) =>
    entry.name.trim() ||
    t.floorplanNewFloor(draft.floors.indexOf(entry) + 1);

  let content: ReactNode = null;
  if (!floor) content = null;
  else if (sheet === "floor")
    content = (
      <FloorSheet
        floor={floor}
        language={hass.language}
        onRename={(name) => editFloor((entry) => ({ ...entry, name }))}
        onDelete={
          draft.floors.length > 1
            ? () => {
                setDraft({
                  floors: draft.floors.filter((entry) => entry.id !== floor.id),
                });
                select(null);
              }
            : undefined
        }
        onClose={close}
      />
    );
  else if (sheet === "room")
    content = (
      <AddRoomSheet
        floor={floor}
        draft={draft}
        hass={hass}
        onClose={close}
        onAdd={(next) => {
          editFloor((entry) => ({ ...entry, rooms: [...entry.rooms, next] }));
          select({ type: "room", id: next.id });
        }}
      />
    );
  else if (sheet === "opening")
    content = (
      <AddOpeningSheet
        floor={floor}
        room={target}
        language={hass.language}
        onClose={close}
        onAdd={(next) => {
          editOpenings((openings) => [...openings, next]);
          select({ type: "opening", id: next.id });
        }}
      />
    );
  else if (sheet === "item")
    content = (
      <AddItemSheet
        floor={floor}
        room={target}
        language={hass.language}
        onClose={close}
        onAdd={(next) => {
          editItems((items) => [...items, next]);
          select({ type: "item", id: next.id });
        }}
      />
    );
  else if (sheet === "entity")
    content = (
      <PlaceEntitySheet
        floor={floor}
        room={target}
        hass={hass}
        onClose={close}
        onPlace={(entityId, x, y) => {
          editFloor((entry) => ({
            ...entry,
            markers: [...entry.markers, { entity_id: entityId, x, y }],
          }));
          select({ type: "marker", id: entityId });
        }}
      />
    );
  else if (sheet === "selection" && room)
    content = (
      <RoomSheet
        room={room}
        hass={hass}
        onClose={close}
        onEdit={(next) =>
          editFloor((entry) => ({
            ...entry,
            rooms: entry.rooms.map((other) =>
              other.id === room.id ? next : other,
            ),
          }))
        }
        onDelete={() => {
          editFloor((entry) => ({
            ...entry,
            rooms: entry.rooms.filter((other) => other.id !== room.id),
          }));
          select(null);
        }}
      />
    );
  else if (sheet === "selection" && marker)
    content = (
      <MarkerSheet
        marker={marker}
        language={hass.language}
        onClose={close}
        onDelete={() => {
          editFloor((entry) => ({
            ...entry,
            markers: entry.markers.filter(
              (other) => other.entity_id !== marker.entityId,
            ),
          }));
          select(null);
        }}
      />
    );
  else if (sheet === "selection" && item)
    content = (
      <ItemSheet
        item={item}
        language={hass.language}
        onClose={close}
        onEdit={(next) =>
          editItems((items) =>
            items.map((entry) => (entry.id === item.id ? next : entry)),
          )
        }
        onDelete={() => {
          editItems((items) => items.filter((entry) => entry.id !== item.id));
          select(null);
        }}
      />
    );
  else if (sheet === "selection" && opening)
    content = (
      <OpeningSheet
        opening={opening}
        language={hass.language}
        onClose={close}
        onEdit={(next) =>
          editOpenings((openings) =>
            openings.map((entry) => (entry.id === opening.id ? next : entry)),
          )
        }
        onDelete={() => {
          editOpenings((openings) =>
            openings.filter((entry) => entry.id !== opening.id),
          );
          select(null);
        }}
      />
    );

  const tools: { sheet: Sheet; label: string; name: string; full: boolean }[] =
    floor
      ? [
          {
            sheet: "room",
            label: t.floorplanToolRoom,
            name: t.floorplanAddRoom,
            full: floor.rooms.length >= maxRooms,
          },
          {
            sheet: "opening",
            label: t.floorplanToolOpening,
            name: t.floorplanAddOpening,
            full: (floor.openings?.length ?? 0) >= maxOpenings,
          },
          {
            sheet: "item",
            label: t.floorplanToolItem,
            name: t.floorplanAddItem,
            full: (floor.items?.length ?? 0) >= maxItems,
          },
          {
            sheet: "entity",
            label: t.floorplanToolEntity,
            name: t.floorplanPlaceEntity,
            full: floor.markers.length >= maxMarkers,
          },
        ]
      : [];
  return (
    <>
      <header className="config-header">
        <Button
          variant="ghost"
          className="min-h-11 min-w-11 px-2"
          disabled={saveState === "saving"}
          onClick={() => (dirty.current ? setLeave(() => onCancel) : onCancel())}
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
      <AlertDialog
        open={leave !== null}
        onOpenChange={(open) => {
          if (!open) setLeave(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.floorplanDiscardTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.floorplanDiscardDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="group-data-[size=sm]/alert-dialog-content:grid-cols-1">
            <AlertDialogCancel className="min-h-11">
              {t.floorplanDiscardKeep}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="min-h-11"
              onClick={() => {
                // The draft is given up, so the guard must not ask again.
                dirty.current = false;
                leave?.();
              }}
            >
              {t.floorplanDiscardConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {saveState === "error" && (
        <p className="error" role="alert">
          {t.saveError}
        </p>
      )}
      <fieldset
        disabled={saveState === "saving"}
        className="flex min-w-0 flex-col gap-3 border-0 p-0"
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            {draft.floors.length > 1 && floor ? (
              <Segmented
                className="max-w-full flex-wrap"
                aria-label={t.floorplanFloors}
                value={floor.id}
                onValueChange={(id) => openFloor(id)}
              >
                {draft.floors.map((entry) => (
                  <SegmentedItem
                    key={entry.id}
                    value={entry.id}
                    className="min-h-9 flex-none"
                  >
                    {floorName(entry)}
                  </SegmentedItem>
                ))}
              </Segmented>
            ) : (
              floor && (
                <p data-floor-name className="truncate px-1 text-sm font-medium">
                  {floorName(floor)}
                </p>
              )
            )}
          </div>
          {floor && (
            <Button
              variant="outline"
              size="icon"
              className="shrink-0"
              aria-label={t.floorplanManageFloor}
              title={t.floorplanManageFloor}
              onClick={() => select(null, "floor")}
            >
              <Pencil />
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            className="shrink-0"
            aria-label={t.floorplanAddFloor}
            title={t.floorplanAddFloor}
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
              // The new floor opens on its name, ready to be typed over.
              openFloor(id, "floor");
            }}
          >
            <Plus />
          </Button>
        </div>
        {floor && view && (
          <>
            <EditorCanvas
              floor={floor}
              view={view}
              selection={selection}
              language={hass.language}
              onSelect={(next) => select(next)}
              onOpen={(next) => select(next, "selection")}
              onEdit={editFloor}
            />
            <div
              role="toolbar"
              aria-label={t.floorplanTools}
              className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            >
              {tools.map((tool) => (
                <Button
                  key={tool.sheet}
                  variant="outline"
                  className="min-h-11 min-w-0"
                  data-tool={tool.sheet}
                  aria-label={tool.name}
                  title={tool.name}
                  disabled={tool.full}
                  onClick={() => setSheet(tool.sheet)}
                >
                  <Plus />
                  <span className="truncate">{tool.label}</span>
                </Button>
              ))}
            </div>
          </>
        )}
      </fieldset>
      <Drawer
        open={content !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        shouldScaleBackground={false}
        noBodyStyles
      >
        <DrawerContent className="config-drawer">{content}</DrawerContent>
      </Drawer>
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

const roomCorners: RoomCorner[] = ["nw", "ne", "sw", "se"];

const oak = "oklch(0.7 0.13 68)";
const glass = "oklch(0.62 0.13 235)";

/** A door as a bar in its wall with the sweep of its leaf, a window as a glazed bar. */
function OpeningBar({
  opening,
  selected,
}: {
  opening: FloorplanOpening;
  selected: boolean;
}) {
  const { x, y } = opening;
  const width = openingWidth(opening);
  const half = width / 2;
  const flat = opening.axis === "horizontal";
  const stroke = {
    vectorEffect: "non-scaling-stroke",
    strokeLinecap: "butt",
  } as const;
  const along = flat
    ? { x1: x - half, y1: y, x2: x + half, y2: y }
    : { x1: x, y1: y - half, x2: x, y2: y + half };
  if (opening.kind === "window") {
    const pane = flat
      ? { x: x - half, y: y - 0.09, width, height: 0.18 }
      : { x: x - 0.09, y: y - half, width: 0.18, height: width };
    return (
      <g data-opening-bar={opening.id} data-kind="window" data-axis={opening.axis}>
        <rect
          {...pane}
          {...stroke}
          fill={`color-mix(in oklab, ${glass} 22%, var(--card))`}
          stroke={glass}
          strokeWidth={selected ? 2.5 : 1.5}
        />
        <line {...along} {...stroke} stroke={glass} strokeWidth="1" />
      </g>
    );
  }
  return (
    <g data-opening-bar={opening.id} data-kind="door" data-axis={opening.axis}>
      {/* The gap the door leaves in the wall line. */}
      <line {...along} {...stroke} stroke="var(--card)" strokeWidth="7" />
      <path
        d={
          flat
            ? `M${x - half} ${y}V${y + width}A${width} ${width} 0 0 0 ${x + half} ${y}`
            : `M${x} ${y - half}H${x + width}A${width} ${width} 0 0 1 ${x} ${y + half}`
        }
        {...stroke}
        fill={oak}
        fillOpacity="0.14"
        stroke={oak}
        strokeWidth="1.5"
      />
      <line
        {...along}
        {...stroke}
        stroke={oak}
        strokeWidth={selected ? 6 : 4}
      />
    </g>
  );
}

function EditorCanvas({
  floor,
  view,
  selection,
  language,
  onSelect,
  onOpen,
  onEdit,
}: {
  floor: FloorplanFloor;
  view: FloorplanFloorView;
  selection: Selection;
  language: string;
  /** Marks an element, or nothing, as selected without opening its drawer. */
  onSelect: (selection: Selection) => void;
  /** A press that did not become a drag: selects and opens the drawer. */
  onOpen: (selection: Selected) => void;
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
    moved: boolean;
    apply: (dx: number, dy: number) => void;
  } | null>(null);
  // The click a browser sends after a drag must not open the drawer.
  const dragged = useRef(false);
  const bounds = held ?? floorBounds(floor, 2);
  const gesture = (
    target: Selection,
    start: () => (dx: number, dy: number) => void,
  ) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      event.stopPropagation();
      dragged.current = false;
      const width = frame.current?.getBoundingClientRect().width;
      if (!width || (event.pointerType === "mouse" && event.button !== 0))
        return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      if (target) onSelect(target);
      drag.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        metersPerPixel: bounds.width / width,
        moved: false,
        apply: start(),
      };
      setHeld(bounds);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (current?.pointer !== event.pointerId) return;
      const dx = event.clientX - current.x;
      const dy = event.clientY - current.y;
      if (!current.moved && Math.hypot(dx, dy) <= dragThreshold) return;
      current.moved = true;
      current.apply(dx * current.metersPerPixel, dy * current.metersPerPixel);
    },
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      // A keyboard press has no pointer behind it and reports no detail.
      const afterDrag = event.detail !== 0 && dragged.current;
      dragged.current = false;
      if (target && !afterDrag) onOpen(target);
    },
  });
  function endDrag(event: ReactPointerEvent<HTMLElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    dragged.current = drag.current.moved;
    drag.current = null;
    setHeld(null);
  }
  const moveRoom = (room: FloorplanRoom) => () => {
    // Whatever stands in the room or sits on its walls moves with it.
    const inside = <T extends { x: number; y: number }, K>(
      entries: readonly T[] | undefined,
      key: (entry: T) => K,
    ) =>
      new Map(
        (entries ?? [])
          .filter((entry) => roomAt([room], entry.x, entry.y))
          .map((entry) => [key(entry), entry]),
      );
    const carried = inside(floor.markers, (marker) => marker.entity_id);
    const furniture = inside(floor.items, (item) => item.id);
    const openings = inside(floor.openings, (opening) => opening.id);
    return (dx: number, dy: number) => {
      const x = clampCoordinate(snapMeters(room.x + dx));
      const y = clampCoordinate(snapMeters(room.y + dy));
      const follow = <T extends { x: number; y: number }>(
        entry: T,
        from: { x: number; y: number } | undefined,
      ): T =>
        from
          ? {
              ...entry,
              x: clampCoordinate(snapMeters(from.x + x - room.x, 0.05)),
              y: clampCoordinate(snapMeters(from.y + y - room.y, 0.05)),
            }
          : entry;
      onEdit((entry) => ({
        ...entry,
        rooms: entry.rooms.map((other) =>
          other.id === room.id ? { ...other, x, y } : other,
        ),
        markers: entry.markers.map((other) =>
          follow(other, carried.get(other.entity_id)),
        ),
        ...(entry.items && {
          items: entry.items.map((other) =>
            follow(other, furniture.get(other.id)),
          ),
        }),
        ...(entry.openings && {
          openings: entry.openings.map((other) =>
            follow(other, openings.get(other.id)),
          ),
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
              x: clampCoordinate(snapMeters(item.x + dx)),
              y: clampCoordinate(snapMeters(item.y + dy)),
            }
          : other,
      ),
    }));
  const moveOpening =
    (opening: FloorplanOpening) => () => (dx: number, dy: number) =>
      onEdit((entry) => ({
        ...entry,
        openings: entry.openings?.map((other) =>
          other.id === opening.id
            ? {
                ...other,
                ...snapOpeningToWall(
                  entry.rooms,
                  opening.x + dx,
                  opening.y + dy,
                  opening.axis,
                ),
              }
            : other,
        ),
      }));
  const resizeRoom =
    (room: FloorplanRoom, corner: RoomCorner) =>
    () =>
    (dx: number, dy: number) =>
      onEdit((entry) => ({
        ...entry,
        rooms: entry.rooms.map((other) =>
          other.id === room.id
            ? { ...other, ...resizeRoomFromCorner(room, corner, dx, dy) }
            : other,
        ),
      }));
  const moveMarker =
    (marker: FloorplanFloor["markers"][number]) =>
    () =>
    (dx: number, dy: number) =>
      onEdit((entry) => ({
        ...entry,
        markers: entry.markers.map((other) =>
          other.entity_id === marker.entity_id
            ? {
                ...other,
                x: clampCoordinate(snapMeters(marker.x + dx)),
                y: clampCoordinate(snapMeters(marker.y + dy)),
              }
            : other,
        ),
      }));
  const selectedRoom =
    selection?.type === "room"
      ? floor.rooms.find((room) => room.id === selection.id)
      : undefined;
  const at = (x: number, y: number) => ({
    left: `${((x - bounds.minX) / bounds.width) * 100}%`,
    top: `${((y - bounds.minY) / bounds.height) * 100}%`,
  });
  return (
    <section aria-label={t.floorplanCanvas}>
      <Tray info={<span className="truncate">{t.floorplanEditorHint}</span>}>
        <div className="tray-card overflow-hidden select-none">
          <div
            ref={frame}
            className="relative mx-auto w-full"
            style={frameSize(bounds, "68dvh")}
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
                  d={gridPath(bounds, 0.2)}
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
              {floor.openings?.map((opening) => (
                <OpeningBar
                  key={opening.id}
                  opening={opening}
                  selected={
                    selection?.type === "opening" && selection.id === opening.id
                  }
                />
              ))}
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
                  {...gesture({ type: "room", id: room.id }, moveRoom(room))}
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
                    ...at(item.x, item.y),
                    width: `${(footprint.width / bounds.width) * 100}%`,
                    height: `${(footprint.depth / bounds.height) * 100}%`,
                    touchAction: "none",
                  }}
                  {...gesture({ type: "item", id: item.id }, moveItem(item))}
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
            {floor.openings?.map((opening) => {
              const name = t.floorplanOpeningKinds[opening.kind];
              const flat = opening.axis === "horizontal";
              const width = openingWidth(opening);
              const selected =
                selection?.type === "opening" && selection.id === opening.id;
              return (
                <button
                  key={opening.id}
                  type="button"
                  data-opening={opening.id}
                  aria-label={name}
                  aria-pressed={selected}
                  title={name}
                  // The bar itself is drawn under it, in meters.
                  className={cn(
                    "absolute min-h-6 min-w-6 -translate-1/2 cursor-move rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected && "ring-2 ring-primary/70",
                  )}
                  style={{
                    ...at(opening.x, opening.y),
                    width: flat
                      ? `${(width / bounds.width) * 100}%`
                      : "1.5rem",
                    height: flat
                      ? "1.5rem"
                      : `${(width / bounds.height) * 100}%`,
                    touchAction: "none",
                  }}
                  {...gesture(
                    { type: "opening", id: opening.id },
                    moveOpening(opening),
                  )}
                />
              );
            })}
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
                  style={{ ...at(marker.x, marker.y), touchAction: "none" }}
                  {...gesture(
                    { type: "marker", id: marker.entity_id },
                    moveMarker(marker),
                  )}
                >
                  <Icon className="size-4" />
                </button>
              );
            })}
            {selectedRoom &&
              roomCorners.map((corner) => (
                <button
                  key={corner}
                  type="button"
                  data-resize={`${selectedRoom.id}-${corner}`}
                  aria-label={t.floorplanResize(
                    view.rooms[floor.rooms.indexOf(selectedRoom)].name,
                    t.floorplanCorners[corner],
                  )}
                  className={cn(
                    "absolute grid size-9 -translate-1/2 place-items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    corner === "nw" || corner === "se"
                      ? "cursor-nwse-resize"
                      : "cursor-nesw-resize",
                  )}
                  style={{
                    ...at(
                      selectedRoom.x +
                        (corner.endsWith("e") ? selectedRoom.width : 0),
                      selectedRoom.y +
                        (corner.startsWith("s") ? selectedRoom.height : 0),
                    ),
                    touchAction: "none",
                  }}
                  {...gesture(null, resizeRoom(selectedRoom, corner))}
                >
                  <span className="size-3.5 rounded-sm border-2 border-foreground bg-card shadow-sm" />
                </button>
              ))}
          </div>
        </div>
      </Tray>
    </section>
  );
}

/** A drawer's title, scrolling body, and row of buttons. */
function Sheet({
  title,
  description,
  footer,
  children,
}: {
  title: string;
  description: string;
  footer: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{title}</DrawerTitle>
        <DrawerDescription>{description}</DrawerDescription>
      </DrawerHeader>
      <DrawerBody data-vaul-no-drag>{children}</DrawerBody>
      <DrawerFooter className="grid auto-cols-fr grid-flow-col">
        {footer}
      </DrawerFooter>
    </>
  );
}

/** Delete on the left, Done on the right: edits are already on the plan. */
function EditFooter({
  language,
  remove,
  onDelete,
  onClose,
}: {
  language: string;
  remove: string;
  onDelete?: () => void;
  onClose: () => void;
}) {
  return (
    <>
      {onDelete && (
        <Button variant="destructive" onClick={onDelete}>
          <Trash2 />
          {remove}
        </Button>
      )}
      <Button onClick={onClose}>{messages(language).done}</Button>
    </>
  );
}

function AddFooter({
  language,
  label,
  disabled,
  onAdd,
  onClose,
}: {
  language: string;
  label?: string;
  disabled?: boolean;
  onAdd: () => void;
  onClose: () => void;
}) {
  const t = messages(language);
  return (
    <>
      <Button variant="outline" onClick={onClose}>
        {t.cancel}
      </Button>
      <Button disabled={disabled} onClick={onAdd}>
        <Plus />
        {label ?? t.floorplanAdd}
      </Button>
    </>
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
  step = 0.2,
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

function FloorSheet({
  floor,
  language,
  onRename,
  onDelete,
  onClose,
}: {
  floor: FloorplanFloor;
  language: string;
  onRename: (name: string) => void;
  /** Absent for the only floor. */
  onDelete?: () => void;
  onClose: () => void;
}) {
  const t = messages(language);
  return (
    <Sheet
      title={t.floorplanFloorTitle}
      description={t.floorplanFloorDescription}
      footer={
        <EditFooter
          language={language}
          remove={t.floorplanDeleteFloor}
          onDelete={onDelete}
          onClose={onClose}
        />
      }
    >
      <Field label={t.floorplanFloorName}>
        <Input
          value={floor.name}
          maxLength={100}
          onChange={(event) => onRename(event.target.value)}
        />
      </Field>
    </Sheet>
  );
}

function AddRoomSheet({
  floor,
  draft,
  hass,
  onAdd,
  onClose,
}: {
  floor: FloorplanFloor;
  draft: FloorplanConfig;
  hass: HassLike;
  onAdd: (room: FloorplanRoom) => void;
  onClose: () => void;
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
    <Sheet
      title={t.floorplanAddRoom}
      description={t.floorplanAddRoomDescription}
      footer={
        <AddFooter
          language={hass.language}
          disabled={floor.rooms.length >= maxRooms}
          onClose={onClose}
          onAdd={() => {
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
          }}
        />
      }
    >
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
    </Sheet>
  );
}

function RoomSheet({
  room,
  hass,
  onEdit,
  onDelete,
  onClose,
}: {
  room: FloorplanRoom;
  hass: HassLike;
  onEdit: (room: FloorplanRoom) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = messages(hass.language);
  return (
    <Sheet
      title={t.floorplanSelectedRoom}
      description={t.floorplanRoomDescription}
      footer={
        <EditFooter
          language={hass.language}
          remove={t.floorplanDeleteRoom}
          onDelete={onDelete}
          onClose={onClose}
        />
      }
    >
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
    </Sheet>
  );
}

function MarkerSheet({
  marker,
  language,
  onDelete,
  onClose,
}: {
  marker: FloorplanMarkerView;
  language: string;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = messages(language);
  return (
    <Sheet
      title={t.floorplanSelectedMarker}
      description={t.floorplanMarkerDescription}
      footer={
        <EditFooter
          language={language}
          remove={t.floorplanRemoveMarker}
          onDelete={onDelete}
          onClose={onClose}
        />
      }
    >
      <div className="min-w-0">
        <p className="truncate font-medium">{marker.name}</p>
        <p className="text-sm text-muted-foreground">
          {t.floorplanMarkerPosition(
            formatMeters(marker.x, language),
            formatMeters(marker.y, language),
          )}
        </p>
      </div>
    </Sheet>
  );
}

function ItemSheet({
  item,
  language,
  onEdit,
  onDelete,
  onClose,
}: {
  item: FloorplanItem;
  language: string;
  onEdit: (item: FloorplanItem) => void;
  onDelete: () => void;
  onClose: () => void;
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
      step={0.2}
      min={minItemSide}
      max={maxItemSide}
      onChange={(value) => onEdit({ ...item, [key]: clampItemSide(value) })}
    />
  );
  return (
    <Sheet
      title={t.floorplanSelectedItem}
      description={t.floorplanItemDescription}
      footer={
        <EditFooter
          language={language}
          remove={t.floorplanRemoveItem}
          onDelete={onDelete}
          onClose={onClose}
        />
      }
    >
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
            step={0.2}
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
      <div className="grid grid-cols-2 gap-2">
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
      </div>
    </Sheet>
  );
}

function OpeningKindPicker({
  language,
  value,
  onChange,
}: {
  language: string;
  value: FloorplanOpeningKind;
  onChange: (kind: FloorplanOpeningKind) => void;
}) {
  const t = messages(language);
  return (
    <Segmented
      className="w-full"
      aria-label={t.floorplanOpeningKind}
      value={value}
      onValueChange={(next) => onChange(next as FloorplanOpeningKind)}
    >
      {floorplanOpeningKinds.map((kind) => (
        <SegmentedItem key={kind} value={kind} className="min-h-9">
          {t.floorplanOpeningKinds[kind]}
        </SegmentedItem>
      ))}
    </Segmented>
  );
}

function OpeningSheet({
  opening,
  language,
  onEdit,
  onDelete,
  onClose,
}: {
  opening: FloorplanOpening;
  language: string;
  onEdit: (opening: FloorplanOpening) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = messages(language);
  return (
    <Sheet
      title={t.floorplanSelectedOpening}
      description={t.floorplanOpeningDescription}
      footer={
        <EditFooter
          language={language}
          remove={t.floorplanRemoveOpening}
          onDelete={onDelete}
          onClose={onClose}
        />
      }
    >
      <div className="min-w-0">
        <p className="truncate font-medium">
          {t.floorplanOpeningKinds[opening.kind]}
        </p>
        <p className="text-sm text-muted-foreground">
          {t.floorplanMarkerPosition(
            formatMeters(opening.x, language),
            formatMeters(opening.y, language),
          )}
        </p>
      </div>
      <OpeningKindPicker
        language={language}
        value={opening.kind}
        onChange={(kind) => onEdit({ ...opening, kind })}
      />
      <NumberField
        label={t.floorplanOpeningWidth}
        value={openingWidth(opening)}
        step={0.2}
        min={minOpeningWidth}
        max={maxOpeningWidth}
        onChange={(width) =>
          onEdit({ ...opening, width: clampOpeningWidth(width) })
        }
      />
      <Field label={t.floorplanWallAxis}>
        <select
          className={selectClass}
          value={opening.axis}
          onChange={(event) =>
            onEdit({ ...opening, axis: event.target.value as FloorplanWallAxis })
          }
        >
          {floorplanWallAxes.map((axis) => (
            <option key={axis} value={axis}>
              {t.floorplanWallAxes[axis]}
            </option>
          ))}
        </select>
      </Field>
    </Sheet>
  );
}

/**
 * Where a new opening lands: the middle of the room's top wall, or of the
 * next wall around the room that has no opening there yet.
 */
function openingSpot(
  floor: FloorplanFloor,
  room: FloorplanRoom | undefined,
): Pick<FloorplanOpening, "x" | "y" | "axis"> {
  if (!room) {
    const bounds = floorBounds(floor, 0);
    return snapOpeningToWall(
      floor.rooms,
      bounds.minX + bounds.width / 2,
      bounds.minY + bounds.height / 2,
      "horizontal",
    );
  }
  const across = room.x + room.width / 2;
  const down = room.y + room.height / 2;
  const spots = (
    [
      [across, room.y, "horizontal"],
      [room.x, down, "vertical"],
      [across, room.y + room.height, "horizontal"],
      [room.x + room.width, down, "vertical"],
    ] as const
  ).map(([x, y, axis]) =>
    axis === "horizontal"
      ? { x: clampCoordinate(snapMeters(x)), y, axis }
      : { x, y: clampCoordinate(snapMeters(y)), axis },
  );
  return (
    spots.find(
      (spot) =>
        !floor.openings?.some(
          (opening) => opening.x === spot.x && opening.y === spot.y,
        ),
    ) ?? spots[0]
  );
}

function AddOpeningSheet({
  floor,
  room,
  language,
  onAdd,
  onClose,
}: {
  floor: FloorplanFloor;
  room: FloorplanRoom | undefined;
  language: string;
  onAdd: (opening: FloorplanOpening) => void;
  onClose: () => void;
}) {
  const t = messages(language);
  const [kind, setKind] = useState<FloorplanOpeningKind>("door");
  const openings = floor.openings ?? [];
  return (
    <Sheet
      title={t.floorplanAddOpening}
      description={t.floorplanAddOpeningDescription}
      footer={
        <AddFooter
          language={language}
          disabled={openings.length >= maxOpenings}
          onClose={onClose}
          onAdd={() =>
            onAdd({
              id: freeId(
                "opening",
                openings.map((opening) => opening.id),
              ),
              kind,
              // Without a selection, the first room's walls are the nearest thing to aim at.
              ...openingSpot(floor, room ?? floor.rooms[0]),
            })
          }
        />
      }
    >
      <OpeningKindPicker language={language} value={kind} onChange={setKind} />
    </Sheet>
  );
}

/** The middle of the room, or of the whole floor without one. */
function middle(floor: FloorplanFloor, room: FloorplanRoom | undefined) {
  const bounds = floorBounds(floor, 0);
  const target = room ?? {
    x: bounds.minX,
    y: bounds.minY,
    width: bounds.width,
    height: bounds.height,
  };
  return {
    x: clampCoordinate(snapMeters(target.x + target.width / 2)),
    y: clampCoordinate(snapMeters(target.y + target.height / 2)),
  };
}

function PlaceEntitySheet({
  floor,
  room,
  hass,
  onPlace,
  onClose,
}: {
  floor: FloorplanFloor;
  room: FloorplanRoom | undefined;
  hass: HassLike;
  onPlace: (entityId: string, x: number, y: number) => void;
  onClose: () => void;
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
    <Sheet
      title={t.floorplanPlaceEntity}
      description={t.floorplanPlaceHint}
      footer={
        <AddFooter
          language={hass.language}
          label={t.floorplanPlace}
          disabled={!chosen || floor.markers.length >= maxMarkers}
          onClose={onClose}
          onAdd={() => {
            if (!chosen) return;
            const { x, y } = middle(floor, room);
            onPlace(chosen.id, x, y);
          }}
        />
      }
    >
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
      ) : (
        <p className="text-sm text-muted-foreground">{t.floorplanNoEntities}</p>
      )}
    </Sheet>
  );
}

function AddItemSheet({
  floor,
  room,
  language,
  onAdd,
  onClose,
}: {
  floor: FloorplanFloor;
  room: FloorplanRoom | undefined;
  language: string;
  onAdd: (item: FloorplanItem) => void;
  onClose: () => void;
}) {
  const t = messages(language);
  const [kind, setKind] = useState<FloorplanItemKind>("sofa");
  const items = floor.items ?? [];
  return (
    <Sheet
      title={t.floorplanAddItem}
      description={t.floorplanItemHint}
      footer={
        <AddFooter
          language={language}
          disabled={items.length >= maxItems}
          onClose={onClose}
          onAdd={() =>
            onAdd({
              id: freeId(
                "item",
                items.map((item) => item.id),
              ),
              kind,
              ...middle(floor, room),
            })
          }
        />
      }
    >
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
    </Sheet>
  );
}
