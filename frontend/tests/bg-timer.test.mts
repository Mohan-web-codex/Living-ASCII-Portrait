import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bgSetTimeout,
  bgSleep,
  disposeBgTimerWorker,
  isUsingBackgroundWorker,
} from "../lib/bg-timer.ts";

describe("bg-timer fallback & abort behavior", () => {
  it("falls back cleanly to main-thread timer when Worker is absent", async () => {
    assert.equal(isUsingBackgroundWorker(), false);
    let fired = false;
    const cancel = bgSetTimeout(() => {
      fired = true;
    }, 15);
    assert.equal(typeof cancel, "function");

    const done = await bgSleep(40);
    assert.equal(done, true);
    assert.equal(fired, true);
    disposeBgTimerWorker();
  });

  it("cancels timer cleanly via returned handle and AbortSignal", async () => {
    let fired = false;
    const cancel = bgSetTimeout(() => {
      fired = true;
    }, 25);
    cancel();

    const controller = new AbortController();
    const sleepPromise = bgSleep(100, controller.signal);
    controller.abort();
    const completed = await sleepPromise;
    assert.equal(completed, false);

    await bgSleep(40);
    assert.equal(fired, false);
  });
});
