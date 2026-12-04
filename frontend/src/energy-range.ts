import type { HassLike } from "./types";

export type EnergyPeriod = "day" | "week" | "month" | "year";

function calendarDate(date: Date, timeZone: string, withTime = false) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    ...(withTime
      ? {
          hour: "numeric",
          minute: "numeric",
          second: "numeric",
          hourCycle: "h23" as const,
        }
      : {}),
  }).formatToParts(date);
  const part = (type: string) =>
    Number(parts.find((part) => part.type === type)!.value);
  return new Date(
    Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      withTime ? part("hour") : 0,
      withTime ? part("minute") : 0,
      withTime ? part("second") : 0,
    ),
  );
}

function zonedTimestamp(date: Date, timeZone: string): number {
  const target = date.getTime();
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  });
  const wallClock = (instant: number) => {
    const parts = formatter.formatToParts(instant);
    const part = (type: string) =>
      Number(parts.find((part) => part.type === type)!.value);
    return Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
      part("second"),
    );
  };
  const offsetBefore = wallClock(target - 86_400_000) - (target - 86_400_000);
  const offsetAfter = wallClock(target + 86_400_000) - (target + 86_400_000);
  // Like Temporal's "compatible": a repeated wall time takes its first instant,
  // and a skipped one keeps the offset in force before the change.
  const matches = [target - offsetBefore, target - offsetAfter].filter(
    (instant) => wallClock(instant) === target,
  );
  return matches.length ? Math.min(...matches) : target - offsetBefore;
}

export function energyTimeZone(hass: HassLike): string {
  return (
    hass.config?.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
}

export function energyRange(period: EnergyPeriod, now: Date, timeZone: string) {
  const start = calendarDate(now, timeZone);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  if (period === "week") start.setUTCDate(start.getUTCDate() - 6);
  if (period === "month") {
    start.setUTCDate(1);
    end.setTime(start.getTime());
    end.setUTCMonth(end.getUTCMonth() + 1);
  }
  if (period === "year") {
    start.setUTCMonth(0, 1);
    end.setUTCFullYear(start.getUTCFullYear() + 1, 0, 1);
  }
  const previous = new Date(start);
  const previousClock = calendarDate(now, timeZone, true);
  if (period === "week") previous.setUTCDate(previous.getUTCDate() - 7);
  else if (period === "day") {
    previous.setUTCDate(previous.getUTCDate() - 1);
    previousClock.setUTCDate(previousClock.getUTCDate() - 1);
  } else {
    const day = previousClock.getUTCDate();
    previousClock.setUTCDate(1);
    if (period === "month") {
      previous.setUTCMonth(previous.getUTCMonth() - 1);
      previousClock.setUTCMonth(previousClock.getUTCMonth() - 1);
    } else {
      previous.setUTCFullYear(previous.getUTCFullYear() - 1);
      previousClock.setUTCFullYear(previousClock.getUTCFullYear() - 1);
    }
    const lastDay = new Date(
      Date.UTC(
        previousClock.getUTCFullYear(),
        previousClock.getUTCMonth() + 1,
        0,
      ),
    ).getUTCDate();
    previousClock.setUTCDate(Math.min(day, lastDay));
  }
  const previousStart = zonedTimestamp(previous, timeZone);
  const previousEnd =
    period === "week"
      ? zonedTimestamp(start, timeZone)
      : zonedTimestamp(previousClock, timeZone);
  const previousDay = new Date(previousClock);
  previousDay.setUTCHours(0, 0, 0, 0);
  const previousDayStart = zonedTimestamp(previousDay, timeZone);
  const previousRanges =
    period === "month" || period === "year"
      ? [
          {
            start: previousStart,
            end: previousDayStart,
            period: "day" as const,
          },
          {
            start: previousDayStart,
            end: previousEnd,
            period: "hour" as const,
          },
        ].filter((range) => range.start < range.end)
      : [
          {
            start: previousStart,
            end: previousEnd,
            period: period === "day" ? ("hour" as const) : ("day" as const),
          },
        ];
  const bucketPeriod =
    period === "day" ? "hour" : period === "year" ? "month" : "day";
  const boundaries = [zonedTimestamp(start, timeZone)];
  const endTime = zonedTimestamp(end, timeZone);
  if (bucketPeriod === "hour") {
    while (boundaries.at(-1)! < endTime)
      boundaries.push(boundaries.at(-1)! + 3_600_000);
  } else {
    const cursor = new Date(start);
    while (boundaries.at(-1)! < endTime) {
      if (bucketPeriod === "month")
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      else cursor.setUTCDate(cursor.getUTCDate() + 1);
      boundaries.push(zonedTimestamp(cursor, timeZone));
    }
  }
  return {
    start: boundaries[0],
    end: endTime,
    previousStart,
    previousEnd,
    previousRanges,
    bucketPeriod,
    boundaries,
  };
}
