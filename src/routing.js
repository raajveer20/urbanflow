/**
 * ============================================================================
 * SHORTEST-PATH VEHICLE ROUTING
 * ============================================================================
 * Computes shortest paths through the road network by road length, avoiding
 * any closed roads, and returns the sequence of lanes and junction turns
 * (straight, left, right) from an entry lane to a destination exit node.
 */

export function classifyTurn(uIn, uOut) {
  const dot = uIn.x * uOut.x + uIn.y * uOut.y;
  const cross = uIn.x * uOut.y - uIn.y * uOut.x;
  if (dot > 0.7) return 'straight';
  if (cross > 0.3) return 'right';
  if (cross < -0.3) return 'left';
  return 'uturn';
}

/**
 * Finds the shortest path from entryLaneId to exitNodeId by road length.
 * @param {object} network - ROAD_NETWORK data
 * @param {string} entryLaneId - Starting lane ID from a map entry node
 * @param {string} exitNodeId - Target boundary exit node ID
 * @param {string[]|Set<string>} closedRoadIds - Road IDs to avoid
 */
export function findShortestRoute(network, entryLaneId, exitNodeId, closedRoadIds = []) {
  const closedSet = closedRoadIds instanceof Set ? closedRoadIds : new Set(closedRoadIds);
  const nodeMap = new Map(network.intersections.map((n) => [n.id, n]));
  const laneMap = new Map();
  const outgoingByNode = new Map();

  for (const node of network.intersections) {
    outgoingByNode.set(node.id, []);
  }

  for (const road of network.roads) {
    if (closedSet.has(road.id)) continue;
    for (const lane of road.lanes) {
      laneMap.set(lane.id, lane);
      outgoingByNode.get(lane.from)?.push(lane);
    }
  }

  const startLane = laneMap.get(entryLaneId);
  if (!startLane) return null;

  const startNode = nodeMap.get(startLane.to);
  if (!startNode) return null;

  if (startLane.to === exitNodeId) {
    return {
      laneIds: [startLane.id],
      junctionSteps: [],
      totalLengthPx: startLane.length,
    };
  }

  // Dijkstra over directed lane-transitions so immediate U-turns on the same road are avoided
  const dist = new Map();
  const prev = new Map();
  const visited = new Set();
  const queue = [];

  const startStateKey = `${startLane.to}|${startLane.roadId}`;
  dist.set(startStateKey, startLane.length);
  prev.set(startStateKey, { prevKey: null, lane: startLane });
  queue.push({ key: startStateKey, nodeId: startLane.to, lastRoadId: startLane.roadId, cost: startLane.length });

  let bestGoalKey = null;
  let bestGoalCost = Infinity;

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift();
    if (visited.has(current.key)) continue;
    visited.add(current.key);

    if (current.nodeId === exitNodeId) {
      if (current.cost < bestGoalCost) {
        bestGoalCost = current.cost;
        bestGoalKey = current.key;
      }
      break;
    }

    const node = nodeMap.get(current.nodeId);
    if (!node || (node.type === 'entry_exit' && current.nodeId !== exitNodeId)) {
      continue;
    }

    const outgoing = outgoingByNode.get(current.nodeId) || [];
    for (const nextLane of outgoing) {
      // Disallow immediate U-turn back onto the road we just arrived from
      if (nextLane.roadId === current.lastRoadId) continue;

      const destNode = nodeMap.get(nextLane.to);
      if (destNode && destNode.type === 'entry_exit' && nextLane.to !== exitNodeId) {
        continue;
      }

      const nextCost = current.cost + nextLane.length;
      const nextKey = `${nextLane.to}|${nextLane.roadId}`;
      if (nextCost < (dist.get(nextKey) ?? Infinity)) {
        dist.set(nextKey, nextCost);
        prev.set(nextKey, { prevKey: current.key, lane: nextLane });
        queue.push({
          key: nextKey,
          nodeId: nextLane.to,
          lastRoadId: nextLane.roadId,
          cost: nextCost,
        });
      }
    }
  }

  if (!bestGoalKey) return null;

  const lanes = [];
  let cursor = bestGoalKey;
  while (cursor) {
    const step = prev.get(cursor);
    if (!step) break;
    lanes.push(step.lane);
    cursor = step.prevKey;
  }
  lanes.reverse();

  const junctionSteps = [];
  for (let i = 0; i < lanes.length - 1; i++) {
    const inLane = lanes[i];
    const outLane = lanes[i + 1];
    junctionSteps.push({
      nodeId: inLane.to,
      inLaneId: inLane.id,
      outLaneId: outLane.id,
      turn: classifyTurn(inLane.unitVector, outLane.unitVector),
    });
  }

  return {
    laneIds: lanes.map((l) => l.id),
    junctionSteps,
    totalLengthPx: bestGoalCost,
  };
}
