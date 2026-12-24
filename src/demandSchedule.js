/**
 * ============================================================================
 * SHARED READ-ONLY DEMAND SCHEDULE (Seeded Arrival Events + Turn Plans)
 * ============================================================================
 * Pre-generates the full stream of vehicle arrival events from a dedicated RNG
 * stream completely separate from vehicle physics or signal randomness.
 * Both simulations share the same frozen read-only event list so fixed and
 * smart controllers always face identical traffic, including ambulances and
 * future scripted events.
 */
import {
  CITY_SEED,
  RANDOM_SCENARIO_WEIGHT_RANGE,
  TRAFFIC_DENSITY_VPM,
  TRAFFIC_SCENARIOS,
  VEHICLE_BODY_COLOR_KEYS,
  VEHICLE_TYPE_WEIGHTS,
} from './settings.js';
import { createSeededRng } from './rng.js';
import { VEHICLE_TYPES } from './vehicleSprites.js';
import { findShortestRoute } from './routing.js';

const EDGE_DISPLAY_ORDER = { north: 0, south: 1, west: 2, east: 3 };
const EDGE_SHORT_PREFIX = { north: 'N', south: 'S', west: 'W', east: 'E' };
const scenarioRouteCache = new WeakMap();

export function getScenarioById(scenarioId = 'balanced') {
  return TRAFFIC_SCENARIOS.find((s) => s.id === scenarioId) || TRAFFIC_SCENARIOS[0];
}

function classifyRouteDirection(route) {
  if (!route || !route.junctionSteps || route.junctionSteps.length === 0) {
    return 'straight';
  }
  let lefts = 0;
  let rights = 0;
  for (const step of route.junctionSteps) {
    if (step.turn === 'left') lefts++;
    else if (step.turn === 'right') rights++;
  }
  if (lefts > rights) return 'left';
  if (rights > lefts) return 'right';
  return 'straight';
}

function formatEntryShortLabel(node) {
  const prefix = EDGE_SHORT_PREFIX[node.edge] || 'X';
  const index = typeof node.col === 'number' ? node.col + 1 : typeof node.row === 'number' ? node.row + 1 : 1;
  return `${prefix}${index}`;
}

function getCachedEntryCandidates(network, entrySpecs, closedRoadIds) {
  const closedKey = [...closedRoadIds].sort().join(',');
  let netMap = scenarioRouteCache.get(network);
  if (!netMap) {
    netMap = new Map();
    scenarioRouteCache.set(network, netMap);
  }
  if (netMap.has(closedKey)) {
    return netMap.get(closedKey);
  }

  const byEntryLane = new Map();
  for (const spec of entrySpecs) {
    const all = [];
    const byTurn = { straight: [], left: [], right: [] };
    for (const exitNode of spec.exits) {
      const route = findShortestRoute(network, spec.entryLaneId, exitNode.id, closedRoadIds);
      if (!route) continue;
      const category = classifyRouteDirection(route);
      const item = { exitNode, route, category };
      all.push(item);
      if (byTurn[category]) {
        byTurn[category].push(item);
      }
    }
    byEntryLane.set(spec.entryLaneId, { all, byTurn });
  }

  netMap.set(closedKey, byEntryLane);
  return byEntryLane;
}

/**
 * Resolves a scenario preset + seed into scaled per-entry arrival rates (whose
 * total across all entries matches `densityVpm * entryCount` over `refHorizonSeconds`)
 * and normalized arrival shares for display.
 */
export function resolveScenarioProfile(
  network,
  scenarioId = 'balanced',
  seed = CITY_SEED + 500,
  densityVpm = TRAFFIC_DENSITY_VPM,
  refHorizonSeconds = 600
) {
  const scenario = getScenarioById(scenarioId);
  const entrySpecs = collectEntrySpecs(network);
  const entryCount = Math.max(1, entrySpecs.length);
  const safeHorizon = Math.max(60, refHorizonSeconds);
  const randomWeightRng = scenario.isRandomWeights ? createSeededRng(seed + 1701) : null;
  const minW = RANDOM_SCENARIO_WEIGHT_RANGE.min;
  const maxW = RANDOM_SCENARIO_WEIGHT_RANGE.max;
  const burst = scenario.burst ? { ...scenario.burst } : null;

  const rawEntries = entrySpecs.map((spec) => {
    let rawWeight;
    if (randomWeightRng) {
      rawWeight = minW + randomWeightRng() * (maxW - minW);
    } else {
      const edgeMult = scenario.edgeMultipliers?.[spec.edge] ?? 1.0;
      const nodeMult = scenario.entryMultipliers?.[spec.nodeId] ?? 1.0;
      rawWeight = Math.max(0.05, edgeMult * nodeMult);
    }

    let timeAvgWeight = rawWeight;
    let isBurst = false;
    if (burst && burst.entryId === spec.nodeId) {
      isBurst = true;
      const overlap = Math.max(
        0,
        Math.min(safeHorizon, burst.startSeconds + burst.durationSeconds) -
          Math.max(0, burst.startSeconds)
      );
      timeAvgWeight = rawWeight * (1 + (burst.multiplier - 1) * (overlap / safeHorizon));
    }

    return {
      nodeId: spec.nodeId,
      entryLaneId: spec.entryLaneId,
      edge: spec.edge,
      shortLabel: spec.shortLabel,
      rawWeight,
      timeAvgWeight,
      isBurst,
    };
  });

  const sumAvgWeights = rawEntries.reduce((s, item) => s + item.timeAvgWeight, 0) || 1;
  const totalTargetVpm = entryCount * Math.max(0.1, densityVpm);
  const scaleFactor = totalTargetVpm / sumAvgWeights;

  const entryRates = new Map();
  const profileEntries = rawEntries.map((item) => {
    const baseVpm = item.rawWeight * scaleFactor;
    const effectiveVpm = item.timeAvgWeight * scaleFactor;
    const arrivalShare = item.timeAvgWeight / sumAvgWeights;
    entryRates.set(item.nodeId, {
      baseVpm,
      effectiveVpm,
      isBurst: item.isBurst,
    });
    return Object.freeze({
      nodeId: item.nodeId,
      shortLabel: item.shortLabel,
      edge: item.edge,
      rawWeight: Number(item.rawWeight.toFixed(3)),
      baseVpm: Number(baseVpm.toFixed(3)),
      effectiveVpm: Number(effectiveVpm.toFixed(3)),
      arrivalShare,
      isBurst: item.isBurst,
    });
  });

  return {
    scenario,
    burst,
    entries: Object.freeze(profileEntries),
    entryRates,
    totalTargetVpm,
  };
}

export function pickSeededVehicleType(rng, weights = VEHICLE_TYPE_WEIGHTS) {
  const candidates = [];
  let totalWeight = 0;
  for (const type of VEHICLE_TYPES) {
    const w = Math.max(0, weights[type] ?? 0);
    if (w > 0) {
      candidates.push({ type, weight: w });
      totalWeight += w;
    }
  }
  if (totalWeight <= 0) {
    return VEHICLE_TYPES[0];
  }
  let roll = rng() * totalWeight;
  for (const item of candidates) {
    roll -= item.weight;
    if (roll <= 0) return item.type;
  }
  return candidates[candidates.length - 1].type;
}

export function pickSeededBodyColorKey(type, rng) {
  if (type === 'ambulance') return 'vehicleAmbulanceBody';
  const pool = type.startsWith('car_')
    ? VEHICLE_BODY_COLOR_KEYS.car
    : VEHICLE_BODY_COLOR_KEYS[type] || VEHICLE_BODY_COLOR_KEYS.car;
  return pool[Math.floor(rng() * pool.length)];
}

function freezeRouteSteps(route) {
  if (!route || !Array.isArray(route.junctionSteps)) {
    return Object.freeze([]);
  }
  return Object.freeze(
    route.junctionSteps.map((step) =>
      Object.freeze({
        nodeId: step.nodeId,
        inLaneId: step.inLaneId,
        outLaneId: step.outLaneId,
        turn: step.turn,
      })
    )
  );
}

function freezeTurnPlan(route) {
  if (!route || !Array.isArray(route.junctionSteps)) {
    return Object.freeze([]);
  }
  return Object.freeze(route.junctionSteps.map((step) => step.turn));
}

function buildFrozenEvent(spec) {
  return Object.freeze({
    id: spec.id,
    scheduledTime: spec.scheduledTime,
    entryNodeId: spec.entryNodeId,
    entryLaneId: spec.entryLaneId,
    vehicleType: spec.vehicleType,
    bodyColorKey: spec.bodyColorKey,
    exitNodeId: spec.exitNodeId,
    turnPlan: spec.turnPlan,
    routeSteps: spec.routeSteps,
    lightsActive: Boolean(spec.lightsActive),
    isManualEmergency: Boolean(spec.isManualEmergency),
  });
}

function collectEntrySpecs(network) {
  const entryNodes = network.intersections.filter((n) => n.type === 'entry_exit');
  const firstOutgoingByNode = new Map();
  for (const road of network.roads) {
    for (const lane of road.lanes) {
      if (!firstOutgoingByNode.has(lane.from)) {
        firstOutgoingByNode.set(lane.from, lane);
      }
    }
  }

  return entryNodes
    .map((node) => {
      const entryLane = firstOutgoingByNode.get(node.id);
      if (!entryLane) return null;
      const exits = entryNodes.filter((other) => other.id !== node.id);
      return {
        nodeId: node.id,
        edge: node.edge || 'west',
        col: node.col,
        row: node.row,
        shortLabel: formatEntryShortLabel(node),
        entryLaneId: entryLane.id,
        exits,
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      const edgeDiff = (EDGE_DISPLAY_ORDER[a.edge] ?? 9) - (EDGE_DISPLAY_ORDER[b.edge] ?? 9);
      if (edgeDiff !== 0) return edgeDiff;
      return a.shortLabel.localeCompare(b.shortLabel);
    });
}

function sortEventsChronologically(a, b) {
  if (a.scheduledTime !== b.scheduledTime) {
    return a.scheduledTime - b.scheduledTime;
  }
  if (a.isManualEmergency !== b.isManualEmergency) {
    return a.isManualEmergency ? -1 : 1;
  }
  return a.entryNodeId.localeCompare(b.entryNodeId);
}

export class DemandSchedule {
  constructor(network, options = {}) {
    this.network = network;
    this.seed = options.seed ?? CITY_SEED + 500;
    this.scenarioId = options.scenarioId ?? 'balanced';
    this.densityVpm = Math.max(0.1, options.densityVpm ?? TRAFFIC_DENSITY_VPM);
    this.closedRoadIds = [...(options.closedRoadIds || [])];
    this.staggerInitialArrivals = Boolean(options.staggerInitialArrivals);
    this.horizonSeconds = Math.max(60, options.durationSeconds ?? 600);
    this.normalizationSeconds = options.normalizationSeconds ?? this.horizonSeconds;

    // Strictly separate RNG streams: demand traffic vs manual/scripted specials
    this.demandRng = createSeededRng(this.seed);
    this.specialRng = createSeededRng(this.seed + 9001);

    this.entrySpecs = collectEntrySpecs(network);
    this.candidatesByEntry = getCachedEntryCandidates(
      network,
      this.entrySpecs,
      this.closedRoadIds
    );
    this._applyScenarioProfile(this.normalizationSeconds);

    this.nextSeqId = 1;
    this.nextAmbSeqId = 1;
    this.nextTimeByEntry = new Map();
    this._events = [];

    this._initGeneration(options.scriptedEvents || []);
  }

  _applyScenarioProfile(refHorizonSeconds) {
    const resolved = resolveScenarioProfile(
      this.network,
      this.scenarioId,
      this.seed,
      this.densityVpm,
      refHorizonSeconds
    );
    this.scenario = resolved.scenario;
    this.scenarioId = resolved.scenario.id;
    this.scenarioLabel = resolved.scenario.label;
    this.scenarioBurst = resolved.burst;
    this.entryProfile = resolved.entries;
    this.entryRates = resolved.entryRates;
  }

  get events() {
    return this._events;
  }

  _pickCandidateForEntry(entryLaneId) {
    const bucket = this.candidatesByEntry.get(entryLaneId);
    if (!bucket || bucket.all.length === 0) return null;

    const mix = this.scenario.turnMix || { straight: 0.45, left: 0.275, right: 0.275 };
    const options = [];
    let totalW = 0;
    for (const cat of ['straight', 'left', 'right']) {
      const list = bucket.byTurn[cat];
      const w = Math.max(0, mix[cat] ?? 0);
      if (list && list.length > 0 && w > 0) {
        options.push({ list, w });
        totalW += w;
      }
    }

    if (totalW <= 0) {
      return bucket.all[Math.floor(this.demandRng() * bucket.all.length)];
    }

    let roll = this.demandRng() * totalW;
    let chosenList = options[options.length - 1].list;
    for (const opt of options) {
      roll -= opt.w;
      if (roll <= 0) {
        chosenList = opt.list;
        break;
      }
    }

    return chosenList[Math.floor(this.demandRng() * chosenList.length)];
  }

  _buildRegularEventAt(spec, timeSeconds) {
    const candidate = this._pickCandidateForEntry(spec.entryLaneId);
    if (!candidate) return null;

    const typeWeights = this.scenario.vehicleTypeWeights || VEHICLE_TYPE_WEIGHTS;
    const vehicleType = pickSeededVehicleType(this.demandRng, typeWeights);
    const bodyColorKey = pickSeededBodyColorKey(vehicleType, this.demandRng);

    return {
      id: null,
      scheduledTime: Number(timeSeconds.toFixed(4)),
      entryNodeId: spec.nodeId,
      entryLaneId: spec.entryLaneId,
      vehicleType,
      bodyColorKey,
      exitNodeId: candidate.exitNode.id,
      turnPlan: freezeTurnPlan(candidate.route),
      routeSteps: freezeRouteSteps(candidate.route),
      lightsActive: vehicleType === 'ambulance',
      isManualEmergency: false,
    };
  }

  _buildSpecialEventSpec(spec) {
    if (this.entrySpecs.length === 0) return null;
    const rawTime = Math.max(0, Number(spec.scheduledTime ?? 0));
    const scheduledTime = Math.floor(rawTime * 10000) / 10000;
    const vehicleType = spec.vehicleType || spec.type || 'ambulance';
    const isManualEmergency =
      spec.isManualEmergency !== undefined ? Boolean(spec.isManualEmergency) : vehicleType === 'ambulance';
    const bodyColorKey =
      spec.bodyColorKey ||
      (vehicleType === 'ambulance'
        ? 'vehicleAmbulanceBody'
        : pickSeededBodyColorKey(vehicleType, this.specialRng));

    let entry = null;
    let exitId = spec.exitNodeId || null;

    if (spec.entryNodeId) {
      entry = this.entrySpecs.find((item) => item.nodeId === spec.entryNodeId) || null;
    }

    if (entry && exitId) {
      const route = findShortestRoute(this.network, entry.entryLaneId, exitId, this.closedRoadIds);
      if (!route) return null;
      return {
        id: spec.id || (isManualEmergency ? `AMB_${this.nextAmbSeqId++}` : null),
        scheduledTime,
        entryNodeId: entry.nodeId,
        entryLaneId: entry.entryLaneId,
        vehicleType,
        bodyColorKey,
        exitNodeId: exitId,
        turnPlan: freezeTurnPlan(route),
        routeSteps: freezeRouteSteps(route),
        lightsActive: spec.lightsActive ?? vehicleType === 'ambulance',
        isManualEmergency,
      };
    }

    const startIdx = entry
      ? this.entrySpecs.indexOf(entry)
      : Math.floor(this.specialRng() * this.entrySpecs.length);

    for (let offset = 0; offset < this.entrySpecs.length; offset++) {
      const candidateEntry = this.entrySpecs[(startIdx + offset) % this.entrySpecs.length];
      if (!candidateEntry.exits || candidateEntry.exits.length === 0) continue;
      const pickedExit = exitId
        ? candidateEntry.exits.find((ex) => ex.id === exitId)
        : candidateEntry.exits[Math.floor(this.specialRng() * candidateEntry.exits.length)];
      if (!pickedExit) continue;

      const route = findShortestRoute(
        this.network,
        candidateEntry.entryLaneId,
        pickedExit.id,
        this.closedRoadIds
      );
      if (!route) continue;

      return {
        id: spec.id || (isManualEmergency ? `AMB_${this.nextAmbSeqId++}` : null),
        scheduledTime,
        entryNodeId: candidateEntry.nodeId,
        entryLaneId: candidateEntry.entryLaneId,
        vehicleType,
        bodyColorKey,
        exitNodeId: pickedExit.id,
        turnPlan: freezeTurnPlan(route),
        routeSteps: freezeRouteSteps(route),
        lightsActive: spec.lightsActive ?? vehicleType === 'ambulance',
        isManualEmergency,
      };
    }

    return null;
  }

  _getEntryVpmAt(spec, timeSeconds) {
    const rate = this.entryRates.get(spec.nodeId);
    const baseVpm = rate ? rate.baseVpm : this.densityVpm;
    const burst = this.scenarioBurst;
    if (
      burst &&
      burst.entryId === spec.nodeId &&
      timeSeconds >= burst.startSeconds &&
      timeSeconds < burst.startSeconds + burst.durationSeconds
    ) {
      return baseVpm * burst.multiplier;
    }
    return baseVpm;
  }

  _generateWindow(fromTimeByEntry, upToSeconds) {
    const batch = [];
    const burst = this.scenarioBurst;

    for (const spec of this.entrySpecs) {
      let t = fromTimeByEntry.get(spec.nodeId) ?? 0;
      const isBurstEntry = Boolean(burst && burst.entryId === spec.nodeId);
      const burstStart = isBurstEntry ? burst.startSeconds : Infinity;

      while (t <= upToSeconds) {
        const draft = this._buildRegularEventAt(spec, t);
        if (draft) {
          batch.push(draft);
        }
        const activeVpm = this._getEntryVpmAt(spec, t);
        const meanInterval = 60 / Math.max(0.05, activeVpm);
        const dt = meanInterval * (0.55 + this.demandRng() * 0.9);
        let tNext = t + dt;

        // If crossing from quiet baseline into a burst start, start the burst crisply
        if (isBurstEntry && t < burstStart && tNext > burstStart) {
          const burstVpm = this._getEntryVpmAt(spec, burstStart);
          const burstMean = 60 / Math.max(0.05, burstVpm);
          tNext = burstStart + burstMean * (0.1 + this.demandRng() * 0.8);
        }

        t = tNext;
      }
      this.nextTimeByEntry.set(spec.nodeId, t);
    }

    return batch;
  }

  _finalizeNewEvents(drafts, baseEvents = []) {
    drafts.sort(sortEventsChronologically);
    const frozenNew = drafts.map((draft) =>
      buildFrozenEvent({
        ...draft,
        id: draft.id || `V_${this.nextSeqId++}`,
      })
    );
    this._events = Object.freeze([...baseEvents, ...frozenNew]);
  }

  _initGeneration(scriptedEvents) {
    const initialStart = new Map();

    for (let idx = 0; idx < this.entrySpecs.length; idx++) {
      const spec = this.entrySpecs[idx];
      const baseVpm = this._getEntryVpmAt(spec, 0);
      const meanInterval = 60 / Math.max(0.05, baseVpm);
      const firstTime = this.staggerInitialArrivals
        ? (idx % 4) * 0.45 + this.demandRng() * 0.6
        : this.demandRng() * meanInterval;
      initialStart.set(spec.nodeId, firstTime);
    }

    const drafts = this._generateWindow(initialStart, this.horizonSeconds);

    for (const item of scriptedEvents) {
      const special = this._buildSpecialEventSpec(item);
      if (special) {
        drafts.push(special);
      }
    }

    this._finalizeNewEvents(drafts, []);
  }

  /**
   * Extends the pre-generated schedule forward beyond the current horizon using
   * the dedicated demand RNG when a live run exceeds the initial horizon.
   */
  ensureHorizon(targetSeconds) {
    if (targetSeconds <= this.horizonSeconds) return;
    const prevHorizon = this.horizonSeconds;
    const nextHorizon = Math.max(targetSeconds, prevHorizon + 600);
    this.horizonSeconds = nextHorizon;

    const drafts = this._generateWindow(this.nextTimeByEntry, nextHorizon);
    if (drafts.length > 0) {
      this._finalizeNewEvents(drafts, this._events);
    }
  }

  /**
   * Re-generates unconsumed future regular arrivals after a live density slider
   * change while leaving all consumed events and scheduled specials intact.
   */
  updateDensityFrom(fromTimeSeconds, newDensityVpm, newScenarioId = this.scenarioId) {
    this.densityVpm = Math.max(0.1, newDensityVpm);
    if (newScenarioId !== undefined && newScenarioId !== null) {
      this.scenarioId = newScenarioId;
    }
    this._applyScenarioProfile(this.normalizationSeconds);
    const cutoff = Math.max(0, fromTimeSeconds);

    const preservedPast = [];
    const preservedFutureSpecials = [];
    for (const ev of this._events) {
      if (ev.scheduledTime <= cutoff) {
        preservedPast.push(ev);
      } else if (ev.isManualEmergency) {
        preservedFutureSpecials.push(ev);
      }
    }

    const nextStart = new Map();
    for (const spec of this.entrySpecs) {
      const activeVpm = this._getEntryVpmAt(spec, cutoff);
      const meanInterval = 60 / Math.max(0.05, activeVpm);
      nextStart.set(spec.nodeId, cutoff + Math.max(0.05, this.demandRng() * meanInterval));
    }

    const newDrafts = this._generateWindow(nextStart, this.horizonSeconds);
    const combinedFuture = [...preservedFutureSpecials, ...newDrafts].sort(sortEventsChronologically);
    const frozenFuture = combinedFuture.map((item) =>
      Object.isFrozen(item) && item.id
        ? item
        : buildFrozenEvent({
            ...item,
            id: item.id || `V_${this.nextSeqId++}`,
          })
    );

    this._events = Object.freeze([...preservedPast, ...frozenFuture]);
  }

  /**
   * Adds a manual ambulance or scripted event to the shared schedule at `scheduledTime`,
   * preserving already-consumed indices before `minInsertIndex`.
   */
  scheduleSpecialEvent(spec, minInsertIndex = 0) {
    const built = this._buildSpecialEventSpec(spec);
    if (!built) return null;

    const frozen = buildFrozenEvent({
      ...built,
      id: built.id || `V_${this.nextSeqId++}`,
    });

    const list = [...this._events];
    let insertAt = list.length;
    for (let i = Math.max(0, minInsertIndex); i < list.length; i++) {
      if (list[i].scheduledTime > frozen.scheduledTime) {
        insertAt = i;
        break;
      }
    }
    list.splice(insertAt, 0, frozen);
    this._events = Object.freeze(list);
    return frozen;
  }

  scheduleAmbulance(atTimeSeconds, options = {}, minInsertIndex = 0) {
    return this.scheduleSpecialEvent(
      {
        ...options,
        scheduledTime: atTimeSeconds,
        vehicleType: 'ambulance',
        lightsActive: true,
        isManualEmergency: true,
      },
      minInsertIndex
    );
  }
}

export function createDemandSchedule(network, options = {}) {
  return new DemandSchedule(network, options);
}

/**
 * Compares two demand schedules field-by-field and returns null if identical,
 * or an object describing the first discrepancy.
 */
export function compareDemandSchedules(scheduleA, scheduleB) {
  if (!scheduleA || !scheduleB) {
    return {
      stage: 'demandSchedule',
      metric: 'existence',
      left: Boolean(scheduleA),
      right: Boolean(scheduleB),
    };
  }
  if (scheduleA.scenarioId !== scheduleB.scenarioId) {
    return {
      stage: 'demandSchedule',
      metric: 'scenarioId',
      left: scheduleA.scenarioId,
      right: scheduleB.scenarioId,
    };
  }
  const eventsA = scheduleA.events || [];
  const eventsB = scheduleB.events || [];
  if (eventsA.length !== eventsB.length) {
    return {
      stage: 'demandSchedule',
      metric: 'events.length',
      left: eventsA.length,
      right: eventsB.length,
    };
  }

  for (let i = 0; i < eventsA.length; i++) {
    const a = eventsA[i];
    const b = eventsB[i];
    const fields = ['id', 'scheduledTime', 'entryNodeId', 'entryLaneId', 'vehicleType', 'exitNodeId'];
    for (const f of fields) {
      if (!Object.is(a[f], b[f])) {
        return {
          stage: 'demandSchedule',
          metric: `events[${i}].${f}`,
          eventId: a.id,
          left: a[f],
          right: b[f],
        };
      }
    }
    const turnsA = (a.turnPlan || []).join(',');
    const turnsB = (b.turnPlan || []).join(',');
    if (turnsA !== turnsB) {
      return {
        stage: 'demandSchedule',
        metric: `events[${i}].turnPlan`,
        eventId: a.id,
        left: turnsA,
        right: turnsB,
      };
    }
  }

  return null;
}
