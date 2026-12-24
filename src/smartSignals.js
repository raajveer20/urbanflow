/**
 * ============================================================================
 * SMART NEIGHBOR-AWARE TRAFFIC SIGNAL CONTROLLER
 * ============================================================================
 * Implements adaptive, detector-driven 2-phase signal control (north-south /
 * east-west with yellow & all-red clearances) that coordinates across the four
 * adjacent intersections to progress platoons and prevent spillback.
 * Deterministic, uses no RNG, and keeps all timing parameters in settings.js.
 */
import {
  QUEUE_MAX_DISTANCE_METERS,
  QUEUE_SPEED_THRESHOLD_MPS,
  SIGNAL_ALL_RED_DURATION,
  SIGNAL_YELLOW_DURATION,
  SMART_DECISION_LOG_LIMIT,
  SMART_GAP_OUT_SECONDS,
  SMART_MAX_GREEN_SECONDS,
  SMART_MAX_RED_SECONDS,
  SMART_MIN_GREEN_SECONDS,
  SMART_NEIGHBOR_COORD_BONUS,
  SMART_PLATOON_DISTANCE_METERS,
  SMART_PLATOON_WEIGHT,
  SMART_PREEMPTION_DISTANCE_METERS,
  SMART_SPILLBACK_PENALTY,
  SMART_SPILLBACK_THRESHOLD,
  SMART_WAIT_WEIGHT,
} from './settings.js';

const AVERAGE_VEHICLE_SLOT_METERS = 6.5;
const CROSSING_LOOP_LOOKBACK_METERS = 5.0;
const EXTEND_LOG_INTERVAL_SECONDS = 6.0;

function getApproachAxis(lane) {
  return Math.abs(lane.unitVector.y) >= Math.abs(lane.unitVector.x) ? 'ns' : 'ew';
}

function axisLabel(axis) {
  return axis === 'ns' ? 'north-south' : 'east-west';
}

function getOutboundCompassName(unitVector) {
  if (Math.abs(unitVector.x) >= Math.abs(unitVector.y)) {
    return unitVector.x >= 0 ? 'east road' : 'west road';
  }
  return unitVector.y >= 0 ? 'south road' : 'north road';
}

function formatJunctionLabel(node, gridCols) {
  if (typeof node.row === 'number' && typeof node.col === 'number') {
    return `J${node.row * gridCols + node.col + 1}`;
  }
  return node.id;
}

export class SmartSignalController {
  constructor(network, options = {}) {
    this.network = network;
    this.minGreen = options.minGreen ?? SMART_MIN_GREEN_SECONDS;
    this.maxGreen = options.maxGreen ?? SMART_MAX_GREEN_SECONDS;
    this.yellowDuration = options.yellowDuration ?? SIGNAL_YELLOW_DURATION;
    this.allRedDuration = options.allRedDuration ?? SIGNAL_ALL_RED_DURATION;
    this.gapOutSeconds = options.gapOutSeconds ?? SMART_GAP_OUT_SECONDS;
    this.platoonDistanceMeters = options.platoonDistanceMeters ?? SMART_PLATOON_DISTANCE_METERS;
    this.spillbackThreshold = options.spillbackThreshold ?? SMART_SPILLBACK_THRESHOLD;
    this.maxRedSeconds = options.maxRedSeconds ?? SMART_MAX_RED_SECONDS;
    this.decisionLogLimit = options.decisionLogLimit ?? SMART_DECISION_LOG_LIMIT;
    this.preemptionDistanceMeters =
      options.preemptionDistanceMeters ?? SMART_PREEMPTION_DISTANCE_METERS;
    this.approachLookup = new Map();

    const signalNodes = network.intersections.filter(
      (n) => n.type === 'intersection' && n.hasSignal !== false
    );
    const maxCol = signalNodes.reduce(
      (m, n) => (typeof n.col === 'number' && n.col > m ? n.col : m),
      0
    );
    this.gridCols = maxCol + 1;

    this.junctions = [];
    this.junctionById = new Map();

    for (const node of signalNodes) {
      const junction = {
        nodeId: node.id,
        row: node.row ?? 0,
        col: node.col ?? 0,
        label: formatJunctionLabel(node, this.gridCols),
        activeAxis: ((node.row ?? 0) + (node.col ?? 0)) % 2 === 0 ? 'ns' : 'ew',
        pendingAxis: null,
        stage: 'green', // 'green' | 'yellow' | 'all_red'
        stageTimer: 0,
        gapOutTimer: 0,
        nextExtendLogTime: this.minGreen,
        approaches: [],
        neighbors: [], // { neighborId, axis, incomingLaneId, outgoingLaneId }
        snapshot: null,
        decisions: [],
        preemptionRequests: [],
        manualPreemptionRequests: [],
        activePreemption: null,
        preemptionHoldSeconds: 0,
      };
      this.junctions.push(junction);
      this.junctionById.set(node.id, junction);
    }

    this.wireTopology();
  }

  wireTopology() {
    const lanesByNodeIncoming = new Map();
    const lanesByNodeOutgoing = new Map();

    for (const j of this.junctions) {
      lanesByNodeIncoming.set(j.nodeId, []);
      lanesByNodeOutgoing.set(j.nodeId, []);
    }

    for (const road of this.network.roads) {
      for (const lane of road.lanes) {
        if (lanesByNodeIncoming.has(lane.to)) {
          lanesByNodeIncoming.get(lane.to).push(lane);
        }
        if (lanesByNodeOutgoing.has(lane.from)) {
          lanesByNodeOutgoing.get(lane.from).push(lane);
        }
      }
    }

    for (const j of this.junctions) {
      const incoming = lanesByNodeIncoming.get(j.nodeId) || [];
      const outgoing = lanesByNodeOutgoing.get(j.nodeId) || [];

      for (const inLane of incoming) {
        const axis = getApproachAxis(inLane);
        // Find straight-aligned upstream feeder lane if upstream is also a signalized junction
        const upstreamJunction = this.junctionById.get(inLane.from);
        let upstreamStraightLaneId = null;
        if (upstreamJunction) {
          const upIncoming = lanesByNodeIncoming.get(inLane.from) || [];
          const aligned = upIncoming.find(
            (cand) =>
              cand.unitVector.x * inLane.unitVector.x +
                cand.unitVector.y * inLane.unitVector.y >
              0.7
          );
          if (aligned) upstreamStraightLaneId = aligned.id;
        }

        // Downstream outgoing lanes reachable from this approach (excluding U-turns)
        const downstreamTargets = [];
        for (const outLane of outgoing) {
          const dot =
            inLane.unitVector.x * outLane.unitVector.x +
            inLane.unitVector.y * outLane.unitVector.y;
          if (dot < -0.7) continue;
          const isStraight = dot > 0.7;
          downstreamTargets.push({
            laneId: outLane.id,
            toNodeId: outLane.to,
            weight: isStraight ? 0.55 : 0.225,
            compassName: getOutboundCompassName(outLane.unitVector),
            isStraight,
          });
        }

        const appEntry = {
          laneId: inLane.id,
          roadId: inLane.roadId,
          fromNodeId: inLane.from,
          approachKey: `${inLane.roadId}:${inLane.to}`,
          axis,
          upstreamStraightLaneId,
          downstreamTargets,
          headVehicleId: null,
          headWaitSeconds: 0,
          redTotalSeconds: 0,
          lastLaneCount: 0,
          insideLoopIds: new Set(),
        };
        j.approaches.push(appEntry);
        this.approachLookup.set(appEntry.approachKey, { junction: j, approach: appEntry });
      }

      // Connect each junction to its 4 cardinal intersection neighbors
      const neighborMap = new Map();
      for (const inLane of incoming) {
        if (!this.junctionById.has(inLane.from)) continue;
        const entry = neighborMap.get(inLane.from) || {
          neighborId: inLane.from,
          axis: getApproachAxis(inLane),
          incomingLaneId: null,
          outgoingLaneId: null,
        };
        entry.incomingLaneId = inLane.id;
        neighborMap.set(inLane.from, entry);
      }
      for (const outLane of outgoing) {
        if (!this.junctionById.has(outLane.to)) continue;
        const entry = neighborMap.get(outLane.to) || {
          neighborId: outLane.to,
          axis: getApproachAxis(outLane),
          incomingLaneId: null,
          outgoingLaneId: null,
        };
        entry.outgoingLaneId = outLane.id;
        neighborMap.set(outLane.to, entry);
      }
      j.neighbors = [...neighborMap.values()];
    }
  }

  /**
   * Requests emergency green-corridor preemption for an incoming junction approach.
   * Holds a matching green or ends the conflicting phase via normal yellow and
   * all-red clearance until the emergency vehicle has cleared the junction.
   *
   * @param {string} approachKey - Incoming road-to-junction key ("roadId:nodeId").
   * @param {object} [meta] - Optional metadata (distanceMeters, vehicleId, insideJunction).
   */
  requestPreemption(approachKey, meta = {}) {
    const match = this.approachLookup.get(approachKey);
    if (!match) return false;

    const req = {
      approachKey,
      axis: match.approach.axis,
      distanceMeters: meta.distanceMeters ?? 0,
      vehicleId: meta.vehicleId ?? 'manual',
      insideJunction: Boolean(meta.insideJunction),
    };

    if (meta.fromUpdate) {
      match.junction.preemptionRequests.push(req);
    } else {
      const manualList = match.junction.manualPreemptionRequests;
      const existing = manualList.find(
        (item) => item.approachKey === approachKey && item.vehicleId === req.vehicleId
      );
      if (existing) {
        existing.distanceMeters = req.distanceMeters;
        existing.insideJunction = req.insideJunction;
      } else {
        manualList.push(req);
      }
    }
    return true;
  }

  getPreemptionStates() {
    const active = {};
    for (const j of this.junctions) {
      if (j.activePreemption) {
        active[j.nodeId] = {
          junctionLabel: j.label,
          vehicleId: j.activePreemption.vehicleId,
          approachKey: j.activePreemption.approachKey,
          axis: j.activePreemption.axis,
          stage: j.stage,
        };
      }
    }
    return active;
  }

  detectAmbulancePreemptions(sim) {
    for (const j of this.junctions) {
      j.preemptionRequests = [];
    }

    for (const v of sim.vehicles) {
      if (v.type !== 'ambulance') continue;

      if (v.mode === 'lane') {
        let lane = sim.laneMap.get(v.laneId);
        if (!lane) continue;
        const frontBumper = v.distanceMeters + v.halfLengthMeters;

        if (v.clearingJunction && v.routeSteps && v.routeStepIndex > 0) {
          const prevStep = v.routeSteps[v.routeStepIndex - 1];
          const prevInLane = prevStep ? sim.laneMap.get(prevStep.inLaneId) : null;
          if (prevInLane && prevInLane.stopLineMeters !== null) {
            this.requestPreemption(prevInLane.approachKey, {
              fromUpdate: true,
              distanceMeters: 0,
              vehicleId: v.id,
              insideJunction: true,
            });
          }
        }

        if (lane.stopLineMeters !== null) {
          const distToStop = lane.stopLineMeters - frontBumper;
          if (distToStop <= this.preemptionDistanceMeters) {
            this.requestPreemption(lane.approachKey, {
              fromUpdate: true,
              distanceMeters: Math.max(0, distToStop),
              vehicleId: v.id,
              insideJunction: false,
            });
          }
        }

        if (v.routeSteps && v.routeStepIndex < v.routeSteps.length) {
          let cumDist = Math.max(
            0,
            (lane.stopLineMeters ?? lane.lengthMeters) - frontBumper
          );
          let curLane = lane;
          for (let si = v.routeStepIndex; si < v.routeSteps.length; si++) {
            const step = v.routeSteps[si];
            cumDist += Math.max(
              6,
              curLane.lengthMeters - (curLane.stopLineMeters ?? curLane.lengthMeters) + 8
            );
            const nextLane = sim.laneMap.get(step.outLaneId);
            if (!nextLane || nextLane.stopLineMeters === null) break;
            cumDist += nextLane.stopLineMeters;
            if (cumDist > this.preemptionDistanceMeters) break;
            this.requestPreemption(nextLane.approachKey, {
              fromUpdate: true,
              distanceMeters: cumDist,
              vehicleId: v.id,
              insideJunction: false,
            });
            curLane = nextLane;
          }
        }
      } else if (v.mode === 'junction' && v.junction) {
        const curInLane = sim.laneMap.get(v.junction.inLaneId);
        if (curInLane && curInLane.stopLineMeters !== null) {
          this.requestPreemption(curInLane.approachKey, {
            fromUpdate: true,
            distanceMeters: 0,
            vehicleId: v.id,
            insideJunction: true,
          });
        }

        let cumDist = Math.max(0, v.junction.curve.lengthMeters - v.junction.arcMeters);
        let curLane = sim.laneMap.get(v.junction.outLaneId);
        if (curLane && curLane.stopLineMeters !== null) {
          cumDist += Math.max(
            0,
            curLane.stopLineMeters - (v.junction.exitOffsetFromStartMeters || 0)
          );
          if (cumDist <= this.preemptionDistanceMeters) {
            this.requestPreemption(curLane.approachKey, {
              fromUpdate: true,
              distanceMeters: cumDist,
              vehicleId: v.id,
              insideJunction: false,
            });
            if (v.routeSteps) {
              for (let si = v.routeStepIndex; si < v.routeSteps.length; si++) {
                const step = v.routeSteps[si];
                cumDist += Math.max(
                  6,
                  curLane.lengthMeters - (curLane.stopLineMeters ?? curLane.lengthMeters) + 8
                );
                const nextLane = sim.laneMap.get(step.outLaneId);
                if (!nextLane || nextLane.stopLineMeters === null) break;
                cumDist += nextLane.stopLineMeters;
                if (cumDist > this.preemptionDistanceMeters) break;
                this.requestPreemption(nextLane.approachKey, {
                  fromUpdate: true,
                  distanceMeters: cumDist,
                  vehicleId: v.id,
                  insideJunction: false,
                });
                curLane = nextLane;
              }
            }
          }
        }
      }
    }
  }

  reset(sim) {
    for (const j of this.junctions) {
      j.activeAxis = (j.row + j.col) % 2 === 0 ? 'ns' : 'ew';
      j.pendingAxis = null;
      j.stage = 'green';
      j.stageTimer = 0;
      j.gapOutTimer = 0;
      j.nextExtendLogTime = this.minGreen;
      j.snapshot = null;
      j.decisions = [];
      j.preemptionRequests = [];
      j.manualPreemptionRequests = [];
      j.activePreemption = null;
      j.preemptionHoldSeconds = 0;
      for (const app of j.approaches) {
        app.headVehicleId = null;
        app.headWaitSeconds = 0;
        app.redTotalSeconds = 0;
        app.lastLaneCount = 0;
        app.insideLoopIds.clear();
      }
    }
    this.applyStates(sim);
  }

  logDecision(j, timeSeconds, text) {
    j.decisions.unshift({
      timeSeconds,
      junctionLabel: j.label,
      message: `${j.label}: ${text}`,
    });
    if (j.decisions.length > this.decisionLogLimit) {
      j.decisions.length = this.decisionLogLimit;
    }
  }

  clearDecisionLog() {
    for (const j of this.junctions) {
      j.decisions = [];
    }
  }

  getDecisionLog(limit = 30) {
    const combined = [];
    for (const j of this.junctions) {
      for (const entry of j.decisions) {
        combined.push(entry);
      }
    }
    combined.sort((a, b) => b.timeSeconds - a.timeSeconds);
    return combined.slice(0, limit);
  }

  getLaneFullness(sim, laneId) {
    const laneInfo = sim.laneMap.get(laneId);
    if (!laneInfo) return 0;
    const usableMeters = Math.max(8, laneInfo.lengthMeters - laneInfo.entryOffsetFromEndMeters);
    const capacity = Math.max(1, Math.floor(usableMeters / AVERAGE_VEHICLE_SLOT_METERS));
    const count = (sim.laneVehicles.get(laneId) || []).length;
    return Math.min(1, count / capacity);
  }

  detectJunctionInputs(sim, j, dtSeconds) {
    const axisData = {
      ns: {
        queued: 0,
        arriving: 0,
        arrivingNear: 0,
        unblockedDemand: 0,
        maxWait: 0,
        downstreamPenalty: 0,
        maxOutFullness: 0,
        busiestRoadName: 'north road',
        busiestOutPct: 0,
      },
      ew: {
        queued: 0,
        arriving: 0,
        arrivingNear: 0,
        unblockedDemand: 0,
        maxWait: 0,
        downstreamPenalty: 0,
        maxOutFullness: 0,
        busiestRoadName: 'east road',
        busiestOutPct: 0,
      },
    };

    let activeAxisCrossed = false;

    for (const app of j.approaches) {
      const lane = sim.laneMap.get(app.laneId);
      if (!lane || lane.stopLineMeters === null) continue;

      const ordered = sim.laneVehicles.get(lane.id) || [];
      const stopLine = lane.stopLineMeters;
      const isGreen = j.stage === 'green' && j.activeAxis === app.axis;

      let queued = 0;
      let arriving = 0;
      let arrivingNear = 0;
      let headId = null;
      const newInsideLoop = new Set();

      for (const v of ordered) {
        const front = v.distanceMeters + v.halfLengthMeters;
        const distToStop = stopLine - front;
        if (distToStop < -2.0) continue;

        if (distToStop <= CROSSING_LOOP_LOOKBACK_METERS && v.speedMps > 0.5) {
          newInsideLoop.add(v.id);
          if (isGreen && !app.insideLoopIds.has(v.id)) {
            activeAxisCrossed = true;
          }
        }

        if (v.speedMps <= QUEUE_SPEED_THRESHOLD_MPS && distToStop <= QUEUE_MAX_DISTANCE_METERS) {
          queued++;
          if (!headId) headId = v.id;
        } else if (
          v.speedMps > QUEUE_SPEED_THRESHOLD_MPS &&
          distToStop <= this.platoonDistanceMeters
        ) {
          arriving++;
          if (distToStop <= 30) arrivingNear++;
        }
      }

      if (isGreen && ordered.length < app.lastLaneCount) {
        activeAxisCrossed = true;
      }
      app.lastLaneCount = ordered.length;
      app.insideLoopIds = newInsideLoop;

      // Also detect upstream approaching platoon across neighbor boundary within 60m lookahead
      const remainingLookahead = this.platoonDistanceMeters - stopLine;
      if (remainingLookahead > 4 && app.upstreamStraightLaneId) {
        const upLane = sim.laneMap.get(app.upstreamStraightLaneId);
        const upSignal = sim.signalStates[upLane?.approachKey];
        if (upLane && (upSignal === 'green' || upSignal === 'yellow')) {
          const upVehicles = sim.laneVehicles.get(upLane.id) || [];
          const upAnchor = upLane.stopLineMeters ?? upLane.lengthMeters;
          for (const v of upVehicles) {
            const front = v.distanceMeters + v.halfLengthMeters;
            const distPastUp = upAnchor - front;
            if (distPastUp >= -3 && distPastUp <= remainingLookahead && v.speedMps > 0.5) {
              arriving++;
            }
          }
        }
      }

      // Track waiting duration on red using only detector presence
      if (isGreen) {
        app.headVehicleId = null;
        app.headWaitSeconds = 0;
        app.redTotalSeconds = 0;
      } else if (queued > 0 || arriving > 0) {
        app.redTotalSeconds += dtSeconds;
        if (headId) {
          if (app.headVehicleId === headId) {
            app.headWaitSeconds += dtSeconds;
          } else {
            app.headVehicleId = headId;
            app.headWaitSeconds += dtSeconds;
          }
        } else {
          app.headVehicleId = null;
        }
      } else {
        app.headVehicleId = null;
        app.headWaitSeconds = 0;
        app.redTotalSeconds = 0;
      }

      // Measure outgoing road occupancy / spillback risk
      let weightedFullness = 0;
      let totalWeight = 0;
      let straightFullness = 0;
      let worstRoadName = 'east road';
      let worstPct = 0;

      for (const target of app.downstreamTargets) {
        const f = this.getLaneFullness(sim, target.laneId);
        weightedFullness += f * target.weight;
        totalWeight += target.weight;
        if (target.isStraight) {
          straightFullness = Math.max(straightFullness, f);
        }
        const pct = Math.round(f * 100);
        if (pct >= worstPct) {
          worstPct = pct;
          worstRoadName = target.compassName;
        }
      }

      const avgOutFullness = totalWeight > 0 ? weightedFullness / totalWeight : 0;
      const effectiveFullness = Math.max(avgOutFullness, straightFullness);
      const appDemand = queued + arriving;

      const bucket = axisData[app.axis];
      bucket.queued += queued;
      bucket.arriving += arriving;
      bucket.arrivingNear += arrivingNear;
      if (effectiveFullness < this.spillbackThreshold) {
        bucket.unblockedDemand += appDemand;
      }
      bucket.maxWait = Math.max(bucket.maxWait, app.redTotalSeconds, app.headWaitSeconds);

      if (effectiveFullness >= this.spillbackThreshold) {
        const excess =
          (effectiveFullness - this.spillbackThreshold) / Math.max(0.05, 1 - this.spillbackThreshold);
        bucket.downstreamPenalty += excess * (queued + arriving + 2) * SMART_SPILLBACK_PENALTY;
      }
      if (effectiveFullness > bucket.maxOutFullness) {
        bucket.maxOutFullness = effectiveFullness;
      }
      if (worstPct >= bucket.busiestOutPct) {
        bucket.busiestOutPct = worstPct;
        bucket.busiestRoadName = worstRoadName;
      }
    }

    if (j.stage === 'green') {
      if (activeAxisCrossed) {
        j.gapOutTimer = 0;
      } else {
        j.gapOutTimer += dtSeconds;
      }
    }

    j.snapshot = {
      axisData,
      activeAxisCrossed,
    };
  }

  evaluateAxisScore(sim, j, axis) {
    const data = j.snapshot.axisData[axis];
    const baseDemand = data.queued * 1.2 + data.arriving * SMART_PLATOON_WEIGHT;
    const waitBonus = data.maxWait * SMART_WAIT_WEIGHT;
    let coordAdjust = 0;

    // Neighbor coordination: read the 4 neighbors' phase & queue state
    for (const nb of j.neighbors) {
      if (nb.axis !== axis) continue;
      const neighbor = this.junctionById.get(nb.neighborId);
      if (!neighbor || !neighbor.snapshot) continue;

      const incomingFullness = nb.incomingLaneId ? this.getLaneFullness(sim, nb.incomingLaneId) : 0;
      const outgoingFullness = nb.outgoingLaneId ? this.getLaneFullness(sim, nb.outgoingLaneId) : 0;
      const nbData = neighbor.snapshot.axisData[axis];

      // 1. Upstream neighbor currently green on same axis & feeding vehicles -> hold/switch for platoon
      if (
        neighbor.stage === 'green' &&
        neighbor.activeAxis === axis &&
        (nbData.queued > 0 || nbData.arriving > 0)
      ) {
        coordAdjust += SMART_NEIGHBOR_COORD_BONUS;
      }

      // 2. Incoming road from neighbor nearing spillback -> prioritize flushing it to protect neighbor
      if (incomingFullness >= this.spillbackThreshold) {
        const urgency = incomingFullness >= 0.9 ? 2.5 : 1.5;
        coordAdjust += SMART_NEIGHBOR_COORD_BONUS * urgency;
      }

      // 3. Downstream neighbor currently red on this axis and road filling up -> avoid dumping
      if (neighbor.activeAxis !== axis && outgoingFullness >= this.spillbackThreshold) {
        coordAdjust -= SMART_SPILLBACK_PENALTY * 0.75;
      }
    }

    const score = baseDemand + waitBonus + coordAdjust - data.downstreamPenalty;
    return {
      score,
      demand: data.queued + data.arriving,
      unblockedDemand: data.unblockedDemand,
      queued: data.queued,
      arriving: data.arriving,
      arrivingNear: data.arrivingNear,
      maxWait: data.maxWait,
      maxOutFullness: data.maxOutFullness,
      busiestRoadName: data.busiestRoadName,
      busiestOutPct: data.busiestOutPct,
    };
  }

  startSwitchTo(j, nextAxis, timeSeconds, reasonText, activeStats, otherStats) {
    j.pendingAxis = nextAxis;
    j.stage = 'yellow';
    j.stageTimer = 0;
    const roadTag = `${activeStats.busiestRoadName} ${activeStats.busiestOutPct}% full`;
    this.logDecision(
      j,
      timeSeconds,
      `switched to ${axisLabel(nextAxis)} (${reasonText}), queue ${activeStats.queued} vs ${otherStats.queued}, ${roadTag}`
    );
  }

  stepJunctionControl(sim, j, dtSeconds) {
    j.stageTimer += dtSeconds;
    const time = sim.elapsedSeconds;

    const allPreemptions = [...j.preemptionRequests, ...j.manualPreemptionRequests];
    allPreemptions.sort((a, b) => {
      if (a.distanceMeters !== b.distanceMeters) return a.distanceMeters - b.distanceMeters;
      if (a.vehicleId !== b.vehicleId) return a.vehicleId.localeCompare(b.vehicleId);
      return a.approachKey.localeCompare(b.approachKey);
    });
    const bestPreemption = allPreemptions[0] || null;
    const prevPreemption = j.activePreemption;

    if (prevPreemption && !bestPreemption) {
      this.logDecision(
        j,
        time,
        `PRIORITY cleared for ${prevPreemption.vehicleId}, returning to normal control`
      );
      j.preemptionHoldSeconds = 0;
    } else if (
      bestPreemption &&
      (!prevPreemption ||
        prevPreemption.vehicleId !== bestPreemption.vehicleId ||
        prevPreemption.axis !== bestPreemption.axis)
    ) {
      const action =
        j.stage === 'green' && j.activeAxis === bestPreemption.axis ? 'holding' : 'switching to';
      this.logDecision(
        j,
        time,
        `PRIORITY for ${bestPreemption.vehicleId} (${Math.round(bestPreemption.distanceMeters)}m away), ${action} ${axisLabel(bestPreemption.axis)}`
      );
      j.preemptionHoldSeconds = 0;
    }

    j.activePreemption = bestPreemption;
    if (bestPreemption && j.stage === 'green' && j.activeAxis === bestPreemption.axis) {
      j.preemptionHoldSeconds += dtSeconds;
    }

    if (j.stage === 'yellow') {
      if (j.stageTimer >= this.yellowDuration) {
        j.stage = 'all_red';
        j.stageTimer = 0;
      }
      return;
    }

    if (j.stage === 'all_red') {
      if (j.stageTimer >= this.allRedDuration) {
        j.activeAxis = j.pendingAxis || (j.activeAxis === 'ns' ? 'ew' : 'ns');
        j.pendingAxis = null;
        j.stage = 'green';
        j.stageTimer = 0;
        j.gapOutTimer = 0;
        j.nextExtendLogTime = this.minGreen;
      }
      return;
    }

    // Release one-shot external manual preemption once served through minGreen
    if (j.manualPreemptionRequests.length > 0 && j.stageTimer >= this.minGreen) {
      j.manualPreemptionRequests = j.manualPreemptionRequests.filter(
        (req) => req.axis !== j.activeAxis
      );
    }

    const otherAxis = j.activeAxis === 'ns' ? 'ew' : 'ns';
    const activeStats = this.evaluateAxisScore(sim, j, j.activeAxis);
    const otherStats = this.evaluateAxisScore(sim, j, otherAxis);

    // 1. Fairness cap: never let any waiting approach wait longer than SMART_MAX_RED_SECONDS
    // (unless an ambulance is physically inside the intersection box right now)
    if (otherStats.maxWait >= this.maxRedSeconds && !bestPreemption?.insideJunction) {
      this.startSwitchTo(
        j,
        otherAxis,
        time,
        bestPreemption
          ? `max red ${Math.round(this.maxRedSeconds)}s overriding priority`
          : `max red ${Math.round(this.maxRedSeconds)}s reached`,
        activeStats,
        otherStats
      );
      return;
    }

    // 2. Active emergency preemption: hold matching green or switch safely via yellow + all-red
    if (bestPreemption) {
      if (bestPreemption.axis === j.activeAxis) {
        // Release briefly if preempted green exceeds maxGreen while ambulance waits behind a blocked downstream road
        if (
          !bestPreemption.insideJunction &&
          j.preemptionHoldSeconds >= this.maxGreen &&
          otherStats.demand > 0
        ) {
          this.startSwitchTo(
            j,
            otherAxis,
            time,
            `priority hold max ${Math.round(this.maxGreen)}s`,
            activeStats,
            otherStats
          );
          j.preemptionHoldSeconds = 0;
          return;
        }
        return;
      }
      this.startSwitchTo(
        j,
        bestPreemption.axis,
        time,
        `PRIORITY ${bestPreemption.vehicleId}`,
        activeStats,
        otherStats
      );
      return;
    }

    // stage === 'green' under normal control
    if (j.stageTimer + 1e-9 < this.minGreen) {
      return;
    }

    // 2. Maximum green cap when conflicting direction has any waiting or arriving demand
    if (j.stageTimer + 1e-9 >= this.maxGreen && otherStats.demand > 0) {
      this.startSwitchTo(
        j,
        otherAxis,
        time,
        `max green ${Math.round(this.maxGreen)}s`,
        activeStats,
        otherStats
      );
      return;
    }

    // 3. Downstream spillback avoidance: if all active approaches are downstream-blocked and cross street can flow
    if (
      activeStats.unblockedDemand === 0 &&
      activeStats.demand > 0 &&
      j.gapOutTimer >= 1.5 &&
      otherStats.unblockedDemand > 0
    ) {
      this.startSwitchTo(
        j,
        otherAxis,
        time,
        'downstream congested',
        activeStats,
        otherStats
      );
      return;
    }

    // 4. Gap-out: end green early if no vehicle crossed stop line for ~3s and other axis has demand
    // Hold briefly for an incoming upstream platoon if the cross queue isn't backing up
    const neighborPlatoonHold =
      activeStats.arrivingNear > 0 &&
      otherStats.queued <= 2 &&
      activeStats.score >= otherStats.score;
    const otherAllBlocked =
      otherStats.demand > 0 &&
      otherStats.unblockedDemand === 0 &&
      activeStats.unblockedDemand > 0;
    if (
      j.gapOutTimer + 1e-9 >= this.gapOutSeconds &&
      otherStats.demand > 0 &&
      !otherAllBlocked &&
      !neighborPlatoonHold
    ) {
      this.startSwitchTo(
        j,
        otherAxis,
        time,
        `gap-out ${j.gapOutTimer.toFixed(1)}s`,
        activeStats,
        otherStats
      );
      return;
    }

    // 5. Log periodic plain-word extension decisions while holding green past minGreen
    if (j.stageTimer >= j.nextExtendLogTime) {
      j.nextExtendLogTime += EXTEND_LOG_INTERVAL_SECONDS;
      const roadTag = `${activeStats.busiestRoadName} ${activeStats.busiestOutPct}% full`;
      this.logDecision(
        j,
        time,
        `extended ${axisLabel(j.activeAxis)} green, queue ${activeStats.queued} vs ${otherStats.queued}, ${roadTag}`
      );
    }
  }

  applyStates(sim) {
    for (const j of this.junctions) {
      let ns = 'red';
      let ew = 'red';
      if (j.stage === 'green') {
        ns = j.activeAxis === 'ns' ? 'green' : 'red';
        ew = j.activeAxis === 'ew' ? 'green' : 'red';
      } else if (j.stage === 'yellow') {
        ns = j.activeAxis === 'ns' ? 'yellow' : 'red';
        ew = j.activeAxis === 'ew' ? 'yellow' : 'red';
      }

      for (const app of j.approaches) {
        sim.signalStates[app.approachKey] = app.axis === 'ns' ? ns : ew;
      }
    }
  }

  update(sim, dtSeconds) {
    this.detectAmbulancePreemptions(sim);
    // Pass 1: Read detector state for every junction before making coordinated decisions
    for (const j of this.junctions) {
      this.detectJunctionInputs(sim, j, dtSeconds);
    }
    // Pass 2: Evaluate phase scores + neighbor coordination + preemption & update timers
    for (const j of this.junctions) {
      this.stepJunctionControl(sim, j, dtSeconds);
    }
    this.applyStates(sim);
  }
}
