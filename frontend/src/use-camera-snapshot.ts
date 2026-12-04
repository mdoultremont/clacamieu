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
  const [good, setGood] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const failures = useRef(0);
  const reschedule = useRef(() => {});
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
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
  }, []);
  const source = picture ? (resolve?.(picture) ?? picture) : null;
  const latest =
    source && stamp !== null
      ? `${source}${source.includes("?") ? "&" : "?"}_clacamieu=${stamp}`
      : null;
  const src = failed ? good : latest;
  return {
    /** What the image element shows, or null when there is nothing to fetch. */
    src,
    /** Whether a picture has loaded and is still on screen. */
    loaded: good !== null,
    /** The camera has no picture, or its first fetch failed. */
    unavailable: !source || (failed && good === null),
    onLoad: () => {
      // The last good picture coming back after a miss is not a fresh fetch.
      if (failed) return;
      failures.current = 0;
      setGood(src);
      reschedule.current();
    },
    onError: () => {
      if (failed) return setGood(null);
      failures.current++;
      setFailed(true);
      reschedule.current();
    },
  };
}
