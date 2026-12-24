/**
 * ============================================================================
 * CITY BLOCK, BUILDING, PARK & PARKING LOT LAYOUT DATA
 * ============================================================================
 * Pure data generated deterministically from a seed and ROAD_NETWORK geometry.
 * Keeping layout data separate from drawing code lets us change seeds, swap
 * layouts, or adjust building density without touching the renderer.
 */
import { createSeededRng } from './rng.js';
import {
  CITY_SEED,
  LANE_WIDTH,
  SIDEWALK_WIDTH,
} from './settings.js';
import { ROAD_NETWORK } from './networkData.js';

const SIDEWALK_MARGIN = 10;
const MAP_EDGE_MARGIN = 5;
const BUILDING_GAP = 5.5;
const SHADOW_OFFSETS = {
  light: { dx: 2.2, dy: 2.2 },
  medium: { dx: 3.1, dy: 3.1 },
  dark: { dx: 4.0, dy: 4.0 },
};

function randomRange(rng, min, max) {
  return min + rng() * (max - min);
}

function shuffleInPlace(array, rng) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

function extractSafeBlockRects(network) {
  const signalNodes = network.intersections.filter((n) => n.type === 'intersection');
  const colXs = [...new Set(signalNodes.map((n) => n.x))].sort((a, b) => a - b);
  const rowYs = [...new Set(signalNodes.map((n) => n.y))].sort((a, b) => a - b);

  const sampleRoad = network.roads[0];
  const lanesPerDir = sampleRoad ? sampleRoad.lanesPerDirection : 1;
  const laneWidth = sampleRoad ? sampleRoad.laneWidth : LANE_WIDTH;
  const sidewalkWidth = sampleRoad ? sampleRoad.sidewalkWidth : SIDEWALK_WIDTH;
  const halfCorridor = lanesPerDir * laneWidth + sidewalkWidth;
  const roadClearance = halfCorridor + SIDEWALK_MARGIN;

  const xIntervals = [];
  const xStops = [0, ...colXs, network.bounds.width];
  for (let i = 0; i < xStops.length - 1; i++) {
    const left = i === 0 ? xStops[i] + MAP_EDGE_MARGIN : xStops[i] + roadClearance;
    const right = i === xStops.length - 2 ? xStops[i + 1] - MAP_EDGE_MARGIN : xStops[i + 1] - roadClearance;
    if (right - left >= 28) {
      xIntervals.push({
        start: left,
        end: right,
        isInterior: i > 0 && i < xStops.length - 2,
      });
    }
  }

  const yIntervals = [];
  const yStops = [0, ...rowYs, network.bounds.height];
  for (let j = 0; j < yStops.length - 1; j++) {
    const top = j === 0 ? yStops[j] + MAP_EDGE_MARGIN : yStops[j] + roadClearance;
    const bottom = j === yStops.length - 2 ? yStops[j + 1] - MAP_EDGE_MARGIN : yStops[j + 1] - roadClearance;
    if (bottom - top >= 28) {
      yIntervals.push({
        start: top,
        end: bottom,
        isInterior: j > 0 && j < yStops.length - 2,
      });
    }
  }

  const blocks = [];
  for (let r = 0; r < yIntervals.length; r++) {
    for (let c = 0; c < xIntervals.length; c++) {
      const xi = xIntervals[c];
      const yi = yIntervals[r];
      blocks.push({
        id: `B_${r}_${c}`,
        row: r,
        col: c,
        x: xi.start,
        y: yi.start,
        width: xi.end - xi.start,
        height: yi.end - yi.start,
        isInterior: xi.isInterior && yi.isInterior,
      });
    }
  }

  return blocks;
}

function subdivideRect(rect, rng, outPlots) {
  const minSplitTarget = 48;
  const minPlotSide = 22;

  const canSplitX = rect.width >= minSplitTarget && rect.width - BUILDING_GAP >= minPlotSide * 2;
  const canSplitY = rect.height >= minSplitTarget && rect.height - BUILDING_GAP >= minPlotSide * 2;

  if (!canSplitX && !canSplitY) {
    outPlots.push(rect);
    return;
  }

  // Stop early occasionally on medium plots so building sizes stay varied
  if (rect.width <= 66 && rect.height <= 66 && rng() < 0.28) {
    outPlots.push(rect);
    return;
  }

  let splitVertical;
  if (canSplitX && canSplitY) {
    splitVertical = rect.width >= rect.height ? rng() < 0.78 : rng() < 0.22;
  } else {
    splitVertical = canSplitX;
  }

  const gap = BUILDING_GAP + rng() * 1.5;

  if (splitVertical) {
    const usable = rect.width - gap;
    const minRatio = minPlotSide / usable;
    const ratio = randomRange(rng, Math.max(0.36, minRatio), Math.min(0.64, 1 - minRatio));
    const w1 = usable * ratio;
    const w2 = usable - w1;
    subdivideRect({ x: rect.x, y: rect.y, width: w1, height: rect.height }, rng, outPlots);
    subdivideRect({ x: rect.x + w1 + gap, y: rect.y, width: w2, height: rect.height }, rng, outPlots);
  } else {
    const usable = rect.height - gap;
    const minRatio = minPlotSide / usable;
    const ratio = randomRange(rng, Math.max(0.36, minRatio), Math.min(0.64, 1 - minRatio));
    const h1 = usable * ratio;
    const h2 = usable - h1;
    subdivideRect({ x: rect.x, y: rect.y, width: rect.width, height: h1 }, rng, outPlots);
    subdivideRect({ x: rect.x, y: rect.y + h1 + gap, width: rect.width, height: h2 }, rng, outPlots);
  }
}

function buildLShapePoints(x, y, w, h, cornerIndex, rng) {
  const cutW = w * randomRange(rng, 0.36, 0.5);
  const cutH = h * randomRange(rng, 0.36, 0.5);

  if (cornerIndex === 0) {
    return [
      { x: x + cutW, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
      { x, y: y + cutH },
      { x: x + cutW, y: y + cutH },
    ];
  }
  if (cornerIndex === 1) {
    return [
      { x, y },
      { x: x + w - cutW, y },
      { x: x + w - cutW, y: y + cutH },
      { x: x + w, y: y + cutH },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  }
  if (cornerIndex === 2) {
    return [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h - cutH },
      { x: x + w - cutW, y: y + h - cutH },
      { x: x + w - cutW, y: y + h },
      { x, y: y + h },
    ];
  }
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x: x + cutW, y: y + h },
    { x: x + cutW, y: y + h - cutH },
    { x, y: y + h - cutH },
  ];
}

function buildUShapePoints(x, y, w, h, side, rng) {
  const notchW = w * randomRange(rng, 0.34, 0.44);
  const notchD = h * randomRange(rng, 0.3, 0.4);
  const left = x + (w - notchW) * 0.5;
  const right = left + notchW;

  if (side === 'top') {
    return [
      { x, y },
      { x: left, y },
      { x: left, y: y + notchD },
      { x: right, y: y + notchD },
      { x: right, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  }
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x: right, y: y + h },
    { x: right, y: y + h - notchD },
    { x: left, y: y + h - notchD },
    { x: left, y: y + h },
    { x, y: y + h },
  ];
}

function buildRoofDetails(x, y, w, h, shape, rng) {
  const details = [];
  if (w < 20 || h < 20) return details;

  if (shape === 'rect') {
    if (rng() < 0.65) {
      // Inner roof parapet / upper tier
      const pad = randomRange(rng, 3.5, 5.5);
      if (w - pad * 2 >= 10 && h - pad * 2 >= 10) {
        details.push({
          kind: 'tier',
          x: x + pad,
          y: y + pad,
          width: w - pad * 2,
          height: h - pad * 2,
        });
      }
    }
    if (rng() < 0.55) {
      const unitW = randomRange(rng, 4.5, Math.min(9, w * 0.28));
      const unitH = randomRange(rng, 4.5, Math.min(9, h * 0.28));
      details.push({
        kind: 'unit',
        x: x + randomRange(rng, 5, Math.max(5.5, w - unitW - 5)),
        y: y + randomRange(rng, 5, Math.max(5.5, h - unitH - 5)),
        width: unitW,
        height: unitH,
      });
    }
  } else if (shape === 'L' && rng() < 0.5) {
    const unitW = 5;
    const unitH = 5;
    details.push({
      kind: 'unit',
      x: x + w * 0.5 - unitW * 0.5,
      y: y + h * 0.5 - unitH * 0.5,
      width: unitW,
      height: unitH,
    });
  }

  return details;
}

function buildBuildingsBlock(block, rng) {
  const plots = [];
  subdivideRect(
    { x: block.x, y: block.y, width: block.width, height: block.height },
    rng,
    plots
  );

  const tones = ['light', 'medium', 'dark'];
  const buildings = [];

  for (let i = 0; i < plots.length; i++) {
    const plot = plots[i];
    const inset = randomRange(rng, 0.5, 2.0);
    const x = plot.x + inset;
    const y = plot.y + inset;
    const w = Math.max(14, plot.width - inset * 2);
    const h = Math.max(14, plot.height - inset * 2);

    let shape = 'rect';
    const roll = rng();
    if (w >= 34 && h >= 28 && roll < 0.2) {
      shape = 'U';
    } else if (w >= 26 && h >= 26 && roll < 0.55) {
      shape = 'L';
    }

    let points;
    if (shape === 'L') {
      points = buildLShapePoints(x, y, w, h, Math.floor(rng() * 4), rng);
    } else if (shape === 'U') {
      points = buildUShapePoints(x, y, w, h, rng() < 0.5 ? 'top' : 'bottom', rng);
    } else {
      points = [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ];
    }

    const roofTone = tones[Math.floor(rng() * tones.length)];
    buildings.push({
      id: `${block.id}_B_${i}`,
      shape,
      points,
      bounds: { x, y, width: w, height: h },
      roofTone,
      shadowOffset: SHADOW_OFFSETS[roofTone],
      details: buildRoofDetails(x, y, w, h, shape, rng),
    });
  }

  return {
    ...block,
    kind: 'buildings',
    buildings,
  };
}

function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-4) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function buildParkBlock(block, rng) {
  const cx = block.x + block.width * 0.5;
  const cy = block.y + block.height * 0.5;
  const pathWidth = Math.min(7.5, Math.min(block.width, block.height) * 0.12);
  const plazaRadius = Math.min(12, Math.min(block.width, block.height) * 0.16);

  const paths = [
    { x1: block.x + 2, y1: cy, x2: block.x + block.width - 2, y2: cy, width: pathWidth },
    { x1: cx, y1: block.y + 2, x2: cx, y2: block.y + block.height - 2, width: pathWidth },
  ];

  if (block.width >= 90 && block.height >= 90 && rng() < 0.65) {
    paths.push({
      x1: block.x + 6,
      y1: block.y + 6,
      x2: block.x + block.width - 6,
      y2: block.y + block.height - 6,
      width: pathWidth * 0.85,
    });
  }

  const trees = [];
  const targetTrees = Math.max(4, Math.floor((block.width * block.height) / 850));
  let attempts = 0;

  while (trees.length < targetTrees && attempts < targetTrees * 18) {
    attempts++;
    const radius = randomRange(rng, 4.5, 7.2);
    const pad = radius + 3.5;
    if (block.width <= pad * 2 || block.height <= pad * 2) break;

    const tx = randomRange(rng, block.x + pad, block.x + block.width - pad);
    const ty = randomRange(rng, block.y + pad, block.y + block.height - pad);

    if (Math.hypot(tx - cx, ty - cy) < plazaRadius + radius + 2.5) continue;

    let hitsPath = false;
    for (const path of paths) {
      if (pointToSegmentDistance(tx, ty, path.x1, path.y1, path.x2, path.y2) < path.width * 0.5 + radius + 2) {
        hitsPath = true;
        break;
      }
    }
    if (hitsPath) continue;

    let hitsTree = false;
    for (const other of trees) {
      if (Math.hypot(tx - other.x, ty - other.y) < radius + other.radius + 2.5) {
        hitsTree = true;
        break;
      }
    }
    if (hitsTree) continue;

    trees.push({ x: tx, y: ty, radius });
  }

  return {
    ...block,
    kind: 'park',
    paths,
    plaza: { x: cx, y: cy, radius: plazaRadius },
    trees,
  };
}

function buildParkingLotBlock(block) {
  const pad = 2;
  const x = block.x + pad;
  const y = block.y + pad;
  const width = Math.max(20, block.width - pad * 2);
  const height = Math.max(20, block.height - pad * 2);

  const horizontal = width >= height;
  const longSpan = horizontal ? width : height;
  const shortSpan = horizontal ? height : width;

  const stallWidth = 9.5;
  const hasDoubleRow = shortSpan >= 50;
  const stallDepth = hasDoubleRow
    ? Math.min(16, Math.floor((shortSpan - 18) * 0.5))
    : Math.min(16, Math.floor(shortSpan * 0.42));

  const endMargin = 8;
  const usableRun = longSpan - endMargin * 2;
  const bayCount = Math.max(2, Math.floor(usableRun / stallWidth));
  const actualBayWidth = usableRun / bayCount;
  const lines = [];

  if (horizontal) {
    // Top row of parking bays
    for (let i = 0; i <= bayCount; i++) {
      const lx = x + endMargin + i * actualBayWidth;
      lines.push({ x1: lx, y1: y + 2, x2: lx, y2: y + 2 + stallDepth });
    }
    lines.push({
      x1: x + endMargin,
      y1: y + 2,
      x2: x + endMargin + bayCount * actualBayWidth,
      y2: y + 2,
    });

    // Bottom row of parking bays (if block is tall enough for a central driving aisle)
    if (hasDoubleRow) {
      for (let i = 0; i <= bayCount; i++) {
        const lx = x + endMargin + i * actualBayWidth;
        lines.push({
          x1: lx,
          y1: y + height - 2 - stallDepth,
          x2: lx,
          y2: y + height - 2,
        });
      }
      lines.push({
        x1: x + endMargin,
        y1: y + height - 2,
        x2: x + endMargin + bayCount * actualBayWidth,
        y2: y + height - 2,
      });
    }
  } else {
    // Left column of parking bays
    for (let i = 0; i <= bayCount; i++) {
      const ly = y + endMargin + i * actualBayWidth;
      lines.push({ x1: x + 2, y1: ly, x2: x + 2 + stallDepth, y2: ly });
    }
    lines.push({
      x1: x + 2,
      y1: y + endMargin,
      x2: x + 2,
      y2: y + endMargin + bayCount * actualBayWidth,
    });

    // Right column of parking bays
    if (hasDoubleRow) {
      for (let i = 0; i <= bayCount; i++) {
        const ly = y + endMargin + i * actualBayWidth;
        lines.push({
          x1: x + width - 2 - stallDepth,
          y1: ly,
          x2: x + width - 2,
          y2: ly,
        });
      }
      lines.push({
        x1: x + width - 2,
        y1: y + endMargin,
        x2: x + width - 2,
        y2: y + endMargin + bayCount * actualBayWidth,
      });
    }
  }

  return {
    ...block,
    kind: 'parking',
    lot: { x, y, width, height },
    lines,
  };
}

export function createCityLayout(network = ROAD_NETWORK, seed = CITY_SEED) {
  const rng = createSeededRng(seed);
  const rawBlocks = extractSafeBlockRects(network);

  // Pick 1-2 parking lots (from blocks large enough for clear bays) and 2-3 parks
  const parkingCandidates = shuffleInPlace(
    rawBlocks.filter((b) => Math.max(b.width, b.height) >= 84 && Math.min(b.width, b.height) >= 48),
    rng
  );
  const parkingIds = new Set(parkingCandidates.slice(0, 2).map((b) => b.id));

  const remaining = shuffleInPlace(
    rawBlocks.filter((b) => !parkingIds.has(b.id)),
    rng
  );
  const parkCount = Math.min(3, Math.max(2, Math.round(rawBlocks.length * 0.18)));
  const parkIds = new Set(remaining.slice(0, parkCount).map((b) => b.id));

  const blocks = rawBlocks.map((block) => {
    if (parkingIds.has(block.id)) {
      return buildParkingLotBlock(block);
    }
    if (parkIds.has(block.id)) {
      return buildParkBlock(block, rng);
    }
    return buildBuildingsBlock(block, rng);
  });

  return {
    seed,
    blocks,
  };
}

export const CITY_LAYOUT = createCityLayout(ROAD_NETWORK, CITY_SEED);
