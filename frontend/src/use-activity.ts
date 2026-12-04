import { useEffect, useRef, useState } from "react";
import {
  activityEntityIds,
  activityWindowHours,
  type LogbookEntry,
} from "./activity-view";
import type { HassLike } from "./types";

/**
 * Reads the followed sensors' logbook for the last 24 hours, and again each
 * time one of them changes state. Null while loading.
 */
export function useActivity(hass: HassLike) {
  const [entries, setEntries] = useState<LogbookEntry[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const previous = useRef<string | null>(null);
  const latestHass = useRef(hass);
  latestHass.current = hass;
  const ids = activityEntityIds(hass);
  const signature = ids
    .map((id) => `${id}@${hass.states[id]?.last_changed ?? ""}`)
    .join();
  useEffect(() => {
    setError(false);
    if (!ids.length) {
      setEntries([]);
      return;
    }
    let active = true;
    let pending = true;
    const fetch = () => {
      if (!pending || document.visibilityState === "hidden") return;
      pending = false;
      const start = new Date(Date.now() - activityWindowHours * 3600_000);
      latestHass.current
        .callWS<LogbookEntry[]>({
          type: "logbook/get_events",
          start_time: start.toISOString(),
          entity_ids: ids,
        })
        .then(
          (result) => active && setEntries(Array.isArray(result) ? result : []),
          () => active && setError(true),
        );
    };
    const timer =
      previous.current === null || previous.current === signature
        ? undefined
        : window.setTimeout(fetch, 1500);
    previous.current = signature;
    if (timer === undefined) fetch();
    document.addEventListener("visibilitychange", fetch);
    return () => {
      document.removeEventListener("visibilitychange", fetch);
      clearTimeout(timer);
      active = false;
    };
    // The signature covers the ids and their last change.
  }, [signature, attempt]);
  return { entries, error, retry: () => setAttempt((value) => value + 1) };
}
