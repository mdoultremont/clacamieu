import { afterEach, expect, it, vi } from "vitest";
import { pollWhileVisible } from "./use-visibility-polling";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("pauses while hidden, refreshes on resume and removes the timer on cleanup", () => {
  vi.useFakeTimers();
  const visibility = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("hidden");
  const refresh = vi.fn();
  const stop = pollWhileVisible(refresh, 60_000);
  vi.advanceTimersByTime(120_000);
  expect(refresh).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(refresh).toHaveBeenCalledTimes(2);
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(60_000);
  expect(refresh).toHaveBeenCalledTimes(2);
  stop();
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(refresh).toHaveBeenCalledTimes(2);
});
