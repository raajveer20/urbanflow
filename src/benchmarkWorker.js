/**
 * ============================================================================
 * BENCHMARK & VERIFICATION WEB WORKER
 * ============================================================================
 * Executes all long-running headless tasks (Run benchmark, Find best fixed
 * timing, Comparison benchmark, Verify fairness, and dedicated Overlap check)
 * off the main UI thread, streaming progress percentage, current step text,
 * and estimated time remaining back to the page.
 */
import {
  AMBULANCE_TEST_DURATION_MINUTES,
  BENCHMARK_COMPARISON_MINUTES,
  BENCHMARK_DURATION_MINUTES,
  BENCHMARK_FIXED_GREEN_OPTIONS,
  BENCHMARK_RANDOM_SCENARIO_SEEDS,
  BENCHMARK_SCENARIO_SEEDS,
  CITY_SEED,
  FIXED_SIM_STEP_SECONDS,
  METRICS_WARMUP_SECONDS,
  SIGNAL_GREEN_DURATION,
  TRAFFIC_DENSITY_VPM,
} from './settings.js';
import { ROAD_NETWORK } from './networkData.js';
import {
  buildScenarioComparisonEntries,
  runAmbulanceTest,
  runBenchmark,
  runOverlapCheckBenchmark,
  summarizeScenarioComparison,
  summarizeScenarioComparisonRow,
  verifyFairness,
} from './benchmark.js';
import { createDemandSchedule } from './demandSchedule.js';

function postProgress(startTimeMs, completedFraction, stepText) {
  const clamped = Math.max(0, Math.min(1, completedFraction));
  const pct = Math.round(clamped * 100);
  const elapsedSeconds = (performance.now() - startTimeMs) / 1000;
  let etaSeconds = null;
  if (clamped >= 0.02 && clamped < 1) {
    etaSeconds = (elapsedSeconds / clamped) * (1 - clamped);
  } else if (clamped >= 1) {
    etaSeconds = 0;
  }

  self.postMessage({
    type: 'progress',
    pct,
    stepText,
    etaSeconds,
  });
}

function handleRunBenchmark(payload, startTimeMs) {
  const {
    controllerName = 'fixed',
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    greenWave = false,
    warmupSeconds = METRICS_WARMUP_SECONDS,
  } = payload;

  postProgress(startTimeMs, 0.02, `${controllerName}, ${densityLabel}, ${durationMinutes} min`);
  const result = runBenchmark({
    network: ROAD_NETWORK,
    controllerName,
    seed,
    scenarioId,
    densityVpm,
    durationMinutes,
    greenDuration,
    greenWave,
    warmupSeconds,
    dtSeconds: FIXED_SIM_STEP_SECONDS,
    onStepProgress(step, total) {
      postProgress(
        startTimeMs,
        step / total,
        `${controllerName}, ${densityLabel} (${Math.round((step / total) * 100)}%)`
      );
    },
  });
  return result;
}

function handleFindBestFixedTiming(payload, startTimeMs) {
  const {
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    greenOptions = BENCHMARK_FIXED_GREEN_OPTIONS,
    offsetModes = [false, true],
  } = payload;

  const totalCandidates = greenOptions.length * offsetModes.length;
  const rows = [];
  let doneIdx = 0;

  for (const greenDuration of greenOptions) {
    for (const greenWave of offsetModes) {
      const label = greenWave ? 'Green wave' : 'Random';
      postProgress(
        startTimeMs,
        doneIdx / totalCandidates,
        `Fixed ${greenDuration}s ${label} (${doneIdx + 1}/${totalCandidates}), ${densityLabel}`
      );
      const row = runBenchmark({
        network: ROAD_NETWORK,
        controllerName: 'fixed',
        seed,
        scenarioId,
        densityVpm,
        durationMinutes,
        greenDuration,
        greenWave,
        warmupSeconds,
        dtSeconds: FIXED_SIM_STEP_SECONDS,
        onStepProgress(step, total) {
          const frac = (doneIdx + step / total) / totalCandidates;
          postProgress(
            startTimeMs,
            frac,
            `Fixed ${greenDuration}s ${label} (${doneIdx + 1}/${totalCandidates}), ${densityLabel}`
          );
        },
      });
      rows.push(row);
      doneIdx++;
    }
  }

  const valid = rows.filter((r) => r.avgJourneyTime !== null);
  valid.sort((a, b) => {
    const cpmDiff = b.completedPerMinute - a.completedPerMinute;
    if (Math.abs(cpmDiff) > 0.25) return cpmDiff;
    const remDiff = a.activeCount - b.activeCount;
    if (Math.abs(remDiff) > 1) return remDiff;
    const aJ = a.avgJourneyTime ?? Infinity;
    const bJ = b.avgJourneyTime ?? Infinity;
    if (Math.abs(aJ - bJ) > 1e-6) return aJ - bJ;
    return (a.avgQueue ?? Infinity) - (b.avgQueue ?? Infinity);
  });
  const bestRow = valid[0] || null;

  return {
    bestGreenDuration: bestRow ? bestRow.greenDuration : null,
    bestGreenWave: bestRow ? bestRow.greenWave : false,
    bestOffsetLabel: bestRow ? bestRow.offsetLabel : null,
    rows: rows.map((row) => ({
      ...row,
      isBest:
        bestRow !== null &&
        row.greenDuration === bestRow.greenDuration &&
        row.greenWave === bestRow.greenWave,
    })),
  };
}

function handleComparisonBenchmark(payload, startTimeMs) {
  const {
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    presetSeeds = BENCHMARK_SCENARIO_SEEDS,
    randomSeeds = BENCHMARK_RANDOM_SCENARIO_SEEDS,
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    greenOptions = BENCHMARK_FIXED_GREEN_OPTIONS,
    offsetModes = [false, true],
  } = payload;

  const entries = buildScenarioComparisonEntries(presetSeeds, randomSeeds);
  const fixedSearchRuns = greenOptions.length * offsetModes.length;
  const totalScenarioRuns = entries.reduce((sum, e) => sum + e.seeds.length * 2, 0);
  const totalRuns = fixedSearchRuns + totalScenarioRuns + 2;
  let completedRuns = 0;

  const searchRows = [];
  let searchIdx = 0;
  for (const greenDuration of greenOptions) {
    for (const greenWave of offsetModes) {
      searchIdx++;
      const offsetText = greenWave ? 'Green wave' : 'Random';
      const stepLabel = `Best fixed search (${greenDuration}s ${offsetText}, ${searchIdx}/${fixedSearchRuns}), ${densityLabel}`;
      postProgress(startTimeMs, completedRuns / totalRuns, stepLabel);

      const row = runBenchmark({
        network: ROAD_NETWORK,
        controllerName: 'fixed',
        seed: presetSeeds[0],
        scenarioId: 'balanced',
        densityVpm,
        durationMinutes,
        greenDuration,
        greenWave,
        warmupSeconds,
        dtSeconds: FIXED_SIM_STEP_SECONDS,
        onStepProgress(step, total) {
          postProgress(startTimeMs, (completedRuns + step / total) / totalRuns, stepLabel);
        },
      });
      searchRows.push(row);
      completedRuns++;
    }
  }

  const valid = searchRows.filter((r) => r.avgJourneyTime !== null);
  valid.sort((a, b) => {
    const cpmDiff = b.completedPerMinute - a.completedPerMinute;
    if (Math.abs(cpmDiff) > 0.25) return cpmDiff;
    const remDiff = a.activeCount - b.activeCount;
    if (Math.abs(remDiff) > 1) return remDiff;
    const aJ = a.avgJourneyTime ?? Infinity;
    const bJ = b.avgJourneyTime ?? Infinity;
    if (Math.abs(aJ - bJ) > 1e-6) return aJ - bJ;
    return (a.avgQueue ?? Infinity) - (b.avgQueue ?? Infinity);
  });
  const bestRow = valid[0] || null;
  const bestFixedConfig = {
    greenDuration: bestRow ? bestRow.greenDuration : SIGNAL_GREEN_DURATION,
    greenWave: Boolean(bestRow && bestRow.greenWave),
    offsetLabel: (bestRow && bestRow.offsetLabel) || 'Random',
  };

  const scenarios = [];
  for (const entry of entries) {
    const seedPairs = [];
    for (let sIdx = 0; sIdx < entry.seeds.length; sIdx++) {
      const seed = entry.seeds[sIdx];
      const sharedSchedule = createDemandSchedule(ROAD_NETWORK, {
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationSeconds: Math.max(60, durationMinutes * 60 + 60),
        normalizationSeconds: durationMinutes * 60,
      });

      const seedProgressSuffix =
        entry.seeds.length > 1 ? ` (seed ${sIdx + 1}/${entry.seeds.length})` : '';
      const fixedLabel = `${entry.scenarioLabel}, Fixed${seedProgressSuffix}`;
      postProgress(startTimeMs, completedRuns / totalRuns, fixedLabel);
      const fixed = runBenchmark({
        network: ROAD_NETWORK,
        controllerName: 'fixed',
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationMinutes,
        greenDuration: bestFixedConfig.greenDuration,
        greenWave: bestFixedConfig.greenWave,
        warmupSeconds,
        dtSeconds: FIXED_SIM_STEP_SECONDS,
        demandSchedule: sharedSchedule,
        onStepProgress(step, total) {
          postProgress(startTimeMs, (completedRuns + step / total) / totalRuns, fixedLabel);
        },
      });
      completedRuns++;

      const smartLabel = `${entry.scenarioLabel}, Smart${seedProgressSuffix}`;
      postProgress(startTimeMs, completedRuns / totalRuns, smartLabel);
      const smart = runBenchmark({
        network: ROAD_NETWORK,
        controllerName: 'smart',
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationMinutes,
        warmupSeconds,
        dtSeconds: FIXED_SIM_STEP_SECONDS,
        demandSchedule: sharedSchedule,
        onStepProgress(step, total) {
          postProgress(startTimeMs, (completedRuns + step / total) / totalRuns, smartLabel);
        },
      });
      completedRuns++;

      seedPairs.push({ seed, fixed, smart });
    }

    scenarios.push(summarizeScenarioComparisonRow(entry, seedPairs));
  }

  let ambRunOffset = completedRuns;
  let seenSmartAmb = false;
  const ambulanceTest = runAmbulanceTest(
    {
      network: ROAD_NETWORK,
      seed: presetSeeds[0],
      scenarioId: 'balanced',
      densityVpm,
      densityLabel,
      durationMinutes: AMBULANCE_TEST_DURATION_MINUTES,
      greenDuration: bestFixedConfig.greenDuration,
      greenWave: bestFixedConfig.greenWave,
      warmupSeconds,
      dtSeconds: FIXED_SIM_STEP_SECONDS,
    },
    (ctrl, step, total) => {
      if (ctrl === 'smart' && !seenSmartAmb) {
        seenSmartAmb = true;
        ambRunOffset++;
      }
      const label = ctrl === 'fixed' ? 'Ambulance test, Fixed' : 'Ambulance test, Smart';
      postProgress(startTimeMs, (ambRunOffset + step / total) / totalRuns, label);
    }
  );

  return {
    generatedAt: new Date().toISOString(),
    durationMinutes,
    densityVpm,
    densityLabel,
    bestFixedConfig,
    scenarios,
    summary: summarizeScenarioComparison(scenarios),
    ambulanceTest,
  };
}

function handleAmbulanceTest(payload, startTimeMs) {
  const {
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    durationMinutes = AMBULANCE_TEST_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    greenWave = false,
    warmupSeconds = METRICS_WARMUP_SECONDS,
  } = payload;

  postProgress(startTimeMs, 0.02, `Ambulance test, Fixed (${densityLabel})`);
  return runAmbulanceTest(
    {
      network: ROAD_NETWORK,
      seed,
      scenarioId,
      densityVpm,
      densityLabel,
      durationMinutes,
      greenDuration,
      greenWave,
      warmupSeconds,
      dtSeconds: FIXED_SIM_STEP_SECONDS,
    },
    (ctrl, step, total) => {
      const base = ctrl === 'fixed' ? 0 : 0.5;
      const label = ctrl === 'fixed' ? 'Ambulance test, Fixed' : 'Ambulance test, Smart';
      postProgress(
        startTimeMs,
        base + (step / total) * 0.5,
        `${label}, ${densityLabel} (${Math.round((step / total) * 100)}%)`
      );
    }
  );
}

function handleVerifyFairness(payload, startTimeMs) {
  const {
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    greenWave = false,
    warmupSeconds = METRICS_WARMUP_SECONDS,
  } = payload;

  postProgress(startTimeMs, 0.02, `Verify fairness, ${scenarioId}, ${densityLabel}`);
  return verifyFairness({
    network: ROAD_NETWORK,
    seed,
    scenarioId,
    densityVpm,
    durationMinutes,
    greenDuration,
    greenWave,
    warmupSeconds,
    dtSeconds: FIXED_SIM_STEP_SECONDS,
    onStepProgress(step, total) {
      postProgress(
        startTimeMs,
        step / total,
        `Verify fairness, ${scenarioId}, ${densityLabel} (${Math.round((step / total) * 100)}%)`
      );
    },
  });
}

function handleOverlapCheck(payload, startTimeMs) {
  const {
    seed = CITY_SEED + 500,
    durationMinutes = BENCHMARK_COMPARISON_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    greenWave = false,
  } = payload;

  postProgress(startTimeMs, 0.02, 'Overlap check: Fixed, Normal (1/4)');
  return runOverlapCheckBenchmark(
    {
      network: ROAD_NETWORK,
      seed,
      durationMinutes,
      warmupSeconds,
      greenWave,
      dtSeconds: FIXED_SIM_STEP_SECONDS,
    },
    (runIdx, totalRuns, run, step, totalSteps) => {
      const name = run.controllerName === 'fixed' ? 'Fixed' : 'Smart';
      const frac = (runIdx + step / totalSteps) / totalRuns;
      postProgress(
        startTimeMs,
        frac,
        `Overlap check: ${name}, ${run.label} (${runIdx + 1}/${totalRuns})`
      );
    }
  );
}

self.addEventListener('message', (event) => {
  const { jobId, jobType, payload = {} } = event.data || {};
  const startTimeMs = performance.now();

  try {
    let result;
    if (jobType === 'run_benchmark') {
      result = handleRunBenchmark(payload, startTimeMs);
    } else if (jobType === 'find_best_timing') {
      result = handleFindBestFixedTiming(payload, startTimeMs);
    } else if (jobType === 'comparison_benchmark') {
      result = handleComparisonBenchmark(payload, startTimeMs);
    } else if (jobType === 'ambulance_test') {
      result = handleAmbulanceTest(payload, startTimeMs);
    } else if (jobType === 'verify_fairness') {
      result = handleVerifyFairness(payload, startTimeMs);
    } else if (jobType === 'overlap_check') {
      result = handleOverlapCheck(payload, startTimeMs);
    } else {
      throw new Error(`Unsupported worker job type: "${jobType}"`);
    }

    postProgress(startTimeMs, 1, 'Done');
    self.postMessage({
      type: 'result',
      jobId,
      jobType,
      result,
    });
  } catch (error) {
    self.postMessage({
      type: 'error',
      jobId,
      jobType,
      message: error && error.message ? error.message : String(error),
    });
  }
});
