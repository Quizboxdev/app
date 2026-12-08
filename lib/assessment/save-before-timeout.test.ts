import { afterEach, describe, expect, it, vi } from "vitest";
import { saveBeforeTimeout } from "./save-before-timeout";

afterEach(() => { vi.useRealTimers(); });

describe("saving before a time-out submission", () => {
  it("waits for the save to finish", async () => {
    let finish = () => {};
    let done = false;
    const waiting = saveBeforeTimeout(() => new Promise<void>((resolve) => { finish = resolve; })).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    finish();
    await waiting;
    expect(done).toBe(true);
  });

  it("gives up after the limit when the save never finishes", async () => {
    vi.useFakeTimers();
    let done = false;
    const waiting = saveBeforeTimeout(() => new Promise(() => {}), 5000).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await waiting;
    expect(done).toBe(true);
  });

  it("carries on when the save fails", async () => {
    await expect(saveBeforeTimeout(() => Promise.reject(new Error("offline")))).resolves.toBeUndefined();
  });
});
