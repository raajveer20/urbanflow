/**
 * ============================================================================
 * ROAD NETWORK DATA (Configurable Grid with Lane Centerlines & Stop Lines)
 * ============================================================================
 * Pure data describing signalized intersections, boundary entry/exit points,
 * connecting roads, and per-lane centerlines & stop line positions.
 * Keeping this separate from the drawing code lets us swap in real map data
 * (such as OpenStreetMap) later.
 */
import {
  GRID_SIZE,
  LANE_WIDTH,
  LEFT_HAND_TRAFFIC,
  SIDEWALK_WIDTH,
  BLOCK_SIZE,
} from './settings.js';

export const ROAD_MARKING_METRICS = {
  curbRadius: 7,
  crosswalkGap: 3.5,
  crosswalkDepth: 8,
  stopLineGap: 4.5,
};

const HORIZONTAL_BLOCK_OFFSETS = [-8, 16, 4, 10];
const VERTICAL_BLOCK_OFFSETS = [-14, 10, -4, 6];
const BOUNDARY_STUB_RATIO = 0.72;

const DEFAULT_ROAD_CONFIG = {
  lanesPerDirection: 1,
  laneWidth: LANE_WIDTH,
  sidewalkWidth: SIDEWALK_WIDTH,
};

function buildAxisPositions(count, baseBlockSize, blockOffsets, corridorWidth, stubLength) {
  const positions = [];
  let cursor = stubLength;
  for (let i = 0; i < count; i++) {
    positions.push(cursor);
    if (i < count - 1) {
      const blockSpan = baseBlockSize + blockOffsets[i % blockOffsets.length];
      cursor += corridorWidth + blockSpan;
    }
  }
  return {
    positions,
    totalSize: cursor + stubLength,
  };
}

function buildNodes(columnX, rowY, mapWidth, mapHeight) {
  const list = [];

  // Signalized intersections inside the grid (GRID_SIZE x GRID_SIZE)
  for (let row = 0; row < rowY.length; row++) {
    for (let col = 0; col < columnX.length; col++) {
      list.push({
        id: `I_${row}_${col}`,
        type: 'intersection',
        row,
        col,
        x: columnX[col],
        y: rowY[row],
        hasSignal: true,
        isEntry: false,
        isExit: false,
      });
    }
  }

  // Entry/exit points along the West and East map edges
  for (let row = 0; row < rowY.length; row++) {
    list.push({
      id: `E_W_${row}`,
      type: 'entry_exit',
      edge: 'west',
      row,
      x: 0,
      y: rowY[row],
      hasSignal: false,
      isEntry: true,
      isExit: true,
    });
    list.push({
      id: `E_E_${row}`,
      type: 'entry_exit',
      edge: 'east',
      row,
      x: mapWidth,
      y: rowY[row],
      hasSignal: false,
      isEntry: true,
      isExit: true,
    });
  }

  // Entry/exit points along the North and South map edges
  for (let col = 0; col < columnX.length; col++) {
    list.push({
      id: `E_N_${col}`,
      type: 'entry_exit',
      edge: 'north',
      col,
      x: columnX[col],
      y: 0,
      hasSignal: false,
      isEntry: true,
      isExit: true,
    });
    list.push({
      id: `E_S_${col}`,
      type: 'entry_exit',
      edge: 'south',
      col,
      x: columnX[col],
      y: mapHeight,
      hasSignal: false,
      isEntry: true,
      isExit: true,
    });
  }

  return list;
}

function createDirectedLane(roadId, direction, laneIndex, startNode, endNode, ux, uy, nx, ny, lateralOffset, length, stopDist) {
  const start = {
    x: startNode.x + nx * lateralOffset,
    y: startNode.y + ny * lateralOffset,
  };
  const end = {
    x: endNode.x + nx * lateralOffset,
    y: endNode.y + ny * lateralOffset,
  };

  let stopLine = null;
  if (endNode.type !== 'entry_exit') {
    const distanceFromStart = Math.max(0, length - stopDist);
    stopLine = {
      x: start.x + ux * distanceFromStart,
      y: start.y + uy * distanceFromStart,
      distanceFromStart,
      distanceFromEnd: stopDist,
    };
  }

  return {
    id: `${roadId}_${direction}_${laneIndex}`,
    roadId,
    direction,
    laneIndex,
    from: startNode.id,
    to: endNode.id,
    start,
    end,
    length,
    unitVector: { x: ux, y: uy },
    stopLine,
  };
}

function buildRoadLanes(road, nodeMap, leftHandTraffic = LEFT_HAND_TRAFFIC) {
  const fromNode = nodeMap.get(road.from);
  const toNode = nodeMap.get(road.to);
  const dx = toNode.x - fromNode.x;
  const dy = toNode.y - fromNode.y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  const rightX = -uy;
  const rightY = ux;
  const sideSign = leftHandTraffic ? -1 : 1;

  const halfRoad = road.lanesPerDirection * road.laneWidth;
  const stopDist =
    halfRoad +
    ROAD_MARKING_METRICS.curbRadius +
    ROAD_MARKING_METRICS.crosswalkGap +
    ROAD_MARKING_METRICS.crosswalkDepth +
    ROAD_MARKING_METRICS.stopLineGap;

  const lanes = [];
  for (let i = 0; i < road.lanesPerDirection; i++) {
    const offset = (i + 0.5) * road.laneWidth;
    // Left-hand traffic (sideSign = -1): from -> to uses -right; to -> from uses +right
    lanes.push(
      createDirectedLane(
        road.id,
        'forward',
        i,
        fromNode,
        toNode,
        ux,
        uy,
        sideSign * rightX,
        sideSign * rightY,
        offset,
        length,
        stopDist
      )
    );
    lanes.push(
      createDirectedLane(
        road.id,
        'backward',
        i,
        toNode,
        fromNode,
        -ux,
        -uy,
        -sideSign * rightX,
        -sideSign * rightY,
        offset,
        length,
        stopDist
      )
    );
  }
  return lanes;
}

function buildRoads(rowCount, colCount, nodeMap, leftHandTraffic = LEFT_HAND_TRAFFIC) {
  const rawRoads = [];

  // Horizontal roads continuing from West edge through every intersection to East edge
  for (let row = 0; row < rowCount; row++) {
    const chain = [`E_W_${row}`];
    for (let col = 0; col < colCount; col++) {
      chain.push(`I_${row}_${col}`);
    }
    chain.push(`E_E_${row}`);

    for (let i = 0; i < chain.length - 1; i++) {
      rawRoads.push({
        id: `R_H_${row}_${i}`,
        from: chain[i],
        to: chain[i + 1],
        ...DEFAULT_ROAD_CONFIG,
      });
    }
  }

  // Vertical roads continuing from North edge through every intersection to South edge
  for (let col = 0; col < colCount; col++) {
    const chain = [`E_N_${col}`];
    for (let row = 0; row < rowCount; row++) {
      chain.push(`I_${row}_${col}`);
    }
    chain.push(`E_S_${col}`);

    for (let i = 0; i < chain.length - 1; i++) {
      rawRoads.push({
        id: `R_V_${col}_${i}`,
        from: chain[i],
        to: chain[i + 1],
        ...DEFAULT_ROAD_CONFIG,
      });
    }
  }

  return rawRoads.map((road) => ({
    ...road,
    lanes: buildRoadLanes(road, nodeMap, leftHandTraffic),
  }));
}

export function createGridNetwork(gridSize = GRID_SIZE, leftHandTraffic = LEFT_HAND_TRAFFIC) {
  const corridorWidth = 2 * (DEFAULT_ROAD_CONFIG.lanesPerDirection * LANE_WIDTH + SIDEWALK_WIDTH);
  const stubLength = Math.round(BLOCK_SIZE * BOUNDARY_STUB_RATIO);

  const { positions: columnX, totalSize: mapWidth } = buildAxisPositions(
    gridSize,
    BLOCK_SIZE,
    HORIZONTAL_BLOCK_OFFSETS,
    corridorWidth,
    stubLength
  );
  const { positions: rowY, totalSize: mapHeight } = buildAxisPositions(
    gridSize,
    BLOCK_SIZE,
    VERTICAL_BLOCK_OFFSETS,
    corridorWidth,
    stubLength
  );

  const intersections = buildNodes(columnX, rowY, mapWidth, mapHeight);
  const nodeMap = new Map(intersections.map((node) => [node.id, node]));
  const roads = buildRoads(gridSize, gridSize, nodeMap, leftHandTraffic);

  return {
    name: `${gridSize}x${gridSize} Varied City Grid`,
    gridSize,
    drivingSide: leftHandTraffic ? 'left' : 'right',
    bounds: {
      width: mapWidth,
      height: mapHeight,
    },
    intersections,
    roads,
  };
}

export const ROAD_NETWORK = createGridNetwork(GRID_SIZE, LEFT_HAND_TRAFFIC);
