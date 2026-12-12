import { useEffect, useRef, useState, type RefObject } from "react";

const delays = [10_000, 30_000, 60_000];

/**
 * A camera's still picture, fetched once its element nears the screen and
 * again every ten seconds while it stays there and the page is visible.
 * Failed fetches slow the refresh to thirty, then sixty seconds, and the
 * last picture that loaded stays on screen meanwhile.
 */
export function useCameraSnapshot(
  picture: string | null,
  ref: RefObject<HTMLElement | null>,
  resolve?: (path: string) => string,
) {
  const [stamp, setStamp] = useState<number | null>(null);
  const [good, setGood] = useState<{ url: string; received: number } | null>(
    null,
  );
  const [staleSince, setStaleSince] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const failures = useRef(0);
  const reschedule = useRef(() => {});
  useEffect(() => {
    const element = ref.current;
    if (!picture || !element) {
      setStamp(null);
      setGood(null);
      setStaleSince(null);
      setUnavailable(false);
      setFailed(false);
      failures.current = 0;
      return;
    }
    const saveData = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection?.saveData;
    const observable = typeof IntersectionObserver !== "undefined";
    let visible = !observable;
    let timer: number | undefined;
    const refresh = () => {
      setFailed(false);
      setStamp(Date.now());
    };
    const schedule = (now: boolean) => {
      window.clearTimeout(timer);
      if (!visible || document.visibilityState === "hidden") return;
      if (now) refresh();
      const delay = delays[Math.min(failures.current, delays.length - 1)];
      timer = window.setTimeout(
        () => schedule(true),
        saveData ? Math.max(delay, 30_000) : delay,
      );
    };
    reschedule.current = () => schedule(false);
    const visibilityChanged = () => schedule(true);
    const observer = observable
      ? new IntersectionObserver(
          ([entry]) => {
            visible = entry.isIntersecting;
            schedule(true);
          },
          { rootMargin: "200px" },
        )
      : null;
    if (observer) observer.observe(element);
    else schedule(true);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [picture, ref]);
  const source = picture ? (resolve?.(picture) ?? picture) : null;
  const latest =
    source && stamp !== null
      ? `${source}${source.includes("?") ? "&" : "?"}_clacamieu=${stamp}`
      : null;
  useEffect(() => {
    if (!unavailable || failed || !latest) return;
    const probe = new Image();
    probe.onload = () => {
      failures.current = 0;
      setGood({ url: latest, received: Date.now() });
      setStaleSince(null);
      setUnavailable(false);
      reschedule.current();
    };
    probe.onerror = () => {
      failures.current++;
      setFailed(true);
      reschedule.current();
    };
    probe.src = latest;
    return () => {
      probe.onload = null;
      probe.onerror = null;
    };
  }, [failed, latest, unavailable]);
  const src = unavailable ? null : failed ? (good?.url ?? null) : latest;
  return {
    /** What the image element shows, or null when there is nothing to fetch. */
    src,
    staleSince,
    /** Whether a picture has loaded and is still on screen. */
    loaded: good !== null,
    /** The camera has no picture, or its first fetch failed. */
    unavailable: !source || unavailable,
    onLoad: () => {
      // The last good picture coming back after a miss is not a fresh fetch.
      if (failed || !src) return;
      failures.current = 0;
      setGood({ url: src, received: Date.now() });
      setStaleSince(null);
      reschedule.current();
    },
    onError: () => {
      if (!good || failed) setUnavailable(true);
      if (failed) {
        setGood(null);
        setStaleSince(null);
        return;
      }
      setStaleSince(good?.received ?? null);
      failures.current++;
      setFailed(true);
      reschedule.current();
    },
  };
}
