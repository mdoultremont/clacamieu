import { pollWhileVisible } from "./use-visibility-polling";
import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryPoint } from "./climate-trend";
import {
  cycleHistoryMs,
  detectCycle,
  parseCycleDismissals,
  powerSamples,
  trackedCycle,
  trackedProgress,
  type CycleAppliance,
  type CycleState,
  type PowerSample,
} from "./cycle-view";
import { numeric } from "./home-view";
import type { HassLike } from "./types";

const refreshMs = 5 * 60_000;

/**
 * Live readings with one more, without those too old to belong to a cycle
 * the history window can still show.
 */
export function withLiveSample(
  samples: PowerSample[],
  sample: PowerSample,
  now: number,
): PowerSample[] {
  const fresh = samples.filter((item) => item.at >= now - cycleHistoryMs);
  if (fresh.at(-1)?.at === sample.at)
    return fresh.length === samples.length ? samples : fresh;
  return [...fresh, sample];
}

/**
 * Each appliance's cycle, by entity ID. Reads twelve hours of power history
 * every five minutes and records live readings in between, so a dip and its
 * recovery between two reads still count. An appliance with a cycle tracker
 * takes its cycle from the tracker's states and only its energy from power.
 */
export function useCycles(
  hass: HassLike,
  appliances: Pick<CycleAppliance, "entityId" | "plug" | "tracker">[],
  now: Date,
): Record<string, CycleState> {
  const [history, setHistory] = useState<Record<string, PowerSample[]>>({});
  const [trackerHistory, setTrackerHistory] = useState<
    Record<string, HistoryPoint[]>
  >({});
  const [live, setLive] = useState<Record<string, PowerSample[]>>({});
  const latestHass = useRef(hass);
  latestHass.current = hass;
  const powerIds = [...new Set(appliances.map((item) => item.plug.powerId))];
  const trackerIds = appliances.flatMap((item) =>
    item.tracker ? [item.tracker.stateId] : [],
  );
  const key = [...powerIds, ...trackerIds].join();
  useEffect(() => {
    if (!powerIds.length) return;
    let active = true;
    const load = () =>
      latestHass.current
        .callWS<Record<string, HistoryPoint[]>>({
          type: "history/history_during_period",
          start_time: new Date(Date.now() - cycleHistoryMs).toISOString(),
          entity_ids: [...powerIds, ...trackerIds],
          minimal_response: true,
          no_attributes: true,
          significant_changes_only: false,
        })
        .then(
          (result) => {
            if (!active) return;
            const states = latestHass.current.states;
            const read = Object.fromEntries(
              powerIds.map((id) => [
                id,
                powerSamples(
                  result?.[id] ?? [],
                  states[id]?.attributes.unit_of_measurement,
                ),
              ]),
            );
            setHistory(read);
            setTrackerHistory(
              Object.fromEntries(
                trackerIds.map((id) => [id, result?.[id] ?? []]),
              ),
            );
            setLive((current) =>
              Object.fromEntries(
                Object.entries(current).map(([id, samples]) => [
                  id,
                  samples.filter(
                    (sample) => sample.at > (read[id]?.at(-1)?.at ?? -Infinity),
                  ),
                ]),
              ),
            );
          },
          // A failed read keeps the last one: a missed refresh must not turn
          // a running appliance idle.
          () => {},
        );
    const stop = pollWhileVisible(load, refreshMs);
    return () => {
      active = false;
      stop();
    };
  }, [key, hass.callWS]);
  const liveKey = powerIds
    .map((id) => `${id}=${hass.states[id]?.last_changed}`)
    .join();
  useEffect(() => {
    setLive((current) =>
      Object.fromEntries(
        powerIds.map((id) => {
          const entity = hass.states[id];
          const samples = current[id] ?? [];
          if (!entity) return [id, samples];
          const value = numeric(entity.state);
          const sample = {
            at: Date.parse(entity.last_changed),
            watts:
              value === null
                ? null
                : value *
                  (entity.attributes.unit_of_measurement === "kW" ? 1000 : 1),
          };
          return [id, withLiveSample(samples, sample, Date.now())];
        }),
      ),
    );
  }, [liveKey]);
  return Object.fromEntries(
    appliances.map(({ entityId, plug, tracker }): [string, CycleState] => {
      const read = history[plug.powerId];
      if (!read) return [entityId, { status: "idle" }];
      const lastRead = read.at(-1)?.at ?? -Infinity;
      const samples = [
        ...read,
        ...(live[plug.powerId] ?? []).filter((sample) => sample.at > lastRead),
      ];
      if (!tracker) return [entityId, detectCycle(samples, now.getTime())];
      const current = hass.states[tracker.stateId];
      const states = trackerHistory[tracker.stateId] ?? [];
      const cycle = trackedCycle(
        current
          ? [
              ...states,
              { s: current.state, lu: Date.parse(current.last_changed) / 1000 },
            ]
          : states,
        samples,
        now.getTime(),
      );
      return [
        entityId,
        cycle.status === "running"
          ? { ...cycle, ...trackedProgress(hass, tracker) }
          : cycle,
      ];
    }),
  );
}

/** Ends of dismissed cycles by entity ID, shared by every user and device. */
export function useCycleDismissals(hass: HassLike) {
  const [dismissed, setDismissed] = useState<Record<string, number>>({});
  const latestHass = useRef(hass);
  latestHass.current = hass;
  useEffect(() => {
    let active = true;
    const load = () =>
      latestHass.current
        .callWS<unknown>({ type: "clacamieu/dashboard/cycles" })
        .then(
          (result) => active && setDismissed(parseCycleDismissals(result)),
          () => {},
        );
    const stop = pollWhileVisible(load, refreshMs);
    return () => {
      active = false;
      stop();
    };
  }, [hass.callWS]);
  const dismiss = useCallback((entityId: string, endedAt: number) => {
    setDismissed((current) => ({ ...current, [entityId]: endedAt }));
    const send = (message: { type: string } & Record<string, unknown>) =>
      latestHass.current.callWS<unknown>(message);
    void send({
      type: "clacamieu/dashboard/cycle/dismiss",
      entity_id: entityId,
      ended_at: new Date(endedAt).toISOString(),
    })
      .catch(() => send({ type: "clacamieu/dashboard/cycles" }))
      .then(
        (result) => setDismissed(parseCycleDismissals(result)),
        () => {},
      );
  }, []);
  return { dismissed, dismiss };
}
