/**
 * ============================================================================
 * VEHICLE CANVAS RENDERER
 * ============================================================================
 * Draws all active simulation vehicles onto the road canvas using the SVG
 * sprite renderer. Flashes active ambulance light bars using simulation time,
 * optionally draws high-contrast vehicle highlight outlines, and draws
 * screen-space stop-reason labels (at least 11 px) clear of stopped vehicles.
 * Contains zero simulation or physics logic.
 */
import { VEHICLE_SIZE_EXAGGERATION } from './settings.js';
import { drawVehicleSprite } from './vehicleSprites.js';
import { getCameraTransform } from './networkRenderer.js';

const STOPPED_BADGE_MAX_SPEED_MPS = 0.15;

function getReasonBadgeColor(reason, colors) {
  if (reason === 'RED') return colors.signalLampRedActive;
  if (reason === 'YIELD') return colors.signalLampYellowActive;
  if (reason === 'BOX') return colors.signalLampGreenActive;
  return colors.edgeLine;
}

function drawVehicleHighlightOutline(ctx, vehicle, pxPerMeter, scale, colors) {
  const halfL = vehicle.halfLengthMeters * pxPerMeter + 0.9;
  const halfW = vehicle.halfWidthPx + 0.9;

  ctx.save();
  ctx.translate(vehicle.x, vehicle.y);
  ctx.rotate(vehicle.angle);
  ctx.strokeStyle = colors.edgeLine;
  ctx.lineWidth = Math.max(0.85, 1.35 / scale);
  ctx.beginPath();
  ctx.roundRect(-halfL, -halfW, halfL * 2, halfW * 2, 2);
  ctx.stroke();
  ctx.restore();
}

function drawSelectionHighlightHalo(ctx, vehicle, pxPerMeter, scale, colors) {
  const halfL = vehicle.halfLengthMeters * pxPerMeter + Math.max(2.2, 4 / scale);
  const halfW = vehicle.halfWidthPx + Math.max(2.2, 4 / scale);

  ctx.save();
  ctx.translate(vehicle.x, vehicle.y);
  ctx.rotate(vehicle.angle);
  ctx.strokeStyle = colors.signalHousing;
  ctx.lineWidth = Math.max(2.2, 4.0 / scale);
  ctx.beginPath();
  ctx.roundRect(-halfL, -halfW, halfL * 2, halfW * 2, 3);
  ctx.stroke();
  ctx.strokeStyle = colors.signalLampYellowActive;
  ctx.lineWidth = Math.max(1.4, 2.2 / scale);
  ctx.beginPath();
  ctx.roundRect(-halfL, -halfW, halfL * 2, halfW * 2, 3);
  ctx.stroke();
  ctx.restore();
}

function drawScreenPillBadge(ctx, badgeX, badgeY, label, borderColor, textColor, colors) {
  ctx.save();
  ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const textW = ctx.measureText(label).width;
  const padX = 5;
  const boxW = textW + padX * 2;
  const boxH = 16;

  ctx.fillStyle = colors.signalHousing;
  ctx.beginPath();
  ctx.roundRect(badgeX - boxW * 0.5, badgeY - boxH * 0.5, boxW, boxH, 3);
  ctx.fill();

  ctx.lineWidth = 1.2;
  ctx.strokeStyle = borderColor;
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.fillText(label, badgeX, badgeY + 0.5);
  ctx.restore();
}

function drawStopReasonBadgeScreenSpace(ctx, vehicle, sim, transform, viewportWidth, viewportHeight, colors) {
  const label = vehicle.stopReason;
  if (!label || vehicle.speedMps > STOPPED_BADGE_MAX_SPEED_MPS) return;

  const { scale, offsetX, offsetY } = transform;
  const sx = offsetX + vehicle.x * scale;
  const sy = offsetY + vehicle.y * scale;
  if (sx < -40 || sx > viewportWidth + 40 || sy < -40 || sy > viewportHeight + 40) {
    return;
  }

  const halfLenScreen = vehicle.halfLengthMeters * sim.pxPerMeter * scale;
  const halfWidScreen = vehicle.halfWidthPx * scale;
  const bboxHalfH =
    Math.abs(Math.sin(vehicle.angle)) * halfLenScreen +
    Math.abs(Math.cos(vehicle.angle)) * halfWidScreen;

  ctx.save();
  ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
  const boxW = ctx.measureText(label).width + 10;
  ctx.restore();
  const boxH = 16;
  const badgeX = Math.max(boxW * 0.5 + 2, Math.min(viewportWidth - boxW * 0.5 - 2, sx));
  const badgeY = Math.max(boxH * 0.5 + 2, sy - bboxHalfH - boxH * 0.5 - 4);
  const accent = getReasonBadgeColor(label, colors);
  drawScreenPillBadge(ctx, badgeX, badgeY, label, accent, accent, colors);
}

function drawVehicleIdBadgeScreenSpace(ctx, vehicle, sim, transform, viewportWidth, viewportHeight, colors) {
  const { scale, offsetX, offsetY } = transform;
  const sx = offsetX + vehicle.x * scale;
  const sy = offsetY + vehicle.y * scale;
  if (sx < -40 || sx > viewportWidth + 40 || sy < -40 || sy > viewportHeight + 40) {
    return;
  }

  const halfLenScreen = vehicle.halfLengthMeters * sim.pxPerMeter * scale;
  const halfWidScreen = vehicle.halfWidthPx * scale;
  const bboxHalfH =
    Math.abs(Math.sin(vehicle.angle)) * halfLenScreen +
    Math.abs(Math.cos(vehicle.angle)) * halfWidScreen;

  ctx.save();
  ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
  const boxW = ctx.measureText(vehicle.id).width + 10;
  ctx.restore();
  const boxH = 16;
  const badgeX = Math.max(boxW * 0.5 + 2, Math.min(viewportWidth - boxW * 0.5 - 2, sx));
  const badgeY = Math.max(boxH * 0.5 + 2, sy - bboxHalfH - boxH * 0.5 - 6);
  drawScreenPillBadge(
    ctx,
    badgeX,
    badgeY,
    vehicle.id,
    colors.signalLampYellowActive,
    colors.signalLampYellowActive,
    colors
  );
}

function drawVirtualQueueBadges(ctx, sim, transform, viewportWidth, viewportHeight, colors) {
  if (!sim || !sim.entryVirtualQueues) return;
  const { scale, offsetX, offsetY } = transform;

  for (const [laneId, queue] of sim.entryVirtualQueues.entries()) {
    if (!queue || queue.length === 0) continue;
    const lane = sim.laneMap.get(laneId);
    if (!lane) continue;

    const worldX = lane.start.x + lane.unitVector.x * 6;
    const worldY = lane.start.y + lane.unitVector.y * 6;
    const sx = offsetX + worldX * scale;
    const sy = offsetY + worldY * scale;
    if (sx < -30 || sx > viewportWidth + 30 || sy < -30 || sy > viewportHeight + 30) {
      continue;
    }

    const label = `waiting: ${queue.length}`;
    ctx.save();
    ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
    const boxW = ctx.measureText(label).width + 10;
    ctx.restore();
    const boxH = 16;
    const badgeX = Math.max(boxW * 0.5 + 4, Math.min(viewportWidth - boxW * 0.5 - 4, sx));
    const badgeY = Math.max(boxH * 0.5 + 4, Math.min(viewportHeight - boxH * 0.5 - 4, sy));
    drawScreenPillBadge(
      ctx,
      badgeX,
      badgeY,
      label,
      colors.signalLampYellowActive,
      colors.edgeLine,
      colors
    );
  }
}

function drawAmbulanceRouteOverlay(ctx, sim, vehicle, colors) {
  if (vehicle.type !== 'ambulance') return;
  const pts = [{ x: vehicle.x, y: vehicle.y }];

  if (vehicle.mode === 'lane') {
    const curLane = sim.laneMap.get(vehicle.laneId);
    if (curLane) {
      pts.push({ x: curLane.end.x, y: curLane.end.y });
    }
  } else if (vehicle.mode === 'junction' && vehicle.junction) {
    const outLane = sim.laneMap.get(vehicle.junction.outLaneId);
    if (outLane) {
      pts.push({ x: outLane.start.x, y: outLane.start.y });
      pts.push({ x: outLane.end.x, y: outLane.end.y });
    }
  }

  if (vehicle.routeSteps && vehicle.routeStepIndex < vehicle.routeSteps.length) {
    for (let i = vehicle.routeStepIndex; i < vehicle.routeSteps.length; i++) {
      const outLane = sim.laneMap.get(vehicle.routeSteps[i].outLaneId);
      if (!outLane) continue;
      pts.push({ x: outLane.start.x, y: outLane.start.y });
      pts.push({ x: outLane.end.x, y: outLane.end.y });
    }
  }

  if (pts.length < 2) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft outer highlight halo along the planned corridor
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.strokeStyle = colors.vehicleAmbulanceLightGlow || colors.vehicleAmbulanceLightLeftOn;
  ctx.lineWidth = 6.5;
  ctx.stroke();

  // Crisp inner dashed route line
  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = colors.vehicleAmbulanceStripe;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.restore();
}

function drawPreemptionPriorityBadges(ctx, sim, transform, viewportWidth, viewportHeight, colors) {
  if (!sim || typeof sim.getPreemptedJunctions !== 'function') return;
  const active = sim.getPreemptedJunctions();
  const keys = Object.keys(active);
  if (keys.length === 0) return;

  const { scale, offsetX, offsetY } = transform;
  for (const nodeId of keys) {
    const node = sim.nodeMap.get(nodeId);
    if (!node) continue;
    const sx = offsetX + node.x * scale;
    const sy = offsetY + node.y * scale;
    if (sx < -40 || sx > viewportWidth + 40 || sy < -40 || sy > viewportHeight + 40) {
      continue;
    }

    const label = 'PRIORITY';
    ctx.save();
    ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
    const boxW = ctx.measureText(label).width + 10;
    ctx.restore();
    const boxH = 16;
    const badgeX = Math.max(boxW * 0.5 + 4, Math.min(viewportWidth - boxW * 0.5 - 4, sx));
    const badgeY = Math.max(boxH * 0.5 + 4, sy - Math.max(18, 22 * scale));
    drawScreenPillBadge(
      ctx,
      badgeX,
      badgeY,
      label,
      colors.vehicleAmbulanceLightLeftOn,
      colors.edgeLine,
      colors
    );
  }
}

export function findVehicleAtScreenPoint(
  sim,
  network,
  viewportWidth,
  viewportHeight,
  camera,
  screenX,
  screenY
) {
  if (!sim || !sim.vehicles || sim.vehicles.length === 0) return null;
  const { scale, offsetX, offsetY } = getCameraTransform(
    network,
    viewportWidth,
    viewportHeight,
    camera
  );
  if (scale <= 0) return null;

  const worldX = (screenX - offsetX) / scale;
  const worldY = (screenY - offsetY) / scale;
  const hitPadWorld = Math.max(2.5, 6 / scale);

  for (let i = sim.vehicles.length - 1; i >= 0; i--) {
    const v = sim.vehicles[i];
    const dx = worldX - v.x;
    const dy = worldY - v.y;
    const halfL = v.halfLengthMeters * sim.pxPerMeter + hitPadWorld;
    const halfW = v.halfWidthPx + hitPadWorld;
    if (Math.abs(dx) > halfL + halfW || Math.abs(dy) > halfL + halfW) continue;

    const cos = Math.cos(v.angle);
    const sin = Math.sin(v.angle);
    const localX = dx * cos + dy * sin;
    const localY = -dx * sin + dy * cos;
    if (Math.abs(localX) <= halfL && Math.abs(localY) <= halfW) {
      return v;
    }
  }
  return null;
}

export function renderVehicles(
  ctx,
  sim,
  network,
  colors,
  viewportWidth,
  viewportHeight,
  options = {}
) {
  const {
    onSpriteReady = null,
    showStopReasons = false,
    highlightVehicles = false,
    camera = null,
    hoveredVehicleId = null,
    selectedVehicleId = null,
  } = options;

  const transform = getCameraTransform(network, viewportWidth, viewportHeight, camera);
  const { scale, offsetX, offsetY } = transform;
  const flashPhaseOn = Math.floor(sim.elapsedSeconds * 5) % 2 === 0;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.rect(0, 0, network.bounds.width, network.bounds.height);
  ctx.clip();

  for (const vehicle of sim.vehicles) {
    if (vehicle.type === 'ambulance') {
      drawAmbulanceRouteOverlay(ctx, sim, vehicle, colors);
    }
  }

  let hoveredVehicle = null;
  for (const vehicle of sim.vehicles) {
    const isLinkedTarget =
      vehicle.id === hoveredVehicleId || vehicle.id === selectedVehicleId;
    if (vehicle.id === hoveredVehicleId) {
      hoveredVehicle = vehicle;
    }

    if (highlightVehicles) {
      drawVehicleHighlightOutline(ctx, vehicle, sim.pxPerMeter, scale, colors);
    }

    const bodyColor = vehicle.bodyColorKey ? colors[vehicle.bodyColorKey] : null;
    const lightsActive =
      vehicle.type === 'ambulance' && vehicle.lightsActive ? flashPhaseOn : false;

    drawVehicleSprite(
      ctx,
      vehicle.type,
      vehicle.x,
      vehicle.y,
      vehicle.angle,
      sim.laneWidthPx,
      colors,
      {
        lightsActive,
        bodyColor,
        exaggeration: VEHICLE_SIZE_EXAGGERATION,
        onReady: onSpriteReady,
      }
    );

    if (isLinkedTarget) {
      drawSelectionHighlightHalo(ctx, vehicle, sim.pxPerMeter, scale, colors);
    }
  }

  ctx.restore();

  if (showStopReasons) {
    for (const vehicle of sim.vehicles) {
      if (
        vehicle.id !== hoveredVehicleId &&
        vehicle.stopReason &&
        vehicle.speedMps <= STOPPED_BADGE_MAX_SPEED_MPS
      ) {
        drawStopReasonBadgeScreenSpace(
          ctx,
          vehicle,
          sim,
          transform,
          viewportWidth,
          viewportHeight,
          colors
        );
      }
    }
  }

  drawVirtualQueueBadges(ctx, sim, transform, viewportWidth, viewportHeight, colors);
  drawPreemptionPriorityBadges(ctx, sim, transform, viewportWidth, viewportHeight, colors);

  if (hoveredVehicle) {
    drawVehicleIdBadgeScreenSpace(
      ctx,
      hoveredVehicle,
      sim,
      transform,
      viewportWidth,
      viewportHeight,
      colors
    );
  }
}
