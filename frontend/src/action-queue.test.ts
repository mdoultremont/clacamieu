import { describe, expect, it, vi } from "vitest";
import { createKeyedQueue } from "./action-queue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("keyed action queue", () => {
  it("queues a second task for the same key behind the first", async () => {
    const queue = createKeyedQueue(() => {});
    const first = deferred<string>();
    const second = vi.fn(async () => "second");
    const a = queue.run("climate.trv", () => first.promise);
    const b = queue.run("climate.trv", second);
    await settle();
    expect(second).not.toHaveBeenCalled();
    first.resolve("first");
    expect(await a).toBe("first");
    expect(await b).toBe("second");
    expect(second).toHaveBeenCalledOnce();
  });
  it("runs tasks for different keys side by side", async () => {
    const queue = createKeyedQueue(() => {});
    const first = deferred<void>();
    const other = vi.fn(async () => true);
    void queue.run("light.a", () => first.promise);
    expect(await queue.run("light.b", other)).toBe(true);
    first.resolve();
  });
  it("still runs the next task after one fails", async () => {
    const queue = createKeyedQueue(() => {});
    const first = deferred<void>();
    const a = queue.run("light.a", () => first.promise);
    const b = queue.run("light.a", async () => "ran");
    first.reject(new Error("offline"));
    await expect(a).rejects.toThrow("offline");
    expect(await b).toBe("ran");
  });
  it("reports the keys in flight until their last task settles", async () => {
    const seen: string[][] = [];
    const queue = createKeyedQueue((busy) => seen.push([...busy]));
    const first = deferred<void>();
    const second = deferred<void>();
    void queue.run("a", () => first.promise);
    void queue.run("a", () => second.promise);
    void queue.run("b", async () => {});
    await settle();
    expect(seen).toEqual([["a"], ["a", "b"], ["a"]]);
    first.resolve();
    await settle();
    expect(seen).toHaveLength(3);
    second.resolve();
    await settle();
    expect(seen.at(-1)).toEqual([]);
  });
});
