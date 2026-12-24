/**
 * ============================================================================
 * CITY BLOCK, BUILDING, PARK & PARKING LOT RENDERER
 * ============================================================================
 * Draws buildings (with subtle shadows and varied rooftops), parks (paths and
 * simple trees), and parking lots (with marked bays) purely from CITY_LAYOUT
 * data and COLORS in settings.js.
 */

function tracePolygon(ctx, points, offsetX = 0, offsetY = 0) {
  ctx.beginPath();
  ctx.moveTo(points[0].x + offsetX, points[0].y + offsetY);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x + offsetX, points[i].y + offsetY);
  }
  ctx.closePath();
}

function getRoofColor(tone, colors) {
  if (tone === 'light') return colors.buildingRoofLight;
  if (tone === 'dark') return colors.buildingRoofDark;
  return colors.buildingRoofMedium;
}

function drawBuildingsBlock(ctx, block, colors) {
  // Draw shadows first so adjacent rooftops cleanly sit above nearby shadows
  ctx.fillStyle = colors.buildingShadow;
  for (const b of block.buildings) {
    tracePolygon(ctx, b.points, b.shadowOffset.dx, b.shadowOffset.dy);
    ctx.fill();
  }

  for (const b of block.buildings) {
    tracePolygon(ctx, b.points);
    ctx.fillStyle = getRoofColor(b.roofTone, colors);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = colors.buildingRoofBorder;
    ctx.stroke();

    for (const detail of b.details) {
      ctx.fillStyle = detail.kind === 'tier' ? getRoofColor(b.roofTone, colors) : colors.buildingRoofDetail;
      ctx.fillRect(detail.x, detail.y, detail.width, detail.height);
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = colors.buildingRoofBorder;
      ctx.strokeRect(detail.x, detail.y, detail.width, detail.height);
    }
  }
}

function drawParkBlock(ctx, block, colors) {
  // Grassy park surface inside block bounds
  ctx.fillStyle = colors.parkGround;
  ctx.fillRect(block.x, block.y, block.width, block.height);

  // Walking paths
  ctx.lineCap = 'round';
  ctx.strokeStyle = colors.parkPath;
  for (const path of block.paths) {
    ctx.beginPath();
    ctx.moveTo(path.x1, path.y1);
    ctx.lineTo(path.x2, path.y2);
    ctx.lineWidth = path.width;
    ctx.stroke();
  }

  // Central plaza circle
  ctx.beginPath();
  ctx.arc(block.plaza.x, block.plaza.y, block.plaza.radius, 0, Math.PI * 2);
  ctx.fillStyle = colors.parkPath;
  ctx.fill();

  // Simple trees with subtle ground shadow
  for (const tree of block.trees) {
    ctx.beginPath();
    ctx.arc(tree.x + 1.8, tree.y + 1.8, tree.radius, 0, Math.PI * 2);
    ctx.fillStyle = colors.buildingShadow;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tree.x, tree.y, tree.radius, 0, Math.PI * 2);
    ctx.fillStyle = colors.parkTree;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tree.x - tree.radius * 0.18, tree.y - tree.radius * 0.18, tree.radius * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = colors.parkTreeInner;
    ctx.fill();
  }
}

function drawParkingLotBlock(ctx, block, colors) {
  const { lot, lines } = block;

  ctx.fillStyle = colors.parkingSurface;
  ctx.fillRect(lot.x, lot.y, lot.width, lot.height);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = colors.parkingBorder;
  ctx.strokeRect(lot.x, lot.y, lot.width, lot.height);

  ctx.beginPath();
  for (const line of lines) {
    ctx.moveTo(line.x1, line.y1);
    ctx.lineTo(line.x2, line.y2);
  }
  ctx.lineWidth = 1;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = colors.parkingLine;
  ctx.stroke();
}

export function renderCityBlocks(ctx, cityLayout, colors) {
  for (const block of cityLayout.blocks) {
    if (block.kind === 'park') {
      drawParkBlock(ctx, block, colors);
    } else if (block.kind === 'parking') {
      drawParkingLotBlock(ctx, block, colors);
    } else {
      drawBuildingsBlock(ctx, block, colors);
    }
  }
}
