import { pollWhileVisible } from "./use-visibility-polling";
import { useEffect, useRef, useState } from "react";
import { energyRange, energyTimeZone } from "./energy-range";
import type { EnergyStatistics } from "./energy-view";
import type { HassLike } from "./types";

/**
 * Energy used since midnight per statistic, in kWh. Reads five-minute
 * statistics so the current hour counts before Recorder compiles it.
 * Returns null while loading or after an error.
 */
export function useEnergyToday(
  hass: HassLike,
  statisticIds: string[],
): Record<string, number | null> | null {
  const [today, setToday] = useState<Record<string, number | null> | null>(
    null,
  );
  const latestHass = useRef(hass);
  latestHass.current = hass;
  const timeZone = energyTimeZone(hass);
  const key = [...statisticIds].sort().join(",");
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    if (!ids.length) return;
    let generation = 0;
    const load = () => {
      const requestId = ++generation;
      const now = new Date();
      latestHass.current
        .callWS<EnergyStatistics>({
          type: "recorder/statistics_during_period",
          statistic_ids: ids,
          start_time: new Date(
            energyRange("day", now, timeZone).start,
          ).toISOString(),
          end_time: now.toISOString(),
          period: "5minute",
          types: ["change"],
          units: { energy: "kWh" },
        })
        .then((statistics) => {
          if (requestId !== generation) return;
          setToday(
            Object.fromEntries(
              ids.map((id) => {
                const changes = (statistics[id] ?? []).flatMap((point) =>
                  point.change === null ? [] : [point.change],
                );
                return [
                  id,
                  changes.length
                    ? changes.reduce((total, change) => total + change)
                    : null,
                ];
              }),
            ),
          );
        })
        .catch(() => {
          if (requestId === generation) setToday(null);
        });
    };
    const stop = pollWhileVisible(load, 300_000);
    return () => {
      generation++;
      stop();
    };
  }, [hass.callWS, key, timeZone]);
  return today;
}
