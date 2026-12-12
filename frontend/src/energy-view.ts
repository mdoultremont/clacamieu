import { numeric, plugPowerEntities } from "./home-view";
import { locale } from "./i18n";
import {
  energyRange,
  energyTimeZone,
  type EnergyPeriod,
} from "./energy-range";
import type { HassLike } from "./types";

// Home reads today's range without the rest of the Energy view model.
export * from "./energy-range";
export interface EnergyFlow {
  stat_energy_from: string;
  entity_energy_price?: string | null;
  number_energy_price?: number | null;
}
export interface EnergyPrefs {
  energy_sources?: ({
    type: string;
    flow_from?: EnergyFlow[];
  } & Partial<EnergyFlow>)[];
  device_consumption?: {
    stat_consumption: string;
    name?: string;
    included_in_stat?: string;
  }[];
}
export interface StatisticPoint {
  start: number;
  end: number;
  change: number | null;
}
export type EnergyStatistics = Record<string, StatisticPoint[]>;
export interface EnergyMetadata {
  statistic_id: string;
  name?: string | null;
  unit_of_measurement?: string | null;
}
export interface EnergyHistory {
  current: EnergyStatistics;
  previous: EnergyStatistics;
  metadata: EnergyMetadata[];
}
export interface EnergyBucket {
  start: number;
  end: number;
  label: string;
  description: string;
  kwh: number | null;
  current: boolean;
}
export interface EnergyView {
  configured: boolean;
  source: "grid" | "devices";
  watts: number | null;
  kwh: number | null;
  cost: number | null;
  change: number | null;
  partial: boolean;
  buckets: EnergyBucket[];
  devices: {
    id: string;
    name: string;
    includedIn: string | null;
    kwh: number | null;
    share: number | null;
    watts: number | null;
    cost: number | null;
  }[];
}

/** The instance's currency, which Home Assistant leaves unset on old cores. */
export function energyCurrency(hass: Pick<HassLike, "config">): string {
  return hass.config?.currency || "EUR";
}

export function energySources(prefs: EnergyPrefs) {
  const flows =
    prefs.energy_sources
      ?.filter((source) => source.type === "grid")
      .flatMap(
        (source) =>
          source.flow_from ??
          (source.stat_energy_from
            ? [
                {
                  stat_energy_from: source.stat_energy_from,
                  entity_energy_price: source.entity_energy_price,
                  number_energy_price: source.number_energy_price,
                },
              ]
            : []),
      ) ?? [];
  const deviceIds = [
    ...new Set(
      prefs.device_consumption?.map((device) => device.stat_consumption) ?? [],
    ),
  ];
  const gridIds = [...new Set(flows.map((flow) => flow.stat_energy_from))];
  return {
    flows,
    deviceIds,
    gridIds,
    statisticIds: [...new Set([...gridIds, ...deviceIds])],
  };
}

function sum(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function consumption(
  statistics: EnergyStatistics,
  id: string,
  start: number,
  end: number,
  completedOnly = false,
): number | null {
  return sum(
    (statistics[id] ?? [])
      .filter(
        (point) =>
          point.start >= start &&
          point.start < end &&
          (!completedOnly || point.end <= end),
      )
      .map((point) => numeric(point.change)),
  );
}

function watts(hass: HassLike, id: string): number | null {
  const entity = hass.states[id];
  const value = numeric(entity?.state);
  if (value === null) return null;
  return value * (entity.attributes.unit_of_measurement === "kW" ? 1000 : 1);
}

export function energyPricePerKwh(
  value: number | null,
  unit?: string,
): number | null {
  if (value === null) return null;
  const energyUnit = unit?.split("/")[1];
  return (
    value * (energyUnit === "MWh" ? 0.001 : energyUnit === "Wh" ? 1000 : 1)
  );
}

export function commonEnergyPrice(prices: (number | null)[]): number | null {
  const first = prices[0];
  if (first == null) return null;
  // Converting an equivalent tariff from Wh or MWh can round one digit away.
  return prices.every(
    (price) =>
      price !== null &&
      Math.abs(price - first) <= Number.EPSILON * Math.abs(first),
  )
    ? first
    : null;
}

export function buildEnergyView(
  prefs: EnergyPrefs,
  statistics: EnergyHistory,
  hass: HassLike,
  period: EnergyPeriod,
  now: Date,
): EnergyView {
  const timeZone = energyTimeZone(hass);
  const range = energyRange(period, now, timeZone);
  const { flows, deviceIds, gridIds } = energySources(prefs);
  // An imported grid statistic can be configured yet empty or stuck at zero.
  const gridHasUsage = gridIds.some((id) =>
    [
      ...(statistics.current[id] ?? []),
      ...(statistics.previous[id] ?? []),
    ].some((point) => (numeric(point.change) ?? 0) !== 0),
  );
  const parents = new Map(
    prefs.device_consumption?.map((device) => [
      device.stat_consumption,
      device.included_in_stat,
    ]),
  );
  const topLevelIds = deviceIds.filter(
    (id) => !deviceIds.includes(parents.get(id) ?? ""),
  );
  const hasCurrentReading = (id: string) =>
    consumption(statistics.current, id, range.start, range.end) !== null;
  const useGrid =
    gridHasUsage ||
    (gridIds.some(hasCurrentReading) && !topLevelIds.some(hasCurrentReading));
  const totalIds = useGrid ? gridIds : topLevelIds;
  const totals = totalIds.map((id) =>
    consumption(statistics.current, id, range.start, range.end),
  );
  const kwh = sum(totals);
  const previous = sum(
    totalIds.map((id) =>
      consumption(
        statistics.previous,
        id,
        range.previousStart,
        range.previousEnd,
        true,
      ),
    ),
  );
  const prices = flows.map((flow) => {
    const entity = flow.entity_energy_price
      ? hass.states[flow.entity_energy_price]
      : undefined;
    return flow.entity_energy_price
      ? energyPricePerKwh(
          numeric(entity?.state),
          entity?.attributes.unit_of_measurement,
        )
      : numeric(flow.number_energy_price);
  });
  const devicePrice = commonEnergyPrice(prices);
  const cost =
    useGrid &&
    prices.every((price) => price !== null) &&
    totals.every((value) => value !== null)
      ? sum(
          flows.map((flow, i) => {
            const value = consumption(
              statistics.current,
              flow.stat_energy_from,
              range.start,
              range.end,
            );
            return value === null ? null : value * prices[i]!;
          }),
        )
      : !useGrid && kwh !== null && devicePrice !== null
        ? kwh * devicePrice
        : null;
  const deviceName = (id: string) =>
    prefs.device_consumption?.find((device) => device.stat_consumption === id)
      ?.name ??
    hass.states[id]?.attributes.friendly_name ??
    statistics.metadata.find((entry) => entry.statistic_id === id)?.name ??
    id;
  const language = locale(hass.language);
  const label = new Intl.DateTimeFormat(language, {
    timeZone,
    ...(period === "day"
      ? { hour: "2-digit", hourCycle: "h23" }
      : period === "year"
        ? { month: "short" }
        : {
            day: "numeric",
            ...(period === "week" ? { weekday: "short" } : {}),
          }),
  });
  const description = new Intl.DateTimeFormat(language, {
    timeZone,
    month: "short",
    day: "numeric",
    ...(period === "day"
      ? { hour: "2-digit", minute: "2-digit", timeZoneName: "short" }
      : {}),
  });
  const buckets = range.boundaries.slice(0, -1).map((start, index) => {
    const end = range.boundaries[index + 1];
    return {
      start,
      end,
      label: label.format(start),
      description: description.format(start),
      kwh: sum(
        totalIds.map((id) => consumption(statistics.current, id, start, end)),
      ),
      current: start <= now.getTime() && now.getTime() < end,
    };
  });
  return {
    configured: totalIds.length > 0,
    source: useGrid ? "grid" : "devices",
    watts: sum(
      plugPowerEntities(hass).map((entity) => watts(hass, entity.entity_id)),
    ),
    kwh,
    cost,
    change:
      kwh !== null && previous !== null && previous > 0
        ? ((kwh - previous) / previous) * 100
        : null,
    partial: buckets.some(
      (bucket) =>
        bucket.end <= now.getTime() &&
        totalIds.some(
          (id) =>
            consumption(statistics.current, id, bucket.start, bucket.end) ===
            null,
        ),
    ),
    buckets,
    devices: deviceIds
      .map((id) => {
        const value = consumption(
          statistics.current,
          id,
          range.start,
          range.end,
        );
        const deviceId = hass.entities[id]?.device_id;
        const power = deviceId
          ? Object.values(hass.states)
              .filter(
                (entity) =>
                  entity.attributes.device_class === "power" &&
                  hass.entities[entity.entity_id]?.device_id === deviceId &&
                  !hass.entities[entity.entity_id]?.hidden &&
                  !hass.entities[entity.entity_id]?.entity_category,
              )
              .map((entity) => watts(hass, entity.entity_id))
          : [];
        return {
          id,
          name: deviceName(id),
          includedIn: deviceIds.includes(parents.get(id) ?? "")
            ? deviceName(parents.get(id)!)
            : null,
          kwh: value,
          share:
            topLevelIds.includes(id) &&
            value !== null &&
            kwh !== null &&
            kwh > 0
              ? (value / kwh) * 100
              : null,
          watts: power.some((value) => value !== null)
            ? Math.max(
                ...power.filter((value): value is number => value !== null),
              )
            : null,
          cost:
            value !== null && devicePrice !== null ? value * devicePrice : null,
        };
      })
      .sort(
        (a, b) =>
          (b.kwh ?? -Infinity) - (a.kwh ?? -Infinity) ||
          a.name.localeCompare(b.name, language),
      ),
  };
}
