import { useEffect, useRef, useState } from "react";
import {
  computeNightlyBaseload,
  resolveLivePricePerKwh,
  type BaseloadEstimate,
} from "./energy-live-view";
import {
  energySources,
  energyTimeZone,
  type EnergyPrefs,
  type EnergyStatistics,
} from "./energy-view";
import type { HassLike, PlugReading } from "./types";

const baseloadTtlMs = 15 * 60_000;

interface BaseloadEntry {
  at: number;
  promise: Promise<BaseloadEstimate | null>;
  /** Set once the read settles, so a return to Energy shows it at once. */
  value?: BaseloadEstimate | null;
}

// Fourteen days of hourly statistics barely move in a quarter of an hour, so
// a read is shared by every visit to Energy on the same connection.
const baseloads = new WeakMap<
  HassLike["callWS"],
  Map<string, BaseloadEntry>
>();

function baseloadEntry(
  callWS: HassLike["callWS"],
  key: string,
  now: number,
): BaseloadEntry | undefined {
  const entry = baseloads.get(callWS)?.get(key);
  return entry && now - entry.at < baseloadTtlMs ? entry : undefined;
}

async function readNightlyBaseload(
  callWS: HassLike["callWS"],
  gridKey: string,
  plugKey: string,
  timeZone: string,
  now: number,
): Promise<BaseloadEstimate | null> {
  for (const [source, key] of [
    ["grid", gridKey],
    ["plugs", plugKey],
  ] as const) {
    if (!key || (source === "plugs" && key === gridKey)) continue;
    const ids = key.split(",");
    const stats = await callWS<EnergyStatistics>({
      type: "recorder/statistics_during_period",
      statistic_ids: ids,
      start_time: new Date(now - 14 * 86400000).toISOString(),
      end_time: new Date(now).toISOString(),
      period: "hour",
      types: ["change"],
      units: { energy: "kWh" },
    });
    const candidate = computeNightlyBaseload(stats, ids, timeZone, null, source);
    if (source === "grid") {
      const hasPositive = ids.some((id) =>
        stats[id]?.some((p) => p.change !== null && p.change > 0),
      );
      if (candidate && hasPositive) return candidate;
      continue;
    }
    if (candidate) return candidate;
  }
  return null;
}

/**
 * The nightly baseload from the grid meters, or from the plugs when the grid
 * has none. Callers within fifteen minutes share one read, in flight or done;
 * a failed read is not kept.
 */
export function loadNightlyBaseload(
  callWS: HassLike["callWS"],
  gridKey: string,
  plugKey: string,
  timeZone: string,
  now = Date.now(),
): Promise<BaseloadEstimate | null> {
  const key = `${gridKey}|${plugKey}|${timeZone}`;
  const cached = baseloadEntry(callWS, key, now);
  if (cached) return cached.promise;
  const entry: BaseloadEntry = {
    at: now,
    promise: readNightlyBaseload(callWS, gridKey, plugKey, timeZone, now),
  };
  let entries = baseloads.get(callWS);
  if (!entries) baseloads.set(callWS, (entries = new Map()));
  entries.set(key, entry);
  const known = entries;
  entry.promise.then(
    (value) => {
      entry.value = value;
    },
    () => {
      if (known.get(key) === entry) known.delete(key);
    },
  );
  return entry.promise;
}

export function useNightlyBaseload(
  hass: HassLike,
  prefs: EnergyPrefs | null,
  plugs: PlugReading[],
): BaseloadEstimate | null {
  const gridKey = energySources(prefs ?? {})
    .gridIds.sort()
    .join(",");
  const plugKey = [
    ...new Set(plugs.flatMap((plug) => (plug.energyId ? [plug.energyId] : []))),
  ]
    .sort()
    .join(",");
  const timeZone = energyTimeZone(hass);
  const latest = useRef(hass);
  latest.current = hass;
  const known = () =>
    baseloadEntry(hass.callWS, `${gridKey}|${plugKey}|${timeZone}`, Date.now())
      ?.value ?? null;
  const [estimate, setEstimate] = useState<BaseloadEstimate | null>(known);
  useEffect(() => {
    setEstimate(known());
    if (!gridKey && !plugKey) return;
    let active = true;
    let timer: number;
    async function load() {
      try {
        const result = await loadNightlyBaseload(
          latest.current.callWS,
          gridKey,
          plugKey,
          timeZone,
        );
        if (active) setEstimate(result);
      } catch {
        if (active) setEstimate(null);
      }
      if (active) timer = window.setTimeout(load, baseloadTtlMs);
    }
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [hass.callWS, gridKey, plugKey, timeZone]);
  const price = resolveLivePricePerKwh(prefs, hass);
  return (
    estimate && {
      ...estimate,
      annualCost:
        price === null ? null : (estimate.watts / 1000) * 8760 * price,
    }
  );
}
