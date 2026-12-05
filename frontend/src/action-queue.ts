/**
 * Runs tasks one after another per key and side by side across keys, so a
 * second call for one entity waits for the first instead of being dropped.
 */
export function createKeyedQueue(onChange: (busy: ReadonlySet<string>) => void) {
  const tails = new Map<string, Promise<void>>();
  return {
    run<T>(key: string, task: () => Promise<T>): Promise<T> {
      const result = (tails.get(key) ?? Promise.resolve()).then(task);
      const tail = result.then(
        () => {},
        () => {},
      );
      const started = !tails.has(key);
      tails.set(key, tail);
      if (started) onChange(new Set(tails.keys()));
      void tail.then(() => {
        if (tails.get(key) !== tail) return;
        tails.delete(key);
        onChange(new Set(tails.keys()));
      });
      return result;
    },
  };
}
