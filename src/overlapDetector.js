/**
 * ============================================================================
 * ROTATED-RECTANGLE OVERLAP DETECTOR (Spatial Grid + 2D SAT)
 * ============================================================================
 * Inserts vehicles into a coarse spatial hash grid so only nearby vehicles are
 * compared, then runs exact rotated-rectangle SAT tests using real length,
 * width, position, and rotation angle. Counts intersections and records the
 * first 20 distinct cases with vehicle types, location, and cause.
 */

const MAX_LOGGED_CASES = 20;
const SAT_EPSILON = 1e-4;
const SPATIAL_CELL_PX = 64;

export function getVehicleRect(vehicle, pxPerMeter) {
  return {
    x: vehicle.x,
    y: vehicle.y,
    halfLengthPx: vehicle.halfLengthMeters * pxPerMeter,
    halfWidthPx: vehicle.halfWidthPx,
    angle: vehicle.angle,
  };
}

/**
 * Exact 2D Separating Axis Theorem intersection check for two rotated rectangles.
 */
export function rotatedRectsIntersect(a, b) {
  const maxRadA = a.halfLengthPx + a.halfWidthPx;
  const maxRadB = b.halfLengthPx + b.halfWidthPx;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const maxDist = maxRadA + maxRadB;
  if (dx * dx + dy * dy >= maxDist * maxDist) {
    return false;
  }

  const cosA = Math.cos(a.angle);
  const sinA = Math.sin(a.angle);
  const cosB = Math.cos(b.angle);
  const sinB = Math.sin(b.angle);

  const ax1x = cosA;
  const ax1y = sinA;
  const ax2x = -sinA;
  const ax2y = cosA;

  const bx1x = cosB;
  const bx1y = sinB;
  const bx2x = -sinB;
  const bx2y = cosB;

  const axes = [
    [ax1x, ax1y],
    [ax2x, ax2y],
    [bx1x, bx1y],
    [bx2x, bx2y],
  ];

  for (let i = 0; i < 4; i++) {
    const ux = axes[i][0];
    const uy = axes[i][1];

    const centerProj = Math.abs(dx * ux + dy * uy);
    const radiusA =
      a.halfLengthPx * Math.abs(ax1x * ux + ax1y * uy) +
      a.halfWidthPx * Math.abs(ax2x * ux + ax2y * uy);
    const radiusB =
      b.halfLengthPx * Math.abs(bx1x * ux + bx1y * uy) +
      b.halfWidthPx * Math.abs(bx2x * ux + bx2y * uy);

    if (centerProj >= radiusA + radiusB - SAT_EPSILON) {
      return false;
    }
  }

  return true;
}

function classifyOverlap(a, b) {
  const sameLane = a.mode === 'lane' && b.mode === 'lane' && a.laneId === b.laneId;
  const hasBypass =
    a.bypassTargetId === b.id ||
    b.bypassTargetId === a.id ||
    Math.abs(a.lateralOffsetPx || 0) > 0.2 ||
    Math.abs(b.lateralOffsetPx || 0) > 0.2;

  const inOrNearJunction =
    a.mode === 'junction' ||
    b.mode === 'junction' ||
    Boolean(a.clearingJunction) ||
    Boolean(b.clearingJunction) ||
    !sameLane;

  if (hasBypass && sameLane) {
    return { location: 'lane', reason: 'bypass' };
  }
  if (sameLane && !a.clearingJunction && !b.clearingJunction) {
    return { location: 'lane', reason: 'same lane' };
  }
  if (inOrNearJunction) {
    return { location: 'junction', reason: 'junction swing' };
  }
  return { location: 'lane', reason: 'same lane' };
}

export class OverlapDetector {
  constructor(maxCases = MAX_LOGGED_CASES) {
    this.maxCases = maxCases;
    this.grid = new Map();
    this.seenPairs = new Set();
    this.reset();
  }

  reset() {
    this.totalOverlapSteps = 0;
    this.currentOverlapCount = 0;
    this.perSimCurrent = {};
    this.perSimTotal = {};
    this.loggedKeys = new Set();
    this.cases = [];
  }

  beginStep() {
    this.currentOverlapCount = 0;
    for (const key of Object.keys(this.perSimCurrent)) {
      this.perSimCurrent[key] = 0;
    }
  }

  inspectSimulation(sim, simLabel = 'sim') {
    const vehicles = sim.vehicles;
    const n = vehicles.length;
    if (!(simLabel in this.perSimTotal)) {
      this.perSimTotal[simLabel] = 0;
    }
    this.perSimCurrent[simLabel] = 0;

    if (n < 2) return 0;

    const grid = this.grid;
    grid.clear();
    const seenPairs = this.seenPairs;
    seenPairs.clear();

    const rects = new Array(n);
    for (let i = 0; i < n; i++) {
      const r = getVehicleRect(vehicles[i], sim.pxPerMeter);
      rects[i] = r;
      const rad = r.halfLengthPx + r.halfWidthPx;
      const minCx = Math.floor((r.x - rad) / SPATIAL_CELL_PX);
      const maxCx = Math.floor((r.x + rad) / SPATIAL_CELL_PX);
      const minCy = Math.floor((r.y - rad) / SPATIAL_CELL_PX);
      const maxCy = Math.floor((r.y + rad) / SPATIAL_CELL_PX);

      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) {
          const cellKey = ((cx + 512) << 12) ^ (cy + 512);
          let bucket = grid.get(cellKey);
          if (!bucket) {
            bucket = [];
            grid.set(cellKey, bucket);
          }
          bucket.push(i);
        }
      }
    }

    let count = 0;
    for (const bucket of grid.values()) {
      const len = bucket.length;
      if (len < 2) continue;
      for (let bi = 0; bi < len - 1; bi++) {
        const i = bucket[bi];
        for (let bj = bi + 1; bj < len; bj++) {
          const j = bucket[bj];
          const lo = i < j ? i : j;
          const hi = i < j ? j : i;
          const pairNum = lo * n + hi;
          if (seenPairs.has(pairNum)) continue;
          seenPairs.add(pairNum);

          if (!rotatedRectsIntersect(rects[lo], rects[hi])) continue;

          count++;
          this.currentOverlapCount++;
          this.totalOverlapSteps++;
          this.perSimCurrent[simLabel]++;
          this.perSimTotal[simLabel]++;

          const a = vehicles[lo];
          const b = vehicles[hi];
          const pairId =
            a.id < b.id ? `${simLabel}:${a.id}:${b.id}` : `${simLabel}:${b.id}:${a.id}`;
          if (!this.loggedKeys.has(pairId) && this.cases.length < this.maxCases) {
            this.loggedKeys.add(pairId);
            const { location, reason } = classifyOverlap(a, b);
            const entry = {
              timeSeconds: sim.elapsedSeconds,
              simLabel,
              idA: a.id,
              idB: b.id,
              typeA: a.type,
              typeB: b.type,
              location,
              reason,
            };
            this.cases.push(entry);
            console.warn(
              `[Overlap #${this.cases.length}] t=${entry.timeSeconds.toFixed(2)}s (${simLabel}): ${entry.typeA} (${entry.idA}) & ${entry.typeB} (${entry.idB}) in ${location} — ${reason}`
            );
          }
        }
      }
    }

    return count;
  }
}
