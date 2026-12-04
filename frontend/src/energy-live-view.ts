import { cycleAppliances, type CycleState } from "./cycle-view";
import {
  energyPricePerKwh,
  energySources,
  type EnergyPrefs,
  type EnergyStatistics,
} from "./energy-view";
import { numeric, plugReadings } from "./home-view";
import { messages } from "./i18n";
import { entityArea } from "./room-sensors";
import type { DashboardConfig, HassLike } from "./types";

export type LiveFlowBranchKind =
  "cycle" | "room" | "other_rooms" | "unmeasured";
export interface LiveFlowBranch {
  id: string;
  kind: LiveFlowBranchKind;
  label: string;
  watts: number;
  share: number;
  plugs: { name: string; watts: number }[];
  cycle?: { kwh: number; cost: number | null };
  roomCount?: number;
}
export interface BaseloadEstimate {
  watts: number;
  annualCost: number | null;
  source: "grid" | "plugs";
  days: number;
}
export interface EnergyLiveView {
  source: "grid" | "plugs";
  totalWatts: number;
  pricePerKwh: number | null;
  branches: LiveFlowBranch[];
  baseload: BaseloadEstimate | null;
}

export function resolveLivePricePerKwh(
  prefs: EnergyPrefs | null,
  hass: HassLike,
) {
  const prices = energySources(prefs ?? {}).flows.map((flow) => {
    if (!flow.entity_energy_price) return numeric(flow.number_energy_price);
    const sensor = hass.states[flow.entity_energy_price];
    return energyPricePerKwh(
      numeric(sensor?.state),
      sensor?.attributes.unit_of_measurement,
    );
  });
  return prices.length && prices.every((price) => price === prices[0])
    ? prices[0]
    : null;
}

export function computeNightlyBaseload(
  stats: EnergyStatistics,
  ids: string[],
  timeZone: string,
  pricePerKwh: number | null,
  source: BaseloadEstimate["source"],
): BaseloadEstimate | null {
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return null;
  const buckets = new Map<number, { sum: number; count: number }>();
  for (const id of uniqueIds) {
    const seen = new Set<number>();
    for (const { start, change } of stats[id] ?? []) {
      if (change === null || !Number.isFinite(change) || change < 0 || seen.has(start))
        continue;
      seen.add(start);
      const entry = buckets.get(start) ?? { sum: 0, count: 0 };
      entry.sum += change;
      entry.count += 1;
      buckets.set(start, entry);
    }
  }
  const days = new Set<string>();
  const samples: number[] = [];
  for (const [start, { sum, count }] of buckets) {
    if (count !== uniqueIds.length) continue;
    const parts = clock.formatToParts(start);
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    if (hour < 2 || hour >= 5) continue;
    days.add(
      parts
        .filter((p) => ["year", "month", "day"].includes(p.type))
        .map((p) => p.value)
        .join("-"),
    );
    samples.push(sum);
  }
  if (samples.length < 6) return null;
  samples.sort((a, b) => a - b);
  // Nearest rank selects an observed hourly load, including real zeroes.
  const kw = samples[Math.ceil(samples.length * 0.1) - 1];
  return {
    watts: kw * 1000,
    annualCost: pricePerKwh === null ? null : kw * 8760 * pricePerKwh,
    source,
    days: days.size,
  };
}

function gridPower(hass: HassLike, prefs: EnergyPrefs | null) {
  const devices = new Set(
    energySources(prefs ?? {})
      .gridIds.map((id) => hass.entities[id]?.device_id)
      .filter(Boolean),
  );
  const candidates: number[] = [];
  for (const sensor of Object.values(hass.states)) {
    const entry = hass.entities[sensor.entity_id];
    if (
      !sensor.entity_id.startsWith("sensor.") ||
      !entry?.device_id ||
      !devices.has(entry.device_id) ||
      entry.hidden ||
      entry.entity_category ||
      sensor.attributes.device_class !== "power"
    )
      continue;
    const value = numeric(sensor.state);
    if (value !== null)
      candidates.push(
        value * (sensor.attributes.unit_of_measurement === "kW" ? 1000 : 1),
      );
  }
  // Multi-sensor meters expose phase or export sensors alongside import, so only
  // trust an unambiguous single power reading.
  return candidates.length === 1 ? candidates[0] : 0;
}

export function visiblePlugReadings(hass: HassLike, config: DashboardConfig) {
  const hidden = new Set<string>();
  const names = new Map<string, string>();
  for (const room of config.rooms ?? []) {
    for (const el of room.entities ?? []) {
      if (!el.entity_id.startsWith("switch.")) continue;
      const device = hass.entities[el.entity_id]?.device_id;
      if (!device) continue;
      if (el.display === "hidden") hidden.add(device);
      if (el.name) names.set(device, el.name);
    }
  }
  return plugReadings(hass).flatMap((plug) =>
    hidden.has(plug.id)
      ? []
      : [{ ...plug, name: names.get(plug.id) ?? plug.name }],
  );
}

export function buildEnergyLiveView(
  hass: HassLike,
  config: DashboardConfig,
  prefs: EnergyPrefs | null,
  cycles: Record<string, CycleState>,
  baseload: BaseloadEstimate | null,
): EnergyLiveView {
  const pricePerKwh = resolveLivePricePerKwh(prefs, hass);
  const active = visiblePlugReadings(hass, config).flatMap((plug) =>
    plug.watts !== null && plug.watts > 0 ? [{ ...plug, watts: plug.watts }] : [],
  );
  const measured = active.reduce((sum, plug) => sum + plug.watts, 0);
  const grid = gridPower(hass, prefs);
  const hasUnmeasuredGrid = grid - measured >= 1;
  const totalWatts = hasUnmeasuredGrid ? grid : measured;
  const source = hasUnmeasuredGrid ? "grid" : "plugs";
  const branches: LiveFlowBranch[] = [];
  if (totalWatts < 1)
    return { source, totalWatts: 0, branches, pricePerKwh, baseload };
  const slots = source === "grid" ? 3 : 4;
  const running = new Map(
    cycleAppliances(hass, config).flatMap((app) => {
      const state = cycles[app.entityId];
      return state?.status === "running"
        ? [[app.plug.id, { app, state }] as const]
        : [];
    }),
  );
  const rooms = new Map<string, LiveFlowBranch>();
  const promoted = new Set<string>();
  // Reserve a room slot when plugs outnumber slots, including overflow cycles.
  const cycleSlots = active.length > slots ? slots - 1 : slots;
  const sorted = active.sort((a, b) => b.watts - a.watts);
  for (const plug of sorted) {
    const cycle = running.get(plug.id);
    if (!cycle || promoted.size >= cycleSlots) continue;
    promoted.add(plug.id);
    const kwh = cycle.state.kwh;
    branches.push({
      id: cycle.app.entityId,
      kind: "cycle",
      label: cycle.app.name,
      watts: plug.watts,
      share: 0,
      plugs: [{ name: plug.name, watts: plug.watts }],
      cycle: { kwh, cost: pricePerKwh === null ? null : kwh * pricePerKwh },
    });
  }
  const otherLabel = messages(hass.language).otherRooms;
  for (const plug of sorted) {
    if (promoted.has(plug.id)) continue;
    const area = entityArea(hass, plug.powerId);
    const id = area ? "room:" + area : "ungrouped";
    const room = rooms.get(id) ?? {
      id,
      kind: "room",
      label: (area && hass.areas[area]?.name) || otherLabel,
      watts: 0,
      share: 0,
      plugs: [],
    };
    room.watts += plug.watts;
    room.plugs.push({ name: plug.name, watts: plug.watts });
    rooms.set(id, room);
  }
  const ordered = [...rooms.values()].sort((a, b) => b.watts - a.watts);
  const remaining = slots - branches.length;
  if (ordered.length > remaining) {
    // Plugs without a room share the overflow's label, so they join it
    // instead of taking a second branch with the same name.
    const named = ordered.filter((room) => room.id !== "ungrouped");
    branches.push(...named.splice(0, remaining - 1));
    const rest = [...named, ...ordered.filter((room) => room.id === "ungrouped")];
    branches.push({
      id: "other_rooms",
      kind: "other_rooms",
      label: otherLabel,
      roomCount: named.length,
      watts: rest.reduce((sum, room) => sum + room.watts, 0),
      plugs: rest.flatMap((room) => room.plugs),
      share: 0,
    });
  } else branches.push(...ordered);
  if (source === "grid")
    branches.push({
      id: "unmeasured",
      kind: "unmeasured",
      label: "",
      watts: grid - measured,
      plugs: [],
      share: 0,
    });
  for (const branch of branches)
    branch.share = (branch.watts / totalWatts) * 100;
  return { source, totalWatts, branches, pricePerKwh, baseload };
}
