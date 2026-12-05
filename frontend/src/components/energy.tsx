import {
  Fragment,
  type PointerEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Tray } from "./tray";
import { Plug, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "cn";
import { cycleAppliances } from "../cycle-view";
import { buildEnergyLiveView, visiblePlugReadings } from "../energy-live-view";
import {
  buildEnergyView,
  energyCurrency,
  type EnergyBucket,
  type EnergyPeriod,
  type EnergyPrefs,
  type EnergyView,
} from "../energy-view";
import { navigate } from "../navigation";
import { messages, numberFormatter } from "../i18n";
import type { DashboardConfig, HassLike } from "../types";
import { useCycles } from "../use-cycles";
import { useEnergy } from "../use-energy";
import { useNightlyBaseload } from "../use-energy-live";
import { EnergyLiveSankey } from "./energy-live-sankey";
import { ItemSection } from "./item-section";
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
import { Segmented, SegmentedItem } from "./ui/segmented";

const noConfig: DashboardConfig = { home_cards: null, rooms: null };

export function Energy({
  hass,
  config = noConfig,
  now,
}: {
  hass: HassLike;
  config?: DashboardConfig;
  now?: Date;
}) {
  const [period, setPeriod] = useState<EnergyPeriod>("day");
  const { state, reload } = useEnergy(hass, period);
  const lastPrefs = useRef<EnergyPrefs | null>(null);
  if (state.status === "ready") lastPrefs.current = state.prefs;
  const prefs = state.status === "ready" ? state.prefs : lastPrefs.current;
  const fallbackNow = useMemo(() => new Date(), []);
  const liveNow = now ?? (state.status === "ready" ? state.now : fallbackNow);
  const visiblePlugs = useMemo(
    () => visiblePlugReadings(hass, config),
    [hass, config],
  );
  const appliances = useMemo(
    () => cycleAppliances(hass, config),
    [hass, config],
  );
  const cycles = useCycles(hass, appliances, liveNow);
  const baseload = useNightlyBaseload(hass, prefs, visiblePlugs);
  const live = useMemo(
    () => buildEnergyLiveView(hass, config, prefs, cycles, baseload),
    [hass, config, prefs, cycles, baseload],
  );
  const showLive =
    state.status === "ready" ||
    visiblePlugs.length > 0 ||
    live.totalWatts > 0 ||
    baseload !== null;
  const t = messages(hass.language);
  // Right after a period change, the statistics on hand are the old period's.
  const loading =
    state.status === "loading" ||
    (state.status === "ready" && state.period !== period);
  const view = useMemo(
    () =>
      state.status === "ready" && !loading
        ? buildEnergyView(
            state.prefs,
            state.statistics,
            hass,
            period,
            state.now,
          )
        : null,
    [state, loading, hass, period],
  );
  // While another period loads, the last one stays in place, dimmed, so the
  // page keeps its height and the totals don't blink out.
  const lastShown = useRef<{ view: EnergyView; period: EnergyPeriod } | null>(
    null,
  );
  if (view) lastShown.current = { view, period };
  const stale = loading && lastShown.current !== null;
  const shown = view ? { view, period } : stale ? lastShown.current : null;
  const dimmed = cn(
    "energy-column transition-opacity duration-200",
    stale && "opacity-60",
  );
  return (
    <>
      <header>
        <h1 className="text-xl font-semibold tracking-tight">{t.energy}</h1>
      </header>
      <div className="energy-columns">
        <div className="energy-column">
          {showLive && (
            <EnergyLiveSankey
              view={live}
              language={hass.language}
              currency={energyCurrency(hass)}
            />
          )}
          <Segmented
            value={period}
            aria-label={t.energyPeriod}
            className="w-full"
            onValueChange={(value) => setPeriod(value as EnergyPeriod)}
          >
            {(["day", "week", "month", "year"] as const).map((value) => (
              <SegmentedItem key={value} value={value} className="min-h-11">
                {t.energyPeriods[value]}
              </SegmentedItem>
            ))}
          </Segmented>
          {shown && (
            <div data-energy-period={shown.period} className={dimmed}>
              {shown.view.kwh === null ? (
                <Tray>
                  <div data-energy-nothing className="tray-card px-4 py-3">
                    <h2 className="font-medium">
                      {t.energyNothingYet[shown.period]}
                    </h2>
                    <p className="text-sm text-pretty text-muted-foreground">
                      {t.energyNothingYetDetail}
                    </p>
                  </div>
                </Tray>
              ) : (
                <EnergyTotals
                  view={shown.view}
                  period={shown.period}
                  currency={energyCurrency(hass)}
                  language={hass.language}
                />
              )}
            </div>
          )}
        </div>
        <div className="energy-column">
          {loading && (
            <p
              role="status"
              className={stale ? "sr-only" : "px-4 text-muted-foreground"}
            >
              {t.energyLoading}
            </p>
          )}
          {loading ? null : state.status === "empty" ? (
            <Tray>
              <div className="tray-card space-y-3 p-4">
                <p className="text-muted-foreground">{t.energyEmpty}</p>
                <Button
                  variant="outline"
                  className="h-auto min-h-11 whitespace-normal"
                  asChild
                >
                  <a
                    href="/config/energy"
                    onClick={(event) => {
                      if (
                        event.metaKey ||
                        event.ctrlKey ||
                        event.shiftKey ||
                        event.altKey
                      )
                        return;
                      event.preventDefault();
                      navigate("/config/energy");
                    }}
                  >
                    {t.energySettings}
                  </a>
                </Button>
              </div>
            </Tray>
          ) : state.status === "error" ? (
            <Tray>
              <div className="tray-card space-y-3 p-4">
                <p role="alert">{t.energyError}</p>
                <Button variant="outline" className="min-h-11" onClick={reload}>
                  {t.retry}
                </Button>
              </div>
            </Tray>
          ) : null}
          {shown && (
            <div
              data-energy-period={shown.period}
              aria-busy={stale}
              className={dimmed}
            >
              <EnergyBreakdown
                key={shown.period}
                view={shown.view}
                language={hass.language}
                currency={energyCurrency(hass)}
              />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function energyFormats(language: string, currency: string) {
  const t = messages(language);
  const number = (value: number, digits = 2) =>
    numberFormatter(language, { maximumFractionDigits: digits }).format(
      value,
    );
  const energy = (value: number | null) =>
    value === null ? t.energyNoData : `${number(value)} kWh`;
  const money = (value: number) =>
    numberFormatter(language, { style: "currency", currency }).format(value);
  return { number, energy, money };
}

function EnergyTotals({
  view,
  language,
  currency,
  period,
}: {
  view: EnergyView;
  language: string;
  currency: string;
  period: EnergyPeriod;
}) {
  const t = messages(language);
  const { energy, money } = energyFormats(language, currency);
  const change =
    view.change === null
      ? "—"
      : `${numberFormatter(language, { maximumFractionDigits: 1, signDisplay: "always" }).format(view.change)} %`;
  const cards = [
    {
      label: t.energyPeriodTotals[period],
      value: view.kwh === null ? "—" : energy(view.kwh),
      detail: view.cost === null ? null : money(view.cost),
    },
    {
      label: t.energyComparison,
      value: change,
      trend: !view.change ? null : view.change < 0 ? "down" : "up",
      detail: period === "week" ? t.energyPreviousWeek : t.energyPrevious,
    },
  ];
  return (
    <section className="grid grid-cols-2 gap-3">
      {cards.map((card) => (
        <Tray key={card.label}>
          <div className="tray-card flex min-w-0 flex-1 flex-col gap-1 px-4 py-3">
            <h2 className="text-sm text-muted-foreground">{card.label}</h2>
            <p
              aria-label={card.value === "—" ? t.energyNoData : undefined}
              className={`flex items-center gap-1.5 break-words text-2xl font-semibold tabular-nums ${card.value === "—" ? "text-muted-foreground" : ""}`}
            >
              {/* Using less than before is the good direction. */}
              {card.trend === "down" && (
                <TrendingDown
                  aria-hidden
                  data-trend="down"
                  className="size-5 shrink-0 text-air-good"
                />
              )}
              {card.trend === "up" && (
                <TrendingUp
                  aria-hidden
                  data-trend="up"
                  className="size-5 shrink-0 text-air-fair"
                />
              )}
              {card.value}
            </p>
            {card.detail && (
              <p className="text-xs text-pretty text-muted-foreground">
                {card.detail}
              </p>
            )}
          </div>
        </Tray>
      ))}
    </section>
  );
}

function EnergyBreakdown({
  view,
  language,
  currency,
}: {
  view: EnergyView;
  language: string;
  currency: string;
}) {
  const t = messages(language);
  const { number, energy, money } = energyFormats(language, currency);
  return (
    <>
      {/* A period with nothing recorded says so once, above, without a chart. */}
      {view.kwh !== null && (
        <ConsumptionChart
          buckets={view.buckets}
          summary={t.energyChartSummary(energy(view.kwh))}
          language={language}
        />
      )}
      {view.kwh !== null && view.configured && view.source === "devices" && (
        <p className="px-4 text-xs text-muted-foreground">
          {t.energyDevicesOnly}
        </p>
      )}
      {view.partial && (
        <p className="px-4 text-xs text-muted-foreground">{t.energyPartial}</p>
      )}
      <ItemSection title={t.devices}>
        {view.devices.length ? (
          view.devices.map((device, index) => (
            <Fragment key={device.id}>
              {index > 0 && <ItemSeparator />}
              <Item role="listitem" size="sm">
                <ItemMedia className="text-muted-foreground">
                  <Plug className="size-4" />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{device.name}</ItemTitle>
                  {device.includedIn && (
                    <ItemDescription>
                      {t.energyIncludedIn(device.includedIn)}
                    </ItemDescription>
                  )}
                  {(view.kwh !== null || device.kwh !== null) && (
                    <ItemDescription className="tabular-nums">
                      {device.kwh === null ? t.energyNoReadings : energy(device.kwh)}
                      {device.share !== null && ` · ${number(device.share, 1)} %`}
                    </ItemDescription>
                  )}
                </ItemContent>
                {(device.watts !== null || device.cost !== null) && (
                  <ItemActions className="shrink-0 flex-col items-end gap-0 tabular-nums">
                    {device.watts !== null && (
                      <span>{number(device.watts, 0)} W</span>
                    )}
                    {device.cost !== null && (
                      <span className="text-xs text-muted-foreground">
                        {money(device.cost)}
                      </span>
                    )}
                  </ItemActions>
                )}
              </Item>
            </Fragment>
          ))
        ) : (
          <Item>
            <ItemContent>
              <ItemDescription>{t.energyNoDevices}</ItemDescription>
            </ItemContent>
          </Item>
        )}
      </ItemSection>
    </>
  );
}

export function ConsumptionChart({
  buckets,
  summary,
  language,
}: {
  buckets: EnergyBucket[];
  summary: string;
  language: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const id = useId();
  const t = messages(language);
  const number = (value: number) =>
    numberFormatter(language, { maximumFractionDigits: 2 }).format(value);
  const maximum = Math.max(...buckets.map((bucket) => bucket.kwh ?? 0), 0.1);
  const ceiling = Math.ceil(maximum * 10) / 10;
  const hasData = buckets.some((bucket) => bucket.kwh !== null);
  const chart = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(360);
  useLayoutEffect(() => {
    const element = chart.current;
    if (!element) return;
    const measure = () => {
      const measured = element.getBoundingClientRect().width;
      if (measured > 0) setWidth(measured);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const left = 42;
  const plotWidth = width - left - 4;
  const plotHeight = 144;
  const step = plotWidth / buckets.length;
  const selectedBucket = selected === null ? null : buckets[selected];
  // A thumb covers several 10 px bars; dragging along the chart picks one.
  const scrub = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !buckets.length) return;
    const x = ((event.clientX - box.left) * width) / box.width - left;
    setSelected(
      Math.min(buckets.length - 1, Math.max(0, Math.floor(x / step))),
    );
  };
  const value = (bucket: EnergyBucket) =>
    `${bucket.description} · ${bucket.kwh === null ? t.energyNoData : `${number(bucket.kwh)} kWh`}`;
  return (
    <Tray>
      <section aria-labelledby={id} className="tray-card space-y-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id={id} className="font-medium">
            {t.energyConsumption}
          </h2>
          <span data-chart-unit className="text-xs text-muted-foreground">
            kWh
          </span>
        </div>
        <svg
          ref={chart}
          viewBox={`0 0 ${width} 192`}
          // Sideways drags scrub the bars; vertical ones still scroll the page.
          className="h-48 w-full touch-pan-y overflow-visible tabular-nums select-none"
          role="group"
          aria-label={summary}
          onPointerDown={scrub}
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse" || event.buttons & 1)
              scrub(event);
          }}
        >
          {[0, 0.5, 1].map((ratio) => (
            <g key={ratio} className="text-muted-foreground">
              <line
                x1={left}
                x2={width}
                y1={12 + plotHeight * ratio}
                y2={12 + plotHeight * ratio}
                stroke="currentColor"
                opacity="0.15"
              />
              <text
                x={left - 7}
                y={16 + plotHeight * ratio}
                textAnchor="end"
                fill="currentColor"
                fontSize="11"
              >
                {hasData
                  ? number(ceiling * (1 - ratio))
                  : ratio === 1
                    ? "0"
                    : ""}
              </text>
            </g>
          ))}
          {!hasData && (
            <text
              x={left + plotWidth / 2}
              y="74"
              textAnchor="middle"
              fill="currentColor"
              fontSize="12"
              className="text-muted-foreground"
            >
              {t.energyNoData}
            </text>
          )}
          {buckets.map((bucket, index) => {
            const height =
              bucket.kwh === null ? 0 : (bucket.kwh / ceiling) * plotHeight;
            const x = left + index * step;
            const showLabel =
              index === 0 ||
              index === buckets.length - 1 ||
              index % Math.ceil(buckets.length / 5) === 0;
            return (
              <g
                key={bucket.start}
                role="button"
                tabIndex={0}
                aria-label={value(bucket)}
                aria-pressed={selected === index}
                className={`cursor-pointer outline-none focus-visible:stroke-foreground ${bucket.current ? "text-foreground" : "text-muted-foreground"}`}
                onClick={() => setSelected(index)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelected(index);
                  }
                }}
              >
                <title>{value(bucket)}</title>
                <rect
                  x={x}
                  y="8"
                  width={step}
                  height={plotHeight + 8}
                  fill="transparent"
                />
                <rect
                  x={x + Math.min(step * 0.15, 3)}
                  y={
                    12 +
                    plotHeight -
                    Math.max(
                      height,
                      bucket.kwh === null && !bucket.current ? 0 : 1,
                    )
                  }
                  width={step * 0.7}
                  height={Math.max(
                    height,
                    bucket.kwh === null && !bucket.current ? 0 : 1,
                  )}
                  rx="1.5"
                  fill="currentColor"
                  opacity={bucket.current || selected === index ? 1 : 0.45}
                />
                {selected === index && (
                  <line
                    x1={x + step * 0.15}
                    x2={x + step * 0.85}
                    y1="161"
                    y2="161"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                )}
                {showLabel && (
                  <text
                    x={x + step / 2}
                    y="181"
                    textAnchor="middle"
                    fill="currentColor"
                    stroke="none"
                    fontSize="11"
                  >
                    {bucket.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <p
          aria-live="polite"
          className="min-h-5 text-xs text-muted-foreground tabular-nums"
        >
          {selectedBucket ? value(selectedBucket) : t.energySelectBar}
        </p>
      </section>
    </Tray>
  );
}
