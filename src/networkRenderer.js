/**
 * ============================================================================
 * TOP-DOWN ROAD NETWORK RENDERER
 * ============================================================================
 * Draws the road network onto an HTML5 Canvas purely from network data
 * (intersections, entry/exit boundary nodes, and roads), with zero hard-coded
 * coordinates.
 */

import { LEFT_HAND_TRAFFIC } from './settings.js';
import { ROAD_MARKING_METRICS } from './networkData.js';

const CROSSWALK_GAP = ROAD_MARKING_METRICS.crosswalkGap;
const CROSSWALK_DEPTH = ROAD_MARKING_METRICS.crosswalkDepth;
const CROSSWALK_STRIPE_WIDTH = 2.4;
const CROSSWALK_STRIPE_STEP = 6.8;
const STOP_LINE_GAP = ROAD_MARKING_METRICS.stopLineGap;
const CURB_RADIUS = ROAD_MARKING_METRICS.curbRadius;
const BLOCK_INSET_MARGIN = 6;

function intersectLines(p1, u1, p2, u2) {
  const denom = u1.x * u2.y - u1.y * u2.x;
  if (Math.abs(denom) < 1e-4) {
    return null;
  }
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const t = (dx * u2.y - dy * u2.x) / denom;
  return {
    x: p1.x + t * u1.x,
    y: p1.y + t * u1.y,
  };
}

function buildGraph(network) {
  const intersectionMap = new Map();
  const adjacency = new Map();

  for (const node of network.intersections) {
    intersectionMap.set(node.id, node);
    adjacency.set(node.id, []);
  }

  for (const road of network.roads) {
    const a = intersectionMap.get(road.from);
    const b = intersectionMap.get(road.to);
    if (!a || !b) continue;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-3) continue;

    const ux = dx / length;
    const uy = dy / length;
    const halfRoad = road.lanesPerDirection * road.laneWidth;
    const totalHalf = halfRoad + road.sidewalkWidth;

    adjacency.get(a.id).push({
      key: `${road.id}:${a.id}`,
      road,
      fromId: a.id,
      toId: b.id,
      ux,
      uy,
      right: { x: -uy, y: ux },
      left: { x: uy, y: -ux },
      angle: Math.atan2(uy, ux),
      length,
      halfRoad,
      sidewalkWidth: road.sidewalkWidth,
      totalHalf,
      setback: a.type === 'entry_exit' ? 0 : halfRoad + CURB_RADIUS,
    });

    adjacency.get(b.id).push({
      key: `${road.id}:${b.id}`,
      road,
      fromId: b.id,
      toId: a.id,
      ux: -ux,
      uy: -uy,
      right: { x: uy, y: -ux },
      left: { x: -uy, y: ux },
      angle: Math.atan2(-uy, -ux),
      length,
      halfRoad,
      sidewalkWidth: road.sidewalkWidth,
      totalHalf,
      setback: b.type === 'entry_exit' ? 0 : halfRoad + CURB_RADIUS,
    });
  }

  const approachMap = new Map();
  for (const [, list] of adjacency.entries()) {
    list.sort((e1, e2) => e1.angle - e2.angle);
    list.forEach((app, idx) => {
      app.index = idx;
      approachMap.set(app.key, app);
    });
  }

  return { intersectionMap, adjacency, approachMap };
}

function computeCornerGeometries(network, adjacency, useTotalHalf, filletRadius, updateSetbacks) {
  const geoms = new Map();

  for (const node of network.intersections) {
    const approaches = adjacency.get(node.id) || [];
    if (node.type === 'entry_exit' || approaches.length < 2) {
      geoms.set(node.id, { corners: [] });
      continue;
    }

    const corners = [];
    for (let i = 0; i < approaches.length; i++) {
      const curr = approaches[i];
      const next = approaches[(i + 1) % approaches.length];
      const currHalf = useTotalHalf ? curr.totalHalf : curr.halfRoad;
      const nextHalf = useTotalHalf ? next.totalHalf : next.halfRoad;

      const pCurr = {
        x: node.x + curr.right.x * currHalf,
        y: node.y + curr.right.y * currHalf,
      };
      const pNext = {
        x: node.x + next.left.x * nextHalf,
        y: node.y + next.left.y * nextHalf,
      };

      let delta = next.angle - curr.angle;
      if (delta <= 0) delta += Math.PI * 2;

      // Only fillet convex corners (< 180 deg) so lines never cross the intersection
      if (delta >= Math.PI - 0.05) {
        corners.push({
          curr,
          next,
          corner: null,
          outPoint: pCurr,
          inPoint: pNext,
          hasFillet: false,
        });
        continue;
      }

      const corner = intersectLines(
        pCurr,
        { x: curr.ux, y: curr.uy },
        pNext,
        { x: next.ux, y: next.uy }
      );

      if (!corner) {
        corners.push({
          curr,
          next,
          corner: null,
          outPoint: pCurr,
          inPoint: pNext,
          hasFillet: false,
        });
        continue;
      }

      const r = Math.min(curr.length * 0.18, next.length * 0.18, filletRadius);
      const outPoint = {
        x: corner.x + curr.ux * r,
        y: corner.y + curr.uy * r,
      };
      const inPoint = {
        x: corner.x + next.ux * r,
        y: corner.y + next.uy * r,
      };

      if (updateSetbacks) {
        const outDist = (outPoint.x - node.x) * curr.ux + (outPoint.y - node.y) * curr.uy;
        const inDist = (inPoint.x - node.x) * next.ux + (inPoint.y - node.y) * next.uy;
        curr.setback = Math.max(curr.setback, outDist);
        next.setback = Math.max(next.setback, inDist);
      }

      corners.push({
        curr,
        next,
        corner,
        outPoint,
        inPoint,
        hasFillet: true,
      });
    }

    geoms.set(node.id, { corners });
  }

  return geoms;
}

function polygonSignedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function insetPolygonWithMargins(points, edgeMargins) {
  const n = points.length;
  if (n < 3) return null;

  const offsetLines = [];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return null;

    // For a clockwise polygon in screen coordinates, (-dy/len, dx/len) points inward
    const nx = -dy / len;
    const ny = dx / len;
    const margin = edgeMargins[i];
    offsetLines.push({
      p: { x: a.x + nx * margin, y: a.y + ny * margin },
      u: { x: dx / len, y: dy / len },
    });
  }

  const inset = [];
  for (let i = 0; i < n; i++) {
    const prev = offsetLines[(i - 1 + n) % n];
    const curr = offsetLines[i];
    const pt = intersectLines(prev.p, prev.u, curr.p, curr.u);
    if (!pt) return null;
    inset.push(pt);
  }

  return polygonSignedArea(inset) > 10 ? inset : null;
}

function buildBoundaryLoopEdges(network, nodeMap, adjMap) {
  const { width, height } = network.bounds;
  const eps = 1;

  const north = [];
  const east = [];
  const south = [];
  const west = [];

  for (const node of network.intersections) {
    if (node.type !== 'entry_exit') continue;
    if (Math.abs(node.y) <= eps) north.push(node);
    else if (Math.abs(node.x - width) <= eps) east.push(node);
    else if (Math.abs(node.y - height) <= eps) south.push(node);
    else if (Math.abs(node.x) <= eps) west.push(node);
  }

  if (north.length === 0 && east.length === 0 && south.length === 0 && west.length === 0) {
    return;
  }

  const corners = [
    { id: '__C_NW', x: 0, y: 0 },
    { id: '__C_NE', x: width, y: 0 },
    { id: '__C_SE', x: width, y: height },
    { id: '__C_SW', x: 0, y: height },
  ];
  for (const c of corners) {
    nodeMap.set(c.id, c);
    adjMap.set(c.id, []);
  }

  north.sort((a, b) => a.x - b.x);
  east.sort((a, b) => a.y - b.y);
  south.sort((a, b) => b.x - a.x);
  west.sort((a, b) => b.y - a.y);

  const ring = [
    corners[0],
    ...north,
    corners[1],
    ...east,
    corners[2],
    ...south,
    corners[3],
    ...west,
  ];

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) continue;

    const edgeId = `__B_${i}`;
    adjMap.get(a.id).push({
      key: `${edgeId}:${a.id}`,
      roadId: edgeId,
      fromId: a.id,
      toId: b.id,
      angle: Math.atan2(dy, dx),
      margin: -2,
    });
    adjMap.get(b.id).push({
      key: `${edgeId}:${b.id}`,
      roadId: edgeId,
      fromId: b.id,
      toId: a.id,
      angle: Math.atan2(-dy, -dx),
      margin: -2,
    });
  }
}

function findBuildingBlocks(network, intersectionMap, adjacency) {
  const nodeMap = new Map(intersectionMap);
  const adjMap = new Map();

  for (const [id, list] of adjacency.entries()) {
    adjMap.set(
      id,
      list.map((app) => ({
        key: app.key,
        roadId: app.road.id,
        fromId: app.fromId,
        toId: app.toId,
        angle: app.angle,
        margin: app.totalHalf + BLOCK_INSET_MARGIN,
      }))
    );
  }

  buildBoundaryLoopEdges(network, nodeMap, adjMap);

  for (const list of adjMap.values()) {
    list.sort((a, b) => a.angle - b.angle);
  }

  const visited = new Set();
  const blocks = [];

  for (const startList of adjMap.values()) {
    for (const startEdge of startList) {
      if (visited.has(startEdge.key)) continue;

      const faceNodes = [];
      const edgeMargins = [];
      let currEdge = startEdge;
      let guard = 0;

      while (currEdge && !visited.has(currEdge.key) && guard < 200) {
        visited.add(currEdge.key);
        faceNodes.push(nodeMap.get(currEdge.fromId));
        edgeMargins.push(currEdge.margin);

        const nextList = adjMap.get(currEdge.toId);
        if (!nextList || nextList.length === 0) break;

        const twinKey = `${currEdge.roadId}:${currEdge.toId}`;
        const twinIdx = nextList.findIndex((e) => e.key === twinKey);
        if (twinIdx === -1) break;

        const nextIdx = (twinIdx - 1 + nextList.length) % nextList.length;
        currEdge = nextList[nextIdx];
        guard++;
      }

      if (faceNodes.length >= 3 && polygonSignedArea(faceNodes) > 1) {
        const inset = insetPolygonWithMargins(faceNodes, edgeMargins);
        if (inset) {
          blocks.push(inset);
        }
      }
    }
  }

  return blocks;
}

function tracePolygonPath(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
}

function drawGround(ctx, width, height, colors) {
  ctx.fillStyle = colors.ground;
  ctx.fillRect(0, 0, width, height);
}

function drawBuildingBlocks(ctx, blocks, colors) {
  for (const poly of blocks) {
    tracePolygonPath(ctx, poly);
    ctx.fillStyle = colors.buildingBlock;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = colors.buildingBlockBorder;
    ctx.stroke();
  }
}

function drawCornerLoopPolygon(ctx, corners, fillColor, strokeColor, strokeWidth) {
  if (corners.length === 0) return;

  ctx.beginPath();
  ctx.moveTo(corners[0].outPoint.x, corners[0].outPoint.y);

  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    if (c.hasFillet) {
      ctx.quadraticCurveTo(c.corner.x, c.corner.y, c.inPoint.x, c.inPoint.y);
    } else {
      ctx.lineTo(c.inPoint.x, c.inPoint.y);
    }
    const nextCorner = corners[(i + 1) % corners.length];
    ctx.lineTo(nextCorner.outPoint.x, nextCorner.outPoint.y);
  }
  ctx.closePath();

  ctx.fillStyle = fillColor;
  ctx.fill();

  if (strokeColor) {
    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = strokeColor;
    ctx.lineCap = 'round';
    for (const c of corners) {
      ctx.beginPath();
      ctx.moveTo(c.outPoint.x, c.outPoint.y);
      if (c.hasFillet) {
        ctx.quadraticCurveTo(c.corner.x, c.corner.y, c.inPoint.x, c.inPoint.y);
      } else {
        ctx.lineTo(c.inPoint.x, c.inPoint.y);
      }
      ctx.stroke();
    }
  }
}

function drawRoadStrip(ctx, a, appA, appB, halfWidth, fillColor, borderColor, borderWidth, startTrim, endTrim) {
  const startDist = Math.max(0, startTrim);
  const endDist = Math.min(appA.length, appA.length - Math.max(0, endTrim));
  if (endDist <= startDist) return;

  const sx = a.x + appA.ux * startDist;
  const sy = a.y + appA.uy * startDist;
  const ex = a.x + appA.ux * endDist;
  const ey = a.y + appA.uy * endDist;

  if (borderColor) {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.lineCap = 'butt';
    ctx.lineWidth = halfWidth * 2 + borderWidth * 2;
    ctx.strokeStyle = borderColor;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.lineCap = 'butt';
  ctx.lineWidth = halfWidth * 2;
  ctx.strokeStyle = fillColor;
  ctx.stroke();
}

function drawSidewalks(ctx, network, intersectionMap, sidewalkGeoms, approachMap, colors) {
  const sidewalkFillet = CURB_RADIUS + 6;

  for (const road of network.roads) {
    const a = intersectionMap.get(road.from);
    const b = intersectionMap.get(road.to);
    const appA = approachMap.get(`${road.id}:${road.from}`);
    const appB = approachMap.get(`${road.id}:${road.to}`);
    if (!a || !b || !appA || !appB) continue;

    const startTrim = a.type === 'entry_exit' ? 0 : appA.setback - CURB_RADIUS;
    const endTrim = b.type === 'entry_exit' ? 0 : appB.setback - CURB_RADIUS;

    drawRoadStrip(
      ctx,
      a,
      appA,
      appB,
      appA.totalHalf,
      colors.sidewalk,
      colors.buildingBlockBorder,
      1.2,
      startTrim,
      endTrim
    );
  }

  for (const node of network.intersections) {
    const geom = sidewalkGeoms.get(node.id);
    if (!geom) continue;
    drawCornerLoopPolygon(ctx, geom.corners, colors.sidewalk, colors.buildingBlockBorder, 1.4);
  }

  // Subtle sidewalk paving joints along straight sections
  ctx.lineCap = 'butt';
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.sidewalkJoint;

  for (const road of network.roads) {
    const a = intersectionMap.get(road.from);
    const b = intersectionMap.get(road.to);
    const appA = approachMap.get(`${road.id}:${road.from}`);
    const appB = approachMap.get(`${road.id}:${road.to}`);
    if (!a || !b || !appA || !appB) continue;

    const startDist = a.type === 'entry_exit' ? 12 : appA.setback + sidewalkFillet * 0.3;
    const endDist = appA.length - (b.type === 'entry_exit' ? 12 : appB.setback + sidewalkFillet * 0.3);
    const step = 22;

    for (let d = startDist; d <= endDist; d += step) {
      const cx = a.x + appA.ux * d;
      const cy = a.y + appA.uy * d;
      for (const side of [-1, 1]) {
        const inner = appA.halfRoad + 1.5;
        const outer = appA.totalHalf - 0.5;
        ctx.beginPath();
        ctx.moveTo(cx + appA.right.x * inner * side, cy + appA.right.y * inner * side);
        ctx.lineTo(cx + appA.right.x * outer * side, cy + appA.right.y * outer * side);
        ctx.stroke();
      }
    }
  }
}

function drawAsphaltAndCurbs(ctx, network, intersectionMap, asphaltGeoms, approachMap, colors) {
  for (const road of network.roads) {
    const a = intersectionMap.get(road.from);
    const b = intersectionMap.get(road.to);
    const appA = approachMap.get(`${road.id}:${road.from}`);
    const appB = approachMap.get(`${road.id}:${road.to}`);
    if (!a || !b || !appA || !appB) continue;

    const startTrim = a.type === 'entry_exit' ? 0 : appA.setback - CURB_RADIUS;
    const endTrim = b.type === 'entry_exit' ? 0 : appB.setback - CURB_RADIUS;

    drawRoadStrip(
      ctx,
      a,
      appA,
      appB,
      appA.halfRoad,
      colors.asphalt,
      colors.curb,
      1.5,
      startTrim,
      endTrim
    );
  }

  for (const node of network.intersections) {
    const geom = asphaltGeoms.get(node.id);
    if (!geom) continue;
    drawCornerLoopPolygon(ctx, geom.corners, colors.intersectionAsphalt, colors.curb, 1.5);
  }
}

function drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, offset) {
  ctx.beginPath();
  ctx.moveTo(x1 + nx * offset, y1 + ny * offset);
  ctx.lineTo(x2 + nx * offset, y2 + ny * offset);
  ctx.stroke();
}

function getApproachClearMargin(node, app) {
  if (node.type === 'entry_exit') {
    return 0;
  }
  return app.setback + CROSSWALK_GAP + CROSSWALK_DEPTH + STOP_LINE_GAP + 4;
}

function drawRoadMarkings(ctx, network, intersectionMap, approachMap, colors) {
  for (const road of network.roads) {
    const a = intersectionMap.get(road.from);
    const b = intersectionMap.get(road.to);
    const appA = approachMap.get(`${road.id}:${road.from}`);
    const appB = approachMap.get(`${road.id}:${road.to}`);
    if (!a || !b || !appA || !appB) continue;

    const marginA = getApproachClearMargin(a, appA);
    const marginB = getApproachClearMargin(b, appB);
    if (marginA + marginB >= appA.length) continue;

    const x1 = a.x + appA.ux * marginA;
    const y1 = a.y + appA.uy * marginA;
    const x2 = a.x + appA.ux * (appA.length - marginB);
    const y2 = a.y + appA.uy * (appA.length - marginB);
    const nx = appA.right.x;
    const ny = appA.right.y;

    // Solid outer edge lines
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = colors.edgeLine;
    const edgeOffset = appA.halfRoad - 2.2;
    drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, -edgeOffset);
    drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, edgeOffset);

    // Double solid center divider separating opposing traffic
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = colors.centerDivider;
    drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, -1.5);
    drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, 1.5);

    // Dashed lane dividers between same-direction lanes
    if (road.lanesPerDirection > 1) {
      ctx.setLineDash([10, 10]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = colors.laneDivider;
      for (let lane = 1; lane < road.lanesPerDirection; lane++) {
        const offset = lane * road.laneWidth;
        drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, -offset);
        drawRoadLine(ctx, x1, y1, x2, y2, nx, ny, offset);
      }
      ctx.setLineDash([]);
    }
  }
}

function drawZebraCrossing(ctx, node, app, colors) {
  const startDist = app.setback + CROSSWALK_GAP;
  const endDist = startDist + CROSSWALK_DEPTH;
  const spanHalf = app.halfRoad - 3.5;

  ctx.save();
  ctx.fillStyle = colors.zebraStripe;

  const usableWidth = spanHalf * 2;
  const stripeCount = Math.max(
    2,
    Math.floor((usableWidth + (CROSSWALK_STRIPE_STEP - CROSSWALK_STRIPE_WIDTH)) / CROSSWALK_STRIPE_STEP)
  );
  const totalPatternWidth = (stripeCount - 1) * CROSSWALK_STRIPE_STEP + CROSSWALK_STRIPE_WIDTH;
  const firstCenter = -totalPatternWidth * 0.5 + CROSSWALK_STRIPE_WIDTH * 0.5;

  for (let i = 0; i < stripeCount; i++) {
    const lateral = firstCenter + i * CROSSWALK_STRIPE_STEP;
    const halfStripe = CROSSWALK_STRIPE_WIDTH * 0.5;

    const p1x = node.x + app.ux * startDist + app.right.x * (lateral - halfStripe);
    const p1y = node.y + app.uy * startDist + app.right.y * (lateral - halfStripe);
    const p2x = node.x + app.ux * endDist + app.right.x * (lateral - halfStripe);
    const p2y = node.y + app.uy * endDist + app.right.y * (lateral - halfStripe);
    const p3x = node.x + app.ux * endDist + app.right.x * (lateral + halfStripe);
    const p3y = node.y + app.uy * endDist + app.right.y * (lateral + halfStripe);
    const p4x = node.x + app.ux * startDist + app.right.x * (lateral + halfStripe);
    const p4y = node.y + app.uy * startDist + app.right.y * (lateral + halfStripe);

    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(p2x, p2y);
    ctx.lineTo(p3x, p3y);
    ctx.lineTo(p4x, p4y);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function getIncomingSideSign(network) {
  const isLeftHand = network?.drivingSide
    ? network.drivingSide === 'left'
    : LEFT_HAND_TRAFFIC;
  // Incoming traffic approaches node along -app.u; for LHT it sits on +app.right, for RHT on -app.right
  return isLeftHand ? 1 : -1;
}

function drawStopLine(ctx, node, app, colors, incomingSide) {
  const stopDist = app.setback + CROSSWALK_GAP + CROSSWALK_DEPTH + STOP_LINE_GAP;
  const cx = node.x + app.ux * stopDist;
  const cy = node.y + app.uy * stopDist;

  ctx.beginPath();
  ctx.moveTo(
    cx + app.right.x * incomingSide * (app.halfRoad - 2),
    cy + app.right.y * incomingSide * (app.halfRoad - 2)
  );
  ctx.lineTo(
    cx + app.right.x * incomingSide * 2,
    cy + app.right.y * incomingSide * 2
  );
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = colors.stopLine;
  ctx.stroke();
}

function getSignalState(signalStates, node, app) {
  if (!signalStates) return 'off';
  const raw =
    (typeof signalStates.get === 'function'
      ? signalStates.get(app.key) ?? signalStates.get(`${node.id}:${app.road.id}`)
      : signalStates[app.key] ?? signalStates[`${node.id}:${app.road.id}`]) || 'off';
  if (raw === 'red' || raw === 'yellow' || raw === 'green') return raw;
  return 'off';
}

function drawSignalStopBar(ctx, node, app, colors, state, incomingSide) {
  const stopDist = app.setback + CROSSWALK_GAP + CROSSWALK_DEPTH + STOP_LINE_GAP;
  const barDist = stopDist + 3.2;
  const cx = node.x + app.ux * barDist;
  const cy = node.y + app.uy * barDist;

  const x1 = cx + app.right.x * incomingSide * (app.halfRoad - 1.5);
  const y1 = cy + app.right.y * incomingSide * (app.halfRoad - 1.5);
  const x2 = cx + app.right.x * incomingSide * 1.8;
  const y2 = cy + app.right.y * incomingSide * 1.8;

  const barColor =
    state === 'red'
      ? colors.signalStopBarRed
      : state === 'yellow'
        ? colors.signalStopBarYellow
        : state === 'green'
          ? colors.signalStopBarGreen
          : colors.signalStopBarInactive;

  if (state !== 'off') {
    // Soft colored glow across the incoming lane at the stop line
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = barColor;
    ctx.stroke();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = state === 'off' ? 2.2 : 3.0;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = barColor;
  ctx.stroke();
}

function drawTrafficSignalHead(ctx, node, app, colors, state = 'off', incomingSide = 1) {
  const stopDist = app.setback + CROSSWALK_GAP + CROSSWALK_DEPTH + STOP_LINE_GAP;
  const curbX = node.x + app.ux * stopDist + app.right.x * incomingSide * (app.halfRoad + 1);
  const curbY = node.y + app.uy * stopDist + app.right.y * incomingSide * (app.halfRoad + 1);
  const boxCenterOffset = incomingSide * (app.halfRoad + app.sidewalkWidth * 0.85);
  const headX = node.x + app.ux * stopDist + app.right.x * boxCenterOffset;
  const headY = node.y + app.uy * stopDist + app.right.y * boxCenterOffset;

  // Thin mounting pole connecting the curb edge to the signal box on the sidewalk
  ctx.beginPath();
  ctx.moveTo(curbX, curbY);
  ctx.lineTo(headX, headY);
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = colors.signalPole;
  ctx.stroke();

  // Small pole base post at the curb edge
  ctx.beginPath();
  ctx.arc(curbX, curbY, 2.0, 0, Math.PI * 2);
  ctx.fillStyle = colors.signalPole;
  ctx.fill();

  // Enlarged roadside lamp box oriented along the sidewalk (clearly readable at small sizes)
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(app.angle);

  const boxLength = 22;
  const boxWidth = 8.4;
  const radius = 2.4;

  ctx.beginPath();
  ctx.roundRect(-boxLength * 0.5, -boxWidth * 0.5, boxLength, boxWidth, radius);
  ctx.fillStyle = colors.signalHousing;
  ctx.fill();
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = colors.signalHousingBorder;
  ctx.stroke();

  // Three enlarged lamps: Red (nearest stop line), Yellow (middle), Green (outer)
  const lampStates = ['red', 'yellow', 'green'];
  const lampOffsets = [-6.6, 0, 6.6];
  const inactiveColors = [
    colors.signalLampRedInactive,
    colors.signalLampYellowInactive,
    colors.signalLampGreenInactive,
  ];
  const activeColors = [
    colors.signalLampRedActive,
    colors.signalLampYellowActive,
    colors.signalLampGreenActive,
  ];

  for (let i = 0; i < 3; i++) {
    const isLit = state === lampStates[i];
    const lampColor = isLit ? activeColors[i] : inactiveColors[i];

    if (isLit) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(lampOffsets[i], 0, 4.6, 0, Math.PI * 2);
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = lampColor;
      ctx.fill();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(lampOffsets[i], 0, 2.75, 0, Math.PI * 2);
    ctx.fillStyle = lampColor;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = colors.signalLampRing;
    ctx.stroke();
  }

  ctx.restore();
}

function drawApproachesStatic(ctx, network, adjacency, colors, incomingSide) {
  for (const node of network.intersections) {
    if (node.type === 'entry_exit') continue;

    const approaches = adjacency.get(node.id) || [];
    for (const app of approaches) {
      drawZebraCrossing(ctx, node, app, colors);
      drawStopLine(ctx, node, app, colors, incomingSide);
    }
  }
}

function drawApproachesSignals(ctx, network, adjacency, colors, signalStates, incomingSide) {
  for (const node of network.intersections) {
    if (node.type === 'entry_exit' || node.hasSignal === false) continue;

    const approaches = adjacency.get(node.id) || [];
    for (const app of approaches) {
      const state = getSignalState(signalStates, node, app);
      drawSignalStopBar(ctx, node, app, colors, state, incomingSide);
      drawTrafficSignalHead(ctx, node, app, colors, state, incomingSide);
    }
  }
}

const networkGeometryCache = new WeakMap();
const staticMapLayerCache = new WeakMap();

function getCachedTopology(network) {
  let cached = networkGeometryCache.get(network);
  if (cached) return cached;

  const { intersectionMap, adjacency, approachMap } = buildGraph(network);
  const asphaltGeoms = computeCornerGeometries(network, adjacency, false, CURB_RADIUS, true);
  const sidewalkGeoms = computeCornerGeometries(network, adjacency, true, CURB_RADIUS + 6, false);
  const blocks = findBuildingBlocks(network, intersectionMap, adjacency);
  const incomingSide = getIncomingSideSign(network);

  cached = {
    intersectionMap,
    adjacency,
    approachMap,
    asphaltGeoms,
    sidewalkGeoms,
    blocks,
    incomingSide,
  };
  networkGeometryCache.set(network, cached);
  return cached;
}

function buildStaticColorsSignature(colors) {
  return [
    colors.ground,
    colors.buildingBlock,
    colors.buildingBlockBorder,
    colors.buildingShadow,
    colors.buildingRoofLight,
    colors.buildingRoofMedium,
    colors.buildingRoofDark,
    colors.buildingRoofBorder,
    colors.buildingRoofDetail,
    colors.parkGround,
    colors.parkPath,
    colors.parkTree,
    colors.parkTreeInner,
    colors.parkingSurface,
    colors.parkingBorder,
    colors.parkingLine,
    colors.sidewalk,
    colors.sidewalkJoint,
    colors.curb,
    colors.asphalt,
    colors.intersectionAsphalt,
    colors.edgeLine,
    colors.centerDivider,
    colors.laneDivider,
    colors.stopLine,
    colors.zebraStripe,
  ].join('|');
}

export function getCameraTransform(network, viewportWidth, viewportHeight, camera = null) {
  const baseScale = Math.min(
    viewportWidth / network.bounds.width,
    viewportHeight / network.bounds.height
  );
  const zoom = camera && camera.zoom ? camera.zoom : 1;
  const panX = camera && camera.panX ? camera.panX : 0;
  const panY = camera && camera.panY ? camera.panY : 0;
  const scale = baseScale * zoom;
  const centerWorldX = network.bounds.width * 0.5 + panX;
  const centerWorldY = network.bounds.height * 0.5 + panY;
  return {
    baseScale,
    scale,
    offsetX: viewportWidth * 0.5 - centerWorldX * scale,
    offsetY: viewportHeight * 0.5 - centerWorldY * scale,
  };
}

/**
 * Renders the complete road network onto a 2D canvas context.
 * Caches static geometry and static offscreen base layers per target canvas,
 * only redrawing the dynamic traffic signal heads and stop bars per frame.
 */
export function renderRoadNetwork(
  ctx,
  network,
  colors,
  viewportWidth,
  viewportHeight,
  onDrawCityBlocks,
  signalStates = null,
  camera = null
) {
  const topo = getCachedTopology(network);
  const { scale, offsetX, offsetY } = getCameraTransform(
    network,
    viewportWidth,
    viewportHeight,
    camera
  );

  const canCacheOffscreen = typeof document !== 'undefined' && ctx && ctx.canvas;
  if (canCacheOffscreen) {
    const pixelW = ctx.canvas.width;
    const pixelH = ctx.canvas.height;
    const zoom = camera && camera.zoom ? camera.zoom : 1;
    const panX = camera && camera.panX ? camera.panX : 0;
    const panY = camera && camera.panY ? camera.panY : 0;
    const cacheKey = `${viewportWidth}x${viewportHeight}|${pixelW}x${pixelH}|${zoom.toFixed(4)}|${panX.toFixed(2)}|${panY.toFixed(2)}|${buildStaticColorsSignature(colors)}`;

    let layer = staticMapLayerCache.get(ctx.canvas);
    if (!layer || layer.key !== cacheKey) {
      const offscreen = layer ? layer.canvas : document.createElement('canvas');
      offscreen.width = pixelW;
      offscreen.height = pixelH;
      const offCtx = offscreen.getContext('2d');
      const dprX = pixelW / Math.max(1, viewportWidth);
      const dprY = pixelH / Math.max(1, viewportHeight);

      offCtx.setTransform(dprX, 0, 0, dprY, 0, 0);
      offCtx.clearRect(0, 0, viewportWidth, viewportHeight);
      drawGround(offCtx, viewportWidth, viewportHeight, colors);
      offCtx.translate(offsetX, offsetY);
      offCtx.scale(scale, scale);

      drawBuildingBlocks(offCtx, topo.blocks, colors);
      if (typeof onDrawCityBlocks === 'function') {
        onDrawCityBlocks(offCtx);
      }
      drawSidewalks(offCtx, network, topo.intersectionMap, topo.sidewalkGeoms, topo.approachMap, colors);
      drawAsphaltAndCurbs(offCtx, network, topo.intersectionMap, topo.asphaltGeoms, topo.approachMap, colors);
      drawRoadMarkings(offCtx, network, topo.intersectionMap, topo.approachMap, colors);
      drawApproachesStatic(offCtx, network, topo.adjacency, colors, topo.incomingSide);

      layer = { key: cacheKey, canvas: offscreen };
      staticMapLayerCache.set(ctx.canvas, layer);
    }

    ctx.save();
    ctx.drawImage(layer.canvas, 0, 0, viewportWidth, viewportHeight);
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    drawApproachesSignals(ctx, network, topo.adjacency, colors, signalStates, topo.incomingSide);
    ctx.restore();
    return;
  }

  ctx.save();
  drawGround(ctx, viewportWidth, viewportHeight, colors);
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  drawBuildingBlocks(ctx, topo.blocks, colors);
  if (typeof onDrawCityBlocks === 'function') {
    onDrawCityBlocks(ctx);
  }
  drawSidewalks(ctx, network, topo.intersectionMap, topo.sidewalkGeoms, topo.approachMap, colors);
  drawAsphaltAndCurbs(ctx, network, topo.intersectionMap, topo.asphaltGeoms, topo.approachMap, colors);
  drawRoadMarkings(ctx, network, topo.intersectionMap, topo.approachMap, colors);
  drawApproachesStatic(ctx, network, topo.adjacency, colors, topo.incomingSide);
  drawApproachesSignals(ctx, network, topo.adjacency, colors, signalStates, topo.incomingSide);

  ctx.restore();
}
