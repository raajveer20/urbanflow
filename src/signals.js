/**
 * ============================================================================
 * TRAFFIC SIGNAL CONTROLLERS (Pluggable Interface + Fixed-Time Implementation)
 * ============================================================================
 * Runs a 2-phase fixed-time cycle (North-South green, then East-West green)
 * with yellow and all-red clearance intervals at every signalized junction.
 * Supports per-junction phase offsets and a "green wave" offset preset
 * staggered by travel time between junctions.
 * Any signal controller passed to TrafficSimulation implements:
 *   - update(sim, dtSeconds)
 *   - reset(sim)
 */
import {
  LANE_WIDTH,
  LANE_WIDTH_METERS,
  SIGNAL_ALL_RED_DURATION,
  SIGNAL_GREEN_DURATION,
  SIGNAL_YELLOW_DURATION,
  VEHICLE_MAX_SPEED_MPS,
} from './settings.js';
import { SmartSignalController } from './smartSignals.js';

function getApproachAxis(lane) {
  return Math.abs(lane.unitVector.y) >= Math.abs(lane.unitVector.x) ? 'ns' : 'ew';
}

function normalizeTimer(value, cycleDuration) {
  return ((value % cycleDuration) + cycleDuration) % cycleDuration;
}

/**
 * Computes per-junction phase offsets (in seconds) staggered along each road
 * by free-flow travel time between junctions so platoons hit green waves.
 */
export function computeGreenWaveOffsets(network, options = {}) {
  const greenDuration = options.greenDuration ?? SIGNAL_GREEN_DURATION;
  const yellowDuration = options.yellowDuration ?? SIGNAL_YELLOW_DURATION;
  const allRedDuration = options.allRedDuration ?? SIGNAL_ALL_RED_DURATION;
  const cycleDuration = (greenDuration + yellowDuration + allRedDuration) * 2;
  const pxPerMeter =
    (options.laneWidthPx ?? LANE_WIDTH) / (options.laneWidthMeters ?? LANE_WIDTH_METERS);
  const waveSpeedMps = options.waveSpeedMps ?? VEHICLE_MAX_SPEED_MPS * 0.85;

  const signalNodes = network.intersections.filter(
    (n) => n.type === 'intersection' && n.hasSignal !== false
  );
  if (signalNodes.length === 0) return {};

  const minX = Math.min(...signalNodes.map((n) => n.x));
  const minY = Math.min(...signalNodes.map((n) => n.y));
  const offsets = {};

  for (const node of signalNodes) {
    const travelMeters = (node.x - minX + (node.y - minY)) / pxPerMeter;
    const travelDelaySeconds = travelMeters / waveSpeedMps;
    // Negative delay (mod cycle) makes downstream junction turn green later when platoon arrives
    offsets[node.id] = normalizeTimer(-travelDelaySeconds, cycleDuration);
  }

  return offsets;
}

/**
 * Generates seeded random initial phase offsets (in seconds within [0, cycleDuration))
 * for each signalized junction so intersections start desynchronized unless
 * Green Wave mode is enabled.
 */
export function createRandomPhaseOffsets(network, rng, timings = {}) {
  const greenDuration = timings.greenDuration ?? SIGNAL_GREEN_DURATION;
  const yellowDuration = timings.yellowDuration ?? SIGNAL_YELLOW_DURATION;
  const allRedDuration = timings.allRedDuration ?? SIGNAL_ALL_RED_DURATION;
  const cycleDuration = (greenDuration + yellowDuration + allRedDuration) * 2;
  const offsets = {};

  for (const node of network.intersections) {
    if (node.type !== 'intersection' || node.hasSignal === false) continue;
    offsets[node.id] = rng ? rng() * cycleDuration : 0;
  }

  return offsets;
}

export function createFixedSignalController(network, timings = {}) {
  const greenDuration = timings.greenDuration ?? SIGNAL_GREEN_DURATION;
  const yellowDuration = timings.yellowDuration ?? SIGNAL_YELLOW_DURATION;
  const allRedDuration = timings.allRedDuration ?? SIGNAL_ALL_RED_DURATION;
  const halfCycle = greenDuration + yellowDuration + allRedDuration;
  const cycleDuration = halfCycle * 2;
  const hasExplicitOffsets =
    timings.phaseOffsets !== undefined && timings.phaseOffsets !== null;

  const phaseOffsets = timings.greenWave
    ? computeGreenWaveOffsets(network, {
        greenDuration,
        yellowDuration,
        allRedDuration,
        ...timings,
      })
    : hasExplicitOffsets
      ? timings.phaseOffsets
      : {};

  const junctions = [];
  const approachesByJunction = new Map();

  for (const node of network.intersections) {
    if (node.type !== 'intersection' || node.hasSignal === false) continue;
    approachesByJunction.set(node.id, []);
    junctions.push({
      nodeId: node.id,
      timer: normalizeTimer(phaseOffsets[node.id] ?? 0, cycleDuration),
    });
  }

  for (const road of network.roads) {
    for (const lane of road.lanes) {
      const list = approachesByJunction.get(lane.to);
      if (!list) continue;
      list.push({
        approachKey: `${lane.roadId}:${lane.to}`,
        axis: getApproachAxis(lane),
      });
    }
  }

  return {
    greenDuration,
    yellowDuration,
    allRedDuration,
    halfCycle,
    cycleDuration,
    greenWave: Boolean(timings.greenWave),
    useRandomInitialOffsets: !timings.greenWave && !hasExplicitOffsets,
    phaseOffsets,
    junctions,
    approachesByJunction,
  };
}

function getAxisStatesAtTime(controller, t) {
  const { greenDuration, yellowDuration, halfCycle, cycleDuration } = controller;
  const mod = normalizeTimer(t, cycleDuration);

  if (mod < greenDuration) {
    return { ns: 'green', ew: 'red' };
  }
  if (mod < greenDuration + yellowDuration) {
    return { ns: 'yellow', ew: 'red' };
  }
  if (mod < halfCycle) {
    return { ns: 'red', ew: 'red' };
  }

  const secondHalf = mod - halfCycle;
  if (secondHalf < greenDuration) {
    return { ns: 'red', ew: 'green' };
  }
  if (secondHalf < greenDuration + yellowDuration) {
    return { ns: 'red', ew: 'yellow' };
  }
  return { ns: 'red', ew: 'red' };
}

export function applySignalStates(controller, sim) {
  for (const j of controller.junctions) {
    const states = getAxisStatesAtTime(controller, j.timer);
    const approaches = controller.approachesByJunction.get(j.nodeId) || [];
    for (const app of approaches) {
      sim.signalStates[app.approachKey] = states[app.axis];
    }
  }
}

export function stepFixedSignals(controller, sim, dtSeconds) {
  for (const j of controller.junctions) {
    j.timer = normalizeTimer(j.timer + dtSeconds, controller.cycleDuration);
  }
  applySignalStates(controller, sim);
}

export function resetFixedSignals(controller, sim, phaseOffsets = controller.phaseOffsets) {
  const offsetRng = sim ? sim.signalRng || sim.rng : null;
  const effectiveOffsets =
    controller.useRandomInitialOffsets && offsetRng
      ? createRandomPhaseOffsets(sim.network, offsetRng, controller)
      : phaseOffsets;
  controller.phaseOffsets = effectiveOffsets;
  for (const j of controller.junctions) {
    j.timer = normalizeTimer(effectiveOffsets[j.nodeId] ?? 0, controller.cycleDuration);
  }
  applySignalStates(controller, sim);
}

export class FixedSignalController {
  constructor(network, timings = {}) {
    this.state = createFixedSignalController(network, timings);
  }

  reset(sim) {
    resetFixedSignals(this.state, sim, this.state.phaseOffsets);
  }

  update(sim, dtSeconds) {
    stepFixedSignals(this.state, sim, dtSeconds);
  }
}

/**
 * Controller factory so simulations or benchmarks can select a controller by
 * name ('fixed' or 'smart').
 */
export function createController(name = 'fixed', network, timings = {}) {
  const key = String(name || 'fixed').toLowerCase();
  if (key === 'fixed') {
    return new FixedSignalController(network, timings);
  }
  if (key === 'smart') {
    return new SmartSignalController(network, timings);
  }
  throw new Error(`Unknown signal controller: "${name}"`);
}
