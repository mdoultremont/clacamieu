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
  const [estimate, setEstimate] = useState<BaseloadEstimate | null>(null);
  useEffect(() => {
    setEstimate(null);
    if (!gridKey && !plugKey) return;
    let active = true;
    let timer: number;
    async function load() {
      const now = Date.now();
      try {
        let result: BaseloadEstimate | null = null;
        for (const [source, key] of [
          ["grid", gridKey],
          ["plugs", plugKey],
        ] as const) {
          if (!key || (source === "plugs" && key === gridKey)) continue;
          const ids = key.split(",");
          const stats = await latest.current.callWS<EnergyStatistics>({
            type: "recorder/statistics_during_period",
            statistic_ids: ids,
            start_time: new Date(now - 14 * 86400000).toISOString(),
            end_time: new Date(now).toISOString(),
            period: "hour",
            types: ["change"],
            units: { energy: "kWh" },
          });
          if (!active) return;
          const candidate = computeNightlyBaseload(
            stats,
            ids,
            timeZone,
            null,
            source,
          );
          if (source === "grid") {
            const hasPositive = ids.some((id) =>
              stats[id]?.some((p) => p.change !== null && p.change > 0),
            );
            if (candidate && hasPositive) {
              result = candidate;
              break;
            }
            continue;
          }
          result = candidate;
          if (result) break;
        }
        if (active) setEstimate(result);
      } catch {
        if (active) setEstimate(null);
      }
      if (active) timer = window.setTimeout(load, 15 * 60_000);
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
