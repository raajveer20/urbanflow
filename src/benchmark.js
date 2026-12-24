/**
 * ============================================================================
 * HEADLESS DETERMINISTIC BENCHMARK & FIXED-TIMING OPTIMIZER
 * ============================================================================
 * Runs TrafficSimulation without drawing at maximum speed using the same fixed
 * 0.05 s time step as the live loop so the same seed and density always yield
 * identical metrics. Ranks timing candidates by throughput first (completed per
 * minute & vehicles remaining), then by average journey time.
 */
import {
  AMBULANCE_TEST_DURATION_MINUTES,
  AMBULANCE_TEST_SCHEDULE,
  BENCHMARK_COMPARISON_MINUTES,
  BENCHMARK_COMPARISON_SEEDS,
  BENCHMARK_DURATION_MINUTES,
  BENCHMARK_FIXED_GREEN_OPTIONS,
  BENCHMARK_RANDOM_SCENARIO_SEEDS,
  BENCHMARK_SCENARIO_SEEDS,
  CITY_SEED,
  FIXED_SIM_STEP_SECONDS,
  METRICS_WARMUP_SECONDS,
  SCENARIO_COMPARISON_EQUAL_TOLERANCE_PCT,
  SIGNAL_ALL_RED_DURATION,
  SIGNAL_GREEN_DURATION,
  SIGNAL_YELLOW_DURATION,
  TRAFFIC_DENSITY_LEVELS,
  TRAFFIC_DENSITY_VPM,
  TRAFFIC_SCENARIOS,
} from './settings.js';
import { TrafficSimulation } from './vehicleSimulation.js';
import { compareDemandSchedules, createDemandSchedule } from './demandSchedule.js';
import { createController } from './signals.js';
import { OverlapDetector } from './overlapDetector.js';

export function runBenchmark(options = {}) {
  const {
    network,
    controllerName = 'fixed',
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    yellowDuration = SIGNAL_YELLOW_DURATION,
    allRedDuration = SIGNAL_ALL_RED_DURATION,
    greenWave = false,
    phaseOffsets = null,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
    demandSchedule = null,
    onStepProgress = null,
  } = options;

  const controller = createController(controllerName, network, {
    greenDuration,
    yellowDuration,
    allRedDuration,
    greenWave,
    phaseOffsets,
  });

  const sim = new TrafficSimulation(network, {
    seed,
    scenarioId,
    densityVpm,
    demandDurationSeconds: Math.max(60, durationMinutes * 60 + 60),
    demandSchedule,
    signalController: controller,
    staggerInitialArrivals: false,
    metricsOptions: { warmupSeconds },
  });

  const totalSteps = Math.round((durationMinutes * 60) / dtSeconds);
  const reportEvery = Math.max(200, Math.floor(totalSteps / 20));
  for (let i = 0; i < totalSteps; i++) {
    sim.step(dtSeconds);
    if (onStepProgress && (i + 1) % reportEvery === 0) {
      onStepProgress(i + 1, totalSteps);
    }
  }

  const summary = sim.getMetricsSummary();
  const completedPerMinute = durationMinutes > 0 ? summary.totalCompleted / durationMinutes : 0;

  return {
    seed,
    scenarioId,
    controllerName,
    densityVpm,
    durationMinutes,
    greenDuration,
    greenWave: Boolean(greenWave),
    offsetLabel: greenWave ? 'Green wave' : phaseOffsets ? 'Custom' : 'Random',
    completedPerMinute,
    ...summary,
  };
}

const FAIRNESS_METRIC_KEYS = [
  'elapsedSeconds',
  'activeCount',
  'totalCompleted',
  'measuredTripsCount',
  'currentStopped',
  'avgJourneyTime',
  'medianJourneyTime',
  'p90JourneyTime',
  'currentQueue',
  'currentLongestApproachQueue',
  'avgQueue',
  'peakQueue',
  'longestApproachQueue',
  'ambulanceCount',
  'lastAmbulanceTime',
  'avgAmbulanceTime',
];

function compareVehiclesAtCheckpoint(simLeft, simRight) {
  if (simLeft.vehicles.length !== simRight.vehicles.length) {
    return {
      stage: 'positions',
      timeSeconds: Number(simLeft.elapsedSeconds.toFixed(2)),
      vehicleId: null,
      metric: 'vehicles.length',
      left: simLeft.vehicles.length,
      right: simRight.vehicles.length,
    };
  }

  for (const laneId of simLeft.entryVirtualQueues.keys()) {
    const qL = simLeft.getVirtualQueueCount(laneId);
    const qR = simRight.getVirtualQueueCount(laneId);
    if (qL !== qR) {
      return {
        stage: 'positions',
        timeSeconds: Number(simLeft.elapsedSeconds.toFixed(2)),
        vehicleId: null,
        metric: `virtualQueue[${laneId}]`,
        left: qL,
        right: qR,
      };
    }
  }

  for (let i = 0; i < simLeft.vehicles.length; i++) {
    const a = simLeft.vehicles[i];
    const b = simRight.vehicles[i];
    const fields = ['id', 'type', 'mode', 'laneId', 'x', 'y', 'angle'];
    for (const f of fields) {
      if (!Object.is(a[f], b[f])) {
        return {
          stage: 'positions',
          timeSeconds: Number(simLeft.elapsedSeconds.toFixed(2)),
          vehicleId: a.id,
          metric: f,
          left: a[f],
          right: b[f],
        };
      }
    }
  }

  return null;
}

export function verifyFairness(options = {}) {
  const {
    network,
    controllerName = 'fixed',
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    yellowDuration = SIGNAL_YELLOW_DURATION,
    allRedDuration = SIGNAL_ALL_RED_DURATION,
    greenWave = false,
    phaseOffsets = null,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
    onStepProgress = null,
  } = options;

  const controllerTimings = {
    greenDuration,
    yellowDuration,
    allRedDuration,
    greenWave,
    phaseOffsets,
  };

  const durationSeconds = Math.max(60, durationMinutes * 60 + 60);
  const scriptedEvents = [{ scheduledTime: 60, vehicleType: 'ambulance', isManualEmergency: true }];
  const sharedDemandSchedule = createDemandSchedule(network, {
    seed,
    scenarioId,
    densityVpm,
    durationSeconds,
    normalizationSeconds: durationMinutes * 60,
    scriptedEvents,
  });
  const referenceSchedule = createDemandSchedule(network, {
    seed,
    scenarioId,
    densityVpm,
    durationSeconds,
    normalizationSeconds: durationMinutes * 60,
    scriptedEvents,
  });

  const simLeft = new TrafficSimulation(network, {
    seed,
    scenarioId,
    densityVpm,
    demandDurationSeconds: durationSeconds,
    demandSchedule: sharedDemandSchedule,
    signalController: createController(controllerName, network, controllerTimings),
    staggerInitialArrivals: false,
    metricsOptions: { warmupSeconds },
  });

  const simRight = new TrafficSimulation(network, {
    seed,
    scenarioId,
    densityVpm,
    demandDurationSeconds: durationSeconds,
    demandSchedule: sharedDemandSchedule,
    signalController: createController(controllerName, network, controllerTimings),
    staggerInitialArrivals: false,
    metricsOptions: { warmupSeconds },
  });

  let firstDifference = null;
  if (simLeft.demandSchedule !== simRight.demandSchedule) {
    firstDifference = {
      stage: 'demandSchedule',
      metric: 'sharedReference',
      left: 'leftInstance',
      right: 'differentInstance',
    };
  } else {
    firstDifference = compareDemandSchedules(simLeft.demandSchedule, referenceSchedule);
  }

  const totalSteps = Math.round((durationMinutes * 60) / dtSeconds);
  const stepsPerSecond = Math.max(1, Math.round(1 / dtSeconds));
  const reportEvery = Math.max(200, Math.floor(totalSteps / 20));
  let positionCheckpoints = 0;

  for (let i = 0; i < totalSteps; i++) {
    simLeft.step(dtSeconds);
    simRight.step(dtSeconds);

    if ((i + 1) % stepsPerSecond === 0) {
      positionCheckpoints++;
      if (!firstDifference) {
        firstDifference = compareVehiclesAtCheckpoint(simLeft, simRight);
      }
    }

    if (onStepProgress && (i + 1) % reportEvery === 0) {
      onStepProgress(i + 1, totalSteps);
    }
  }

  const leftSummary = simLeft.getMetricsSummary();
  const rightSummary = simRight.getMetricsSummary();

  if (!firstDifference) {
    for (const key of FAIRNESS_METRIC_KEYS) {
      if (!Object.is(leftSummary[key], rightSummary[key])) {
        firstDifference = {
          stage: 'metrics',
          metric: key,
          left: leftSummary[key],
          right: rightSummary[key],
        };
        break;
      }
    }
  }

  if (!firstDifference) {
    const leftTripsJson = JSON.stringify(leftSummary.ambulanceTrips);
    const rightTripsJson = JSON.stringify(rightSummary.ambulanceTrips);
    if (leftTripsJson !== rightTripsJson) {
      firstDifference = {
        stage: 'metrics',
        metric: 'ambulanceTrips',
        left: leftSummary.ambulanceTrips,
        right: rightSummary.ambulanceTrips,
      };
    }
  }

  return {
    pass: firstDifference === null,
    firstDifference,
    scheduleEventsChecked: sharedDemandSchedule.events.length,
    positionCheckpoints,
    controllerName,
    scenarioId,
    durationMinutes,
    seed,
    densityVpm,
    greenWave: Boolean(greenWave),
    leftSummary,
    rightSummary,
  };
}

function compareCandidates(a, b) {
  // 1. Primary: higher throughput (completed vehicles per minute)
  const cpmDiff = b.completedPerMinute - a.completedPerMinute;
  if (Math.abs(cpmDiff) > 0.25) return cpmDiff;

  // 2. Secondary throughput check: fewer vehicles remaining stuck in network at end
  const remDiff = a.activeCount - b.activeCount;
  if (Math.abs(remDiff) > 1) return remDiff;

  // 3. Tertiary: lower average journey time
  const aJourney = a.avgJourneyTime ?? Infinity;
  const bJourney = b.avgJourneyTime ?? Infinity;
  if (Math.abs(aJourney - bJourney) > 1e-6) return aJourney - bJourney;

  // 4. Tie-breaker: lower average queue
  return (a.avgQueue ?? Infinity) - (b.avgQueue ?? Infinity);
}

export function findBestFixedTiming(options = {}) {
  const greenOptions = options.greenOptions || BENCHMARK_FIXED_GREEN_OPTIONS;
  const offsetModes = options.offsetModes || [false, true];
  const rows = [];

  for (const greenDuration of greenOptions) {
    for (const greenWave of offsetModes) {
      rows.push(runBenchmark({ ...options, greenDuration, greenWave }));
    }
  }

  const valid = rows.filter((r) => r.avgJourneyTime !== null);
  valid.sort(compareCandidates);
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

const COMPARISON_METRICS = [
  { key: 'avgJourneyTime', label: 'Avg journey', unit: 's', digits: 2, higherIsBetter: false },
  { key: 'avgQueue', label: 'Avg queue', unit: '', digits: 1, higherIsBetter: false },
  { key: 'peakQueue', label: 'Peak queue', unit: '', digits: 1, higherIsBetter: false },
  { key: 'totalCompleted', label: 'Completed', unit: '', digits: 1, higherIsBetter: true },
  { key: 'activeCount', label: 'Remaining', unit: '', digits: 1, higherIsBetter: false },
];

export function computeMetricStats(values) {
  const valid = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v));
  const n = valid.length;
  if (n === 0) {
    return { mean: null, sd: null, min: null, max: null, spread: null };
  }
  const mean = valid.reduce((sum, v) => sum + v, 0) / n;
  const variance = valid.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n;
  const sd = Math.sqrt(variance);
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return {
    mean,
    sd,
    min,
    max,
    spread: max - min,
  };
}

export function summarizeComparisonDensity(lvl, bestFixedConfig, seedPairs) {
  const metrics = {};

  for (const def of COMPARISON_METRICS) {
    const fixedStats = computeMetricStats(seedPairs.map((p) => p.fixed[def.key]));
    const smartStats = computeMetricStats(seedPairs.map((p) => p.smart[def.key]));
    let improvementPct = null;
    if (fixedStats.mean !== null && smartStats.mean !== null && fixedStats.mean !== 0) {
      improvementPct = def.higherIsBetter
        ? ((smartStats.mean - fixedStats.mean) / fixedStats.mean) * 100
        : ((fixedStats.mean - smartStats.mean) / fixedStats.mean) * 100;
    }

    metrics[def.key] = {
      ...def,
      fixed: fixedStats,
      smart: smartStats,
      improvementPct,
    };
  }

  return {
    densityId: lvl.id,
    densityLabel: lvl.label,
    vpmPerEntry: lvl.vpmPerEntry,
    bestFixed: bestFixedConfig,
    seedPairs,
    metrics,
  };
}

export function buildScenarioComparisonEntries(
  presetSeeds = BENCHMARK_SCENARIO_SEEDS,
  randomSeeds = BENCHMARK_RANDOM_SCENARIO_SEEDS
) {
  const entries = [];
  for (const sc of TRAFFIC_SCENARIOS) {
    if (!sc.isRandomWeights) {
      entries.push({
        scenarioId: sc.id,
        scenarioLabel: sc.label,
        seedLabel: `${presetSeeds.length} seeds`,
        seeds: [...presetSeeds],
      });
    }
  }
  for (let i = 0; i < randomSeeds.length; i++) {
    const seed = randomSeeds[i];
    entries.push({
      scenarioId: 'random',
      scenarioLabel: `Random mix #${i + 1}`,
      seedLabel: `seed ${seed}`,
      seeds: [seed],
    });
  }
  return entries;
}

function pctDelta(fixedVal, smartVal) {
  if (
    fixedVal === null ||
    fixedVal === undefined ||
    smartVal === null ||
    smartVal === undefined ||
    fixedVal === 0
  ) {
    return null;
  }
  return ((smartVal - fixedVal) / fixedVal) * 100;
}

export function summarizeScenarioComparisonRow(entry, seedPairs) {
  const fixedJourney = computeMetricStats(seedPairs.map((p) => p.fixed.avgJourneyTime)).mean;
  const smartJourney = computeMetricStats(seedPairs.map((p) => p.smart.avgJourneyTime)).mean;
  const fixedQueue = computeMetricStats(seedPairs.map((p) => p.fixed.avgQueue)).mean;
  const smartQueue = computeMetricStats(seedPairs.map((p) => p.smart.avgQueue)).mean;
  const fixedCompleted = computeMetricStats(seedPairs.map((p) => p.fixed.totalCompleted)).mean;
  const smartCompleted = computeMetricStats(seedPairs.map((p) => p.smart.totalCompleted)).mean;

  const journeyPct = pctDelta(fixedJourney, smartJourney);
  const queuePct = pctDelta(fixedQueue, smartQueue);
  const completedPct = pctDelta(fixedCompleted, smartCompleted);

  let outcome = 'equal';
  if (journeyPct !== null) {
    if (journeyPct < -SCENARIO_COMPARISON_EQUAL_TOLERANCE_PCT) {
      outcome = 'better';
    } else if (journeyPct > SCENARIO_COMPARISON_EQUAL_TOLERANCE_PCT) {
      outcome = 'worse';
    }
  }

  return {
    scenarioId: entry.scenarioId,
    scenarioLabel: entry.scenarioLabel,
    seedLabel: entry.seedLabel,
    seeds: [...entry.seeds],
    fixed: {
      avgJourneyTime: fixedJourney,
      avgQueue: fixedQueue,
      totalCompleted: fixedCompleted,
    },
    smart: {
      avgJourneyTime: smartJourney,
      avgQueue: smartQueue,
      totalCompleted: smartCompleted,
    },
    pctChange: {
      journeyPct,
      queuePct,
      completedPct,
    },
    outcome,
  };
}

export function summarizeScenarioComparison(scenarios) {
  let betterCount = 0;
  let equalCount = 0;
  let worseCount = 0;
  for (const row of scenarios) {
    if (row.outcome === 'better') betterCount++;
    else if (row.outcome === 'worse') worseCount++;
    else equalCount++;
  }
  return {
    totalScenarios: scenarios.length,
    betterCount,
    equalCount,
    worseCount,
    tolerancePct: SCENARIO_COMPARISON_EQUAL_TOLERANCE_PCT,
  };
}

export function runComparisonBenchmark(options = {}) {
  const {
    network,
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    presetSeeds = BENCHMARK_SCENARIO_SEEDS,
    randomSeeds = BENCHMARK_RANDOM_SCENARIO_SEEDS,
    durationMinutes = BENCHMARK_DURATION_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
  } = options;

  const bestSearch = findBestFixedTiming({
    network,
    controllerName: 'fixed',
    scenarioId: 'balanced',
    seed: presetSeeds[0],
    densityVpm,
    durationMinutes,
    warmupSeconds,
    dtSeconds,
  });
  const bestFixedConfig = {
    greenDuration: bestSearch.bestGreenDuration ?? SIGNAL_GREEN_DURATION,
    greenWave: Boolean(bestSearch.bestGreenWave),
    offsetLabel: bestSearch.bestOffsetLabel || 'Random',
  };

  const entries = buildScenarioComparisonEntries(presetSeeds, randomSeeds);
  const scenarios = entries.map((entry) => {
    const seedPairs = entry.seeds.map((seed) => {
      const sharedSchedule = createDemandSchedule(network, {
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationSeconds: Math.max(60, durationMinutes * 60 + 60),
        normalizationSeconds: durationMinutes * 60,
      });
      const fixed = runBenchmark({
        network,
        controllerName: 'fixed',
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationMinutes,
        greenDuration: bestFixedConfig.greenDuration,
        greenWave: bestFixedConfig.greenWave,
        warmupSeconds,
        dtSeconds,
        demandSchedule: sharedSchedule,
      });
      const smart = runBenchmark({
        network,
        controllerName: 'smart',
        seed,
        scenarioId: entry.scenarioId,
        densityVpm,
        durationMinutes,
        warmupSeconds,
        dtSeconds,
        demandSchedule: sharedSchedule,
      });
      return { seed, fixed, smart };
    });

    return summarizeScenarioComparisonRow(entry, seedPairs);
  });

  const ambulanceTest = runAmbulanceTest({
    network,
    seed: presetSeeds[0],
    scenarioId: 'balanced',
    densityVpm,
    densityLabel,
    durationMinutes: AMBULANCE_TEST_DURATION_MINUTES,
    greenDuration: bestFixedConfig.greenDuration,
    greenWave: bestFixedConfig.greenWave,
    warmupSeconds,
    dtSeconds,
  });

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

function summarizeAmbulanceTrips(trips) {
  const times = trips.map((t) => t.travelTime).filter((t) => Number.isFinite(t));
  if (times.length === 0) {
    return { avg: null, best: null, worst: null, count: 0, trips };
  }
  const avg = times.reduce((s, v) => s + v, 0) / times.length;
  const best = Math.min(...times);
  const worst = Math.max(...times);
  return { avg, best, worst, count: times.length, trips };
}

function improvementHigherBetterPct(fixedVal, smartVal) {
  if (
    fixedVal === null ||
    fixedVal === undefined ||
    smartVal === null ||
    smartVal === undefined ||
    fixedVal === 0
  ) {
    return null;
  }
  return ((fixedVal - smartVal) / fixedVal) * 100;
}

export function runAmbulanceTest(options = {}, onStepProgress = null) {
  const {
    network,
    seed = CITY_SEED + 500,
    scenarioId = 'balanced',
    densityVpm = TRAFFIC_DENSITY_VPM,
    densityLabel = 'Normal',
    durationMinutes = AMBULANCE_TEST_DURATION_MINUTES,
    greenDuration = SIGNAL_GREEN_DURATION,
    yellowDuration = SIGNAL_YELLOW_DURATION,
    allRedDuration = SIGNAL_ALL_RED_DURATION,
    greenWave = false,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
  } = options;

  const durationSeconds = Math.max(60, durationMinutes * 60 + 60);
  const scriptedEvents = AMBULANCE_TEST_SCHEDULE.map((item) => ({
    ...item,
    vehicleType: 'ambulance',
    lightsActive: true,
    isManualEmergency: true,
  }));

  const sharedSchedule = createDemandSchedule(network, {
    seed,
    scenarioId,
    densityVpm,
    durationSeconds,
    normalizationSeconds: durationMinutes * 60,
    scriptedEvents,
  });

  const fixed = runBenchmark({
    network,
    controllerName: 'fixed',
    seed,
    scenarioId,
    densityVpm,
    durationMinutes,
    greenDuration,
    yellowDuration,
    allRedDuration,
    greenWave,
    warmupSeconds,
    dtSeconds,
    demandSchedule: sharedSchedule,
    onStepProgress: onStepProgress
      ? (step, total) => onStepProgress('fixed', step, total)
      : null,
  });

  const smart = runBenchmark({
    network,
    controllerName: 'smart',
    seed,
    scenarioId,
    densityVpm,
    durationMinutes,
    yellowDuration,
    allRedDuration,
    warmupSeconds,
    dtSeconds,
    demandSchedule: sharedSchedule,
    onStepProgress: onStepProgress
      ? (step, total) => onStepProgress('smart', step, total)
      : null,
  });

  const fixedStats = summarizeAmbulanceTrips(fixed.ambulanceTrips || []);
  const smartStats = summarizeAmbulanceTrips(smart.ambulanceTrips || []);

  return {
    generatedAt: new Date().toISOString(),
    seed,
    scenarioId,
    densityVpm,
    densityLabel,
    durationMinutes,
    eventsCount: AMBULANCE_TEST_SCHEDULE.length,
    fixed: fixedStats,
    smart: smartStats,
    improvementPct: {
      avg: improvementHigherBetterPct(fixedStats.avg, smartStats.avg),
      best: improvementHigherBetterPct(fixedStats.best, smartStats.best),
      worst: improvementHigherBetterPct(fixedStats.worst, smartStats.worst),
    },
  };
}

export function runOverlapCheckBenchmark(options = {}, onStepProgress = null) {
  const {
    network,
    seed = CITY_SEED + 500,
    durationMinutes = BENCHMARK_COMPARISON_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
    greenWave = false,
  } = options;

  const runs = [
    { controllerName: 'fixed', label: 'Normal', densityVpm: 3 },
    { controllerName: 'fixed', label: 'Rush Hour', densityVpm: 6 },
    { controllerName: 'smart', label: 'Normal', densityVpm: 3 },
    { controllerName: 'smart', label: 'Rush Hour', densityVpm: 6 },
  ];

  const simSteps = Math.round((durationMinutes * 60) / dtSeconds);
  const reportEvery = Math.max(200, Math.floor(simSteps / 10));
  const results = [];
  let totalOverlaps = 0;

  for (let rIdx = 0; rIdx < runs.length; rIdx++) {
    const run = runs[rIdx];
    const det = new OverlapDetector(20);
    const sim = new TrafficSimulation(network, {
      seed,
      densityVpm: run.densityVpm,
      demandDurationSeconds: Math.max(60, durationMinutes * 60 + 60),
      signalController: createController(run.controllerName, network, { greenWave }),
      staggerInitialArrivals: false,
      metricsOptions: { warmupSeconds },
    });

    for (let i = 0; i < simSteps; i++) {
      sim.step(dtSeconds);
      det.beginStep();
      det.inspectSimulation(sim, `${run.controllerName}_${run.label}`);
      if (onStepProgress && (i + 1) % reportEvery === 0) {
        onStepProgress(rIdx, runs.length, run, i + 1, simSteps);
      }
    }

    const summary = sim.getMetricsSummary();
    totalOverlaps += det.totalOverlapSteps;
    results.push({
      controllerName: run.controllerName,
      densityLabel: run.label,
      densityVpm: run.densityVpm,
      overlapCount: det.totalOverlapSteps,
      cases: det.cases,
      totalCompleted: summary.totalCompleted,
      activeCount: summary.activeCount,
    });
  }

  return {
    seed,
    durationMinutes,
    totalOverlaps,
    runs: results,
  };
}

export async function runComparisonBenchmarkAsync(options = {}, onProgress = null) {
  const {
    network,
    seeds = BENCHMARK_COMPARISON_SEEDS,
    densityLevels = TRAFFIC_DENSITY_LEVELS,
    durationMinutes = BENCHMARK_COMPARISON_MINUTES,
    warmupSeconds = METRICS_WARMUP_SECONDS,
    dtSeconds = FIXED_SIM_STEP_SECONDS,
    shouldCancel = null,
  } = options;

  const yieldToUi = () => new Promise((resolve) => setTimeout(resolve, 0));
  const densities = [];

  for (let dIdx = 0; dIdx < densityLevels.length; dIdx++) {
    if (shouldCancel && shouldCancel()) return { cancelled: true, densities: [] };
    const lvl = densityLevels[dIdx];
    if (onProgress) {
      onProgress(`Searching best fixed timing for ${lvl.label} (${dIdx + 1}/${densityLevels.length})...`);
    }
    await yieldToUi();
    if (shouldCancel && shouldCancel()) return { cancelled: true, densities: [] };

    const bestSearch = findBestFixedTiming({
      network,
      controllerName: 'fixed',
      seed: seeds[0],
      densityVpm: lvl.vpmPerEntry,
      durationMinutes,
      warmupSeconds,
      dtSeconds,
    });
    const bestFixedConfig = {
      greenDuration: bestSearch.bestGreenDuration ?? SIGNAL_GREEN_DURATION,
      greenWave: Boolean(bestSearch.bestGreenWave),
      offsetLabel: bestSearch.bestOffsetLabel || 'Random',
    };

    const seedPairs = [];
    for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
      if (shouldCancel && shouldCancel()) return { cancelled: true, densities: [] };
      const seed = seeds[sIdx];
      if (onProgress) {
        onProgress(`${lvl.label}: running seed ${sIdx + 1}/${seeds.length} (${seed})...`);
      }
      await yieldToUi();
      if (shouldCancel && shouldCancel()) return { cancelled: true, densities: [] };

      const fixed = runBenchmark({
        network,
        controllerName: 'fixed',
        seed,
        densityVpm: lvl.vpmPerEntry,
        durationMinutes,
        greenDuration: bestFixedConfig.greenDuration,
        greenWave: bestFixedConfig.greenWave,
        warmupSeconds,
        dtSeconds,
      });
      if (shouldCancel && shouldCancel()) return { cancelled: true, densities: [] };
      const smart = runBenchmark({
        network,
        controllerName: 'smart',
        seed,
        densityVpm: lvl.vpmPerEntry,
        durationMinutes,
        warmupSeconds,
        dtSeconds,
      });
      seedPairs.push({ seed, fixed, smart });
    }

    densities.push(summarizeComparisonDensity(lvl, bestFixedConfig, seedPairs));
  }

  return {
    cancelled: false,
    durationMinutes,
    seeds: [...seeds],
    densities,
  };
}
