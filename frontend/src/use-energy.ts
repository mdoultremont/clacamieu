import { pollWhileVisible } from "./use-visibility-polling";
import { useEffect, useRef, useState } from "react";
import {
  energyRange,
  energySources,
  energyTimeZone,
  type EnergyHistory,
  type EnergyMetadata,
  type EnergyPeriod,
  type EnergyPrefs,
  type EnergyStatistics,
} from "./energy-view";
import type { HassLike } from "./types";

type EnergyState =
  | { status: "loading" }
  | { status: "empty" }
  | { status: "error" }
  | {
      status: "ready";
      /** The period these statistics were read for. */
      period: EnergyPeriod;
      prefs: EnergyPrefs;
      statistics: EnergyHistory;
      now: Date;
    };

export function useEnergy(hass: HassLike, period: EnergyPeriod) {
  const [state, setState] = useState<EnergyState>({ status: "loading" });
  const [revision, setRevision] = useState(0);
  const latestHass = useRef(hass);
  latestHass.current = hass;
  const timeZone = energyTimeZone(hass);
  useEffect(() => {
    setState({ status: "loading" });
  }, [period, timeZone]);
  useEffect(() => {
    let generation = 0;
    // A failed refresh keeps the statistics already shown for this period.
    const fail = () =>
      setState((current) =>
        current.status === "ready" && current.period === period
          ? current
          : { status: "error" },
      );
    async function load() {
      const requestId = ++generation;
      const source = latestHass.current;
      let prefs: EnergyPrefs | null;
      try {
        prefs = await source.callWS<EnergyPrefs>({ type: "energy/get_prefs" });
      } catch (reason) {
        // Home Assistant answers "not_found" until energy is set up. Anything
        // else is a failed request, which a retry can fix.
        if ((reason as { code?: unknown } | null)?.code !== "not_found") {
          if (requestId === generation) fail();
          return;
        }
        prefs = null;
      }
      if (requestId !== generation) return;
      if (!prefs || !energySources(prefs).statisticIds.length) {
        setState({ status: "empty" });
        return;
      }
      const now = new Date();
      const range = energyRange(period, now, timeZone);
      const ids = energySources(prefs).statisticIds;
      const metadataIds = ids.filter((id) => !source.states[id]);
      const request = (
        start: number,
        end: number,
        bucketPeriod = range.bucketPeriod,
      ) =>
        source.callWS<EnergyStatistics>({
          type: "recorder/statistics_during_period",
          statistic_ids: ids,
          start_time: new Date(start).toISOString(),
          end_time: new Date(end).toISOString(),
          period: bucketPeriod,
          types: ["change"],
          units: { energy: "kWh" },
        });
      try {
        const [current, previous, metadata] = await Promise.all([
          request(range.start, range.end),
          Promise.all(
            range.previousRanges.map(async (segment) => {
              const data = await request(
                segment.start,
                segment.end,
                segment.period,
              );
              return Object.fromEntries(
                Object.entries(data).map(([id, points]) => [
                  id,
                  points.filter(
                    (point) =>
                      point.start >= segment.start && point.end <= segment.end,
                  ),
                ]),
              );
            }),
          ).then((segments) => {
            const combined: EnergyStatistics = {};
            for (const segment of segments)
              for (const [id, points] of Object.entries(segment))
                (combined[id] ??= []).push(...points);
            return combined;
          }),
          metadataIds.length
            ? source.callWS<EnergyMetadata[]>({
                type: "recorder/get_statistics_metadata",
                statistic_ids: metadataIds,
              })
            : Promise.resolve([]),
        ]);
        if (requestId === generation)
          setState({
            status: "ready",
            period,
            prefs,
            statistics: { current, previous, metadata },
            now,
          });
      } catch {
        if (requestId === generation) fail();
      }
    }

    const stop = pollWhileVisible(load, 300_000);
    return () => {
      generation++;
      stop();
    };
  }, [hass.callWS, period, timeZone, revision]);
  return { state, reload: () => setRevision((value) => value + 1) };
}
