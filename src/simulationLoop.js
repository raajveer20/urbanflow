/**
 * ============================================================================
 * SIMULATION ANIMATION LOOP (Fixed-Timestep Accumulator + Render Guard)
 * ============================================================================
 * Uses requestAnimationFrame with a fixed simulation step (0.05 s) and an
 * accumulator so speed multipliers (1x, 2x, 4x) execute more fixed steps per
 * frame rather than larger steps, keeping live runs identical to benchmarks.
 * If rendering ever falls behind frame budget, reduces drawing frequency rather
 * than skipping or altering simulation steps.
 */
import { FIXED_SIM_STEP_SECONDS } from './settings.js';

const MAX_WALL_FRAME_DT_SECONDS = 0.1;
const RENDER_BUDGET_MS = 14;

export function createSimulationLoop({
  onStep,
  onRender,
  fixedStepSeconds = FIXED_SIM_STEP_SECONDS,
}) {
  let rafId = null;
  let lastTimestamp = null;
  let accumulator = 0;
  let paused = false;
  let speedMultiplier = 1;
  let lastRenderMs = 0;
  let lastStepMs = 0;
  let skipRenderFrames = 0;

  function tick(timestamp) {
    if (lastTimestamp === null) {
      lastTimestamp = timestamp;
    }

    const rawDt = Math.max(0, (timestamp - lastTimestamp) / 1000);
    lastTimestamp = timestamp;

    const stepStart = performance.now();
    if (!paused) {
      const clampedWallDt = Math.min(rawDt, MAX_WALL_FRAME_DT_SECONDS);
      accumulator += clampedWallDt * speedMultiplier;
      while (accumulator >= fixedStepSeconds) {
        onStep(fixedStepSeconds);
        accumulator -= fixedStepSeconds;
      }
    }
    lastStepMs = performance.now() - stepStart;

    if (skipRenderFrames > 0) {
      skipRenderFrames--;
    } else {
      const renderStart = performance.now();
      const reduceDetail = lastRenderMs > RENDER_BUDGET_MS;
      onRender({ reduceDetail });
      lastRenderMs = performance.now() - renderStart;
      if (lastRenderMs > RENDER_BUDGET_MS * 1.5 && !paused) {
        skipRenderFrames = 1;
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  return {
    start() {
      if (rafId !== null) return;
      lastTimestamp = null;
      rafId = requestAnimationFrame(tick);
    },
    stop() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTimestamp = null;
      accumulator = 0;
    },
    resetAccumulator() {
      accumulator = 0;
      lastTimestamp = null;
      skipRenderFrames = 0;
    },
    pause() {
      paused = true;
      skipRenderFrames = 0;
    },
    resume() {
      paused = false;
      lastTimestamp = null;
    },
    togglePause() {
      if (paused) {
        this.resume();
      } else {
        this.pause();
      }
      return paused;
    },
    isPaused() {
      return paused;
    },
    setSpeed(multiplier) {
      speedMultiplier = multiplier;
    },
    getSpeed() {
      return speedMultiplier;
    },
    getTimings() {
      return {
        lastStepMs,
        lastRenderMs,
      };
    },
  };
}
