
/**
 * ============================================================================
 * SELF-CONTAINED TRAFFIC SIMULATION CLASS & LANE PHYSICS
 * ============================================================================
 * Holds its own vehicles, ordered lane lists, signal states, pluggable signal
 * controller, simulation clock, seeded RNG, spawner, and metrics tracker with
 * zero shared global state so multiple simulations can run side by side.
 * Contains zero canvas drawing code.
 */
import {
  CITY_SEED,
  FIXED_SIM_STEP_SECONDS,
  GRIDLOCK_TIMEOUT_SECONDS,
  IDM_COMFORTABLE_DECEL_MPS2,
  IDM_MAX_BRAKE_MPS2,
  IDM_TIME_HEADWAY_SECONDS,
  LANE_WIDTH,
  LANE_WIDTH_METERS,
  LEFT_HAND_TRAFFIC,
  MIN_VEHICLE_GAP_METERS,
  TRAFFIC_DENSITY_VPM,
  TURN_SPEED_LEFT_MPS,
  TURN_SPEED_RIGHT_MPS,
  VEHICLE_ACCELERATION_MPS2,
  VEHICLE_DYNAMICS,
  VEHICLE_MAX_SPEED_MPS,
  VEHICLE_REACTION_TIME_SECONDS,
  VEHICLE_SIZE_EXAGGERATION,
  WARM_START_SECONDS,
} from './settings.js';
import { createSeededRng } from './rng.js';
import { createDemandSchedule, pickSeededBodyColorKey, pickSeededVehicleType } from './demandSchedule.js';
import { getVehicleDimensions } from './vehicleSprites.js';
import { classifyTurn, findShortestRoute } from './routing.js';
import { MetricsTracker } from './metrics.js';
import { getVehicleRect, rotatedRectsIntersect } from './overlapDetector.js';

export { pickSeededBodyColorKey, pickSeededVehicleType };

const JUNCTION_ENTRY_SETBACK_PX = 25; // Matches halfRoad (18) + curbRadius (7)
const HEAVY_TURN_SETBACK_PX = 33; // Wider turning radius inside junctions for buses and trucks
const LEFT_TURN_YIELD_DISTANCE_METERS = 25;
const BYPASS_WALL_MARGIN_PX = 0.4;
const BYPASS_INNER_GAP_PX = 1.2;
const SWEPT_PAD_PX = 1.8;

function intersectLines(p1, u1, p2, u2) {
  const denom = u1.x * u2.y - u1.y * u2.x;
  if (Math.abs(denom) < 1e-4) return null;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const t = (dx * u2.y - dy * u2.x) / denom;
  return {
    x: p1.x + t * u1.x,
    y: p1.y + t * u1.y,
  };
}

function buildQuadraticCurve(p0, p1, p2, pxPerMeter, samples = 18) {
  const pts = [];
  let totalPx = 0;
  let prev = p0;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const omt = 1 - t;
    const x = omt * omt * p0.x + 2 * omt * t * p1.x + t * t * p2.x;
    const y = omt * omt * p0.y + 2 * omt * t * p1.y + t * t * p2.y;
    const tx = 2 * omt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
    const ty = 2 * omt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
    if (i > 0) {
      totalPx += Math.hypot(x - prev.x, y - prev.y);
    }
    pts.push({
      sPx: totalPx,
      x,
      y,
      angle: Math.atan2(ty, tx),
    });
    prev = { x, y };
  }

  return {
    points: pts,
    lengthPx: totalPx,
    lengthMeters: totalPx / pxPerMeter,
  };
}

export function evaluateJunctionCurve(curve, arcMeters, pxPerMeter) {
  const targetPx = Math.max(0, Math.min(curve.lengthPx, arcMeters * pxPerMeter));
  const pts = curve.points;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].sPx >= targetPx || i === pts.length - 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const span = b.sPx - a.sPx;
      const frac = span > 1e-5 ? (targetPx - a.sPx) / span : 0;
      let dAngle = b.angle - a.angle;
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;

      return {
        x: a.x + (b.x - a.x) * frac,
        y: a.y + (b.y - a.y) * frac,
        angle: a.angle + dAngle * frac,
      };
    }
  }
  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y, angle: last.angle };
}

const curveGeometryCache = new Map();
const sweptFootprintCache = new Map();

export function createJunctionCurve(inLane, outLane, pxPerMeter, vehicleType = null, turn = null) {
  const isHeavyRightTurn = (vehicleType === 'bus' || vehicleType === 'truck') && turn === 'right';
  const cacheKey = `${inLane.id}|${outLane.id}|${pxPerMeter.toFixed(4)}|${isHeavyRightTurn ? 1 : 0}`;
  const cached = curveGeometryCache.get(cacheKey);
  if (cached) return cached;

  const uIn = inLane.unitVector;
  const uOut = outLane.unitVector;
  const targetSetbackPx = isHeavyRightTurn ? HEAVY_TURN_SETBACK_PX : JUNCTION_ENTRY_SETBACK_PX;

  const entryDist = Math.min(targetSetbackPx, inLane.length * 0.42);
  const exitDist = Math.min(targetSetbackPx, outLane.length * 0.42);

  const p0 = {
    x: inLane.end.x - uIn.x * entryDist,
    y: inLane.end.y - uIn.y * entryDist,
  };
  const p2 = {
    x: outLane.start.x + uOut.x * exitDist,
    y: outLane.start.y + uOut.y * exitDist,
  };

  let p1 = intersectLines(p0, uIn, p2, uOut);
  if (!p1) {
    p1 = { x: (p0.x + p2.x) * 0.5, y: (p0.y + p2.y) * 0.5 };
  }

  const result = {
    cacheKey,
    curve: buildQuadraticCurve(p0, p1, p2, pxPerMeter, 22),
    entryOffsetFromEndMeters: entryDist / pxPerMeter,
    exitOffsetFromStartMeters: exitDist / pxPerMeter,
  };
  curveGeometryCache.set(cacheKey, result);
  return result;
}

function buildCurveSweptRects(curve, halfLengthPx, halfWidthPx, pxPerMeter, curveCacheKey = null) {
  if (curveCacheKey) {
    const sweptKey = `${curveCacheKey}|${halfLengthPx.toFixed(2)}|${halfWidthPx.toFixed(2)}`;
    const cached = sweptFootprintCache.get(sweptKey);
    if (cached) return cached;
  }

  const pts = curve.points;
  const rects = new Array(pts.length);
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    rects[i] = {
      x: pt.x,
      y: pt.y,
      halfLengthPx: halfLengthPx + SWEPT_PAD_PX,
      halfWidthPx: halfWidthPx + SWEPT_PAD_PX,
      angle: pt.angle,
      arcMeters: pt.sPx / pxPerMeter,
    };
  }
  if (curveCacheKey) {
    const sweptKey = `${curveCacheKey}|${halfLengthPx.toFixed(2)}|${halfWidthPx.toFixed(2)}`;
    sweptFootprintCache.set(sweptKey, rects);
  }
  return rects;
}

function sweptFootprintsConflict(rectsA, rectsB) {
  for (let i = 0; i < rectsA.length; i++) {
    const ra = rectsA[i];
    for (let j = 0; j < rectsB.length; j++) {
      if (rotatedRectsIntersect(ra, rectsB[j])) {
        return true;
      }
    }
  }
  return false;
}

function getVehicleDynamics(type) {
  const entry = VEHICLE_DYNAMICS[type];
  return {
    maxSpeed: entry?.maxSpeedMps ?? VEHICLE_MAX_SPEED_MPS,
    maxAccel: entry?.maxAccelMps2 ?? VEHICLE_ACCELERATION_MPS2,
    comfortDecel: IDM_COMFORTABLE_DECEL_MPS2,
    maxBrake: IDM_MAX_BRAKE_MPS2,
    timeHeadway: IDM_TIME_HEADWAY_SECONDS,
  };
}

function getTurnSpeedCap(turn, maxSpeed) {
  if (turn === 'left') return Math.min(maxSpeed, TURN_SPEED_LEFT_MPS);
  if (turn === 'right') return Math.min(maxSpeed, TURN_SPEED_RIGHT_MPS);
  return maxSpeed;
}

/**
 * Intelligent Driver Model (IDM) longitudinal acceleration.
 * Evaluates free-flow acceleration plus every active obstacle (leader vehicle
 * or stop-line barrier) and returns the most restrictive acceleration clamped
 * within [-maxBrake, maxAccel]. Never produces an instantaneous stop.
 */
function computeIdmAcceleration(
  currentSpeed,
  desiredSpeed,
  dynamics,
  constraints = [],
  accelCap = null
) {
  const { maxAccel, comfortDecel, maxBrake, timeHeadway } = dynamics;
  const v0 = Math.max(0.5, desiredSpeed);
  const freeTerm = 1 - Math.pow(currentSpeed / v0, 4);
  let bestAccel = maxAccel * freeTerm;

  for (const c of constraints) {
    const s = Math.max(0.05, c.gapMeters);
    const deltaV = currentSpeed - c.leaderSpeed;
    const interactionTerm =
      currentSpeed * timeHeadway +
      (currentSpeed * deltaV) / (2 * Math.sqrt(maxAccel * comfortDecel));
    const sStar = c.minGapMeters + Math.max(0, interactionTerm);
    const idmAccel = maxAccel * (freeTerm - Math.pow(sStar / s, 2));
    if (idmAccel < bestAccel) {
      bestAccel = idmAccel;
    }
  }

  if (accelCap !== null && accelCap < bestAccel) {
    bestAccel = accelCap;
  }

  return Math.max(-maxBrake, Math.min(maxAccel, bestAccel));
}

export class TrafficSimulation {
  constructor(network, options = {}) {
    this.network = network;
    this.leftHandTraffic =
      options.leftHandTraffic ??
      (network.drivingSide ? network.drivingSide === 'left' : LEFT_HAND_TRAFFIC);
    this.seed = options.seed ?? CITY_SEED + 500;
    this.laneWidthPx = options.laneWidthPx ?? LANE_WIDTH;
    this.laneWidthMeters = options.laneWidthMeters ?? LANE_WIDTH_METERS;
    this.pxPerMeter = this.laneWidthPx / this.laneWidthMeters;
    this.scenarioId = options.scenarioId ?? 'balanced';
    this.densityVpm = options.densityVpm ?? TRAFFIC_DENSITY_VPM;
    this.closedRoadIds = [...(options.closedRoadIds || [])];
    this.autoSpawn = options.autoSpawn ?? true;
    this.staggerInitialArrivals = options.staggerInitialArrivals ?? false;
    this.demandDurationSeconds = options.demandDurationSeconds ?? 1800;
    this.scriptedEvents = options.scriptedEvents || [];
    this.externalDemandSchedule = options.demandSchedule || null;
    this.demandSchedule = this.externalDemandSchedule;
    this.signalController = options.signalController || null;
    this.initialSignalStates = { ...(options.initialSignalStates || {}) };
    this.metrics = new MetricsTracker(options.metricsOptions || {});

    this.nodeMap = new Map(network.intersections.map((n) => [n.id, n]));
    this.laneMap = new Map();
    this.outgoingLanesByNode = new Map();
    this.incomingLanesByNode = new Map();
    this.entryExitNodes = [];
    this.laneVehicles = new Map();
    this.junctionOccupants = new Map();
    this.entryVirtualQueues = new Map();

    for (const node of network.intersections) {
      this.outgoingLanesByNode.set(node.id, []);
      this.incomingLanesByNode.set(node.id, []);
      if (node.type === 'intersection') {
        this.junctionOccupants.set(node.id, []);
      } else if (node.type === 'entry_exit') {
        this.entryExitNodes.push(node);
      }
    }

    for (const road of network.roads) {
      for (const lane of road.lanes) {
        const lengthMeters = lane.length / this.pxPerMeter;
        const stopLineMeters = lane.stopLine
          ? lane.stopLine.distanceFromStart / this.pxPerMeter
          : null;
        const approachKey = `${lane.roadId}:${lane.to}`;

        const laneInfo = {
          ...lane,
          lengthMeters,
          stopLineMeters,
          approachKey,
          entryOffsetFromEndMeters:
            Math.min(JUNCTION_ENTRY_SETBACK_PX, lane.length * 0.4) / this.pxPerMeter,
        };

        this.laneMap.set(lane.id, laneInfo);
        this.laneVehicles.set(lane.id, []);
        this.outgoingLanesByNode.get(lane.from)?.push(laneInfo);
        this.incomingLanesByNode.get(lane.to)?.push(laneInfo);
      }
    }

    this.reset();
  }

  reset(overrides = {}) {
    if (overrides.seed !== undefined) this.seed = overrides.seed;
    if (overrides.scenarioId !== undefined) this.scenarioId = overrides.scenarioId;
    if (overrides.densityVpm !== undefined) this.densityVpm = overrides.densityVpm;
    if (overrides.closedRoadIds !== undefined) this.closedRoadIds = [...overrides.closedRoadIds];
    if (overrides.demandSchedule !== undefined) {
      this.externalDemandSchedule = overrides.demandSchedule;
    }

    // Signal RNG is isolated from demand generation so signal controllers never alter arrivals
    this.signalRng = createSeededRng(this.seed + 3001);
    this.demandSchedule =
      this.externalDemandSchedule ||
      createDemandSchedule(this.network, {
        seed: this.seed,
        scenarioId: this.scenarioId,
        densityVpm: this.densityVpm,
        durationSeconds: this.demandDurationSeconds,
        closedRoadIds: this.closedRoadIds,
        staggerInitialArrivals: this.staggerInitialArrivals,
        scriptedEvents: this.scriptedEvents,
      });

    this.elapsedSeconds = 0;
    this.scheduleCursor = 0;
    this.vehicles = [];
    this.vehicleById = new Map();
    this.nextVehicleId = 1;
    this.completedCount = 0;
    this.stuckTimerSeconds = 0;
    this.gridlockWarned = false;
    this.signalStates = { ...this.initialSignalStates };

    for (const list of this.laneVehicles.values()) {
      list.length = 0;
    }
    for (const list of this.junctionOccupants.values()) {
      list.length = 0;
    }
    this.entryVirtualQueues.clear();
    for (const node of this.entryExitNodes) {
      const entryLane = (this.outgoingLanesByNode.get(node.id) || [])[0];
      if (entryLane) {
        this.entryVirtualQueues.set(entryLane.id, []);
      }
    }

    this.metrics.reset();

    if (this.signalController && typeof this.signalController.reset === 'function') {
      this.signalController.reset(this);
    }

    this.initSpawner();
  }

  initSpawner() {
    this.spawnEntries = this.entryExitNodes
      .map((node) => {
        const entryLane = (this.outgoingLanesByNode.get(node.id) || [])[0];
        if (!entryLane) return null;
        const exits = this.entryExitNodes.filter((other) => other.id !== node.id);
        if (!this.entryVirtualQueues.has(entryLane.id)) {
          this.entryVirtualQueues.set(entryLane.id, []);
        }
        return {
          nodeId: node.id,
          entryLaneId: entryLane.id,
          exits,
        };
      })
      .filter(Boolean);
  }

  setSignalController(controller) {
    this.signalController = controller;
    if (this.signalController && typeof this.signalController.reset === 'function') {
      this.signalController.reset(this);
    }
  }

  setDensity(vpmPerEntry) {
    this.densityVpm = Math.max(0.1, vpmPerEntry);
  }

  setApproachSignal(approachKey, state) {
    if (state === 'red' || state === 'yellow' || state === 'green' || state === 'off') {
      this.signalStates[approachKey] = state;
    }
  }

  getApproachSignal(approachKey) {
    return this.signalStates[approachKey] || 'off';
  }

  chooseNextLane(currentLane, preferredTurn = 'straight') {
    const candidates = (this.outgoingLanesByNode.get(currentLane.to) || []).filter(
      (out) => out.roadId !== currentLane.roadId
    );
    if (candidates.length === 0) return null;

    const matching = candidates.find(
      (out) => classifyTurn(currentLane.unitVector, out.unitVector) === preferredTurn
    );
    if (matching) return matching;

    return candidates.reduce((best, item) => {
      const dBest =
        currentLane.unitVector.x * best.unitVector.x + currentLane.unitVector.y * best.unitVector.y;
      const dItem =
        currentLane.unitVector.x * item.unitVector.x + currentLane.unitVector.y * item.unitVector.y;
      return dItem > dBest ? item : best;
    }, candidates[0]);
  }

  spawnVehicleOnLane(laneId, type, options = {}) {
    const lane = this.laneMap.get(laneId);
    if (!lane) return null;

    const dims = getVehicleDimensions(type, this.laneWidthPx, VEHICLE_SIZE_EXAGGERATION);
    const lengthMeters = dims.length / this.pxPerMeter;
    const halfLengthMeters = lengthMeters * 0.5;
    const halfWidthPx = dims.width * 0.5;
    const dyn = getVehicleDynamics(type);

    // Spawn just beyond the visible map edge (front bumper at 0.0) with lower entry speed
    const startDistance = options.distanceMeters ?? -halfLengthMeters;
    const baseEntrySpeed = options.initialSpeedMps ?? dyn.maxSpeed * 0.45;
    let entrySpeed = baseEntrySpeed;

    const ordered = this.laneVehicles.get(laneId);
    if (ordered.length > 0) {
      const lastVehicle = ordered[ordered.length - 1];
      const lastRear = lastVehicle.distanceMeters - lastVehicle.halfLengthMeters;
      const entryGap = lastRear - (startDistance + halfLengthMeters);
      if (entryGap < MIN_VEHICLE_GAP_METERS + 1.5) {
        return null;
      }
      const safeApproachSpeed = Math.sqrt(
        2 * dyn.comfortDecel * Math.max(0, entryGap - MIN_VEHICLE_GAP_METERS)
      );
      entrySpeed = Math.min(baseEntrySpeed, Math.max(1.5, safeApproachSpeed));
      if (entrySpeed > safeApproachSpeed + 0.5) {
        return null;
      }
    }

    const route = options.route || null;
    const routeSteps = options.routeSteps
      ? [...options.routeSteps]
      : route
        ? [...route.junctionSteps]
        : null;
    const routeQueue = options.routeQueue
      ? [...options.routeQueue]
      : options.turnPlan
        ? [...options.turnPlan]
        : null;

    const vehicle = {
      id: options.id || `V_${this.nextVehicleId++}`,
      type,
      bodyColorKey: options.bodyColorKey || null,
      lightsActive: options.lightsActive ?? type === 'ambulance',
      isManualEmergency: Boolean(options.isManualEmergency),
      entryNodeId: options.entryNodeId || null,
      exitNodeId: options.exitNodeId || null,
      spawnTime: options.spawnTime ?? this.elapsedSeconds,
      lengthMeters,
      halfLengthMeters,
      halfWidthPx,
      maxSpeedMps: dyn.maxSpeed,
      maxAccelMps2: dyn.maxAccel,
      comfortDecelMps2: dyn.comfortDecel,
      maxBrakeMps2: dyn.maxBrake,
      timeHeadwaySeconds: dyn.timeHeadway,
      mode: 'lane',
      laneId,
      distanceMeters: startDistance,
      speedMps: entrySpeed,
      wasStopped: false,
      reactionCleared: false,
      reactionTimer: 0,
      yellowChoice: null,
      routeTurn: options.routeTurn || 'straight',
      routeQueue,
      routeSteps,
      routeStepIndex: 0,
      junction: null,
      clearingJunction: null,
      x: lane.start.x + lane.unitVector.x * (startDistance * this.pxPerMeter),
      y: lane.start.y + lane.unitVector.y * (startDistance * this.pxPerMeter),
      angle: Math.atan2(lane.unitVector.y, lane.unitVector.x),
      lateralOffsetPx: 0,
      bypassTargetId: null,
      stoppedAtSignal: false,
      stopReason: null,
    };

    this.vehicles.push(vehicle);
    this.vehicleById.set(vehicle.id, vehicle);
    ordered.push(vehicle);
    ordered.sort((a, b) => b.distanceMeters - a.distanceMeters);
    return vehicle;
  }

  getVirtualQueueCount(laneId) {
    const queue = this.entryVirtualQueues.get(laneId);
    return queue ? queue.length : 0;
  }

  getTotalVirtualQueueCount() {
    let total = 0;
    for (const queue of this.entryVirtualQueues.values()) {
      total += queue.length;
    }
    return total;
  }

  consumeDemandSchedule() {
    if (!this.demandSchedule) return;
    if (this.elapsedSeconds > this.demandSchedule.horizonSeconds - 30) {
      this.demandSchedule.ensureHorizon(this.elapsedSeconds + 600);
    }

    const events = this.demandSchedule.events;
    while (this.scheduleCursor < events.length) {
      const event = events[this.scheduleCursor];
      if (event.scheduledTime > this.elapsedSeconds) break;
      this.scheduleCursor++;

      if (!this.autoSpawn && !event.isManualEmergency) continue;
      let queue = this.entryVirtualQueues.get(event.entryLaneId);
      if (!queue) {
        queue = [];
        this.entryVirtualQueues.set(event.entryLaneId, queue);
      }
      queue.push(event);
    }
  }

  flushVirtualQueues() {
    for (const [laneId, queue] of this.entryVirtualQueues.entries()) {
      while (queue.length > 0) {
        const nextEvent = queue[0];
        let routeSteps = nextEvent.routeSteps;
        let turnPlan = nextEvent.turnPlan;

        if (this.closedRoadIds.length > 0 && nextEvent.exitNodeId) {
          const rerouted = findShortestRoute(
            this.network,
            laneId,
            nextEvent.exitNodeId,
            this.closedRoadIds
          );
          if (rerouted) {
            routeSteps = rerouted.junctionSteps;
            turnPlan = rerouted.junctionSteps.map((s) => s.turn);
          }
        }

        const spawned = this.spawnVehicleOnLane(laneId, nextEvent.vehicleType, {
          id: nextEvent.id,
          spawnTime: nextEvent.scheduledTime,
          bodyColorKey: nextEvent.bodyColorKey,
          lightsActive: nextEvent.lightsActive,
          isManualEmergency: nextEvent.isManualEmergency,
          entryNodeId: nextEvent.entryNodeId,
          exitNodeId: nextEvent.exitNodeId,
          routeSteps,
          turnPlan,
        });

        if (!spawned) break;
        queue.shift();
      }
    }
  }

  consumeScheduledArrivalsNow() {
    this.consumeDemandSchedule();
    this.flushVirtualQueues();
  }

  sendAmbulance(options = {}) {
    if (!this.demandSchedule) return null;
    const event = this.demandSchedule.scheduleAmbulance(
      this.elapsedSeconds,
      options,
      this.scheduleCursor
    );
    if (!event) return null;
    this.consumeScheduledArrivalsNow();
    return this.vehicleById.get(event.id) || event;
  }

  updateVehicleWorldPose(vehicle) {
    if (vehicle.mode === 'junction' && vehicle.junction) {
      const pose = evaluateJunctionCurve(
        vehicle.junction.curve,
        vehicle.junction.arcMeters,
        this.pxPerMeter
      );
      const lat = vehicle.junction.lateralOffsetPx || 0;
      const rightX = -Math.sin(pose.angle);
      const rightY = Math.cos(pose.angle);
      vehicle.x = pose.x + rightX * lat;
      vehicle.y = pose.y + rightY * lat;
      vehicle.angle = pose.angle;
      return;
    }

    const lane = this.laneMap.get(vehicle.laneId);
    if (!lane) return;
    const distPx = vehicle.distanceMeters * this.pxPerMeter;
    const rightX = -lane.unitVector.y;
    const rightY = lane.unitVector.x;
    const lat = vehicle.lateralOffsetPx || 0;
    vehicle.x = lane.start.x + lane.unitVector.x * distPx + rightX * lat;
    vehicle.y = lane.start.y + lane.unitVector.y * distPx + rightY * lat;
    vehicle.angle = Math.atan2(lane.unitVector.y, lane.unitVector.x);
  }

  peekPlannedStep(vehicle, lane) {
    if (vehicle.routeSteps && vehicle.routeStepIndex < vehicle.routeSteps.length) {
      const step = vehicle.routeSteps[vehicle.routeStepIndex];
      if (step.inLaneId === lane.id) {
        return {
          outLane: this.laneMap.get(step.outLaneId) || null,
          turn: step.turn,
        };
      }
    }

    const turn =
      vehicle.routeQueue && vehicle.routeQueue.length > 0
        ? vehicle.routeQueue[0]
        : vehicle.routeTurn || 'straight';
    return {
      outLane: this.chooseNextLane(lane, turn),
      turn,
    };
  }

  consumePlannedStep(vehicle, lane) {
    const planned = this.peekPlannedStep(vehicle, lane);
    if (vehicle.routeSteps && vehicle.routeStepIndex < vehicle.routeSteps.length) {
      if (vehicle.routeSteps[vehicle.routeStepIndex].inLaneId === lane.id) {
        vehicle.routeStepIndex++;
      }
    } else if (vehicle.routeQueue && vehicle.routeQueue.length > 0) {
      vehicle.routeQueue.shift();
    }
    return planned;
  }

  canEnterOutboundLane(outLane, exitOffsetMeters, vehicle) {
    const occupants = this.junctionOccupants.get(outLane.from) || [];
    let reservedMeters = 0;
    for (const occ of occupants) {
      if (occ.vehicleId !== vehicle.id && occ.outLaneId === outLane.id && occ.inJunction) {
        reservedMeters += (occ.lengthMeters || vehicle.lengthMeters) + MIN_VEHICLE_GAP_METERS;
      }
    }

    const ordered = this.laneVehicles.get(outLane.id);
    if (!ordered || ordered.length === 0) {
      return outLane.lengthMeters - exitOffsetMeters >= reservedMeters + vehicle.lengthMeters;
    }
    const tailVehicle = ordered[ordered.length - 1];
    const tailRear = tailVehicle.distanceMeters - tailVehicle.halfLengthMeters;
    const requiredRear =
      exitOffsetMeters + reservedMeters + vehicle.lengthMeters + MIN_VEHICLE_GAP_METERS;
    return tailRear >= requiredRear;
  }

  getOccupantSweptFootprint(occ) {
    if (!occ.sweptRects) return [];
    const occVeh = this.vehicleById.get(occ.vehicleId);
    if (!occVeh) return [];
    if (!occ.inJunction) {
      const liveRect = getVehicleRect(occVeh, this.pxPerMeter);
      return [
        {
          ...liveRect,
          halfLengthPx: liveRect.halfLengthPx + SWEPT_PAD_PX,
          halfWidthPx: liveRect.halfWidthPx + SWEPT_PAD_PX,
        },
      ];
    }
    if (occVeh.mode === 'junction' && occVeh.junction) {
      const minArc = Math.max(0, occVeh.junction.arcMeters - occVeh.halfLengthMeters * 1.1);
      const remaining = occ.sweptRects.filter((r) => r.arcMeters >= minArc);
      const liveRect = getVehicleRect(occVeh, this.pxPerMeter);
      return [
        {
          ...liveRect,
          halfLengthPx: liveRect.halfLengthPx + SWEPT_PAD_PX,
          halfWidthPx: liveRect.halfWidthPx + SWEPT_PAD_PX,
        },
        ...remaining,
      ];
    }
    const liveRect = getVehicleRect(occVeh, this.pxPerMeter);
    return [
      {
        ...liveRect,
        halfLengthPx: liveRect.halfLengthPx + SWEPT_PAD_PX,
        halfWidthPx: liveRect.halfWidthPx + SWEPT_PAD_PX,
      },
      ...occ.sweptRects,
    ];
  }

  hasConflictingJunctionOccupant(
    nodeId,
    vehicle,
    inLane,
    outLane,
    includeSameLane = true,
    plannedTurn = null
  ) {
    const occupants = this.junctionOccupants.get(nodeId) || [];
    const turn = plannedTurn || classifyTurn(inLane, outLane, this.leftHandTraffic);
    const curveEntry = createJunctionCurve(
      inLane,
      outLane,
      this.pxPerMeter,
      vehicle.type,
      turn
    );
    const candidateSwept = buildCurveSweptRects(
      curveEntry.curve,
      vehicle.halfLengthMeters * this.pxPerMeter,
      vehicle.halfWidthPx,
      this.pxPerMeter,
      curveEntry.cacheKey
    );

    for (let oi = 0; oi < occupants.length; oi++) {
      const occ = occupants[oi];
      if (occ.vehicleId === vehicle.id) continue;
      const occVeh = this.vehicleById.get(occ.vehicleId);
      if (!occVeh) continue;

      if (occ.inJunction && occ.inLaneId === inLane.id && occ.turn === turn) {
        if (!includeSameLane) continue;
        if (
          occVeh.mode === 'junction' &&
          occVeh.junction &&
          occVeh.junction.arcMeters >=
            occVeh.halfLengthMeters + vehicle.halfLengthMeters + MIN_VEHICLE_GAP_METERS
        ) {
          const liveRect = getVehicleRect(occVeh, this.pxPerMeter);
          if (!rotatedRectsIntersect(candidateSwept[0], liveRect)) {
            continue;
          }
        }
        return true;
      }

      const occFootprint = this.getOccupantSweptFootprint(occ);
      if (sweptFootprintsConflict(candidateSwept, occFootprint)) {
        return true;
      }
    }

    // Also guard against sweeping into vehicles protruding past incoming stop lines or idling just outside exits
    const incoming = this.incomingLanesByNode.get(nodeId) || [];
    for (const lane of incoming) {
      const list = this.laneVehicles.get(lane.id) || [];
      for (const lv of list) {
        if (lv.id === vehicle.id) continue;
        const lvFront = lv.distanceMeters + lv.halfLengthMeters;
        if (lane.stopLineMeters !== null && lvFront < lane.stopLineMeters - 0.5) continue;
        const lvRect = getVehicleRect(lv, this.pxPerMeter);
        const padded = {
          ...lvRect,
          halfLengthPx: lvRect.halfLengthPx + SWEPT_PAD_PX,
          halfWidthPx: lvRect.halfWidthPx + SWEPT_PAD_PX,
        };
        if (sweptFootprintsConflict(candidateSwept, [padded])) {
          return true;
        }
      }
    }

    const outgoing = this.outgoingLanesByNode.get(nodeId) || [];
    for (const lane of outgoing) {
      const list = this.laneVehicles.get(lane.id) || [];
      for (const lv of list) {
        if (lv.id === vehicle.id) continue;
        const lvRear = lv.distanceMeters - lv.halfLengthMeters;
        if (lvRear > lane.entryOffsetFromEndMeters + 14.0) continue;
        if (lane.id === outLane.id && lvRear >= lane.entryOffsetFromEndMeters + vehicle.lengthMeters + MIN_VEHICLE_GAP_METERS) {
          continue;
        }
        const lvRect = getVehicleRect(lv, this.pxPerMeter);
        const padded = {
          ...lvRect,
          halfLengthPx: lvRect.halfLengthPx + SWEPT_PAD_PX,
          halfWidthPx: lvRect.halfWidthPx + SWEPT_PAD_PX,
        };
        if (sweptFootprintsConflict(candidateSwept, [padded])) {
          return true;
        }
      }
    }

    return false;
  }

  mustYieldOncomingStraight(nodeId, inLane) {
    const incoming = this.incomingLanesByNode.get(nodeId) || [];
    for (const oppLane of incoming) {
      if (oppLane.id === inLane.id) continue;
      const dot =
        oppLane.unitVector.x * inLane.unitVector.x + oppLane.unitVector.y * inLane.unitVector.y;
      if (dot > -0.7) continue;

      const oppSignal = this.getApproachSignal(oppLane.approachKey);
      if (oppSignal === 'red') continue;

      const oppVehicles = this.laneVehicles.get(oppLane.id) || [];
      for (const opp of oppVehicles) {
        const oppFront = opp.distanceMeters + opp.halfLengthMeters;
        const distToStop = (oppLane.stopLineMeters ?? oppLane.lengthMeters) - oppFront;
        if (distToStop > LEFT_TURN_YIELD_DISTANCE_METERS) continue;

        const oppPlanned = this.peekPlannedStep(opp, oppLane);
        if (oppPlanned.turn !== 'straight') continue;

        if (opp.speedMps > 0.6 || distToStop <= 2) {
          return true;
        }
      }
    }
    return false;
  }

  addJunctionOccupant(nodeId, entry) {
    const list = this.junctionOccupants.get(nodeId);
    if (!list) return;
    const existing = list.find((item) => item.vehicleId === entry.vehicleId);
    if (existing) {
      Object.assign(existing, entry);
      return;
    }
    list.push(entry);
  }

  removeJunctionOccupant(nodeId, vehicleId) {
    const list = this.junctionOccupants.get(nodeId);
    if (!list) return;
    const idx = list.findIndex((item) => item.vehicleId === vehicleId);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  getJunctionBlockReason(destNode, lane, vehicle, planned, includeSameLane = true) {
    if (!planned.outLane) return 'OTHER';
    const isHeavyRightTurn =
      (vehicle.type === 'bus' || vehicle.type === 'truck') && planned.turn === 'right';
    const exitOffset = isHeavyRightTurn
      ? Math.min(HEAVY_TURN_SETBACK_PX, planned.outLane.length * 0.42) / this.pxPerMeter
      : lane.entryOffsetFromEndMeters;

    if (!this.canEnterOutboundLane(planned.outLane, exitOffset, vehicle)) {
      return 'BOX';
    }
    if (
      this.hasConflictingJunctionOccupant(
        destNode.id,
        vehicle,
        lane,
        planned.outLane,
        includeSameLane,
        planned.turn
      )
    ) {
      return 'YIELD';
    }
    // Under LHT (India), right turns yield to oncoming straight traffic and left turns never yield
    const yieldTurn = this.leftHandTraffic ? 'right' : 'left';
    if (planned.turn === yieldTurn && this.mustYieldOncomingStraight(destNode.id, lane)) {
      return 'YIELD';
    }
    return null;
  }

  canProceedThroughJunction(destNode, lane, vehicle, planned) {
    return this.getJunctionBlockReason(destNode, lane, vehicle, planned) === null;
  }

  canBypassTurningLeader(destNode, lane, vehicle, leader, ordered = []) {
    if (!destNode || destNode.type !== 'intersection' || lane.stopLineMeters === null) return false;

    // Both full vehicle widths plus wall margins and inner gap must fit inside the lane
    const combinedWidth = leader.halfWidthPx * 2 + vehicle.halfWidthPx * 2;
    const minNeededWidth = combinedWidth + BYPASS_WALL_MARGIN_PX * 2 + BYPASS_INNER_GAP_PX;
    if (minNeededWidth > this.laneWidthPx) return false;

    if (leader.bypassTargetId) return false;
    if (ordered.some((v) => v.id !== vehicle.id && v.bypassTargetId === leader.id)) return false;

    const signalState = this.getApproachSignal(lane.approachKey);
    if (signalState === 'red' || signalState === 'yellow') return false;

    // Leader must be a turning vehicle stopped/waiting at the stop line
    const leaderFront = leader.distanceMeters + leader.halfLengthMeters;
    if (lane.stopLineMeters - leaderFront > 3.0 || leader.speedMps > 0.4) return false;

    const leaderPlanned = this.peekPlannedStep(leader, lane);
    if (leaderPlanned.turn !== 'left' && leaderPlanned.turn !== 'right') return false;

    // Follower must want to go straight and have a clear path through the junction
    const myPlanned = this.peekPlannedStep(vehicle, lane);
    if (myPlanned.turn !== 'straight') return false;

    return this.canProceedThroughJunction(destNode, lane, vehicle, myPlanned);
  }

  canAmbulancePassSlowLeader(destNode, lane, ambulance, leader, ordered = []) {
    if (ambulance.type !== 'ambulance') return false;
    if (leader.type === 'ambulance' || leader.bypassTargetId) return false;

    const combinedWidth = leader.halfWidthPx * 2 + ambulance.halfWidthPx * 2;
    const minNeededWidth = combinedWidth + BYPASS_WALL_MARGIN_PX * 2 + BYPASS_INNER_GAP_PX;
    if (minNeededWidth > this.laneWidthPx) return false;

    if (ordered.some((v) => v.id !== ambulance.id && v.bypassTargetId === leader.id)) {
      return false;
    }

    // Must not overtake into a red or yellow signal or crowded leader cluster
    if (destNode && destNode.type === 'intersection' && lane.stopLineMeters !== null) {
      const signalState = this.getApproachSignal(lane.approachKey);
      if (signalState === 'red' || signalState === 'yellow') return false;
    }

    const leaderFront = leader.distanceMeters + leader.halfLengthMeters;
    const leaderRear = leader.distanceMeters - leader.halfLengthMeters;
    const clearZoneFront = leaderFront + ambulance.lengthMeters + MIN_VEHICLE_GAP_METERS;
    const clearZoneRear = leaderRear - ambulance.lengthMeters - MIN_VEHICLE_GAP_METERS;

    for (const other of ordered) {
      if (other.id === ambulance.id || other.id === leader.id) continue;
      const oFront = other.distanceMeters + other.halfLengthMeters;
      const oRear = other.distanceMeters - other.halfLengthMeters;
      if (oFront >= clearZoneRear && oRear <= clearZoneFront) {
        return false;
      }
    }

    // Only pass slower narrow vehicles when the ambulance wants more speed
    if (leader.speedMps > ambulance.maxSpeedMps - 1.8 && leader.speedMps > 0.5) {
      return false;
    }

    const myPlanned = this.peekPlannedStep(ambulance, lane);
    if (destNode && destNode.type === 'intersection' && lane.stopLineMeters !== null) {
      const roomBeforeStop = lane.stopLineMeters - leaderFront;
      if (roomBeforeStop < ambulance.lengthMeters + MIN_VEHICLE_GAP_METERS) {
        return (
          myPlanned.turn === 'straight' &&
          this.canProceedThroughJunction(destNode, lane, ambulance, myPlanned)
        );
      }
    }

    return true;
  }

  stepLaneVehicle(vehicle, indexInLane, ordered, dt) {
    const lane = this.laneMap.get(vehicle.laneId);
    const frontBumper = vehicle.distanceMeters + vehicle.halfLengthMeters;
    const rearBumper = vehicle.distanceMeters - vehicle.halfLengthMeters;
    const destNode = this.nodeMap.get(lane.to);
    const dyn = {
      maxSpeed: vehicle.maxSpeedMps ?? VEHICLE_MAX_SPEED_MPS,
      maxAccel: vehicle.maxAccelMps2 ?? VEHICLE_ACCELERATION_MPS2,
      comfortDecel: vehicle.comfortDecelMps2 ?? IDM_COMFORTABLE_DECEL_MPS2,
      maxBrake: vehicle.maxBrakeMps2 ?? IDM_MAX_BRAKE_MPS2,
      timeHeadway: vehicle.timeHeadwaySeconds ?? IDM_TIME_HEADWAY_SECONDS,
    };

    let planned = null;
    let curveStartDistance = lane.lengthMeters - lane.entryOffsetFromEndMeters;
    if (destNode && destNode.type === 'intersection') {
      planned = this.peekPlannedStep(vehicle, lane);
      if ((vehicle.type === 'bus' || vehicle.type === 'truck') && planned.turn === 'right') {
        const heavySetbackM = Math.min(HEAVY_TURN_SETBACK_PX, lane.length * 0.42) / this.pxPerMeter;
        curveStartDistance = lane.lengthMeters - heavySetbackM;
      }
    }

    // Hold turning leader still if a slim follower is actively bypassing beside it (on lane or just entering junction)
    const activeBypasserOnLane = ordered.find(
      (other) =>
        other.id !== vehicle.id &&
        other.bypassTargetId === vehicle.id &&
        other.distanceMeters - other.halfLengthMeters <= frontBumper + 0.6
    );
    const activeBypasserInJunction =
      !activeBypasserOnLane && destNode && destNode.type === 'intersection'
        ? this.vehicles.find(
            (other) =>
              other.mode === 'junction' &&
              other.junction &&
              other.junction.bypassTargetId === vehicle.id &&
              other.junction.arcMeters < other.lengthMeters + 2.0
          )
        : null;
    const activeBypasser = activeBypasserOnLane || activeBypasserInJunction;

    // Find effective blocking leader ahead (skipping a stopped turning leader or narrow slow vehicle only if overlap-free)
    let effectiveLeader = null;
    for (let li = indexInLane - 1; li >= 0; li--) {
      const candidate = ordered[li];
      const candRear = candidate.distanceMeters - candidate.halfLengthMeters;
      const candFront = candidate.distanceMeters + candidate.halfLengthMeters;

      const isBypassingTurning =
        vehicle.bypassTargetId === candidate.id ||
        this.canBypassTurningLeader(destNode, lane, vehicle, candidate, ordered);
      const isAmbulancePassing =
        !isBypassingTurning &&
        this.canAmbulancePassSlowLeader(destNode, lane, vehicle, candidate, ordered);

      if (isBypassingTurning || isAmbulancePassing) {
        vehicle.bypassTargetId = candidate.id;
        const latSep =
          Math.abs((vehicle.lateralOffsetPx || 0) - (candidate.lateralOffsetPx || 0)) -
          (vehicle.halfWidthPx + candidate.halfWidthPx);
        const alreadyAlongside = frontBumper > candRear - 0.1 && rearBumper <= candFront + 0.6;
        if (alreadyAlongside || latSep >= 0.8) {
          continue;
        }
      }
      effectiveLeader = candidate;
      break;
    }

    // If lead vehicle on this lane is inside the junction, follow its tail smoothly via IDM
    if (!effectiveLeader && destNode && destNode.type === 'intersection') {
      const occupants = this.junctionOccupants.get(destNode.id) || [];
      let closestArc = Infinity;
      for (const occ of occupants) {
        if (!occ.inJunction || occ.inLaneId !== lane.id || occ.vehicleId === vehicle.id) continue;
        const occVeh = this.vehicles.find((v) => v.id === occ.vehicleId);
        if (occVeh && occVeh.mode === 'junction' && occVeh.junction && occVeh.junction.arcMeters < closestArc) {
          closestArc = occVeh.junction.arcMeters;
          effectiveLeader = {
            distanceMeters: curveStartDistance + occVeh.junction.arcMeters,
            halfLengthMeters: occVeh.halfLengthMeters,
            speedMps: occVeh.speedMps,
            stoppedAtSignal: false,
          };
        }
      }
    }

    const constraints = [];
    let leaderConstraint = null;
    if (effectiveLeader) {
      const leaderRear = effectiveLeader.distanceMeters - effectiveLeader.halfLengthMeters;
      const leaderGap = leaderRear - frontBumper;
      leaderConstraint = {
        gapMeters: leaderGap,
        leaderSpeed: effectiveLeader.speedMps,
        minGapMeters: MIN_VEHICLE_GAP_METERS,
        reason: 'LEADER',
      };
      constraints.push(leaderConstraint);
    }

    let desiredSpeed = dyn.maxSpeed;
    let turnAccelCap = null;
    let stopConstraint = null;
    let hasHardBlock = false;

    if (
      activeBypasser &&
      vehicle.speedMps <= 0.4 &&
      destNode &&
      destNode.type === 'intersection'
    ) {
      stopConstraint = {
        gapMeters: 0.05,
        leaderSpeed: 0,
        minGapMeters: 0.05,
        reason: 'YIELD',
      };
      constraints.push(stopConstraint);
      hasHardBlock = true;
    }

    if (destNode && destNode.type === 'intersection' && lane.stopLineMeters !== null) {
      planned = planned || this.peekPlannedStep(vehicle, lane);
      const signalState = this.getApproachSignal(lane.approachKey);

      if (
        signalState !== 'yellow' ||
        (vehicle.yellowChoice && vehicle.yellowChoice.approachKey !== lane.approachKey)
      ) {
        vehicle.yellowChoice = null;
      }

      const beforeStopLine = frontBumper <= lane.stopLineMeters + 0.1;
      let signalBlocks = false;
      if (signalState === 'red') {
        signalBlocks = true;
      } else if (beforeStopLine && signalState === 'yellow') {
        if (!vehicle.yellowChoice || vehicle.yellowChoice.approachKey !== lane.approachKey) {
          const distToStop = Math.max(0, lane.stopLineMeters - frontBumper);
          const comfortStopDist =
            (vehicle.speedMps * vehicle.speedMps) / (2 * dyn.comfortDecel) +
            (vehicle.speedMps > 2.5 ? 0.3 : 0.05);
          vehicle.yellowChoice = {
            approachKey: lane.approachKey,
            action: distToStop >= comfortStopDist ? 'stop' : 'go',
          };
        }
        signalBlocks = vehicle.yellowChoice.action === 'stop';
      }

      const junctionReason =
        beforeStopLine && signalBlocks
          ? null
          : this.getJunctionBlockReason(destNode, lane, vehicle, planned, !beforeStopLine);

      if (beforeStopLine && (signalBlocks || junctionReason !== null)) {
        stopConstraint = {
          gapMeters: lane.stopLineMeters - frontBumper,
          leaderSpeed: 0,
          minGapMeters: 0.5,
          reason: signalBlocks ? 'RED' : junctionReason,
        };
        constraints.push(stopConstraint);
        hasHardBlock = true;
      } else if (!beforeStopLine && (signalBlocks || junctionReason !== null)) {
        const alreadyInJunctionOcc = (this.junctionOccupants.get(destNode.id) || []).some(
          (occ) => occ.vehicleId === vehicle.id
        );
        if (!alreadyInJunctionOcc || signalBlocks) {
          stopConstraint = {
            gapMeters: 0.05,
            leaderSpeed: 0,
            minGapMeters: 0.05,
            reason: signalBlocks ? 'RED' : junctionReason,
          };
          constraints.push(stopConstraint);
          hasHardBlock = true;
        }
      }

      // Smoothly pre-slow before entering left (5 m/s) or right (4 m/s) turns
      const turnCap = getTurnSpeedCap(planned.turn, dyn.maxSpeed);
      if (turnCap < dyn.maxSpeed) {
        const distToTurn = Math.max(0, curveStartDistance - vehicle.distanceMeters);
        const preSlowDist =
          Math.max(0, vehicle.speedMps * vehicle.speedMps - turnCap * turnCap) /
            (2 * dyn.comfortDecel * 0.85) +
          4.0;
        if (distToTurn <= preSlowDist) {
          desiredSpeed = turnCap;
          if (vehicle.speedMps > turnCap) {
            const reqBrake =
              (vehicle.speedMps * vehicle.speedMps - turnCap * turnCap) /
              (2 * Math.max(0.8, distToTurn));
            turnAccelCap = -Math.min(dyn.maxBrake, Math.max(dyn.comfortDecel * 0.5, reqBrake));
          }
        }
      }
    }

    const rawAccel = computeIdmAcceleration(
      vehicle.speedMps,
      desiredSpeed,
      dyn,
      constraints,
      turnAccelCap
    );

    let limitReason = null;
    const leaderAccel = leaderConstraint
      ? computeIdmAcceleration(vehicle.speedMps, desiredSpeed, dyn, [leaderConstraint], turnAccelCap)
      : Infinity;
    const stopAccel = stopConstraint
      ? computeIdmAcceleration(vehicle.speedMps, desiredSpeed, dyn, [stopConstraint], turnAccelCap)
      : Infinity;
    if (stopConstraint && stopAccel <= leaderAccel && (stopAccel < -0.1 || stopConstraint.gapMeters <= 3.0)) {
      limitReason = stopConstraint.reason;
    } else if (
      leaderConstraint &&
      (leaderAccel < -0.1 || leaderConstraint.gapMeters <= MIN_VEHICLE_GAP_METERS + 2.5)
    ) {
      limitReason = 'LEADER';
    }

    // Reaction time (~0.8 s): stopped vehicles wait before accelerating after light turns green or leader pulls ahead
    let nextSpeed = vehicle.speedMps;
    if (hasHardBlock || rawAccel <= 0.05) {
      if (vehicle.speedMps <= 0.15) {
        vehicle.wasStopped = true;
        vehicle.reactionCleared = false;
        vehicle.reactionTimer = VEHICLE_REACTION_TIME_SECONDS;
      }
      nextSpeed = Math.max(0, vehicle.speedMps + Math.min(0, rawAccel) * dt);
    } else if (vehicle.wasStopped && !vehicle.reactionCleared) {
      if (vehicle.reactionTimer > 0) {
        vehicle.reactionTimer = Math.max(0, vehicle.reactionTimer - dt);
        nextSpeed = Math.max(0, vehicle.speedMps - dyn.comfortDecel * dt);
        if (!limitReason && vehicle.stopReason) {
          limitReason = vehicle.stopReason;
        }
      } else {
        vehicle.reactionCleared = true;
        nextSpeed = Math.max(0, vehicle.speedMps + rawAccel * dt);
      }
    } else {
      if (vehicle.speedMps > 0.3) {
        vehicle.wasStopped = false;
        vehicle.reactionCleared = false;
      }
      nextSpeed = Math.max(0, vehicle.speedMps + rawAccel * dt);
    }

    vehicle.speedMps = nextSpeed;
    let nextDistance = vehicle.distanceMeters + vehicle.speedMps * dt;

    // Physical non-overlap position guard without instantaneous speed reset
    if (effectiveLeader) {
      const leaderRear = effectiveLeader.distanceMeters - effectiveLeader.halfLengthMeters;
      const absMaxCenter = leaderRear - 0.25 - vehicle.halfLengthMeters;
      if (nextDistance > absMaxCenter) {
        nextDistance = Math.max(vehicle.distanceMeters, absMaxCenter);
      }
    }

    vehicle.distanceMeters = nextDistance;

    // Keep bypassed & bypassing vehicles strictly inside lane bounds
    const laneHalf = this.laneWidthPx * 0.5;
    let targetLat = 0;
    if (vehicle.bypassTargetId) {
      const target = ordered.find((v) => v.id === vehicle.bypassTargetId);
      const currRear = vehicle.distanceMeters - vehicle.halfLengthMeters;
      if (target && currRear <= target.distanceMeters + target.halfLengthMeters + 0.6) {
        const targetPlanned = this.peekPlannedStep(target, lane);
        let shiftDir;
        if (vehicle.type === 'ambulance') {
          shiftDir = this.leftHandTraffic ? 1 : -1;
        } else {
          shiftDir = targetPlanned.turn === 'left' ? 1 : -1;
        }
        targetLat = shiftDir * Math.max(0, laneHalf - vehicle.halfWidthPx - BYPASS_WALL_MARGIN_PX);
      } else {
        vehicle.bypassTargetId = null;
      }
    } else if (activeBypasser) {
      let shiftDir;
      if (activeBypasser.type === 'ambulance') {
        shiftDir = this.leftHandTraffic ? -1 : 1;
      } else {
        const myPlanned = planned || this.peekPlannedStep(vehicle, lane);
        shiftDir = myPlanned.turn === 'left' ? -1 : 1;
      }
      targetLat = shiftDir * Math.max(0, laneHalf - vehicle.halfWidthPx - BYPASS_WALL_MARGIN_PX);
    }
    const latDiff = targetLat - (vehicle.lateralOffsetPx || 0);
    vehicle.lateralOffsetPx = (vehicle.lateralOffsetPx || 0) + latDiff * Math.min(1, dt * 12);

    if (vehicle.speedMps <= this.metrics.queueSpeedThresholdMps) {
      vehicle.stopReason = limitReason || 'OTHER';
    } else {
      vehicle.stopReason = null;
    }

    vehicle.stoppedAtSignal =
      vehicle.speedMps <= 0.15 &&
      lane.stopLineMeters !== null &&
      (limitReason === 'RED' ||
        limitReason === 'BOX' ||
        limitReason === 'YIELD' ||
        (effectiveLeader !== null && effectiveLeader.stoppedAtSignal));

    if (vehicle.clearingJunction) {
      const rearBumper = vehicle.distanceMeters - vehicle.halfLengthMeters;
      if (rearBumper >= vehicle.clearingJunction.exitOffsetMeters) {
        this.removeJunctionOccupant(vehicle.clearingJunction.nodeId, vehicle.id);
        vehicle.clearingJunction = null;
      }
    }

    if (destNode && destNode.type === 'intersection' && lane.stopLineMeters !== null) {
      const stepPlan = planned || this.peekPlannedStep(vehicle, lane);
      const signalState = this.getApproachSignal(lane.approachKey);
      const pastStopLine = vehicle.distanceMeters + vehicle.halfLengthMeters > lane.stopLineMeters + 0.1;
      const alreadyClaimed = (this.junctionOccupants.get(destNode.id) || []).some(
        (occ) => occ.vehicleId === vehicle.id
      );
      const canClaim =
        pastStopLine &&
        stepPlan.outLane &&
        signalState !== 'red' &&
        !hasHardBlock &&
        (alreadyClaimed || this.getJunctionBlockReason(destNode, lane, vehicle, stepPlan, false) === null);

      if (canClaim) {
        const curveEntry = createJunctionCurve(
          lane,
          stepPlan.outLane,
          this.pxPerMeter,
          vehicle.type,
          stepPlan.turn
        );
        const sweptRects = buildCurveSweptRects(
          curveEntry.curve,
          vehicle.halfLengthMeters * this.pxPerMeter,
          vehicle.halfWidthPx,
          this.pxPerMeter,
          curveEntry.cacheKey
        );
        this.addJunctionOccupant(destNode.id, {
          vehicleId: vehicle.id,
          inLaneId: lane.id,
          outLaneId: stepPlan.outLane.id,
          turn: stepPlan.turn,
          halfLengthMeters: vehicle.halfLengthMeters,
          halfWidthPx: vehicle.halfWidthPx,
          lengthMeters: vehicle.lengthMeters,
          inJunction: true,
          curve: curveEntry.curve,
          sweptRects,
        });
      } else if (vehicle.mode === 'lane') {
        this.removeJunctionOccupant(destNode.id, vehicle.id);
      }
    }

    if (destNode && destNode.type === 'entry_exit') {
      if (vehicle.distanceMeters - vehicle.halfLengthMeters >= lane.lengthMeters) {
        return 'despawn';
      }
      return 'keep';
    }

    if (vehicle.distanceMeters >= curveStartDistance) {
      const stepPlan = planned || this.peekPlannedStep(vehicle, lane);
      const lateBlockReason = this.getJunctionBlockReason(destNode, lane, vehicle, stepPlan, true);
      if (lateBlockReason !== null) {
        this.removeJunctionOccupant(destNode.id, vehicle.id);
        vehicle.distanceMeters = Math.min(vehicle.distanceMeters, curveStartDistance);
        vehicle.speedMps = Math.max(0, vehicle.speedMps - dyn.maxBrake * dt);
        vehicle.stoppedAtSignal = vehicle.speedMps <= 0.15;
        vehicle.stopReason =
          vehicle.speedMps <= this.metrics.queueSpeedThresholdMps ? lateBlockReason : null;
        return 'keep';
      }

      const { outLane, turn } = this.consumePlannedStep(vehicle, lane);
      if (!outLane) return 'despawn';

      const { curve, exitOffsetFromStartMeters, cacheKey } = createJunctionCurve(
        lane,
        outLane,
        this.pxPerMeter,
        vehicle.type,
        turn
      );
      const sweptRects = buildCurveSweptRects(
        curve,
        vehicle.halfLengthMeters * this.pxPerMeter,
        vehicle.halfWidthPx,
        this.pxPerMeter,
        cacheKey
      );
      this.addJunctionOccupant(destNode.id, {
        vehicleId: vehicle.id,
        inLaneId: lane.id,
        outLaneId: outLane.id,
        turn,
        halfLengthMeters: vehicle.halfLengthMeters,
        halfWidthPx: vehicle.halfWidthPx,
        lengthMeters: vehicle.lengthMeters,
        inJunction: true,
        curve,
        sweptRects,
      });

      const overshoot = vehicle.distanceMeters - curveStartDistance;
      const carryLateralPx = turn === 'straight' ? vehicle.lateralOffsetPx || 0 : 0;
      const carryBypassId = turn === 'straight' && carryLateralPx !== 0 ? vehicle.bypassTargetId : null;
      ordered.splice(indexInLane, 1);

      vehicle.mode = 'junction';
      vehicle.lateralOffsetPx = 0;
      vehicle.bypassTargetId = null;
      vehicle.yellowChoice = null;
      vehicle.wasStopped = false;
      vehicle.reactionCleared = false;
      vehicle.reactionTimer = 0;
      vehicle.stoppedAtSignal = false;
      vehicle.stopReason = null;
      vehicle.junction = {
        nodeId: destNode.id,
        outLaneId: outLane.id,
        turn,
        curve,
        arcMeters: overshoot,
        exitOffsetFromStartMeters,
        lateralOffsetPx: carryLateralPx,
        bypassTargetId: carryBypassId,
      };
      return 'moved_to_junction';
    }

    return 'keep';
  }

  stepJunctionVehicle(vehicle, dt) {
    const j = vehicle.junction;
    if (!j) return 'keep';

    const dyn = {
      maxSpeed: vehicle.maxSpeedMps ?? VEHICLE_MAX_SPEED_MPS,
      maxAccel: vehicle.maxAccelMps2 ?? VEHICLE_ACCELERATION_MPS2,
      comfortDecel: vehicle.comfortDecelMps2 ?? IDM_COMFORTABLE_DECEL_MPS2,
      maxBrake: vehicle.maxBrakeMps2 ?? IDM_MAX_BRAKE_MPS2,
      timeHeadway: vehicle.timeHeadwaySeconds ?? IDM_TIME_HEADWAY_SECONDS,
    };
    const turnCap = getTurnSpeedCap(j.turn, dyn.maxSpeed);
    const rawAccel = computeIdmAcceleration(vehicle.speedMps, turnCap, dyn, []);
    vehicle.speedMps = Math.max(0, vehicle.speedMps + rawAccel * dt);
    j.arcMeters += vehicle.speedMps * dt;

    if (j.lateralOffsetPx && j.arcMeters > vehicle.lengthMeters + 1.5) {
      j.lateralOffsetPx += (0 - j.lateralOffsetPx) * Math.min(1, dt * 10);
      if (Math.abs(j.lateralOffsetPx) < 0.05) j.lateralOffsetPx = 0;
    }

    if (j.arcMeters >= j.curve.lengthMeters) {
      const overflow = j.arcMeters - j.curve.lengthMeters;
      const outLaneId = j.outLaneId;

      vehicle.mode = 'lane';
      vehicle.laneId = outLaneId;
      vehicle.distanceMeters = j.exitOffsetFromStartMeters + overflow;
      vehicle.lateralOffsetPx = j.lateralOffsetPx || 0;
      vehicle.clearingJunction = {
        nodeId: j.nodeId,
        exitOffsetMeters: j.exitOffsetFromStartMeters,
      };
      vehicle.junction = null;

      const list = this.junctionOccupants.get(j.nodeId) || [];
      const occ = list.find((item) => item.vehicleId === vehicle.id);
      if (occ) {
        occ.inJunction = false;
      }

      const rearBumper = vehicle.distanceMeters - vehicle.halfLengthMeters;
      if (rearBumper >= vehicle.clearingJunction.exitOffsetMeters) {
        this.removeJunctionOccupant(j.nodeId, vehicle.id);
        vehicle.clearingJunction = null;
      }

      const outList = this.laneVehicles.get(outLaneId);
      outList.push(vehicle);
      outList.sort((a, b) => b.distanceMeters - a.distanceMeters);
    }

    return 'keep';
  }

  warmStart(durationSeconds = WARM_START_SECONDS, dtSeconds = FIXED_SIM_STEP_SECONDS) {
    const steps = Math.max(0, Math.round(durationSeconds / dtSeconds));
    for (let i = 0; i < steps; i++) {
      this.step(dtSeconds);
    }
  }

  step(dtSeconds) {
    if (dtSeconds <= 0) return;
    this.elapsedSeconds += dtSeconds;

    if (this.signalController && typeof this.signalController.update === 'function') {
      this.signalController.update(this, dtSeconds);
    }

    this.consumeDemandSchedule();
    this.flushVirtualQueues();

    const toRemove = [];

    for (const vehicle of this.vehicles) {
      if (vehicle.mode === 'junction') {
        this.stepJunctionVehicle(vehicle, dtSeconds);
      }
    }

    for (const ordered of this.laneVehicles.values()) {
      for (let i = 0; i < ordered.length; ) {
        const vehicle = ordered[i];
        const result = this.stepLaneVehicle(vehicle, i, ordered, dtSeconds);
        if (result === 'despawn') {
          ordered.splice(i, 1);
          toRemove.push(vehicle);
        } else if (result === 'moved_to_junction') {
          // Removed from ordered; keep index i
        } else {
          i++;
        }
      }
      // Keep ordered sorted front-to-back in case a straight vehicle bypassed a stopped turner
      ordered.sort((a, b) => b.distanceMeters - a.distanceMeters);
    }

    if (toRemove.length > 0) {
      const removedIds = new Set(toRemove.map((v) => v.id));
      for (const vehicle of toRemove) {
        this.completedCount++;
        this.metrics.recordVehicleExit(vehicle, this.elapsedSeconds);
      }
      for (const nodeId of this.junctionOccupants.keys()) {
        for (const vid of removedIds) {
          this.removeJunctionOccupant(nodeId, vid);
        }
      }
      for (const vid of removedIds) {
        this.vehicleById.delete(vid);
      }
      this.vehicles = this.vehicles.filter((v) => !removedIds.has(v.id));
    }

    let completelyStoppedCount = 0;
    for (const vehicle of this.vehicles) {
      this.updateVehicleWorldPose(vehicle);
      if (vehicle.speedMps <= 0.15) {
        completelyStoppedCount++;
      }
    }

    this.metrics.recordStep(this, dtSeconds);

    if (this.vehicles.length > 0 && completelyStoppedCount === this.vehicles.length) {
      this.stuckTimerSeconds += dtSeconds;
      if (this.stuckTimerSeconds >= GRIDLOCK_TIMEOUT_SECONDS && !this.gridlockWarned) {
        console.warn(
          `[UrbanFlow] Gridlock warning: all ${this.vehicles.length} vehicles have been stopped for ${this.stuckTimerSeconds.toFixed(1)}s at t=${this.elapsedSeconds.toFixed(1)}s.`
        );
        this.gridlockWarned = true;
      }
    } else {
      this.stuckTimerSeconds = 0;
      this.gridlockWarned = false;
    }
  }

  getPreemptedJunctions() {
    if (this.signalController && typeof this.signalController.getPreemptionStates === 'function') {
      return this.signalController.getPreemptionStates();
    }
    return {};
  }

  getMetricsSummary() {
    return this.metrics.getSummary(this);
  }

  getStopReasonCounts() {
    const counts = {
      RED: 0,
      LEADER: 0,
      BOX: 0,
      YIELD: 0,
      OTHER: 0,
      total: 0,
    };
    for (const vehicle of this.vehicles) {
      if (vehicle.stopReason && vehicle.stopReason in counts) {
        counts[vehicle.stopReason]++;
        counts.total++;
      } else if (vehicle.speedMps <= this.metrics.queueSpeedThresholdMps) {
        counts.OTHER++;
        counts.total++;
      }
    }
    return counts;
  }
}
