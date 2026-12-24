import './style.css';
import {
  AMBULANCE_TEST_DURATION_MINUTES,
  BENCHMARK_COMPARISON_MINUTES,
  BENCHMARK_DURATION_MINUTES,
  BENCHMARK_RANDOM_SCENARIO_SEEDS,
  BENCHMARK_SCENARIO_SEEDS,
  CITY_SEED,
  COLORS,
  FIXED_SIM_STEP_SECONDS,
  LANE_WIDTH,
  LANE_WIDTH_METERS,
  METRICS_WARMUP_SECONDS,
  SIGNAL_GREEN_DURATION,
  TRAFFIC_DENSITY_LEVELS,
  TRAFFIC_DENSITY_VPM,
  TRAFFIC_SCENARIOS,
  WARM_START_SECONDS,
} from './settings.js';
import { ROAD_NETWORK } from './networkData.js';
import { renderRoadNetwork, getCameraTransform } from './networkRenderer.js';
import { CITY_LAYOUT } from './buildingData.js';
import { renderCityBlocks } from './buildingRenderer.js';
import { preloadVehicleSprites } from './vehicleSprites.js';
import { TrafficSimulation } from './vehicleSimulation.js';
import { createDemandSchedule } from './demandSchedule.js';
import { createController } from './signals.js';
import { findVehicleAtScreenPoint, renderVehicles } from './vehicleRenderer.js';
import { createSimulationLoop } from './simulationLoop.js';
import { OverlapDetector } from './overlapDetector.js';
import { mountThemeEditor } from './themeEditor.js';

const SIM_SEED = CITY_SEED + 500;
const METRICS_UI_INTERVAL_MS = 500;
const LEFT_CONTROLLER_NAME = 'fixed';
const RIGHT_CONTROLLER_NAME = 'smart';
const SAVED_RESULTS_STORAGE_KEY = 'urbanflow_saved_results_v1';
const DEMO_STEP_SECONDS = 40;

function applyPageColors(colors) {
  const root = document.documentElement;
  root.style.setProperty('--page-bg', colors.pageBackground);
  root.style.setProperty('--panel-bg', colors.panelBackground);
  root.style.setProperty('--canvas-bg', colors.canvasBackground);
  root.style.setProperty('--canvas-border', colors.canvasBorder);
  root.style.setProperty('--text-primary', colors.textPrimary);
  root.style.setProperty('--text-secondary', colors.textSecondary);
  root.style.setProperty('--diff-better', colors.signalLampGreenInactive);
  root.style.setProperty('--diff-worse', colors.vehicleTaillight);
  root.style.setProperty('--diff-neutral', colors.textSecondary);
}

function getDefaultDensityIndex() {
  const idx = TRAFFIC_DENSITY_LEVELS.findIndex((lvl) => lvl.vpmPerEntry === TRAFFIC_DENSITY_VPM);
  return idx >= 0 ? idx : 1;
}

function formatSeconds(val) {
  return val === null || val === undefined ? '—' : `${val.toFixed(1)}s`;
}

function formatNumber(val, digits = 1) {
  return val === null || val === undefined ? '—' : val.toFixed(digits);
}

function formatComparison(leftVal, rightVal, unit = '', digits = 1) {
  if (
    leftVal === null ||
    leftVal === undefined ||
    rightVal === null ||
    rightVal === undefined
  ) {
    return { text: '—', stateClass: 'is-neutral' };
  }

  const diff = rightVal - leftVal;
  const pct = leftVal !== 0 ? (diff / leftVal) * 100 : 0;
  const sign = diff > 1e-6 ? '+' : '';
  const pctSign = pct > 1e-6 ? '+' : '';
  const text = `${sign}${diff.toFixed(digits)}${unit} (${pctSign}${pct.toFixed(1)}%)`;

  if (Math.abs(diff) <= 1e-6) {
    return { text: `${(0).toFixed(digits)}${unit} (0.0%)`, stateClass: 'is-neutral' };
  }
  return {
    text,
    stateClass: diff < 0 ? 'is-better' : 'is-worse',
  };
}

function buildMetricsPanelHtml(prefix, title) {
  return `
    <section class="metrics-panel">
      <div class="metrics-header">
        <h3 class="panel-heading">${title}</h3>
        <span id="${prefix}-amb-list" class="panel-caption">Ambulance trips: none completed yet.</span>
      </div>
      <div class="metrics-grid">
        <div class="metric-card">
          <span class="metric-label">In network</span>
          <strong id="${prefix}-active" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Completed</span>
          <strong id="${prefix}-completed" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Stopped / slow</span>
          <strong id="${prefix}-stopped" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Avg journey</span>
          <strong id="${prefix}-j-avg" class="metric-value">—</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Median journey</span>
          <strong id="${prefix}-j-med" class="metric-value">—</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">90th pct</span>
          <strong id="${prefix}-j-p90" class="metric-value">—</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Current queue</span>
          <strong id="${prefix}-q-curr" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Avg queue</span>
          <strong id="${prefix}-q-avg" class="metric-value">—</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Peak queue</span>
          <strong id="${prefix}-q-peak" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Longest lane</span>
          <strong id="${prefix}-q-long" class="metric-value">0</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Last amb</span>
          <strong id="${prefix}-amb-last" class="metric-value">—</strong>
        </div>
        <div class="metric-card">
          <span class="metric-label">Avg amb</span>
          <strong id="${prefix}-amb-avg" class="metric-value">—</strong>
        </div>
      </div>
      <div id="${prefix}-stop-reasons" class="stop-reasons-panel is-hidden">
        <div class="metrics-header">
          <span class="panel-heading">Stop Reasons</span>
          <span id="${prefix}-sr-total" class="panel-caption">0 stopped</span>
        </div>
        <div class="stop-reasons-grid">
          <div class="metric-card">
            <span class="metric-label">RED</span>
            <strong id="${prefix}-sr-red" class="metric-value">0</strong>
          </div>
          <div class="metric-card">
            <span class="metric-label">LEADER</span>
            <strong id="${prefix}-sr-leader" class="metric-value">0</strong>
          </div>
          <div class="metric-card">
            <span class="metric-label">BOX</span>
            <strong id="${prefix}-sr-box" class="metric-value">0</strong>
          </div>
          <div class="metric-card">
            <span class="metric-label">YIELD</span>
            <strong id="${prefix}-sr-yield" class="metric-value">0</strong>
          </div>
          <div class="metric-card">
            <span class="metric-label">OTHER</span>
            <strong id="${prefix}-sr-other" class="metric-value">0</strong>
          </div>
        </div>
      </div>
    </section>
  `;
}

function bindPanelElements(prefix) {
  return {
    panel: document.querySelector(`#${prefix}-panel`),
    expandBtn: document.querySelector(`#${prefix}-expand-btn`),
    clock: document.querySelector(`#${prefix}-clock`),
    stage: document.querySelector(`#${prefix}-stage`),
    frame: document.querySelector(`#${prefix}-frame`),
    canvas: document.querySelector(`#${prefix}-canvas`),
    ctx: document.querySelector(`#${prefix}-canvas`).getContext('2d'),
    active: document.querySelector(`#${prefix}-active`),
    completed: document.querySelector(`#${prefix}-completed`),
    stopped: document.querySelector(`#${prefix}-stopped`),
    jAvg: document.querySelector(`#${prefix}-j-avg`),
    jMed: document.querySelector(`#${prefix}-j-med`),
    jP90: document.querySelector(`#${prefix}-j-p90`),
    qCurr: document.querySelector(`#${prefix}-q-curr`),
    qAvg: document.querySelector(`#${prefix}-q-avg`),
    qPeak: document.querySelector(`#${prefix}-q-peak`),
    qLong: document.querySelector(`#${prefix}-q-long`),
    ambLast: document.querySelector(`#${prefix}-amb-last`),
    ambAvg: document.querySelector(`#${prefix}-amb-avg`),
    ambList: document.querySelector(`#${prefix}-amb-list`),
    stopReasonsPanel: document.querySelector(`#${prefix}-stop-reasons`),
    srTotal: document.querySelector(`#${prefix}-sr-total`),
    srRed: document.querySelector(`#${prefix}-sr-red`),
    srLeader: document.querySelector(`#${prefix}-sr-leader`),
    srBox: document.querySelector(`#${prefix}-sr-box`),
    srYield: document.querySelector(`#${prefix}-sr-yield`),
    srOther: document.querySelector(`#${prefix}-sr-other`),
  };
}

function setupApp() {
  const liveColors = { ...COLORS };
  applyPageColors(liveColors);

  let densityIndex = getDefaultDensityIndex();
  let currentDensity = TRAFFIC_DENSITY_LEVELS[densityIndex];
  let currentScenarioId = TRAFFIC_SCENARIOS[0].id;
  let currentSeed = SIM_SEED;
  let newTrafficOnReset = true;
  let showStopReasons = false;
  let showDecisions = false;
  let highlightVehicles = false;
  let overlapCheckEnabled = false;
  let expandedPanel = null;
  let greenWaveEnabled = false;
  let warmStartEnabled = false;
  let presentationMode = false;
  let activeWorker = null;
  let activeJobId = 0;
  let lastJobState = null;
  let lastComparisonResult = null;
  let lastAmbulanceTestResult = null;
  let persistedSavedResults = null;
  let sharedDemandSchedule = null;
  let hoveredVehicleId = null;
  let selectedVehicleId = null;
  const demoState = {
    active: false,
    stepIndex: 0,
    stepElapsed: 0,
    stepDuration: DEMO_STEP_SECONDS,
    seed: SIM_SEED,
  };

  try {
    const rawSaved = localStorage.getItem(SAVED_RESULTS_STORAGE_KEY);
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved);
      if (parsed && (Array.isArray(parsed.scenarios) || Array.isArray(parsed.densities) || parsed.ambulanceTest)) {
        persistedSavedResults = parsed;
      }
    }
  } catch {
    persistedSavedResults = null;
  }

  const camera = {
    zoom: 1,
    panX: 0,
    panY: 0,
  };

  const overlapDetector = new OverlapDetector(20);

  const createSimPair = (
    useWarmStart = warmStartEnabled,
    seed = currentSeed,
    scenarioId = currentScenarioId
  ) => {
    sharedDemandSchedule = createDemandSchedule(ROAD_NETWORK, {
      seed,
      scenarioId,
      densityVpm: currentDensity.vpmPerEntry,
      durationSeconds: 600,
      normalizationSeconds: 600,
      staggerInitialArrivals: false,
    });
    const commonOptions = {
      seed,
      scenarioId,
      laneWidthPx: LANE_WIDTH,
      laneWidthMeters: LANE_WIDTH_METERS,
      densityVpm: currentDensity.vpmPerEntry,
      demandDurationSeconds: 600,
      demandSchedule: sharedDemandSchedule,
      staggerInitialArrivals: false,
      metricsOptions: { warmupSeconds: METRICS_WARMUP_SECONDS },
    };
    const left = new TrafficSimulation(ROAD_NETWORK, {
      ...commonOptions,
      signalController: createController(LEFT_CONTROLLER_NAME, ROAD_NETWORK, {
        greenWave: greenWaveEnabled,
      }),
    });
    const right = new TrafficSimulation(ROAD_NETWORK, {
      ...commonOptions,
      signalController: createController(RIGHT_CONTROLLER_NAME, ROAD_NETWORK, {
        greenWave: greenWaveEnabled,
      }),
    });
    if (useWarmStart) {
      left.warmStart(WARM_START_SECONDS, FIXED_SIM_STEP_SECONDS);
      right.warmStart(WARM_START_SECONDS, FIXED_SIM_STEP_SECONDS);
    }
    return { left, right };
  };

  const createEmptyFallbackPair = () => {
    sharedDemandSchedule = createDemandSchedule(ROAD_NETWORK, {
      seed: currentSeed,
      scenarioId: currentScenarioId,
      densityVpm: currentDensity.vpmPerEntry,
      durationSeconds: 600,
      normalizationSeconds: 600,
      staggerInitialArrivals: false,
    });
    const fallbackOptions = {
      seed: currentSeed,
      scenarioId: currentScenarioId,
      laneWidthPx: LANE_WIDTH,
      laneWidthMeters: LANE_WIDTH_METERS,
      densityVpm: currentDensity.vpmPerEntry,
      demandDurationSeconds: 600,
      demandSchedule: sharedDemandSchedule,
      staggerInitialArrivals: false,
      signalController: null,
      metricsOptions: { warmupSeconds: METRICS_WARMUP_SECONDS },
    };
    return {
      left: new TrafficSimulation(ROAD_NETWORK, fallbackOptions),
      right: new TrafficSimulation(ROAD_NETWORK, fallbackOptions),
    };
  };

  let { left: simLeft, right: simRight } = createSimPair(warmStartEnabled);

  const app = document.querySelector('#app');
  app.innerHTML = `
    <div class="primary-viewport">
      <header class="header">
        <div class="header-info">
          <h1 class="title">UrbanFlow</h1>
        </div>
        <div class="sim-controls">
          <button id="present-btn" class="toggle-btn" type="button">Present</button>
          <button id="run-demo-btn" class="toggle-btn" type="button">Run demo</button>
          <button id="top-load-results-btn" class="toggle-btn" type="button">Load saved results</button>
          <button id="pause-btn" class="toggle-btn" type="button">Pause</button>
          <div class="speed-group" role="group" aria-label="Simulation speed">
            <button class="toggle-btn speed-btn is-active" data-speed="1" type="button">1x</button>
            <button class="toggle-btn speed-btn" data-speed="2" type="button">2x</button>
            <button class="toggle-btn speed-btn" data-speed="4" type="button">4x</button>
          </div>
          <button id="reset-btn" class="toggle-btn" type="button">Reset</button>
          <button id="replay-btn" class="toggle-btn non-present-control" type="button">Replay</button>
          <button id="new-traffic-btn" class="toggle-btn is-active non-present-control" type="button">New traffic on Reset: ON</button>
          <select id="scenario-select" class="bench-select non-present-control" aria-label="Traffic scenario">
            ${TRAFFIC_SCENARIOS.map(
              (s) =>
                `<option value="${s.id}" ${s.id === currentScenarioId ? 'selected' : ''}>Scenario: ${s.label}</option>`
            ).join('')}
          </select>
          <label class="seed-control non-present-control">
            <span>Seed</span>
            <input id="seed-input" class="seed-input" type="number" min="1" step="1" value="${currentSeed}"/>
          </label>
          <button id="warm-start-btn" class="toggle-btn non-present-control" type="button">Warm start: OFF</button>
          <button id="ambulance-btn" class="toggle-btn" type="button">Send ambulance</button>
          <button id="green-wave-btn" class="toggle-btn non-present-control" type="button">Green wave: OFF</button>
          <button id="fit-btn" class="toggle-btn" type="button">Fit</button>
          <button id="highlight-btn" class="toggle-btn non-present-control" type="button">Vehicle highlight</button>
          <button id="overlap-toggle-btn" class="toggle-btn non-present-control" type="button">Overlap check: OFF</button>
          <button id="stop-reasons-btn" class="toggle-btn non-present-control" type="button">Show stop reasons</button>
          <button id="decisions-btn" class="toggle-btn non-present-control" type="button">Show decisions</button>
          <label class="density-control non-present-control">
            <span id="density-label" class="density-label">${currentDensity.label} (${currentDensity.vpmPerEntry}/m)</span>
            <input id="density-slider" type="range" min="0" max="${TRAFFIC_DENSITY_LEVELS.length - 1}" step="1" value="${densityIndex}"/>
          </label>
        </div>
      </header>
      <div id="workspace-split" class="workspace-split no-side-panel">
        <div class="workspace-main">
          <div id="demo-caption-bar" class="demo-caption-bar is-hidden" aria-live="polite">
            <div class="demo-caption-main">
              <span id="demo-step-pill" class="demo-step-pill">Step 1 / 4</span>
              <span id="demo-caption-text" class="demo-caption-text">Fixed signals vs UrbanFlow, identical traffic</span>
            </div>
            <div class="demo-caption-meta">
              <span id="demo-timer-label">0s / 40s</span>
              <span>Space: Pause &middot; &larr;/&rarr;: Step &middot; P: Present</span>
            </div>
          </div>
          <div class="dual-canvases">
            <section id="left-panel" class="road-panel">
              <div class="panel-bar">
                <h2 class="panel-heading">Fixed signals</h2>
                <div class="panel-bar-right">
                  <span id="left-clock" class="panel-caption">t = 0.0s</span>
                  <button id="left-expand-btn" class="panel-action-btn" type="button">Expand</button>
                </div>
              </div>
              <div id="left-stage" class="canvas-stage">
                <div id="left-frame" class="canvas-frame">
                  <canvas id="left-canvas" class="road-canvas"></canvas>
                </div>
              </div>
            </section>
            <section id="right-panel" class="road-panel">
              <div class="panel-bar">
                <h2 class="panel-heading">Smart signals</h2>
                <div class="panel-bar-right">
                  <span id="right-clock" class="panel-caption">t = 0.0s</span>
                  <button id="right-expand-btn" class="panel-action-btn" type="button">Expand</button>
                </div>
              </div>
              <div id="right-stage" class="canvas-stage">
                <div id="right-frame" class="canvas-frame">
                  <canvas id="right-canvas" class="road-canvas"></canvas>
                </div>
              </div>
            </section>
          </div>
          <section class="scenario-strip" aria-label="Current traffic scenario and arrival distribution">
            <div class="scenario-meta">
              <span id="scenario-title" class="scenario-title">Balanced</span>
              <span id="scenario-seed-label" class="scenario-seed-pill">Seed: ${currentSeed}</span>
              <span id="scenario-desc"></span>
            </div>
            <div id="scenario-bars" class="scenario-bars" aria-label="Arrival share per entry point"></div>
          </section>
          <section class="comparison-row" aria-label="Comparison between Smart and Fixed signals">
            <span class="comparison-title">Comparison (Smart vs Fixed)</span>
            <div class="comparison-items">
              <div class="comparison-item">
                <span class="comparison-label">Avg journey:</span>
                <span id="cmp-journey" class="comparison-diff is-neutral">—</span>
              </div>
              <div class="comparison-item">
                <span class="comparison-label">Avg queue:</span>
                <span id="cmp-queue" class="comparison-diff is-neutral">—</span>
              </div>
              <div class="comparison-item">
                <span class="comparison-label">Ambulance time:</span>
                <span id="cmp-ambulance" class="comparison-diff is-neutral">—</span>
              </div>
              <div class="comparison-item">
                <span class="comparison-label">Overlaps:</span>
                <span id="cmp-overlaps" class="comparison-diff is-better">0 (total 0)</span>
              </div>
            </div>
          </section>
          <section id="present-banner" class="present-banner is-hidden" aria-label="Large live comparison banner">
            <div class="present-stat-card">
              <div class="present-stat-top">
                <span class="present-stat-title">Avg Journey Time</span>
                <span id="pres-j-pct" class="present-stat-pct">—</span>
              </div>
              <div class="present-stat-values">
                <span class="present-stat-side"><span class="present-stat-tag">Fixed</span> <span id="pres-j-fixed">—</span></span>
                <span class="present-stat-side"><span class="present-stat-tag">Smart</span> <span id="pres-j-smart">—</span></span>
              </div>
            </div>
            <div class="present-stat-card">
              <div class="present-stat-top">
                <span class="present-stat-title">Avg Queue Size</span>
                <span id="pres-q-pct" class="present-stat-pct">—</span>
              </div>
              <div class="present-stat-values">
                <span class="present-stat-side"><span class="present-stat-tag">Fixed</span> <span id="pres-q-fixed">—</span></span>
                <span class="present-stat-side"><span class="present-stat-tag">Smart</span> <span id="pres-q-smart">—</span></span>
              </div>
            </div>
            <div class="present-stat-card">
              <div class="present-stat-top">
                <span class="present-stat-title">Ambulance Time</span>
                <span id="pres-a-pct" class="present-stat-pct">—</span>
              </div>
              <div class="present-stat-values">
                <span class="present-stat-side"><span class="present-stat-tag">Fixed</span> <span id="pres-a-fixed">—</span></span>
                <span class="present-stat-side"><span class="present-stat-tag">Smart</span> <span id="pres-a-smart">—</span></span>
              </div>
            </div>
          </section>
        </div>
        <aside id="decisions-panel" class="decisions-panel is-hidden">
          <div class="metrics-header">
            <h3 class="panel-heading">Smart Signal Decisions</h3>
            <span id="decisions-count" class="panel-caption">Latest</span>
          </div>
          <ul id="decisions-list" class="decisions-list"></ul>
        </aside>
      </div>
    </div>
    <details id="details-drawer" class="details-drawer">
      <summary class="details-drawer-summary">Metrics, Stop Reasons &amp; Benchmarks</summary>
      <div class="details-drawer-body">
        <div class="dual-metrics">
          ${buildMetricsPanelHtml('left', 'Fixed signals metrics')}
          ${buildMetricsPanelHtml('right', 'Smart signals metrics')}
        </div>
        <section class="tools-panel">
          <div class="benchmark-controls">
            <button id="verify-fairness-btn" class="toggle-btn" type="button">Verify fairness</button>
            <span id="fairness-result" class="fairness-badge"></span>
            <select id="bench-controller-select" class="bench-select" aria-label="Benchmark controller">
              <option value="fixed">Benchmark: Fixed signals</option>
              <option value="smart">Benchmark: Smart signals</option>
            </select>
            <button id="run-bench-btn" class="toggle-btn" type="button">Run benchmark</button>
            <button id="best-timing-btn" class="toggle-btn" type="button">Find best fixed timing</button>
            <button id="comp-bench-btn" class="toggle-btn" type="button">Comparison benchmark (All scenarios)</button>
            <button id="ambulance-test-btn" class="toggle-btn" type="button">Ambulance test (10 runs)</button>
            <button id="overlap-bench-btn" class="toggle-btn" type="button">Overlap check (10 min)</button>
            <button id="save-results-btn" class="toggle-btn" type="button" disabled>Save results</button>
            <button id="load-results-btn" class="toggle-btn" type="button">Load saved results</button>
            <input id="load-results-input" type="file" accept=".json,application/json" hidden/>
          </div>
          <div id="bench-progress" class="bench-progress is-hidden">
            <div class="bench-progress-top">
              <span id="bench-progress-step" class="bench-progress-step">Running...</span>
              <div class="bench-progress-meta">
                <span id="bench-progress-pct">0%</span>
                <span id="bench-progress-eta">Estimating...</span>
                <button id="bench-cancel-btn" class="panel-action-btn" type="button">Cancel</button>
              </div>
            </div>
            <div class="bench-progress-track">
              <div id="bench-progress-fill" class="bench-progress-fill"></div>
            </div>
          </div>
          <div class="overlap-status">
            <span id="overlap-summary" class="overlap-count">Overlap detector: OFF (toggle "Overlap check" in top bar or run dedicated check)</span>
            <ul id="overlap-log-list" class="overlap-log-list is-hidden"></ul>
          </div>
          <div id="benchmark-output" class="benchmark-output"></div>
        </section>
        <details class="theme-drawer">
          <summary class="theme-drawer-summary">Theme Editor</summary>
          <div id="theme-editor" class="theme-editor"></div>
        </details>
      </div>
    </details>
    <div id="results-backdrop" class="results-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="results-card-title">
      <div class="results-card">
        <div class="results-card-header">
          <h2 id="results-card-title" class="results-card-title">Results Summary</h2>
          <div class="results-card-actions">
            <button id="results-replay-demo-btn" class="toggle-btn is-hidden" type="button">Replay demo</button>
            <button id="results-choose-file-btn" class="toggle-btn" type="button">Choose JSON file...</button>
            <button id="results-close-btn" class="toggle-btn" type="button">Close (Esc)</button>
          </div>
        </div>
        <div id="results-live-grid" class="results-live-grid is-hidden"></div>
        <div id="results-saved-table" class="benchmark-output"></div>
      </div>
    </div>
  `;

  const presentBtn = document.querySelector('#present-btn');
  const runDemoBtn = document.querySelector('#run-demo-btn');
  const topLoadResultsBtn = document.querySelector('#top-load-results-btn');
  const pauseBtn = document.querySelector('#pause-btn');
  const speedButtons = [...document.querySelectorAll('.speed-btn')];
  const resetBtn = document.querySelector('#reset-btn');
  const replayBtn = document.querySelector('#replay-btn');
  const newTrafficBtn = document.querySelector('#new-traffic-btn');
  const scenarioSelect = document.querySelector('#scenario-select');
  const seedInput = document.querySelector('#seed-input');
  const scenarioTitleEl = document.querySelector('#scenario-title');
  const scenarioSeedEl = document.querySelector('#scenario-seed-label');
  const scenarioDescEl = document.querySelector('#scenario-desc');
  const scenarioBarsEl = document.querySelector('#scenario-bars');
  const warmStartBtn = document.querySelector('#warm-start-btn');
  const ambulanceBtn = document.querySelector('#ambulance-btn');
  const greenWaveBtn = document.querySelector('#green-wave-btn');
  const fitBtn = document.querySelector('#fit-btn');
  const highlightBtn = document.querySelector('#highlight-btn');
  const overlapToggleBtn = document.querySelector('#overlap-toggle-btn');
  const stopReasonsBtn = document.querySelector('#stop-reasons-btn');
  const decisionsBtn = document.querySelector('#decisions-btn');
  const workspaceSplit = document.querySelector('#workspace-split');
  const decisionsPanel = document.querySelector('#decisions-panel');
  const decisionsCount = document.querySelector('#decisions-count');
  const decisionsList = document.querySelector('#decisions-list');
  const densitySlider = document.querySelector('#density-slider');
  const densityLabel = document.querySelector('#density-label');
  const detailsDrawer = document.querySelector('#details-drawer');
  const verifyFairnessBtn = document.querySelector('#verify-fairness-btn');
  const fairnessResult = document.querySelector('#fairness-result');
  const benchControllerSelect = document.querySelector('#bench-controller-select');
  const runBenchBtn = document.querySelector('#run-bench-btn');
  const bestTimingBtn = document.querySelector('#best-timing-btn');
  const compBenchBtn = document.querySelector('#comp-bench-btn');
  const ambulanceTestBtn = document.querySelector('#ambulance-test-btn');
  const overlapBenchBtn = document.querySelector('#overlap-bench-btn');
  const saveResultsBtn = document.querySelector('#save-results-btn');
  const loadResultsBtn = document.querySelector('#load-results-btn');
  const loadResultsInput = document.querySelector('#load-results-input');
  const benchProgress = document.querySelector('#bench-progress');
  const benchProgressStep = document.querySelector('#bench-progress-step');
  const benchProgressPct = document.querySelector('#bench-progress-pct');
  const benchProgressEta = document.querySelector('#bench-progress-eta');
  const benchProgressFill = document.querySelector('#bench-progress-fill');
  const benchCancelBtn = document.querySelector('#bench-cancel-btn');
  const benchmarkOutput = document.querySelector('#benchmark-output');
  const demoCaptionBar = document.querySelector('#demo-caption-bar');
  const demoStepPill = document.querySelector('#demo-step-pill');
  const demoCaptionText = document.querySelector('#demo-caption-text');
  const demoTimerLabel = document.querySelector('#demo-timer-label');
  const presentBanner = document.querySelector('#present-banner');
  const presEls = {
    jFixed: document.querySelector('#pres-j-fixed'),
    jSmart: document.querySelector('#pres-j-smart'),
    jPct: document.querySelector('#pres-j-pct'),
    qFixed: document.querySelector('#pres-q-fixed'),
    qSmart: document.querySelector('#pres-q-smart'),
    qPct: document.querySelector('#pres-q-pct'),
    aFixed: document.querySelector('#pres-a-fixed'),
    aSmart: document.querySelector('#pres-a-smart'),
    aPct: document.querySelector('#pres-a-pct'),
  };
  const resultsBackdrop = document.querySelector('#results-backdrop');
  const resultsCardTitle = document.querySelector('#results-card-title');
  const resultsReplayDemoBtn = document.querySelector('#results-replay-demo-btn');
  const resultsChooseFileBtn = document.querySelector('#results-choose-file-btn');
  const resultsCloseBtn = document.querySelector('#results-close-btn');
  const resultsLiveGrid = document.querySelector('#results-live-grid');
  const resultsSavedTable = document.querySelector('#results-saved-table');
  const themeEditor = document.querySelector('#theme-editor');

  const cmpEls = {
    journey: document.querySelector('#cmp-journey'),
    queue: document.querySelector('#cmp-queue'),
    ambulance: document.querySelector('#cmp-ambulance'),
    overlaps: document.querySelector('#cmp-overlaps'),
  };
  const overlapSummaryEl = document.querySelector('#overlap-summary');
  const overlapLogListEl = document.querySelector('#overlap-log-list');

  const leftEls = bindPanelElements('left');
  const rightEls = bindPanelElements('right');

  function updateSingleMetricsPanel(sim, els) {
    const m = sim.getMetricsSummary();
    const warmupLabel = m.inWarmup
      ? `warming up (${Math.ceil(m.warmupSeconds - m.elapsedSeconds)}s)`
      : `${m.measuredTripsCount} measured`;
    els.clock.textContent = `t = ${m.elapsedSeconds.toFixed(1)}s · ${warmupLabel}`;
    els.active.textContent = String(m.activeCount);
    els.completed.textContent = String(m.totalCompleted);
    els.stopped.textContent = String(m.currentStopped);
    els.jAvg.textContent = formatSeconds(m.avgJourneyTime);
    els.jMed.textContent = formatSeconds(m.medianJourneyTime);
    els.jP90.textContent = formatSeconds(m.p90JourneyTime);
    els.qCurr.textContent = String(m.currentQueue);
    els.qAvg.textContent = formatNumber(m.avgQueue, 1);
    els.qPeak.textContent = String(m.peakQueue);
    els.qLong.textContent = String(m.longestApproachQueue);
    els.ambLast.textContent = formatSeconds(m.lastAmbulanceTime);
    els.ambAvg.textContent = formatSeconds(m.avgAmbulanceTime);

    if (m.ambulanceCount === 0) {
      els.ambList.textContent = 'Ambulance trips: none completed yet.';
    } else {
      const recent = m.ambulanceTrips
        .slice(-4)
        .map((t) => `${t.travelTime.toFixed(1)}s`)
        .join(', ');
      els.ambList.textContent = `Ambulance (${m.ambulanceCount}): ${recent}`;
    }

    if (showStopReasons) {
      const counts = sim.getStopReasonCounts();
      els.srTotal.textContent = `${counts.total} stopped`;
      els.srRed.textContent = String(counts.RED);
      els.srLeader.textContent = String(counts.LEADER);
      els.srBox.textContent = String(counts.BOX);
      els.srYield.textContent = String(counts.YIELD);
      els.srOther.textContent = String(counts.OTHER);
    }

    return m;
  }

  function applyComparisonField(el, result) {
    el.textContent = result.text;
    el.classList.remove('is-better', 'is-worse', 'is-neutral');
    el.classList.add(result.stateClass);
  }

  function formatImprovementOnly(leftVal, rightVal) {
    if (leftVal === null || leftVal === undefined || rightVal === null || rightVal === undefined || leftVal === 0) {
      return { text: '—', cls: '' };
    }
    const pct = ((rightVal - leftVal) / leftVal) * 100;
    const sign = pct > 1e-6 ? '+' : '';
    const text = `${sign}${pct.toFixed(1)}%`;
    if (Math.abs(pct) <= 0.05) return { text: '0.0%', cls: '' };
    return { text, cls: pct < 0 ? 'is-better' : 'is-worse' };
  }

  function updatePresentationBanner(leftSummary, rightSummary) {
    presEls.jFixed.textContent = formatSeconds(leftSummary.avgJourneyTime);
    presEls.jSmart.textContent = formatSeconds(rightSummary.avgJourneyTime);
    const jImp = formatImprovementOnly(leftSummary.avgJourneyTime, rightSummary.avgJourneyTime);
    presEls.jPct.textContent = jImp.text;
    presEls.jPct.className = `present-stat-pct ${jImp.cls}`.trim();

    presEls.qFixed.textContent = formatNumber(leftSummary.avgQueue, 1);
    presEls.qSmart.textContent = formatNumber(rightSummary.avgQueue, 1);
    const qImp = formatImprovementOnly(leftSummary.avgQueue, rightSummary.avgQueue);
    presEls.qPct.textContent = qImp.text;
    presEls.qPct.className = `present-stat-pct ${qImp.cls}`.trim();

    presEls.aFixed.textContent = formatSeconds(leftSummary.avgAmbulanceTime);
    presEls.aSmart.textContent = formatSeconds(rightSummary.avgAmbulanceTime);
    const aImp = formatImprovementOnly(leftSummary.avgAmbulanceTime, rightSummary.avgAmbulanceTime);
    presEls.aPct.textContent = aImp.text;
    presEls.aPct.className = `present-stat-pct ${aImp.cls}`.trim();
  }

  function updateAllMetrics() {
    const leftSummary = updateSingleMetricsPanel(simLeft, leftEls);
    const rightSummary = updateSingleMetricsPanel(simRight, rightEls);

    applyComparisonField(
      cmpEls.journey,
      formatComparison(leftSummary.avgJourneyTime, rightSummary.avgJourneyTime, 's', 1)
    );
    applyComparisonField(
      cmpEls.queue,
      formatComparison(leftSummary.avgQueue, rightSummary.avgQueue, '', 1)
    );
    applyComparisonField(
      cmpEls.ambulance,
      formatComparison(leftSummary.avgAmbulanceTime, rightSummary.avgAmbulanceTime, 's', 1)
    );
    updatePresentationBanner(leftSummary, rightSummary);

    if (showDecisions && simRight.signalController?.getDecisionLog) {
      const entries = simRight.signalController.getDecisionLog(25);
      decisionsCount.textContent = `${entries.length} logged`;
      decisionsList.innerHTML = entries
        .map(
          (entry) =>
            `<li class="decision-item"><span class="decision-time">${entry.timeSeconds.toFixed(1)}s</span>${entry.message}</li>`
        )
        .join('');
    }

    if (!overlapCheckEnabled) {
      cmpEls.overlaps.textContent = 'OFF';
      cmpEls.overlaps.classList.remove('is-better', 'is-worse', 'is-neutral');
      cmpEls.overlaps.classList.add('is-neutral');
      overlapSummaryEl.textContent =
        'Overlap detector: OFF (toggle "Overlap check" in top bar or run dedicated check)';
      overlapSummaryEl.classList.remove('has-overlaps');
      overlapLogListEl.classList.add('is-hidden');
      overlapLogListEl.innerHTML = '';
      return;
    }

    const totalOv = overlapDetector.totalOverlapSteps;
    const currOv = overlapDetector.currentOverlapCount;
    const fixedOv = overlapDetector.perSimTotal.Fixed || 0;
    const smartOv = overlapDetector.perSimTotal.Smart || 0;

    cmpEls.overlaps.textContent = `${currOv} (total ${totalOv})`;
    cmpEls.overlaps.classList.remove('is-better', 'is-worse', 'is-neutral');
    cmpEls.overlaps.classList.add(totalOv === 0 ? 'is-better' : 'is-worse');

    overlapSummaryEl.textContent = `Overlap detector: ${currOv} current · ${totalOv} total intersections (Fixed ${fixedOv}, Smart ${smartOv})`;
    overlapSummaryEl.classList.toggle('has-overlaps', totalOv > 0);

    if (overlapDetector.cases.length > 0) {
      overlapLogListEl.classList.remove('is-hidden');
      overlapLogListEl.innerHTML = overlapDetector.cases
        .map(
          (c, idx) =>
            `<li class="overlap-log-item">#${idx + 1} · ${c.timeSeconds.toFixed(2)}s · ${c.simLabel} · ${c.typeA} &amp; ${c.typeB} · ${c.location} · ${c.reason}</li>`
        )
        .join('');
    } else {
      overlapLogListEl.classList.add('is-hidden');
      overlapLogListEl.innerHTML = '';
    }
  }

  function drawSingleCanvas(sim, els, renderOpts = {}) {
    const stageRect = els.stage.getBoundingClientRect();
    const aspect = ROAD_NETWORK.bounds.width / ROAD_NETWORK.bounds.height;

    let width = Math.floor(stageRect.width);
    let height = Math.floor(width / aspect);
    if (height > stageRect.height) {
      height = Math.floor(stageRect.height);
      width = Math.floor(height * aspect);
    }

    width = Math.max(1, width);
    height = Math.max(1, height);

    els.frame.style.width = `${width}px`;
    els.frame.style.height = `${height}px`;
    els.viewWidth = width;
    els.viewHeight = height;

    const baseDpr = window.devicePixelRatio || 1;
    const dpr = renderOpts.reduceDetail ? 1 : baseDpr;
    const pixelW = Math.max(1, Math.floor(width * dpr));
    const pixelH = Math.max(1, Math.floor(height * dpr));
    if (els.canvas.width !== pixelW) els.canvas.width = pixelW;
    if (els.canvas.height !== pixelH) els.canvas.height = pixelH;

    els.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    els.ctx.clearRect(0, 0, width, height);
    renderRoadNetwork(
      els.ctx,
      ROAD_NETWORK,
      liveColors,
      width,
      height,
      (targetCtx) => {
        renderCityBlocks(targetCtx, CITY_LAYOUT, liveColors);
      },
      sim.signalStates,
      camera
    );
    renderVehicles(els.ctx, sim, ROAD_NETWORK, liveColors, width, height, {
      showStopReasons: showStopReasons && !presentationMode && !renderOpts.reduceDetail,
      highlightVehicles,
      camera,
      hoveredVehicleId,
      selectedVehicleId,
    });
  }

  function drawCanvases(renderOpts = {}) {
    drawSingleCanvas(simLeft, leftEls, renderOpts);
    drawSingleCanvas(simRight, rightEls, renderOpts);
  }

  const loop = createSimulationLoop({
    fixedStepSeconds: FIXED_SIM_STEP_SECONDS,
    onStep(dtSeconds) {
      simLeft.step(dtSeconds);
      simRight.step(dtSeconds);
      if (overlapCheckEnabled) {
        overlapDetector.beginStep();
        overlapDetector.inspectSimulation(simLeft, 'Fixed');
        overlapDetector.inspectSimulation(simRight, 'Smart');
      }
      if (demoState.active && demoState.stepIndex >= 1 && demoState.stepIndex <= 3) {
        demoState.stepElapsed += dtSeconds;
        updateDemoCaptionBanner();
        if (demoState.stepElapsed >= demoState.stepDuration) {
          advanceDemoStep(1);
        }
      }
    },
    onRender: drawCanvases,
  });

  // Update the metrics panels ~twice a second, not every animation frame
  setInterval(() => {
    if (!loop.isPaused()) {
      updateAllMetrics();
    }
  }, METRICS_UI_INTERVAL_MS);

  function clearCanvas(els) {
    els.ctx.setTransform(1, 0, 0, 1, 0, 0);
    els.ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  }

  function cancelActiveWorkerJob(reasonText = '') {
    activeJobId++;
    if (activeWorker) {
      activeWorker.terminate();
      activeWorker = null;
    }
    setToolButtonsDisabled(false);
    benchProgress.classList.add('is-hidden');
    if (reasonText) {
      benchmarkOutput.innerHTML = `<div class="bench-summary"><p class="bench-title">${reasonText}</p></div>`;
    }
  }

  function setToolButtonsDisabled(disabled) {
    verifyFairnessBtn.disabled = disabled;
    benchControllerSelect.disabled = disabled;
    runBenchBtn.disabled = disabled;
    bestTimingBtn.disabled = disabled;
    compBenchBtn.disabled = disabled;
    ambulanceTestBtn.disabled = disabled;
    overlapBenchBtn.disabled = disabled;
    loadResultsBtn.disabled = disabled;
    saveResultsBtn.disabled =
      disabled || (lastComparisonResult === null && lastAmbulanceTestResult === null);
  }

  function updateScenarioStrip() {
    if (!sharedDemandSchedule) return;
    const sc = sharedDemandSchedule.scenario;
    scenarioTitleEl.textContent = sc.label;
    scenarioSeedEl.textContent = `Seed: ${currentSeed}`;
    const burstNote = sharedDemandSchedule.scenarioBurst
      ? ` · Burst ${sharedDemandSchedule.scenarioBurst.entryId} (${sharedDemandSchedule.scenarioBurst.startSeconds}–${sharedDemandSchedule.scenarioBurst.startSeconds + sharedDemandSchedule.scenarioBurst.durationSeconds}s)`
      : '';
    scenarioDescEl.textContent = `${sc.description}${burstNote}`;

    const profile = sharedDemandSchedule.entryProfile || [];
    const maxShare = profile.reduce((m, p) => Math.max(m, p.arrivalShare), 0.001);
    scenarioBarsEl.innerHTML = profile
      .map((item) => {
        const pctHeight = Math.max(12, Math.round((item.arrivalShare / maxShare) * 100));
        const pctShareText = (item.arrivalShare * 100).toFixed(1);
        const burstClass = item.isBurst ? ' is-burst' : '';
        const burstMark = item.isBurst ? '*' : '';
        const title = `${item.nodeId} (${item.shortLabel}): ${pctShareText}% share · ${item.effectiveVpm.toFixed(1)}/min avg`;
        return `<div class="scenario-bar-col" title="${title}"><div class="scenario-bar-track"><div class="scenario-bar-fill${burstClass}" style="height:${pctHeight}%"></div></div><span class="scenario-bar-label">${item.shortLabel}${burstMark}</span></div>`;
      })
      .join('');
  }

  function resetBothSimulations({ preserveSeed = false, keepDemo = false } = {}) {
    if (!keepDemo && demoState.active) {
      stopDemo({ keepMode: true });
    }
    resultsBackdrop.classList.add('is-hidden');
    cancelActiveWorkerJob();
    loop.resetAccumulator();
    overlapDetector.reset();
    hoveredVehicleId = null;
    selectedVehicleId = null;

    if (newTrafficOnReset && !preserveSeed) {
      currentSeed = (currentSeed + 1) >>> 0 || 1;
      seedInput.value = String(currentSeed);
    }

    lastJobState = null;
    lastComparisonResult = null;
    lastAmbulanceTestResult = null;
    saveResultsBtn.disabled = true;
    benchmarkOutput.innerHTML = '';
    fairnessResult.textContent = '';
    fairnessResult.classList.remove('is-pass', 'is-fail');
    decisionsList.innerHTML = '';
    decisionsCount.textContent = '0 logged';

    for (const els of [leftEls, rightEls]) {
      els.srTotal.textContent = '0 stopped';
      els.srRed.textContent = '0';
      els.srLeader.textContent = '0';
      els.srBox.textContent = '0';
      els.srYield.textContent = '0';
      els.srOther.textContent = '0';
    }

    applyComparisonField(cmpEls.journey, { text: '—', stateClass: 'is-neutral' });
    applyComparisonField(cmpEls.queue, { text: '—', stateClass: 'is-neutral' });
    applyComparisonField(cmpEls.ambulance, { text: '—', stateClass: 'is-neutral' });
    applyComparisonField(
      cmpEls.overlaps,
      overlapCheckEnabled
        ? { text: '0 (total 0)', stateClass: 'is-better' }
        : { text: 'OFF', stateClass: 'is-neutral' }
    );

    clearCanvas(leftEls);
    clearCanvas(rightEls);

    try {
      const nextPair = createSimPair(warmStartEnabled, currentSeed, currentScenarioId);
      simLeft = nextPair.left;
      simRight = nextPair.right;
    } catch (error) {
      console.error('[UrbanFlow] Failed to reset both simulations:', error);
      const emptyPair = createEmptyFallbackPair();
      simLeft = emptyPair.left;
      simRight = emptyPair.right;
    }

    updateScenarioStrip();
    updateAllMetrics();
    drawCanvases();
  }

  pauseBtn.addEventListener('click', () => {
    const isPaused = loop.togglePause();
    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    updateAllMetrics();
  });

  for (const btn of speedButtons) {
    btn.addEventListener('click', () => {
      const speed = Number(btn.dataset.speed);
      loop.setSpeed(speed);
      for (const other of speedButtons) {
        other.classList.toggle('is-active', other === btn);
      }
    });
  }

  resetBtn.addEventListener('click', () => resetBothSimulations({ preserveSeed: false }));

  replayBtn.addEventListener('click', () => resetBothSimulations({ preserveSeed: true }));

  newTrafficBtn.addEventListener('click', () => {
    newTrafficOnReset = !newTrafficOnReset;
    newTrafficBtn.classList.toggle('is-active', newTrafficOnReset);
    newTrafficBtn.textContent = `New traffic on Reset: ${newTrafficOnReset ? 'ON' : 'OFF'}`;
  });

  scenarioSelect.addEventListener('change', () => {
    currentScenarioId = scenarioSelect.value;
    resetBothSimulations({ preserveSeed: true });
  });

  seedInput.addEventListener('change', () => {
    const parsed = Math.floor(Number(seedInput.value));
    if (Number.isFinite(parsed) && parsed >= 1) {
      currentSeed = parsed;
      seedInput.value = String(currentSeed);
      resetBothSimulations({ preserveSeed: true });
    } else {
      seedInput.value = String(currentSeed);
    }
  });

  warmStartBtn.addEventListener('click', () => {
    warmStartEnabled = !warmStartEnabled;
    warmStartBtn.classList.toggle('is-active', warmStartEnabled);
    warmStartBtn.textContent = `Warm start: ${warmStartEnabled ? 'ON' : 'OFF'}`;
    resetBothSimulations({ preserveSeed: true });
  });

  ambulanceBtn.addEventListener('click', () => {
    if (!sharedDemandSchedule) return;
    const minCursor = Math.min(simLeft.scheduleCursor, simRight.scheduleCursor);
    const ambEvent = sharedDemandSchedule.scheduleAmbulance(
      simLeft.elapsedSeconds,
      {},
      minCursor
    );
    if (ambEvent) {
      simLeft.consumeScheduledArrivalsNow();
      simRight.consumeScheduledArrivalsNow();
    }
    updateAllMetrics();
    drawCanvases();
  });

  greenWaveBtn.addEventListener('click', () => {
    greenWaveEnabled = !greenWaveEnabled;
    greenWaveBtn.classList.toggle('is-active', greenWaveEnabled);
    greenWaveBtn.textContent = `Green wave: ${greenWaveEnabled ? 'ON' : 'OFF'}`;
    resetBothSimulations({ preserveSeed: true });
  });

  function setExpandedPanel(target) {
    expandedPanel = expandedPanel === target ? null : target;
    const leftOpen = expandedPanel === 'left';
    const rightOpen = expandedPanel === 'right';
    leftEls.panel.classList.toggle('is-expanded', leftOpen);
    rightEls.panel.classList.toggle('is-expanded', rightOpen);
    leftEls.expandBtn.textContent = leftOpen ? 'Close (Esc)' : 'Expand';
    rightEls.expandBtn.textContent = rightOpen ? 'Close (Esc)' : 'Expand';
    drawCanvases();
  }

  function clampCameraPan() {
    const maxPanX = ROAD_NETWORK.bounds.width * 0.45;
    const maxPanY = ROAD_NETWORK.bounds.height * 0.45;
    camera.panX = Math.max(-maxPanX, Math.min(maxPanX, camera.panX));
    camera.panY = Math.max(-maxPanY, Math.min(maxPanY, camera.panY));
  }

  function attachViewportControls(els, getSim) {
    let dragging = false;
    let didDrag = false;
    let pointerId = null;
    let downX = 0;
    let downY = 0;
    let lastX = 0;
    let lastY = 0;

    function hitVehicleAtEvent(e) {
      const rect = els.frame.getBoundingClientRect();
      const vw = els.viewWidth || rect.width;
      const vh = els.viewHeight || rect.height;
      if (vw <= 0 || vh <= 0) return null;
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      return findVehicleAtScreenPoint(getSim(), ROAD_NETWORK, vw, vh, camera, mx, my);
    }

    els.frame.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = els.frame.getBoundingClientRect();
        const vw = els.viewWidth || rect.width;
        const vh = els.viewHeight || rect.height;
        if (vw <= 0 || vh <= 0) return;

        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const { baseScale, scale, offsetX, offsetY } = getCameraTransform(
          ROAD_NETWORK,
          vw,
          vh,
          camera
        );

        const worldX = (mx - offsetX) / scale;
        const worldY = (my - offsetY) / scale;
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
        const nextZoom = Math.max(1, Math.min(8, camera.zoom * factor));

        if (nextZoom <= 1.001) {
          camera.zoom = 1;
          camera.panX = 0;
          camera.panY = 0;
        } else {
          const newScale = baseScale * nextZoom;
          const nextCenterX = worldX + (vw * 0.5 - mx) / newScale;
          const nextCenterY = worldY + (vh * 0.5 - my) / newScale;
          camera.zoom = nextZoom;
          camera.panX = nextCenterX - ROAD_NETWORK.bounds.width * 0.5;
          camera.panY = nextCenterY - ROAD_NETWORK.bounds.height * 0.5;
          clampCameraPan();
        }
        drawCanvases();
      },
      { passive: false }
    );

    els.frame.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      didDrag = false;
      pointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      els.frame.classList.add('is-dragging');
      els.frame.setPointerCapture(pointerId);
    });

    els.frame.addEventListener('pointermove', (e) => {
      if (dragging && e.pointerId === pointerId) {
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) {
          didDrag = true;
        }
        const vw = els.viewWidth || els.frame.clientWidth || 1;
        const vh = els.viewHeight || els.frame.clientHeight || 1;
        const { scale } = getCameraTransform(ROAD_NETWORK, vw, vh, camera);
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (didDrag) {
          camera.panX -= dx / scale;
          camera.panY -= dy / scale;
          clampCameraPan();
          drawCanvases();
        }
        return;
      }

      const hit = hitVehicleAtEvent(e);
      const nextId = hit ? hit.id : null;
      els.frame.style.cursor = hit ? 'pointer' : '';
      if (nextId !== hoveredVehicleId) {
        hoveredVehicleId = nextId;
        drawCanvases();
      }
    });

    const stopDrag = (e) => {
      if (!dragging || e.pointerId !== pointerId) return;
      const wasClick = !didDrag && e.type === 'pointerup' && e.button === 0;
      dragging = false;
      pointerId = null;
      els.frame.classList.remove('is-dragging');

      if (wasClick) {
        const hit = hitVehicleAtEvent(e);
        const hitId = hit ? hit.id : null;
        selectedVehicleId = hitId && selectedVehicleId !== hitId ? hitId : null;
        drawCanvases();
      }
    };

    els.frame.addEventListener('pointerup', stopDrag);
    els.frame.addEventListener('pointercancel', stopDrag);
    els.frame.addEventListener('pointerleave', () => {
      els.frame.style.cursor = '';
      if (hoveredVehicleId !== null) {
        hoveredVehicleId = null;
        drawCanvases();
      }
    });
  }

  attachViewportControls(leftEls, () => simLeft);
  attachViewportControls(rightEls, () => simRight);

  leftEls.expandBtn.addEventListener('click', () => setExpandedPanel('left'));
  rightEls.expandBtn.addEventListener('click', () => setExpandedPanel('right'));
  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
    const isFormField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      if (!resultsBackdrop.classList.contains('is-hidden')) {
        resultsBackdrop.classList.add('is-hidden');
        return;
      }
      if (expandedPanel !== null) {
        setExpandedPanel(null);
        return;
      }
      if (presentationMode) {
        setPresentationMode(false);
      }
      return;
    }

    if (isFormField || e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      setPresentationMode(!presentationMode);
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      const isPaused = loop.togglePause();
      pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
      updateDemoCaptionBanner();
      updateAllMetrics();
      return;
    }

    if (demoState.active && e.key === 'ArrowRight') {
      e.preventDefault();
      advanceDemoStep(1);
      return;
    }

    if (demoState.active && e.key === 'ArrowLeft') {
      e.preventDefault();
      advanceDemoStep(-1);
    }
  });

  fitBtn.addEventListener('click', () => {
    camera.zoom = 1;
    camera.panX = 0;
    camera.panY = 0;
    drawCanvases();
  });

  highlightBtn.addEventListener('click', () => {
    highlightVehicles = !highlightVehicles;
    highlightBtn.classList.toggle('is-active', highlightVehicles);
    drawCanvases();
  });

  overlapToggleBtn.addEventListener('click', () => {
    overlapCheckEnabled = !overlapCheckEnabled;
    overlapToggleBtn.classList.toggle('is-active', overlapCheckEnabled);
    overlapToggleBtn.textContent = `Overlap check: ${overlapCheckEnabled ? 'ON' : 'OFF'}`;
    if (!overlapCheckEnabled) {
      overlapDetector.reset();
    }
    updateAllMetrics();
  });

  stopReasonsBtn.addEventListener('click', () => {
    showStopReasons = !showStopReasons;
    stopReasonsBtn.classList.toggle('is-active', showStopReasons);
    leftEls.stopReasonsPanel.classList.toggle('is-hidden', !showStopReasons);
    rightEls.stopReasonsPanel.classList.toggle('is-hidden', !showStopReasons);
    updateAllMetrics();
    drawCanvases();
  });

  decisionsBtn.addEventListener('click', () => {
    showDecisions = !showDecisions;
    decisionsBtn.classList.toggle('is-active', showDecisions);
    decisionsPanel.classList.toggle('is-hidden', !showDecisions);
    workspaceSplit.classList.toggle('no-side-panel', !showDecisions);
    updateAllMetrics();
    drawCanvases();
  });

  densitySlider.addEventListener('input', () => {
    densityIndex = Number(densitySlider.value);
    currentDensity = TRAFFIC_DENSITY_LEVELS[densityIndex] || TRAFFIC_DENSITY_LEVELS[1];
    densityLabel.textContent = `${currentDensity.label} (${currentDensity.vpmPerEntry}/m)`;
    if (sharedDemandSchedule) {
      sharedDemandSchedule.updateDensityFrom(simLeft.elapsedSeconds, currentDensity.vpmPerEntry);
    }
    simLeft.setDensity(currentDensity.vpmPerEntry);
    simRight.setDensity(currentDensity.vpmPerEntry);
    updateScenarioStrip();
  });

  function formatEta(etaSeconds) {
    if (etaSeconds === null || etaSeconds === undefined || !Number.isFinite(etaSeconds)) {
      return 'Estimating...';
    }
    const s = Math.max(0, Math.round(etaSeconds));
    if (s < 60) return `~${s}s left`;
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `~${mins}m ${rem}s left`;
  }

  function renderStoredResult(jobState) {
    if (!jobState) return;
    const { jobType, result, meta } = jobState;

    if (jobType === 'verify_fairness') {
      fairnessResult.classList.remove('is-pass', 'is-fail');
      if (result.pass) {
        fairnessResult.classList.add('is-pass');
        fairnessResult.textContent = `PASS (${result.durationMinutes} min, ${result.scheduleEventsChecked} demand events, ${result.positionCheckpoints} 1s checks, ${result.leftSummary.totalCompleted} trips, identical)`;
        benchmarkOutput.innerHTML = `
          <div class="bench-summary">
            <p class="bench-title">Fairness Check: PASS (${result.durationMinutes} min, ${meta?.densityLabel || ''}, seed ${result.seed})</p>
            <p class="bench-line">Schedule events: ${result.scheduleEventsChecked} · 1s vehicle position checks: ${result.positionCheckpoints} · Completed: ${result.leftSummary.totalCompleted} · Avg journey: ${formatSeconds(result.leftSummary.avgJourneyTime)} · Avg queue: ${formatNumber(result.leftSummary.avgQueue, 1)} · Ambulance: ${formatSeconds(result.leftSummary.avgAmbulanceTime)}</p>
          </div>
        `;
      } else {
        fairnessResult.classList.add('is-fail');
        const d = result.firstDifference;
        const timePart = d.timeSeconds !== undefined ? ` at t=${d.timeSeconds}s` : '';
        const vehPart = d.vehicleId ? ` (${d.vehicleId})` : '';
        fairnessResult.textContent = `FAIL [${d.stage}${timePart}${vehPart}] on ${d.metric}: left=${JSON.stringify(d.left)}, right=${JSON.stringify(d.right)}`;
        benchmarkOutput.innerHTML = `
          <div class="bench-summary">
            <p class="bench-title bench-error">Fairness Check: FAIL [${d.stage}${timePart}${vehPart}] on ${d.metric}</p>
            <p class="bench-line">Left=${JSON.stringify(d.left)} vs Right=${JSON.stringify(d.right)}</p>
          </div>
        `;
      }
      return;
    }

    if (jobType === 'run_benchmark') {
      benchmarkOutput.innerHTML = `
        <div class="bench-summary">
          <p class="bench-title">Benchmark (${result.controllerName}, ${result.durationMinutes} min, ${meta?.densityLabel || ''}, green ${result.greenDuration}s, ${result.offsetLabel}, seed ${result.seed})</p>
          <p class="bench-line">Completed: ${result.totalCompleted} (${result.completedPerMinute.toFixed(1)}/min) &middot; Remaining: ${result.activeCount} &middot; Measured: ${result.measuredTripsCount}</p>
          <p class="bench-line">Journey: Avg ${formatSeconds(result.avgJourneyTime)} &middot; Med ${formatSeconds(result.medianJourneyTime)} &middot; p90 ${formatSeconds(result.p90JourneyTime)}</p>
          <p class="bench-line">Queue: Avg ${formatNumber(result.avgQueue, 1)} &middot; Peak ${result.peakQueue} &middot; Longest approach ${result.longestApproachQueue}</p>
        </div>
      `;
      return;
    }

    if (jobType === 'find_best_timing') {
      const bodyRows = result.rows
        .map(
          (r) => `
            <tr class="${r.isBest ? 'is-best-row' : ''}">
              <td>${r.greenDuration}s${r.isBest ? ' ★' : ''}</td>
              <td>${r.greenWave ? 'Wave' : 'Random'}</td>
              <td>${r.totalCompleted} (${r.completedPerMinute.toFixed(1)})</td>
              <td>${r.activeCount}</td>
              <td>${formatSeconds(r.avgJourneyTime)}</td>
              <td>${formatNumber(r.avgQueue, 1)}</td>
            </tr>
          `
        )
        .join('');

      benchmarkOutput.innerHTML = `
        <div class="bench-summary">
          <p class="bench-title">Best Fixed Timing (${meta?.densityLabel || ''}, ${BENCHMARK_DURATION_MINUTES} min, best: ${result.bestGreenDuration}s ${result.bestOffsetLabel || ''})</p>
          <table class="bench-table">
            <thead>
              <tr>
                <th>Green</th>
                <th>Offset</th>
                <th>Done (/m)</th>
                <th>Left</th>
                <th>Journey</th>
                <th>Queue</th>
              </tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
      `;
      return;
    }

    if (jobType === 'overlap_check') {
      const rowsHtml = result.runs
        .map(
          (r) => `
            <tr>
              <td>${r.controllerName === 'fixed' ? 'Fixed' : 'Smart'}</td>
              <td>${r.densityLabel} (${r.densityVpm}/m)</td>
              <td class="${r.overlapCount === 0 ? 'bench-pct-good' : 'bench-pct-bad'}">${r.overlapCount}</td>
              <td>${r.totalCompleted}</td>
              <td>${r.activeCount}</td>
            </tr>
          `
        )
        .join('');

      benchmarkOutput.innerHTML = `
        <div class="bench-summary">
          <p class="bench-title">Dedicated Overlap Check (${result.durationMinutes} min, seed ${result.seed}, total overlaps: ${result.totalOverlaps})</p>
          <table class="bench-table">
            <thead>
              <tr>
                <th>Controller</th>
                <th>Density</th>
                <th>Overlaps</th>
                <th>Completed</th>
                <th>Remaining</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;
      return;
    }

    if (jobType === 'ambulance_test') {
      benchmarkOutput.innerHTML = buildAmbulanceTestHtml(result);
      return;
    }

    if (jobType === 'comparison_benchmark') {
      benchmarkOutput.innerHTML = buildComparisonBenchmarkHtml(result);
    }
  }

  function buildComparisonBenchmarkHtml(result) {
    if (!result) return '';
    if (Array.isArray(result.scenarios)) {
      const fmtPct = (val, lowerIsBetter) => {
        if (val === null || val === undefined || !Number.isFinite(val)) {
          return { text: '—', cls: '' };
        }
        const sign = val >= 0 ? '+' : '';
        const good = lowerIsBetter ? val < -2.0 : val > 2.0;
        const bad = lowerIsBetter ? val > 2.0 : val < -2.0;
        return {
          text: `${sign}${val.toFixed(1)}%`,
          cls: good ? 'bench-pct-good' : bad ? 'bench-pct-bad' : '',
        };
      };

      const rowsHtml = result.scenarios
        .map((row) => {
          const jPct = fmtPct(row.pctChange.journeyPct, true);
          const qPct = fmtPct(row.pctChange.queuePct, true);
          const cPct = fmtPct(row.pctChange.completedPct, false);
          const outcomeClass =
            row.outcome === 'better'
              ? 'bench-pct-good'
              : row.outcome === 'worse'
                ? 'bench-pct-bad'
                : '';
          const outcomeLabel =
            row.outcome === 'better'
              ? 'Better'
              : row.outcome === 'worse'
                ? 'Worse'
                : 'Equal';
          return `
            <tr>
              <td><strong>${row.scenarioLabel}</strong> <span class="panel-caption">(${row.seedLabel})</span></td>
              <td>${formatSeconds(row.fixed.avgJourneyTime)} &rarr; ${formatSeconds(row.smart.avgJourneyTime)}</td>
              <td class="${jPct.cls}">${jPct.text}</td>
              <td>${formatNumber(row.fixed.avgQueue, 1)} &rarr; ${formatNumber(row.smart.avgQueue, 1)}</td>
              <td class="${qPct.cls}">${qPct.text}</td>
              <td>${formatNumber(row.fixed.totalCompleted, 0)} &rarr; ${formatNumber(row.smart.totalCompleted, 0)}</td>
              <td class="${cPct.cls}">${cPct.text}</td>
              <td class="${outcomeClass}">${outcomeLabel}</td>
            </tr>
          `;
        })
        .join('');

      const s = result.summary;
      const summaryLine = `Summary (${s.totalScenarios} scenarios, &plusmn;${s.tolerancePct}% journey tolerance): Smart better in ${s.betterCount}, equal (within ${s.tolerancePct}%) in ${s.equalCount}, worse in ${s.worseCount}.`;
      const ambBlockHtml = result.ambulanceTest ? buildAmbulanceTestHtml(result.ambulanceTest) : '';

      return `
        <div class="bench-summary">
          <p class="bench-title">Scenario Comparison (${result.densityLabel} ${result.densityVpm}/min, ${result.durationMinutes} min/run &mdash; Fixed baseline: ${result.bestFixedConfig.greenDuration}s ${result.bestFixedConfig.offsetLabel})</p>
          <table class="bench-table">
            <thead>
              <tr>
                <th>Scenario</th>
                <th>Journey (F &rarr; S)</th>
                <th>&Delta;%</th>
                <th>Queue (F &rarr; S)</th>
                <th>&Delta;%</th>
                <th>Completed (F &rarr; S)</th>
                <th>&Delta;%</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <p class="scenario-bench-summary">${summaryLine}</p>
        </div>
        ${ambBlockHtml}
      `;
    }

    if (result.ambulanceTest && (!result.densities || result.densities.length === 0)) {
      return buildAmbulanceTestHtml(result.ambulanceTest);
    }

    return (result.densities || [])
      .map((d) => {
        const rowsHtml = ['avgJourneyTime', 'avgQueue', 'peakQueue', 'totalCompleted', 'activeCount']
          .map((key) => {
            const m = d.metrics[key];
            const fText = `${m.fixed.mean.toFixed(m.digits)}${m.unit} (&plusmn;${m.fixed.sd.toFixed(1)}, ${m.fixed.min.toFixed(1)}&ndash;${m.fixed.max.toFixed(1)})`;
            const sText = `${m.smart.mean.toFixed(m.digits)}${m.unit} (&plusmn;${m.smart.sd.toFixed(1)}, ${m.smart.min.toFixed(1)}&ndash;${m.smart.max.toFixed(1)})`;
            const pct = m.improvementPct ?? 0;
            const pctClass = pct > 0.05 ? 'bench-pct-good' : pct < -0.05 ? 'bench-pct-bad' : '';
            const pctText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
            return `
              <tr>
                <td>${m.label}</td>
                <td>${fText}</td>
                <td>${sText}</td>
                <td class="${pctClass}">${pctText}</td>
              </tr>
            `;
          })
          .join('');
        return `
          <div class="bench-summary">
            <p class="bench-title">${d.densityLabel} (${d.vpmPerEntry}/min) &mdash; Fixed baseline: ${d.bestFixed.greenDuration}s ${d.bestFixed.offsetLabel}</p>
            <table class="bench-table">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>Best Fixed (mean &plusmn; SD, range)</th>
                  <th>Smart (mean &plusmn; SD, range)</th>
                  <th>Smart vs Fixed</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
      })
      .join('');
  }

  function buildAmbulanceTestHtml(amb) {
    const fmtImp = (pct) => {
      if (pct === null || pct === undefined || !Number.isFinite(pct)) {
        return { text: '—', cls: '' };
      }
      const sign = pct >= 0 ? '+' : '';
      return {
        text: `${sign}${pct.toFixed(1)}% faster`,
        cls: pct > 0.5 ? 'bench-pct-good' : pct < -0.5 ? 'bench-pct-bad' : '',
      };
    };
    const avgImp = fmtImp(amb.improvementPct?.avg);
    const bestImp = fmtImp(amb.improvementPct?.best);
    const worstImp = fmtImp(amb.improvementPct?.worst);

    return `
      <div class="bench-summary">
        <p class="bench-title">Ambulance Test (${amb.eventsCount} ambulances, ${amb.durationMinutes} min, ${amb.densityLabel} ${amb.densityVpm}/min, seed ${amb.seed} &mdash; Completed: Fixed ${amb.fixed.count}/${amb.eventsCount}, Smart ${amb.smart.count}/${amb.eventsCount})</p>
        <table class="bench-table">
          <thead>
            <tr>
              <th>Travel Time</th>
              <th>Fixed</th>
              <th>Smart (Preemption)</th>
              <th>Improvement</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Average</td>
              <td>${formatSeconds(amb.fixed.avg)}</td>
              <td>${formatSeconds(amb.smart.avg)}</td>
              <td class="${avgImp.cls}">${avgImp.text}</td>
            </tr>
            <tr>
              <td>Best (fastest)</td>
              <td>${formatSeconds(amb.fixed.best)}</td>
              <td>${formatSeconds(amb.smart.best)}</td>
              <td class="${bestImp.cls}">${bestImp.text}</td>
            </tr>
            <tr>
              <td>Worst (slowest)</td>
              <td>${formatSeconds(amb.fixed.worst)}</td>
              <td>${formatSeconds(amb.smart.worst)}</td>
              <td class="${worstImp.cls}">${worstImp.text}</td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  function runWorkerJob(jobType, payload, meta = {}) {
    cancelActiveWorkerJob();
    const myJobId = ++activeJobId;
    setToolButtonsDisabled(true);

    benchProgress.classList.remove('is-hidden');
    benchProgressStep.textContent = meta.initialText || 'Starting job...';
    benchProgressPct.textContent = '0%';
    benchProgressEta.textContent = 'Estimating...';
    benchProgressFill.style.width = '0%';

    try {
      activeWorker = new Worker(new URL('./benchmarkWorker.js', import.meta.url), {
        type: 'module',
      });
    } catch (error) {
      setToolButtonsDisabled(false);
      benchProgress.classList.add('is-hidden');
      benchmarkOutput.innerHTML = `<div class="bench-summary"><p class="bench-title bench-error">Failed to start Web Worker: ${error.message || error}</p></div>`;
      return;
    }

    activeWorker.onmessage = (event) => {
      if (myJobId !== activeJobId) return;
      const msg = event.data || {};
      if (msg.type === 'progress') {
        const pct = Math.max(0, Math.min(100, msg.pct ?? 0));
        benchProgressStep.textContent = msg.stepText || 'Working...';
        benchProgressPct.textContent = `${pct}%`;
        benchProgressEta.textContent = formatEta(msg.etaSeconds);
        benchProgressFill.style.width = `${pct}%`;
        return;
      }

      if (msg.type === 'result') {
        activeWorker.terminate();
        activeWorker = null;
        benchProgress.classList.add('is-hidden');
        lastJobState = { jobType: msg.jobType, result: msg.result, meta };
        if (msg.jobType === 'comparison_benchmark') {
          lastComparisonResult = msg.result;
          persistedSavedResults = msg.result;
          if (msg.result?.ambulanceTest) {
            lastAmbulanceTestResult = msg.result.ambulanceTest;
          }
          try {
            localStorage.setItem(SAVED_RESULTS_STORAGE_KEY, JSON.stringify(msg.result));
          } catch {
            // Ignore storage quota errors
          }
        } else if (msg.jobType === 'ambulance_test') {
          lastAmbulanceTestResult = msg.result;
        }
        setToolButtonsDisabled(false);
        renderStoredResult(lastJobState);
        return;
      }

      if (msg.type === 'error') {
        activeWorker.terminate();
        activeWorker = null;
        benchProgress.classList.add('is-hidden');
        setToolButtonsDisabled(false);
        benchmarkOutput.innerHTML = `<div class="bench-summary"><p class="bench-title bench-error">Job failed: ${msg.message || 'Unknown error'}</p></div>`;
      }
    };

    activeWorker.onerror = (err) => {
      if (myJobId !== activeJobId) return;
      if (activeWorker) {
        activeWorker.terminate();
        activeWorker = null;
      }
      benchProgress.classList.add('is-hidden');
      setToolButtonsDisabled(false);
      benchmarkOutput.innerHTML = `<div class="bench-summary"><p class="bench-title bench-error">Worker error: ${err.message || 'Unexpected worker failure'}</p></div>`;
    };

    activeWorker.postMessage({ jobId: myJobId, jobType, payload });
  }

  detailsDrawer.addEventListener('toggle', () => {
    if (detailsDrawer.open && lastJobState) {
      renderStoredResult(lastJobState);
    }
  });

  benchCancelBtn.addEventListener('click', () => {
    cancelActiveWorkerJob('Benchmark cancelled.');
  });

  verifyFairnessBtn.addEventListener('click', () => {
    runWorkerJob(
      'verify_fairness',
      {
        seed: currentSeed,
        scenarioId: currentScenarioId,
        densityVpm: currentDensity.vpmPerEntry,
        densityLabel: currentDensity.label,
        durationMinutes: BENCHMARK_DURATION_MINUTES,
        greenDuration: SIGNAL_GREEN_DURATION,
        greenWave: greenWaveEnabled,
        warmupSeconds: METRICS_WARMUP_SECONDS,
      },
      {
        densityLabel: currentDensity.label,
        initialText: `Verify fairness, ${currentScenarioId}, ${currentDensity.label}`,
      }
    );
  });

  runBenchBtn.addEventListener('click', () => {
    const controllerName = benchControllerSelect.value;
    runWorkerJob(
      'run_benchmark',
      {
        controllerName,
        seed: currentSeed,
        scenarioId: currentScenarioId,
        densityVpm: currentDensity.vpmPerEntry,
        densityLabel: currentDensity.label,
        durationMinutes: BENCHMARK_DURATION_MINUTES,
        greenDuration: SIGNAL_GREEN_DURATION,
        greenWave: greenWaveEnabled,
        warmupSeconds: METRICS_WARMUP_SECONDS,
      },
      {
        densityLabel: currentDensity.label,
        initialText: `${controllerName}, ${currentScenarioId}, ${currentDensity.label}`,
      }
    );
  });

  bestTimingBtn.addEventListener('click', () => {
    runWorkerJob(
      'find_best_timing',
      {
        seed: currentSeed,
        scenarioId: currentScenarioId,
        densityVpm: currentDensity.vpmPerEntry,
        densityLabel: currentDensity.label,
        durationMinutes: BENCHMARK_DURATION_MINUTES,
        warmupSeconds: METRICS_WARMUP_SECONDS,
      },
      {
        densityLabel: currentDensity.label,
        initialText: `Best fixed timing, ${currentScenarioId}, ${currentDensity.label}`,
      }
    );
  });

  compBenchBtn.addEventListener('click', () => {
    runWorkerJob(
      'comparison_benchmark',
      {
        densityVpm: currentDensity.vpmPerEntry,
        densityLabel: currentDensity.label,
        presetSeeds: BENCHMARK_SCENARIO_SEEDS,
        randomSeeds: BENCHMARK_RANDOM_SCENARIO_SEEDS,
        durationMinutes: BENCHMARK_DURATION_MINUTES,
        warmupSeconds: METRICS_WARMUP_SECONDS,
      },
      {
        initialText: `Scenario comparison (${currentDensity.label}, ${BENCHMARK_DURATION_MINUTES} min/run)`,
      }
    );
  });

  ambulanceTestBtn.addEventListener('click', () => {
    runWorkerJob(
      'ambulance_test',
      {
        seed: currentSeed,
        scenarioId: currentScenarioId,
        densityVpm: currentDensity.vpmPerEntry,
        densityLabel: currentDensity.label,
        durationMinutes: AMBULANCE_TEST_DURATION_MINUTES,
        greenDuration: SIGNAL_GREEN_DURATION,
        greenWave: greenWaveEnabled,
        warmupSeconds: METRICS_WARMUP_SECONDS,
      },
      {
        initialText: `Ambulance test (${AMBULANCE_TEST_DURATION_MINUTES} min, ${currentDensity.label})`,
      }
    );
  });

  overlapBenchBtn.addEventListener('click', () => {
    runWorkerJob(
      'overlap_check',
      {
        seed: SIM_SEED,
        durationMinutes: BENCHMARK_COMPARISON_MINUTES,
        warmupSeconds: METRICS_WARMUP_SECONDS,
        greenWave: greenWaveEnabled,
      },
      { initialText: 'Overlap check: Fixed, Normal (1/4)' }
    );
  });

  saveResultsBtn.addEventListener('click', () => {
    if (!lastComparisonResult && !lastAmbulanceTestResult) return;
    const payload = lastComparisonResult
      ? {
          ...lastComparisonResult,
          ambulanceTest: lastComparisonResult.ambulanceTest || lastAmbulanceTestResult || null,
        }
      : {
          generatedAt: new Date().toISOString(),
          durationMinutes: lastAmbulanceTestResult.durationMinutes,
          ambulanceTest: lastAmbulanceTestResult,
        };
    try {
      localStorage.setItem(SAVED_RESULTS_STORAGE_KEY, JSON.stringify(payload));
      persistedSavedResults = payload;
    } catch {
      // Ignore storage quota errors
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `urbanflow-results-${payload.durationMinutes || 10}m.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  loadResultsBtn.addEventListener('click', () => {
    loadResultsInput.value = '';
    loadResultsInput.click();
  });

  loadResultsInput.addEventListener('change', async () => {
    const file = loadResultsInput.files && loadResultsInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const hasScenarios = parsed && Array.isArray(parsed.scenarios) && parsed.scenarios.length > 0;
      const hasDensities = parsed && Array.isArray(parsed.densities) && parsed.densities.length > 0;
      const hasAmbulance = Boolean(parsed && parsed.ambulanceTest);
      if (!hasScenarios && !hasDensities && !hasAmbulance) {
        throw new Error('File does not contain valid benchmark comparison data.');
      }
      if (parsed.ambulanceTest) {
        lastAmbulanceTestResult = parsed.ambulanceTest;
      }
      persistedSavedResults = parsed;
      try {
        localStorage.setItem(SAVED_RESULTS_STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        // Ignore storage quota errors
      }
      if (hasScenarios || hasDensities) {
        lastComparisonResult = parsed;
        lastJobState = {
          jobType: 'comparison_benchmark',
          result: parsed,
          meta: { loadedFromFile: file.name },
        };
      } else {
        lastJobState = {
          jobType: 'ambulance_test',
          result: parsed.ambulanceTest,
          meta: { loadedFromFile: file.name },
        };
      }
      saveResultsBtn.disabled = false;
      renderStoredResult(lastJobState);
      if (!resultsBackdrop.classList.contains('is-hidden') || presentationMode) {
        openResultsCard({
          title: 'Saved Benchmark Results',
          includeDemoLive: demoState.active && demoState.stepIndex === 4,
          savedData: parsed,
        });
      }
    } catch (error) {
      benchmarkOutput.innerHTML = `<div class="bench-summary"><p class="bench-title bench-error">Could not load results JSON: ${error.message || error}</p></div>`;
    }
  });

  function setPresentationMode(active) {
    presentationMode = Boolean(active);
    document.body.classList.toggle('is-presentation', presentationMode);
    presentBanner.classList.toggle('is-hidden', !presentationMode);
    presentBtn.classList.toggle('is-active', presentationMode);
    presentBtn.textContent = presentationMode ? 'Exit Present (P)' : 'Present';
    if (presentationMode && expandedPanel !== null) {
      setExpandedPanel(null);
    }
    updateAllMetrics();
    drawCanvases();
  }

  async function resolveSavedBenchmarkData() {
    if (lastComparisonResult) return lastComparisonResult;
    if (persistedSavedResults) return persistedSavedResults;
    if (lastAmbulanceTestResult) {
      return {
        durationMinutes: lastAmbulanceTestResult.durationMinutes,
        ambulanceTest: lastAmbulanceTestResult,
      };
    }
    try {
      const resp = await fetch('./saved-benchmark-results.json');
      if (resp.ok) {
        const data = await resp.json();
        persistedSavedResults = data;
        return data;
      }
    } catch {
      // Ignore fetch fallback errors
    }
    return null;
  }

  function buildDemoLiveSummaryHtml() {
    const f = simLeft.getMetricsSummary();
    const s = simRight.getMetricsSummary();
    const jImp = formatImprovementOnly(f.avgJourneyTime, s.avgJourneyTime);
    const qImp = formatImprovementOnly(f.avgQueue, s.avgQueue);
    const aImp = formatImprovementOnly(f.avgAmbulanceTime, s.avgAmbulanceTime);
    const cPct =
      f.totalCompleted > 0
        ? `${s.totalCompleted >= f.totalCompleted ? '+' : ''}${(((s.totalCompleted - f.totalCompleted) / f.totalCompleted) * 100).toFixed(1)}%`
        : '—';
    const cCls = s.totalCompleted > f.totalCompleted ? 'is-better' : s.totalCompleted < f.totalCompleted ? 'is-worse' : '';

    return `
      <div class="results-live-tile">
        <span class="results-live-label">Avg Journey Time</span>
        <span class="results-live-nums">${formatSeconds(f.avgJourneyTime)} &rarr; ${formatSeconds(s.avgJourneyTime)}</span>
        <span class="results-live-pct comparison-diff ${jImp.cls}">${jImp.text}</span>
      </div>
      <div class="results-live-tile">
        <span class="results-live-label">Avg Queue</span>
        <span class="results-live-nums">${formatNumber(f.avgQueue, 1)} &rarr; ${formatNumber(s.avgQueue, 1)}</span>
        <span class="results-live-pct comparison-diff ${qImp.cls}">${qImp.text}</span>
      </div>
      <div class="results-live-tile">
        <span class="results-live-label">Ambulance Time</span>
        <span class="results-live-nums">${formatSeconds(f.avgAmbulanceTime)} &rarr; ${formatSeconds(s.avgAmbulanceTime)}</span>
        <span class="results-live-pct comparison-diff ${aImp.cls}">${aImp.text}</span>
      </div>
      <div class="results-live-tile">
        <span class="results-live-label">Vehicles Completed</span>
        <span class="results-live-nums">${f.totalCompleted} &rarr; ${s.totalCompleted}</span>
        <span class="results-live-pct comparison-diff ${cCls}">${cPct}</span>
      </div>
    `;
  }

  async function openResultsCard({ title, includeDemoLive = false, savedData = null } = {}) {
    resultsCardTitle.textContent = title || 'Saved Benchmark Results';
    resultsReplayDemoBtn.classList.toggle('is-hidden', !demoState.active);
    if (includeDemoLive) {
      resultsLiveGrid.classList.remove('is-hidden');
      resultsLiveGrid.innerHTML = buildDemoLiveSummaryHtml();
    } else {
      resultsLiveGrid.classList.add('is-hidden');
      resultsLiveGrid.innerHTML = '';
    }
    const data = savedData || (await resolveSavedBenchmarkData());
    resultsSavedTable.innerHTML = data
      ? buildComparisonBenchmarkHtml(data)
      : '<div class="bench-summary"><p class="bench-line">No saved benchmark results found yet. Run Comparison benchmark or choose a JSON file.</p></div>';
    resultsBackdrop.classList.remove('is-hidden');
  }

  function updateDemoCaptionBanner() {
    if (!demoState.active) {
      demoCaptionBar.classList.add('is-hidden');
      return;
    }
    demoCaptionBar.classList.remove('is-hidden');
    const pausedTag = loop.isPaused() ? ' [PAUSED]' : '';
    demoStepPill.textContent = `Step ${demoState.stepIndex} / 4`;
    if (demoState.stepIndex === 1) {
      demoCaptionText.textContent = `Fixed signals vs UrbanFlow, identical traffic${pausedTag}`;
      demoTimerLabel.textContent = `${Math.min(demoState.stepDuration, Math.floor(demoState.stepElapsed))}s / ${demoState.stepDuration}s`;
    } else if (demoState.stepIndex === 2) {
      demoCaptionText.textContent = `Rush hour: fixed signals waste green time${pausedTag}`;
      demoTimerLabel.textContent = `${Math.min(demoState.stepDuration, Math.floor(demoState.stepElapsed))}s / ${demoState.stepDuration}s`;
    } else if (demoState.stepIndex === 3) {
      demoCaptionText.textContent = `Emergency vehicle${pausedTag}`;
      demoTimerLabel.textContent = `${Math.min(demoState.stepDuration, Math.floor(demoState.stepElapsed))}s / ${demoState.stepDuration}s`;
    } else {
      demoCaptionText.textContent = 'Final results & saved benchmark comparison';
      demoTimerLabel.textContent = 'Complete';
    }
  }

  function applyDemoStepState(targetStep) {
    demoState.stepIndex = targetStep;
    demoState.stepElapsed = 0;
    demoState.stepDuration = DEMO_STEP_SECONDS;

    if (targetStep === 1) {
      resultsBackdrop.classList.add('is-hidden');
      currentScenarioId = 'balanced';
      scenarioSelect.value = 'balanced';
      densityIndex = 1;
      currentDensity = TRAFFIC_DENSITY_LEVELS[densityIndex];
      densitySlider.value = String(densityIndex);
      densityLabel.textContent = `${currentDensity.label} (${currentDensity.vpmPerEntry}/m)`;
      warmStartEnabled = true;
      warmStartBtn.classList.add('is-active');
      warmStartBtn.textContent = 'Warm start: ON';
      resetBothSimulations({ preserveSeed: true, keepDemo: true });
      camera.zoom = 1;
      camera.panX = 0;
      camera.panY = 0;
      if (loop.isPaused()) {
        loop.resume();
        pauseBtn.textContent = 'Pause';
      }
      updateDemoCaptionBanner();
      drawCanvases();
      return;
    }

    if (targetStep === 2) {
      resultsBackdrop.classList.add('is-hidden');
      currentScenarioId = 'ns_heavy';
      scenarioSelect.value = 'ns_heavy';
      densityIndex = 2;
      currentDensity = TRAFFIC_DENSITY_LEVELS[densityIndex];
      densitySlider.value = String(densityIndex);
      densityLabel.textContent = `${currentDensity.label} (${currentDensity.vpmPerEntry}/m)`;
      if (sharedDemandSchedule) {
        sharedDemandSchedule.updateDensityFrom(
          simLeft.elapsedSeconds,
          currentDensity.vpmPerEntry,
          'ns_heavy'
        );
      }
      simLeft.setDensity(currentDensity.vpmPerEntry);
      simRight.setDensity(currentDensity.vpmPerEntry);
      updateScenarioStrip();
      if (loop.isPaused()) {
        loop.resume();
        pauseBtn.textContent = 'Pause';
      }
      updateDemoCaptionBanner();
      updateAllMetrics();
      return;
    }

    if (targetStep === 3) {
      resultsBackdrop.classList.add('is-hidden');
      if (sharedDemandSchedule) {
        const minCursor = Math.min(simLeft.scheduleCursor, simRight.scheduleCursor);
        const ambEvent = sharedDemandSchedule.scheduleAmbulance(
          simLeft.elapsedSeconds,
          { entryNodeId: 'E_W_1', exitNodeId: 'E_E_1' },
          minCursor
        );
        if (ambEvent) {
          simLeft.consumeScheduledArrivalsNow();
          simRight.consumeScheduledArrivalsNow();
        }
      }
      if (loop.isPaused()) {
        loop.resume();
        pauseBtn.textContent = 'Pause';
      }
      updateDemoCaptionBanner();
      updateAllMetrics();
      drawCanvases();
      return;
    }

    if (targetStep >= 4) {
      demoState.stepIndex = 4;
      if (!loop.isPaused()) {
        loop.pause();
        pauseBtn.textContent = 'Resume';
      }
      updateDemoCaptionBanner();
      updateAllMetrics();
      openResultsCard({
        title: 'Demo Results Summary',
        includeDemoLive: true,
      });
    }
  }

  function advanceDemoStep(delta) {
    if (!demoState.active) return;
    if (delta > 0) {
      const next = Math.min(4, demoState.stepIndex + 1);
      if (next !== demoState.stepIndex) {
        applyDemoStepState(next);
      }
      return;
    }
    if (delta < 0) {
      const target = Math.max(1, demoState.stepIndex - 1);
      applyDemoStepState(1);
      if (target >= 2) {
        const stepCount = Math.round(DEMO_STEP_SECONDS / FIXED_SIM_STEP_SECONDS);
        for (let i = 0; i < stepCount; i++) {
          simLeft.step(FIXED_SIM_STEP_SECONDS);
          simRight.step(FIXED_SIM_STEP_SECONDS);
        }
        applyDemoStepState(2);
      }
      if (target >= 3) {
        const stepCount = Math.round(DEMO_STEP_SECONDS / FIXED_SIM_STEP_SECONDS);
        for (let i = 0; i < stepCount; i++) {
          simLeft.step(FIXED_SIM_STEP_SECONDS);
          simRight.step(FIXED_SIM_STEP_SECONDS);
        }
        applyDemoStepState(3);
      }
      drawCanvases();
    }
  }

  function startDemo() {
    demoState.active = true;
    runDemoBtn.classList.add('is-active');
    runDemoBtn.textContent = 'Stop demo';
    if (!presentationMode) {
      setPresentationMode(true);
    }
    applyDemoStepState(1);
  }

  function stopDemo({ keepMode = true } = {}) {
    demoState.active = false;
    demoState.stepIndex = 0;
    demoState.stepElapsed = 0;
    runDemoBtn.classList.remove('is-active');
    runDemoBtn.textContent = 'Run demo';
    updateDemoCaptionBanner();
    if (!keepMode && presentationMode) {
      setPresentationMode(false);
    }
  }

  presentBtn.addEventListener('click', () => {
    setPresentationMode(!presentationMode);
  });

  runDemoBtn.addEventListener('click', () => {
    if (demoState.active) {
      stopDemo({ keepMode: true });
    } else {
      startDemo();
    }
  });

  topLoadResultsBtn.addEventListener('click', () => {
    openResultsCard({
      title: 'Saved Benchmark Results',
      includeDemoLive: demoState.active && demoState.stepIndex === 4,
    });
  });

  resultsReplayDemoBtn.addEventListener('click', () => {
    startDemo();
  });

  resultsChooseFileBtn.addEventListener('click', () => {
    loadResultsInput.value = '';
    loadResultsInput.click();
  });

  resultsCloseBtn.addEventListener('click', () => {
    resultsBackdrop.classList.add('is-hidden');
  });

  resultsBackdrop.addEventListener('click', (e) => {
    if (e.target === resultsBackdrop) {
      resultsBackdrop.classList.add('is-hidden');
    }
  });

  mountThemeEditor(themeEditor, liveColors, COLORS, () => {
    applyPageColors(liveColors);
    drawCanvases();
  });

  preloadVehicleSprites(liveColors, drawCanvases);

  const resizeObserver = new ResizeObserver(drawCanvases);
  resizeObserver.observe(leftEls.stage);
  resizeObserver.observe(rightEls.stage);
  window.addEventListener('resize', drawCanvases);

  updateScenarioStrip();
  updateAllMetrics();
  drawCanvases();
  loop.start();
}

setupApp();
