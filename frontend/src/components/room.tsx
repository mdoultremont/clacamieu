import { Co2Label } from "./co2-label";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Lightbulb,
  MoveRight,
  Pencil,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingDown,
  TrendingUp,
  WashingMachine,
  Wind,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  lazy,
  Suspense,
  useMemo,
  useRef,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { messages } from "../i18n";
import { formatEnergy, formatWatts, runningWatts } from "../plug-power-view";
import { buildRoomView } from "../room-view";
import type {
  RoomDevice,
  RoomElement,
  RoomLight,
  RoomView,
} from "../room-view";
import type {
  DashboardConfig,
  HassLike,
  PlugReading,
  RoomEntityConfig,
  ServiceAction,
} from "../types";
import { cycleDetail, type CycleState } from "../cycle-view";
import { useCycles } from "../use-cycles";
import { useEnergyToday } from "../use-energy-today";
import { climateTrend, type ClimateTrend } from "../climate-trend";
import { useClimateHistory } from "../use-climate-history";
import type { RoomLighting } from "../room-lighting";
import type { RoomScenesApi } from "../use-room-scenes";
import { AirMeter, co2Scale, meterPercent } from "./air-meter";
import { entityIcons } from "./entity-icon";
import { SensorRows } from "./sensor-rows";
import { RoomHeatingSection } from "./room-heating";
import { cn } from "cn";
import { BackLink } from "./back-link";
import { Tray, trayLine } from "./tray";
import { Button } from "./ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "./ui/item";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

// Drag and drop and the drawer load when an admin first opens the editor.
const RoomCustomization = lazy(() =>
  import("./room-customization").then((module) => ({
    default: module.RoomCustomization,
  })),
);
const RoomScenesEditor = lazy(() =>
  import("./room-scenes-editor").then((module) => ({
    default: module.RoomScenesEditor,
  })),
);

type ActionProps = {
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => Promise<boolean>;
};

export function RoomScreen({
  areaId,
  config,
  ...props
}: Omit<Parameters<typeof Room>[0], "view"> & {
  areaId: string;
  config: DashboardConfig;
}) {
  const view = useMemo(
    () => buildRoomView(props.hass, config, areaId),
    [props.hass, config, areaId],
  );
  return view && <Room {...props} view={view} />;
}

export function Room({
  view,
  hass,
  lighting,
  scenesApi,
  language,
  onMoreInfo,
  isBusy,
  onAction,
  onCustomize,
  now,
}: {
  view: RoomView;
  hass: HassLike;
  now: Date;
  lighting: RoomLighting | null;
  scenesApi?: RoomScenesApi;
  onMoreInfo: (entityId: string) => void;
  language: string;
  /** Saves the room's element order and displays; absent for non-admins. */
  onCustomize?: (entities: RoomEntityConfig[]) => Promise<void>;
} & ActionProps) {
  const t = messages(language);
  const [customizing, setCustomizing] = useState(false);
  // Stays mounted after the first open, so the drawer can animate closed.
  const [customizationOpened, setCustomizationOpened] = useState(false);
  const [editingScenes, setEditingScenes] = useState(false);
  const [scenesEditorOpened, setScenesEditorOpened] = useState(false);
  const canEditScenes = Boolean(hass.user.is_admin && scenesApi);
  const openScenesEditor = () => {
    setScenesEditorOpened(true);
    setEditingScenes(true);
  };
  const shown = <T extends RoomElement>(elements: T[]) =>
    elements.filter((element) => element.display !== "hidden");
  const lights = shown(view.lights);
  const devices = shown(view.devices);
  const sensors = shown(view.sensors).sort(
    (a, b) =>
      Number(b.available) - Number(a.available) ||
      Number(b.active) - Number(a.active),
  );
  const unavailable = sensors.filter((sensor) => !sensor.available);
  const visibleSensors =
    unavailable.length > 1
      ? sensors.filter((sensor) => sensor.available)
      : sensors;
  const today = useEnergyToday(
    hass,
    devices.flatMap((device) =>
      device.display === "power" && device.power?.energyId
        ? [device.power.energyId]
        : [],
    ),
  );
  const cycles = useCycles(
    hass,
    devices.flatMap((device) =>
      device.display === "cycle" && device.power
        ? [{ entityId: device.id, plug: device.power, tracker: device.tracker }]
        : [],
    ),
    now,
  );
  const customizable =
    view.lights.length + view.devices.length + view.sensors.length > 0;
  return (
    <>
      <header className="space-y-2">
        <BackLink fallback={{ screen: "rooms" }} language={language} />
        <div className="flex items-center justify-between gap-2">
          <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight">
            {view.name}
          </h1>
          {onCustomize && customizable && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11 shrink-0 text-muted-foreground"
              aria-label={t.customizeRoom}
              title={t.customizeRoom}
              onClick={() => {
                setCustomizationOpened(true);
                setCustomizing(true);
              }}
            >
              <SlidersHorizontal />
            </Button>
          )}
        </div>
        <p className="text-muted-foreground">
          {[
            view.lightsOn ? t.lightsOn(view.lightsOn) : t.roomOff,
            view.air ? t.airQuality[view.air] : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </header>
      {lighting ? (
        <LightingTray
          name={view.name}
          lighting={lighting}
          lights={lights}
          language={language}
          isBusy={isBusy}
          onAction={onAction}
          onEditScenes={canEditScenes ? openScenesEditor : undefined}
        />
      ) : (
        <>
          {lights.length > 0 && (
            <Tray>
              <div
                role="list"
                aria-label={t.lights}
                className="tray-card overflow-hidden"
              >
                <LightRows
                  lights={lights}
                  language={language}
                  isBusy={isBusy}
                  onAction={onAction}
                />
              </div>
            </Tray>
          )}
          {(view.scenes.length > 0 || (canEditScenes && lights.length > 0)) && (
            <Tray>
              <section aria-label={t.scenes} className="tray-card p-4">
                {view.scenes.length > 0 ? (
                  <SceneChips
                    scenes={(() => {
                      const savedOrder = new Map(
                        (scenesApi?.data?.scenes ?? []).map((s, idx) => [
                          s.entity_id,
                          idx,
                        ]),
                      );
                      const useClacamieu =
                        !!scenesApi?.data?.scenes.some((s) => s.editable);
                      return [...view.scenes]
                        .sort(
                          (a, b) =>
                            (savedOrder.get(a.id) ?? view.scenes.length) -
                            (savedOrder.get(b.id) ?? view.scenes.length),
                        )
                        .map((scene) => ({
                          id: scene.id,
                          name: scene.name,
                          action: useClacamieu
                            ? {
                                domain: "clacamieu" as const,
                                service: "room_set_scene" as const,
                                entityId: scene.id,
                                label: scene.name,
                                data: { area_id: view.id, entity_id: scene.id },
                              }
                            : {
                                domain: "scene" as const,
                                service: "turn_on" as const,
                                entityId: scene.id,
                                label: scene.name,
                              },
                        }));
                    })()}
                    activeId={
                      view.lightsOn > 0
                        ? (scenesApi?.data?.active_scene_id ?? null)
                        : null
                    }
                    language={language}
                    isBusy={isBusy}
                    onAction={onAction}
                    onEditScenes={canEditScenes ? openScenesEditor : undefined}
                  />
                ) : (
                  <Button
                    variant="secondary"
                    className="min-h-11 w-full rounded-full"
                    onClick={openScenesEditor}
                  >
                    <Sparkles className="size-4" />
                    {t.setupScenes}
                  </Button>
                )}
              </section>
            </Tray>
          )}
        </>
      )}
      {devices.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {devices.map((device) =>
            device.display === "cycle" && device.power ? (
              <CycleTile
                key={device.id}
                device={device}
                watts={device.power.watts}
                cycle={cycles[device.id] ?? { status: "idle" }}
                now={now}
                language={language}
                onMoreInfo={onMoreInfo}
              />
            ) : device.display === "power" && device.power ? (
              <PowerTile
                key={device.id}
                device={device}
                power={device.power}
                energy={
                  device.power.energyId && today
                    ? (today[device.power.energyId] ?? null)
                    : null
                }
                language={language}
                onMoreInfo={onMoreInfo}
              />
            ) : (
              <DeviceTile
                key={device.id}
                device={device}
                language={language}
                onMoreInfo={onMoreInfo}
                isBusy={isBusy}
                onAction={onAction}
              />
            ),
          )}
        </div>
      )}
      {view.climate.length > 0 && (
        <Tray
          alert={
            view.air === "poor" && (
              <>
                <Wind className="size-3.5 shrink-0" />
                <span className="truncate">{t.airOutAdvice}</span>
              </>
            )
          }
          info={
            [
              (!view.air || view.air === "good") && view.comfort,
              view.outdoor && `${t.outside} ${view.outdoor}`,
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        >
          <Climate view={view} hass={hass} />
        </Tray>
      )}
      {view.heaters.length > 0 && (
        <RoomHeatingSection
          heaters={view.heaters}
          language={language}
          isBusy={isBusy}
          onAction={onAction}
          onMoreInfo={onMoreInfo}
        />
      )}
      {sensors.length > 0 && (
        <section className="space-y-2" aria-label={t.sensors}>
          <h2 className="px-1 text-xs font-medium text-muted-foreground">
            {t.sensors}
          </h2>
          {visibleSensors.length > 0 && (
            <SensorRows
              sensors={visibleSensors}
              hass={hass}
              now={now}
              onMoreInfo={onMoreInfo}
            />
          )}
          {unavailable.length > 1 && (
            <Tray>
              <details className="group">
                <summary
                  className={cn(
                    trayLine,
                    "min-h-11 cursor-pointer list-none justify-between [&::-webkit-details-marker]:hidden",
                  )}
                >
                  {t.unavailableSensors(unavailable.length)}
                  <ChevronRight className="size-4 shrink-0 group-open:hidden" />
                  <ChevronDown className="hidden size-4 shrink-0 group-open:block" />
                </summary>
                <SensorRows
                  bare
                  sensors={unavailable}
                  hass={hass}
                  now={now}
                  onMoreInfo={onMoreInfo}
                />
              </details>
            </Tray>
          )}
        </section>
      )}
      {onCustomize && customizationOpened && (
        <Suspense fallback={null}>
          <RoomCustomization
            view={view}
            language={language}
            open={customizing}
            onOpenChange={setCustomizing}
            onSave={onCustomize}
          />
        </Suspense>
      )}
      {canEditScenes && scenesApi && scenesEditorOpened && (
        <Suspense fallback={null}>
          <RoomScenesEditor
            areaId={view.id}
            roomName={view.name}
            hass={hass}
            language={language}
            open={editingScenes}
            onOpenChange={setEditingScenes}
            scenesApi={scenesApi}
          />
        </Suspense>
      )}
    </>
  );
}

const glowBadge =
  "bg-glow text-glow-foreground shadow-[0_6px_18px_-8px_var(--glow)]";

/** A small tray whose body opens more-info and whose control sits on top. */
function Tile({
  entityId,
  name,
  description,
  badge,
  control,
  language,
  onMoreInfo,
}: {
  entityId: string;
  name: string;
  description: string;
  badge: ReactNode;
  control?: ReactNode;
  language: string;
  onMoreInfo: (entityId: string) => void;
}) {
  return (
    <Tray>
      <div className="tray-card relative flex flex-1 flex-col gap-2 p-3">
        <button
          type="button"
          aria-label={messages(language).entityDetails(name)}
          onClick={() => onMoreInfo(entityId)}
          className="absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-foreground/5"
        />
        <div className="flex min-h-11 items-center justify-between gap-2">
          {badge}
          {control && <div className="relative flex gap-1">{control}</div>}
        </div>
        <div className="min-w-0">
          <p className="truncate font-medium">{name}</p>
          <p className="truncate text-sm tabular-nums text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
    </Tray>
  );
}

function Badge({
  icon: Icon,
  className,
}: {
  icon: LucideIcon;
  className: string;
}) {
  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-lg transition-[background-color,color,box-shadow] duration-200",
        className,
      )}
    >
      <Icon className="size-[1.125rem]" />
    </span>
  );
}

function DeviceTile({
  device,
  language,
  onMoreInfo,
  isBusy,
  onAction,
}: {
  device: RoomDevice;
  language: string;
  onMoreInfo: (entityId: string) => void;
} & ActionProps) {
  const cover = device.domain === "cover";
  return (
    <Tile
      entityId={device.id}
      name={device.name}
      description={
        cover && device.position !== null
          ? `${device.state} · ${device.position} %`
          : device.state
      }
      badge={
        <Badge
          icon={entityIcons[device.domain]}
          className={
            device.on && !cover
              ? glowBadge
              : "bg-muted text-muted-foreground"
          }
        />
      }
      control={
        cover ? (
          device.actions.map((action, i) => (
            <Button
              key={action.service}
              variant="outline"
              size="icon"
              className="size-11"
              aria-label={action.label}
              disabled={isBusy(device.id) || !device.available}
              onClick={() => onAction(action)}
            >
              {i === 0 ? <ArrowUp /> : <ArrowDown />}
            </Button>
          ))
        ) : (
          <span className="switch-target flex items-center">
            <Switch
              aria-label={device.name}
              checked={device.on}
              disabled={isBusy(device.id) || !device.available}
              onCheckedChange={() => onAction(device.actions[0])}
            />
          </span>
        )
      }
      language={language}
      onMoreInfo={onMoreInfo}
    />
  );
}

/** A plug shown as a reading: current draw and energy used today, no switch. */
function PowerTile({
  device,
  power,
  energy,
  language,
  onMoreInfo,
}: {
  device: RoomDevice;
  power: PlugReading;
  /** Energy used today in kWh, or null while loading or unknown. */
  energy: number | null;
  language: string;
  onMoreInfo: (entityId: string) => void;
}) {
  const t = messages(language);
  const { watts } = power;
  return (
    <Tile
      entityId={device.id}
      name={device.name}
      description={
        energy === null
          ? device.state
          : `${t.today} · ${formatEnergy(energy, language)}`
      }
      badge={
        <Badge
          icon={entityIcons.switch}
          className={
            (watts ?? 0) >= runningWatts
              ? glowBadge
              : "bg-muted text-muted-foreground"
          }
        />
      }
      control={
        <span className="pointer-events-none text-lg font-semibold tracking-tight tabular-nums">
          {watts === null ? "–" : formatWatts(watts, language)}
        </span>
      }
      language={language}
      onMoreInfo={onMoreInfo}
    />
  );
}

const cycleTones = {
  running: "bg-running/15 text-running",
  finished: "bg-finished/15 text-finished",
};

/** An appliance shown by its cycle: running, recently finished, or idle. */
function CycleTile({
  device,
  watts,
  cycle,
  now,
  language,
  onMoreInfo,
}: {
  device: RoomDevice;
  watts: number | null;
  cycle: CycleState;
  now: Date;
  language: string;
  onMoreInfo: (entityId: string) => void;
}) {
  const t = messages(language);
  return (
    <Tray className="col-span-2">
      <div className="tray-card relative flex items-center gap-3 p-3">
        <button
          type="button"
          aria-label={t.entityDetails(device.name)}
          onClick={() => onMoreInfo(device.id)}
          className="absolute inset-0 rounded-[inherit] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-foreground/5"
        />
        <Badge
          icon={WashingMachine}
          className={
            cycle.status === "running"
              ? glowBadge
              : "bg-muted text-muted-foreground"
          }
        />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{device.name}</p>
          <p className="truncate text-sm tabular-nums text-muted-foreground">
            {cycleDetail(cycle, watts, now.getTime(), language)}
          </p>
        </div>
        {cycle.status !== "idle" && (
          <span
            className={cn(
              "pointer-events-none shrink-0 rounded-full px-2.5 py-1 text-xs font-medium",
              cycleTones[cycle.status],
            )}
          >
            {cycle.status === "running" ? t.cycleRunning : t.cycleFinished}
          </span>
        )}
      </div>
    </Tray>
  );
}

function SceneChips({
  scenes,
  activeId,
  language,
  isBusy,
  onAction,
  onEditScenes,
}: {
  scenes: { id: string; name: string; action: ServiceAction }[];
  activeId?: string | null;
  language: string;
  onEditScenes?: () => void;
} & ActionProps) {
  const t = messages(language);
  return (
    <div className="flex items-center gap-2">
      <div className="-ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto pl-4 pr-1 [scrollbar-width:none]">
        {scenes.map((scene) => {
          const active = activeId === scene.id;
          return (
            <Button
              key={scene.id}
              variant="secondary"
              disabled={isBusy(scene.action.entityId)}
              aria-pressed={active || undefined}
              className={cn(
                "min-h-11 shrink-0 rounded-full px-4",
                active &&
                  "bg-glow text-glow-foreground hover:bg-glow/90 shadow-[0_6px_18px_-8px_var(--glow)]",
              )}
              onClick={() => onAction(scene.action)}
            >
              {scene.name}
            </Button>
          );
        })}
      </div>
      {onEditScenes && (
        <Button
          variant="outline"
          size="icon"
          className="size-11 shrink-0 rounded-full border-dashed text-muted-foreground"
          aria-label={t.editScenes}
          title={t.editScenes}
          onClick={onEditScenes}
        >
          <Pencil className="size-4" />
        </Button>
      )}
    </div>
  );
}

function Brightness({
  light,
  language,
  isBusy,
  onAction,
}: { light: RoomLight; language: string } & ActionProps) {
  const [value, setValue] = useState(light.brightness ?? 100);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setValue(light.brightness ?? 100);
  }, [light.brightness]);
  return (
    <Item size="sm" role="listitem">
      <ItemMedia className="text-muted-foreground">
        <Sun className="size-4" />
      </ItemMedia>
      <ItemContent>
        <Slider
          aria-label={messages(language).brightness(light.name)}
          className="min-h-11"
          value={[value]}
          min={1}
          max={100}
          step={1}
          disabled={isBusy(light.id) || !light.available}
          onPointerDownCapture={() => {
            dragging.current = true;
          }}
          onPointerUpCapture={() => {
            dragging.current = false;
          }}
          onPointerCancel={() => {
            dragging.current = false;
            setValue(light.brightness ?? 100);
          }}
          onValueChange={([next]) => setValue(next)}
          onValueCommit={async ([next]) => {
            const done = await onAction({
              domain: "light",
              service: "turn_on",
              entityId: light.id,
              label: light.name,
              data: { brightness_pct: next },
            });
            if (!done) setValue(light.brightness ?? 100);
          }}
        />
      </ItemContent>
      <ItemActions className="w-12 justify-end tabular-nums">
        {value} %
      </ItemActions>
    </Item>
  );
}

function LightRows({
  lights,
  language,
  isBusy,
  onAction,
}: { lights: RoomLight[]; language: string } & ActionProps) {
  const t = messages(language);
  return lights.map((light, index) => (
    <Fragment key={light.id}>
      {index > 0 && <ItemSeparator />}
      <div role="listitem">
        <Item size="sm" asChild>
          <label className="cursor-pointer">
            <ItemMedia className="text-muted-foreground">
              <Lightbulb className="size-4" />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{light.name}</ItemTitle>
              <ItemDescription className="tabular-nums">
                {!light.available
                  ? t.unavailable
                  : !light.on
                    ? t.lightOff
                    : light.brightness !== null
                      ? `${light.brightness} %`
                      : t.deviceOn}
              </ItemDescription>
            </ItemContent>
            <ItemActions className="switch-target">
              <Switch
                aria-label={light.name}
                checked={light.on}
                disabled={isBusy(light.id) || !light.available}
                onCheckedChange={() =>
                  onAction({
                    domain: "light",
                    service: "toggle",
                    entityId: light.id,
                    label: light.name,
                  })
                }
              />
            </ItemActions>
          </label>
        </Item>
      </div>
      {light.on && light.dimmable && (
        <>
          <ItemSeparator />
          <Brightness
            key={light.id}
            light={light}
            language={language}
            isBusy={isBusy}
            onAction={onAction}
          />
        </>
      )}
    </Fragment>
  ));
}

function Climate({ view, hass }: { view: RoomView; hass: HassLike }) {
  const t = messages(hass.language);
  const history = useClimateHistory(
    hass,
    view.climate.map((sensor) => sensor.entityId),
  );
  const trend = (sensor: RoomView["climate"][number]) =>
    climateTrend(
      sensor.label,
      history[sensor.entityId],
      sensor.raw,
      hass.language,
    );
  const readings = view.climate.filter((sensor) => sensor.label !== "co2");
  const co2 = view.climate.find((sensor) => sensor.label === "co2");
  const poor = view.air === "poor";
  return (
    <section aria-label={t.climate} className="tray-card space-y-4 p-4">
      {readings.length > 0 && (
        <dl
          className="grid divide-x"
          style={{ gridTemplateColumns: `repeat(${readings.length}, 1fr)` }}
        >
          {readings.map((sensor) => (
            <div
              key={sensor.label}
              className="min-w-0 px-3 first:pl-0 last:pr-0"
            >
              <dt className="truncate text-xs text-muted-foreground">
                {t[sensor.label]}
              </dt>
              <dd className="text-2xl font-semibold tracking-tight tabular-nums">
                {sensor.label === "temperature" ? (
                  `${sensor.value}°`
                ) : (
                  <>
                    {sensor.value}
                    <span className="ml-1 text-sm font-normal text-muted-foreground">
                      {sensor.unit}
                    </span>
                  </>
                )}
              </dd>
              <dd>
                <Trend trend={trend(sensor)} language={hass.language} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {co2 && (
        <div
          className={cn("space-y-2", readings.length > 0 && "border-t pt-4")}
        >
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-xs text-muted-foreground"><Co2Label text={t.co2} /></p>
            {view.air && (
              <p
                className={cn(
                  "text-xs",
                  poor ? "font-medium text-air-poor" : "text-muted-foreground",
                )}
              >
                {t.airQuality[view.air]}
              </p>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <p
              className={cn(
                "text-2xl font-semibold tracking-tight tabular-nums",
                poor && "text-air-poor",
              )}
            >
              {co2.value}
              <span className="ml-1 text-sm font-normal text-muted-foreground">
                {co2.unit}
              </span>
            </p>
            <Trend trend={trend(co2)} language={hass.language} />
          </div>
          <AirMeter ppm={co2.raw} />
          <div className="relative h-4 text-[0.625rem] tabular-nums text-muted-foreground">
            {[co2Scale.min, ...co2Scale.zones.map((zone) => zone.until)].map(
              (tick) => (
                <span
                  key={tick}
                  className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
                  style={{ left: `${meterPercent(tick, co2Scale)}%` }}
                >
                  {tick}
                </span>
              ),
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function LightingTray({
  name,
  lighting,
  lights,
  language,
  isBusy,
  onAction,
  onEditScenes,
}: {
  name: string;
  lighting: RoomLighting;
  lights: RoomLight[];
  language: string;
  onEditScenes?: () => void;
} & ActionProps) {
  const t = messages(language);
  const [value, setValue] = useState(lighting.brightness ?? 100);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current) setValue(lighting.brightness ?? 100);
  }, [lighting.brightness]);
  const { on } = lighting;
  return (
    <Tray>
      <section aria-label={t.lights} className="tray-card space-y-4 p-4">
        <label className="flex cursor-pointer items-center gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-lg transition-[background-color,color,box-shadow] duration-200",
              on ? glowBadge : "bg-muted text-muted-foreground",
            )}
          >
            <Lightbulb className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{t.lights}</span>
            <span className="block text-sm tabular-nums text-muted-foreground">
              {!lighting.available
                ? t.unavailable
                : !on
                  ? t.roomOff
                  : lighting.brightness !== null
                    ? `${t.roomOn} · ${lighting.brightness} %`
                    : t.roomOn}
            </span>
          </span>
          <span className="switch-target flex items-center">
            <Switch
              aria-label={t.roomLights(name)}
              checked={on}
              disabled={isBusy(lighting.entityId) || !lighting.available}
              onCheckedChange={() => onAction(lighting.toggle)}
            />
          </span>
        </label>
        {on && lighting.dimmable && (
          <div className="flex items-center gap-3">
            <Sun className="size-4 shrink-0 text-muted-foreground" />
            <Slider
              aria-label={t.brightness(name)}
              className="min-h-11 flex-1"
              value={[value]}
              min={1}
              max={100}
              step={1}
              disabled={isBusy(lighting.entityId)}
              onPointerDownCapture={() => { dragging.current = true; }}
              onPointerUpCapture={() => { dragging.current = false; }}
              onPointerCancel={() => {
                dragging.current = false;
                setValue(lighting.brightness ?? 100);
              }}
              onValueChange={([next]) => setValue(next)}
              onValueCommit={async ([next]) => {
                const done = await onAction({
                  domain: "light",
                  service: "turn_on",
                  entityId: lighting.entityId,
                  label: name,
                  data: { brightness_pct: next },
                });
                if (!done) setValue(lighting.brightness ?? 100);
              }}
            />
            <span className="w-10 text-right text-sm tabular-nums">
              {value} %
            </span>
          </div>
        )}
        {lighting.scenes.length > 0 ? (
          <SceneChips
            scenes={lighting.scenes}
            activeId={lighting.activeSceneId}
            language={language}
            isBusy={isBusy}
            onAction={onAction}
            onEditScenes={onEditScenes}
          />
        ) : (
          onEditScenes && (
            <Button
              variant="secondary"
              className="min-h-11 w-full rounded-full"
              onClick={onEditScenes}
            >
              <Sparkles className="size-4" />
              {t.setupScenes}
            </Button>
          )
        )}
      </section>
      {lights.length > 0 && (
        <details className="group">
          <summary
            className={cn(
              trayLine,
              "min-h-11 cursor-pointer list-none justify-between [&::-webkit-details-marker]:hidden",
            )}
          >
            {t.allLights(lights.length)}
            <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <div
            role="list"
            aria-label={t.lights}
            className="tray-card overflow-hidden"
          >
            <LightRows
              lights={lights}
              language={language}
              isBusy={isBusy}
              onAction={onAction}
            />
          </div>
        </details>
      )}
    </Tray>
  );
}

const trendIcons = { up: TrendingUp, down: TrendingDown, steady: MoveRight };

/** The change over the last hour, such as "↗ +0,4 in 1 h". */
function Trend({
  trend,
  language,
}: {
  trend: ClimateTrend | null;
  language: string;
}) {
  if (!trend) return null;
  const t = messages(language);
  const Icon = trendIcons[trend.direction];
  return (
    <p
      className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground"
      title={t.trendLastHour}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span>
        {trend.direction === "steady" ? t.trendSteady : trend.delta}
      </span>
      <span className="sr-only">{t.trendLastHour}</span>
    </p>
  );
}
