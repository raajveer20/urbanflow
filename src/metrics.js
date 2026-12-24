/**
 * ============================================================================
 * SIMULATION METRICS COLLECTOR
 * ============================================================================
 * Tracks journey times (average, median, 90th percentile), queue sizes
 * (current, time-weighted average, peak, longest single approach including
 * spillback into upstream junctions/roads), and emergency ambulance travel
 * times, with configurable warm-up filtering.
 * Contains zero simulation physics or canvas drawing code.
 */
import {
  METRICS_WARMUP_SECONDS,
  MIN_VEHICLE_GAP_METERS,
  QUEUE_MAX_DISTANCE_METERS,
  QUEUE_SPEED_THRESHOLD_MPS,
} from './settings.js';

const CONSECUTIVE_QUEUE_GAP_TOLERANCE_M = MIN_VEHICLE_GAP_METERS + 3.0;
const SPILLBACK_TAIL_THRESHOLD_M = 7.5;

function computePercentile(sortedValues, p) {
  const n = sortedValues.length;
  if (n === 0) return null;
  if (n === 1) return sortedValues[0];
  const idx = (n - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedValues[lo];
  return sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * (idx - lo);
}

function collectLaneQueueVehicles(sim, lane, speedThreshold, maxHeadDistance) {
  const ordered = sim.laneVehicles.get(lane.id) || [];
  if (ordered.length === 0) return { vehicles: [], reachesEntrance: false };

  // Find the front-most stopped/slow vehicle forming the queue behind the stop line
  let headIdx = -1;
  const anchorPos = lane.stopLineMeters ?? lane.lengthMeters;
  for (let i = 0; i < ordered.length; i++) {
    const v = ordered[i];
    const frontBumper = v.distanceMeters + v.halfLengthMeters;
    if (frontBumper > anchorPos + 1.5) continue;
    if (v.speedMps <= speedThreshold) {
      if (anchorPos - frontBumper <= maxHeadDistance) {
        headIdx = i;
      }
      break;
    }
  }

  if (headIdx === -1) return { vehicles: [], reachesEntrance: false };

  const queued = [ordered[headIdx]];
  for (let i = headIdx + 1; i < ordered.length; i++) {
    const ahead = queued[queued.length - 1];
    const curr = ordered[i];
    if (curr.speedMps > speedThreshold) break;
    const gap = (ahead.distanceMeters - ahead.halfLengthMeters) - (curr.distanceMeters + curr.halfLengthMeters);
    if (gap > CONSECUTIVE_QUEUE_GAP_TOLERANCE_M) break;
    queued.push(curr);
  }

  const tail = queued[queued.length - 1];
  const tailRear = tail.distanceMeters - tail.halfLengthMeters;
  const entranceClearance = lane.entryOffsetFromEndMeters + SPILLBACK_TAIL_THRESHOLD_M;
  const reachesEntrance = tailRear <= entranceClearance;

  return { vehicles: queued, reachesEntrance };
}

function collectEntryVirtualQueue(sim, laneId, visitedVirtualLanes, outSet) {
  if (!sim || typeof sim.entryVirtualQueues?.get !== 'function') return 0;
  if (visitedVirtualLanes && visitedVirtualLanes.has(laneId)) return 0;
  const vQueue = sim.entryVirtualQueues.get(laneId);
  if (!vQueue || vQueue.length === 0) return 0;
  if (visitedVirtualLanes) visitedVirtualLanes.add(laneId);
  for (const ev of vQueue) {
    if (outSet) outSet.add(ev.id);
  }
  return vQueue.length;
}

function measureApproachQueueWithSpillback(
  sim,
  lane,
  speedThreshold,
  maxHeadDistance,
  visitedLaneIds,
  visitedVirtualLanes,
  outSet,
  isRootApproach = false
) {
  if (visitedLaneIds.has(lane.id)) return 0;
  visitedLaneIds.add(lane.id);

  const { vehicles, reachesEntrance } = collectLaneQueueVehicles(
    sim,
    lane,
    speedThreshold,
    maxHeadDistance
  );
  const upstreamNode = sim.nodeMap.get(lane.from);
  const isEntryLane = Boolean(upstreamNode && upstreamNode.type === 'entry_exit');

  let count = 0;
  for (const v of vehicles) {
    count++;
    if (outSet) outSet.add(v.id);
  }

  if (isEntryLane && (reachesEntrance || isRootApproach)) {
    count += collectEntryVirtualQueue(sim, lane.id, visitedVirtualLanes, outSet);
  }

  if (vehicles.length === 0) return count;

  // If the queue packs all the way back to the upstream junction entrance, follow spillback
  if (reachesEntrance && upstreamNode && upstreamNode.type === 'intersection') {
    // Count any stopped/slow vehicles stalled inside the upstream junction targeting this lane
    for (const v of sim.vehicles) {
      if (
        v.mode === 'junction' &&
        v.junction &&
        v.junction.nodeId === upstreamNode.id &&
        v.junction.outLaneId === lane.id &&
        v.speedMps <= speedThreshold
      ) {
        count++;
        if (outSet) outSet.add(v.id);
      }
    }

    // Check upstream incoming lanes whose front queued vehicle is stopped at the stop line waiting for this full lane
    const upstreamIncoming = sim.incomingLanesByNode.get(upstreamNode.id) || [];
    for (const upLane of upstreamIncoming) {
      if (visitedLaneIds.has(upLane.id)) continue;
      const upOrdered = sim.laneVehicles.get(upLane.id) || [];
      if (upOrdered.length === 0) continue;

      const upHead = upOrdered.find((v) => v.speedMps <= speedThreshold);
      if (!upHead) continue;

      const upAnchor = upLane.stopLineMeters ?? upLane.lengthMeters;
      const upFront = upHead.distanceMeters + upHead.halfLengthMeters;
      if (upAnchor - upFront > 4.0) continue;

      const planned = sim.peekPlannedStep(upHead, upLane);
      if (planned && planned.outLane && planned.outLane.id === lane.id) {
        count += measureApproachQueueWithSpillback(
          sim,
          upLane,
          speedThreshold,
          maxHeadDistance,
          visitedLaneIds,
          visitedVirtualLanes,
          outSet,
          false
        );
      }
    }
  }

  return count;
}

export class MetricsTracker {
  constructor(options = {}) {
    this.warmupSeconds = options.warmupSeconds ?? METRICS_WARMUP_SECONDS;
    this.queueSpeedThresholdMps = options.queueSpeedThresholdMps ?? QUEUE_SPEED_THRESHOLD_MPS;
    this.queueMaxDistanceMeters = options.queueMaxDistanceMeters ?? QUEUE_MAX_DISTANCE_METERS;
    this.reset();
  }

  reset() {
    this.totalCompleted = 0;
    this.journeyTimes = [];
    this.ambulanceTrips = [];
    this.currentQueue = 0;
    this.currentLongestApproachQueue = 0;
    this.currentStopped = 0;
    this.weightedQueueSum = 0;
    this.measuredSeconds = 0;
    this.peakQueue = 0;
    this.longestApproachQueue = 0;
  }

  recordVehicleExit(vehicle, exitTime) {
    this.totalCompleted++;
    const duration = Math.max(0, exitTime - vehicle.spawnTime);

    if (vehicle.type === 'ambulance') {
      this.ambulanceTrips.push({
        id: vehicle.id,
        spawnTime: vehicle.spawnTime,
        exitTime,
        travelTime: duration,
        manual: Boolean(vehicle.isManualEmergency),
      });
    }

    if (vehicle.spawnTime >= this.warmupSeconds) {
      this.journeyTimes.push(duration);
    }
  }

  recordStep(sim, dtSeconds) {
    const uniqueQueuedVehicleIds = new Set();
    let currentLongest = 0;

    for (const lane of sim.laneMap.values()) {
      if (lane.stopLineMeters === null) continue;
      const approachTotal = measureApproachQueueWithSpillback(
        sim,
        lane,
        this.queueSpeedThresholdMps,
        this.queueMaxDistanceMeters,
        new Set(),
        new Set(),
        uniqueQueuedVehicleIds,
        true
      );
      if (approachTotal > currentLongest) {
        currentLongest = approachTotal;
      }
    }

    let virtualWaitingCount = 0;
    if (sim.entryVirtualQueues) {
      for (const queue of sim.entryVirtualQueues.values()) {
        virtualWaitingCount += queue.length;
        for (const ev of queue) {
          uniqueQueuedVehicleIds.add(ev.id);
        }
      }
    }

    const totalQueued = uniqueQueuedVehicleIds.size;

    let stoppedCount = virtualWaitingCount;
    for (const v of sim.vehicles) {
      if (v.speedMps <= this.queueSpeedThresholdMps) {
        stoppedCount++;
      }
    }

    this.currentQueue = totalQueued;
    this.currentLongestApproachQueue = currentLongest;
    this.currentStopped = stoppedCount;

    if (sim.elapsedSeconds >= this.warmupSeconds && dtSeconds > 0) {
      this.weightedQueueSum += totalQueued * dtSeconds;
      this.measuredSeconds += dtSeconds;
      if (totalQueued > this.peakQueue) {
        this.peakQueue = totalQueued;
      }
      if (currentLongest > this.longestApproachQueue) {
        this.longestApproachQueue = currentLongest;
      }
    }
  }

  getSummary(sim) {
    const sortedJourneys = [...this.journeyTimes].sort((a, b) => a - b);
    const journeyCount = sortedJourneys.length;
    const avgJourneyTime =
      journeyCount > 0
        ? sortedJourneys.reduce((sum, val) => sum + val, 0) / journeyCount
        : null;
    const medianJourneyTime = computePercentile(sortedJourneys, 0.5);
    const p90JourneyTime = computePercentile(sortedJourneys, 0.9);

    const avgQueue =
      this.measuredSeconds > 0 ? this.weightedQueueSum / this.measuredSeconds : null;

    const ambCount = this.ambulanceTrips.length;
    const lastAmbulanceTrip = ambCount > 0 ? this.ambulanceTrips[ambCount - 1] : null;
    const avgAmbulanceTime =
      ambCount > 0
        ? this.ambulanceTrips.reduce((sum, item) => sum + item.travelTime, 0) / ambCount
        : null;

    const activeCount = sim ? sim.vehicles.length : 0;
    const elapsedSeconds = sim ? sim.elapsedSeconds : 0;
    const inWarmup = elapsedSeconds < this.warmupSeconds;

    return {
      elapsedSeconds,
      warmupSeconds: this.warmupSeconds,
      inWarmup,
      activeCount,
      totalCompleted: this.totalCompleted,
      measuredTripsCount: journeyCount,
      currentStopped: this.currentStopped,
      avgJourneyTime,
      medianJourneyTime,
      p90JourneyTime,
      currentQueue: this.currentQueue,
      currentLongestApproachQueue: this.currentLongestApproachQueue,
      avgQueue,
      peakQueue: this.peakQueue,
      longestApproachQueue: this.longestApproachQueue,
      ambulanceTrips: [...this.ambulanceTrips],
      ambulanceCount: ambCount,
      lastAmbulanceTime: lastAmbulanceTrip ? lastAmbulanceTrip.travelTime : null,
      avgAmbulanceTime,
    };
  }
}
