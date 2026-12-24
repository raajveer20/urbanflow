/**
 * ============================================================================
 * TOP-DOWN VEHICLE SVG SPRITES
 * ============================================================================
 * Generates custom top-down SVG sprites for every vehicle type, facing right
 * (+X) at rotation 0, on a transparent background.
 * Dimensions come from real-world meter sizes in settings.js converted via the
 * pixels-per-meter scale and uniform VEHICLE_SIZE_EXAGGERATION factor.
 */
import {
  LANE_WIDTH,
  LANE_WIDTH_METERS,
  MAX_VEHICLE_LANE_WIDTH_RATIO,
  VEHICLE_REAL_DIMENSIONS_METERS,
  VEHICLE_SIZE_EXAGGERATION,
} from './settings.js';

const SVG_UNITS_PER_METER = 40;
const SPRITE_PAD = 12;

export const VEHICLE_SPECS = {
  car_sedan: {
    type: 'car_sedan',
    label: 'Car (Sedan)',
    ...VEHICLE_REAL_DIMENSIONS_METERS.car_sedan,
  },
  car_hatchback: {
    type: 'car_hatchback',
    label: 'Car (Hatchback)',
    ...VEHICLE_REAL_DIMENSIONS_METERS.car_hatchback,
  },
  car_suv: {
    type: 'car_suv',
    label: 'Car (SUV)',
    ...VEHICLE_REAL_DIMENSIONS_METERS.car_suv,
  },
  bus: {
    type: 'bus',
    label: 'Bus',
    ...VEHICLE_REAL_DIMENSIONS_METERS.bus,
  },
  truck: {
    type: 'truck',
    label: 'Truck',
    ...VEHICLE_REAL_DIMENSIONS_METERS.truck,
  },
  motorbike: {
    type: 'motorbike',
    label: 'Motorbike',
    ...VEHICLE_REAL_DIMENSIONS_METERS.motorbike,
  },
  autorickshaw: {
    type: 'autorickshaw',
    label: 'Auto-Rickshaw',
    ...VEHICLE_REAL_DIMENSIONS_METERS.autorickshaw,
  },
  ambulance: {
    type: 'ambulance',
    label: 'Ambulance',
    ...VEHICLE_REAL_DIMENSIONS_METERS.ambulance,
  },
};

export const VEHICLE_TYPES = Object.keys(VEHICLE_SPECS);

export function getVehicleDimensions(
  type,
  laneWidth = LANE_WIDTH,
  exaggeration = VEHICLE_SIZE_EXAGGERATION
) {
  const spec = VEHICLE_SPECS[type] || VEHICLE_SPECS.car_sedan;
  const pixelsPerMeter = laneWidth / LANE_WIDTH_METERS;
  let length = spec.length * pixelsPerMeter * exaggeration;
  let width = spec.width * pixelsPerMeter * exaggeration;

  const maxAllowedWidth = laneWidth * MAX_VEHICLE_LANE_WIDTH_RATIO;
  if (width > maxAllowedWidth) {
    const clampScale = maxAllowedWidth / width;
    width = maxAllowedWidth;
    length *= clampScale;
  }

  return {
    width,
    length,
    widthMeters: spec.width,
    lengthMeters: spec.length,
  };
}

function getSpriteUnitBox(type) {
  const spec = VEHICLE_SPECS[type] || VEHICLE_SPECS.car_sedan;
  const L = spec.length * SVG_UNITS_PER_METER;
  const W = spec.width * SVG_UNITS_PER_METER;
  return {
    L,
    W,
    halfL: L * 0.5,
    halfW: W * 0.5,
    viewX: -L * 0.5 - SPRITE_PAD,
    viewY: -W * 0.5 - SPRITE_PAD,
    viewW: L + SPRITE_PAD * 2,
    viewH: W + SPRITE_PAD * 2,
  };
}

function svgRoundedShadow(x, y, w, h, r, colors) {
  return `
    <rect x="${x + 4.5}" y="${y + 5.5}" width="${w}" height="${h}" rx="${r}" fill="${colors.vehicleShadowOuter}"/>
    <rect x="${x + 2.5}" y="${y + 3.2}" width="${w}" height="${h}" rx="${r}" fill="${colors.vehicleShadowInner}"/>
  `;
}

function svgWheelPair(x, halfW, wheelLen, wheelThick, colors) {
  const yTop = -halfW - wheelThick * 0.25;
  const yBot = halfW - wheelThick * 0.75;
  return `
    <rect x="${x - wheelLen * 0.5}" y="${yTop}" width="${wheelLen}" height="${wheelThick}" rx="2" fill="${colors.vehicleWheel}"/>
    <rect x="${x - wheelLen * 0.5}" y="${yBot}" width="${wheelLen}" height="${wheelThick}" rx="2" fill="${colors.vehicleWheel}"/>
  `;
}

function svgMirrors(x, halfW, colors, size = 5.5) {
  return `
    <path d="M ${x} ${-halfW} L ${x - 2} ${-halfW - size} L ${x + 3.5} ${-halfW - size} L ${x + 3} ${-halfW} Z" fill="${colors.vehicleMirror}" stroke="${colors.vehicleOutline}" stroke-width="1"/>
    <path d="M ${x} ${halfW} L ${x - 2} ${halfW + size} L ${x + 3.5} ${halfW + size} L ${x + 3} ${halfW} Z" fill="${colors.vehicleMirror}" stroke="${colors.vehicleOutline}" stroke-width="1"/>
  `;
}

function svgLights(frontX, rearX, halfW, colors, headSize = 5.5, tailSize = 4.5) {
  const yOffset = halfW - 9;
  return `
    <rect x="${frontX - headSize}" y="${-yOffset - 4}" width="${headSize}" height="8" rx="2" fill="${colors.vehicleHeadlight}"/>
    <rect x="${frontX - headSize}" y="${yOffset - 4}" width="${headSize}" height="8" rx="2" fill="${colors.vehicleHeadlight}"/>
    <rect x="${rearX}" y="${-yOffset - 3.5}" width="${tailSize}" height="7" rx="1.5" fill="${colors.vehicleTaillight}"/>
    <rect x="${rearX}" y="${yOffset - 3.5}" width="${tailSize}" height="7" rx="1.5" fill="${colors.vehicleTaillight}"/>
  `;
}

function buildCarSedan(box, colors, bodyColor) {
  const { L, W, halfL, halfW } = box;
  const fill = bodyColor || colors.vehiclePaletteSilver;
  return `
    ${svgRoundedShadow(-halfL, -halfW, L, W, 12, colors)}
    ${svgWheelPair(halfL * 0.58, halfW, 22, 5.5, colors)}
    ${svgWheelPair(-halfL * 0.58, halfW, 22, 5.5, colors)}
    ${svgMirrors(halfL * 0.24, halfW, colors, 5.5)}
    <rect x="${-halfL}" y="${-halfW}" width="${L}" height="${W}" rx="12" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2.2"/>
    <line x1="${halfL * 0.38}" y1="${-halfW + 6}" x2="${halfL * 0.86}" y2="${-halfW + 9}" stroke="${colors.vehicleTrim}" stroke-width="1.3"/>
    <line x1="${halfL * 0.38}" y1="${halfW - 6}" x2="${halfL * 0.86}" y2="${halfW - 9}" stroke="${colors.vehicleTrim}" stroke-width="1.3"/>
    <path d="M ${halfL * 0.16} ${-halfW + 8} L ${halfL * 0.44} ${-halfW + 11} L ${halfL * 0.44} ${halfW - 11} L ${halfL * 0.16} ${halfW - 8} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <line x1="${halfL * 0.24}" y1="${-halfW + 13}" x2="${halfL * 0.36}" y2="${-halfW + 24}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2" stroke-linecap="round"/>
    <rect x="${-halfL * 0.40}" y="${-halfW + 8}" width="${halfL * 0.56}" height="${W - 16}" rx="6" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <path d="M ${-halfL * 0.64} ${-halfW + 10} L ${-halfL * 0.40} ${-halfW + 8} L ${-halfL * 0.40} ${halfW - 8} L ${-halfL * 0.64} ${halfW - 10} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    ${svgLights(halfL - 1, -halfL + 1, halfW, colors, 5.5, 4.5)}
  `;
}

function buildCarHatchback(box, colors, bodyColor) {
  const { L, W, halfL, halfW } = box;
  const fill = bodyColor || colors.vehiclePaletteRed;
  return `
    ${svgRoundedShadow(-halfL, -halfW, L, W, 12, colors)}
    ${svgWheelPair(halfL * 0.56, halfW, 20, 5.5, colors)}
    ${svgWheelPair(-halfL * 0.58, halfW, 20, 5.5, colors)}
    ${svgMirrors(halfL * 0.22, halfW, colors, 5.2)}
    <rect x="${-halfL}" y="${-halfW}" width="${L}" height="${W}" rx="12" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2.2"/>
    <path d="M ${halfL * 0.14} ${-halfW + 8} L ${halfL * 0.42} ${-halfW + 11} L ${halfL * 0.42} ${halfW - 11} L ${halfL * 0.14} ${halfW - 8} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <line x1="${halfL * 0.22}" y1="${-halfW + 12}" x2="${halfL * 0.34}" y2="${-halfW + 22}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2" stroke-linecap="round"/>
    <rect x="${-halfL * 0.58}" y="${-halfW + 8}" width="${halfL * 0.72}" height="${W - 16}" rx="6" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <path d="M ${-halfL * 0.82} ${-halfW + 10} L ${-halfL * 0.58} ${-halfW + 8} L ${-halfL * 0.58} ${halfW - 8} L ${-halfL * 0.82} ${halfW - 10} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <rect x="${-halfL + 3}" y="${-halfW + 9}" width="5" height="${W - 18}" rx="2" fill="${colors.vehicleTrim}"/>
    ${svgLights(halfL - 1, -halfL + 1, halfW, colors, 5.5, 4.5)}
  `;
}

function buildCarSuv(box, colors, bodyColor) {
  const { L, W, halfL, halfW } = box;
  const fill = bodyColor || colors.vehiclePaletteBlack;
  return `
    ${svgRoundedShadow(-halfL, -halfW, L, W, 10, colors)}
    ${svgWheelPair(halfL * 0.58, halfW, 23, 6, colors)}
    ${svgWheelPair(-halfL * 0.58, halfW, 23, 6, colors)}
    ${svgMirrors(halfL * 0.28, halfW, colors, 5.8)}
    <rect x="${-halfL}" y="${-halfW}" width="${L}" height="${W}" rx="9" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2.2"/>
    <path d="M ${halfL * 0.20} ${-halfW + 8} L ${halfL * 0.44} ${-halfW + 11} L ${halfL * 0.44} ${halfW - 11} L ${halfL * 0.20} ${halfW - 8} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <line x1="${halfL * 0.28}" y1="${-halfW + 12}" x2="${halfL * 0.37}" y2="${-halfW + 24}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2" stroke-linecap="round"/>
    <rect x="${-halfL * 0.68}" y="${-halfW + 8}" width="${halfL * 0.88}" height="${W - 16}" rx="5" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <rect x="${-halfL * 0.24}" y="${-halfW + 17}" width="${halfL * 0.28}" height="${W - 34}" rx="3" fill="${colors.vehicleGlass}" opacity="0.75"/>
    <line x1="${-halfL * 0.64}" y1="${-halfW + 12}" x2="${halfL * 0.14}" y2="${-halfW + 12}" stroke="${colors.vehicleTrim}" stroke-width="2.4" stroke-linecap="round"/>
    <line x1="${-halfL * 0.64}" y1="${halfW - 12}" x2="${halfL * 0.14}" y2="${halfW - 12}" stroke="${colors.vehicleTrim}" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M ${-halfL * 0.88} ${-halfW + 10} L ${-halfL * 0.68} ${-halfW + 8} L ${-halfL * 0.68} ${halfW - 8} L ${-halfL * 0.88} ${halfW - 10} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    ${svgLights(halfL - 1, -halfL + 1, halfW, colors, 6, 5)}
  `;
}

function buildBus(box, colors, bodyColor) {
  const { L, W, halfL, halfW } = box;
  const fill = bodyColor || colors.vehicleBusBody;
  return `
    ${svgRoundedShadow(-halfL, -halfW, L, W, 11, colors)}
    ${svgWheelPair(halfL * 0.66, halfW, 28, 6.5, colors)}
    ${svgWheelPair(-halfL * 0.56, halfW, 30, 6.5, colors)}
    ${svgMirrors(halfL * 0.92, halfW, colors, 6.5)}
    <rect x="${-halfL}" y="${-halfW}" width="${L}" height="${W}" rx="11" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2.6"/>
    <rect x="${-halfL + 12}" y="${-halfW + 6}" width="${L - 36}" height="${W - 12}" rx="6" fill="${colors.vehicleBusRoof}" stroke="${colors.vehicleTrim}" stroke-width="1.4"/>
    <path d="M ${halfL - 30} ${-halfW + 6} L ${halfL - 6} ${-halfW + 9} L ${halfL - 6} ${halfW - 9} L ${halfL - 30} ${halfW - 6} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.5"/>
    <line x1="${halfL - 22}" y1="${-halfW + 12}" x2="${halfL - 12}" y2="${-halfW + 30}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2.4" stroke-linecap="round"/>
    <rect x="${halfL * 0.40}" y="${-halfW + 20}" width="44" height="${W - 40}" rx="4" fill="${colors.vehicleTrim}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <rect x="${-24}" y="${-halfW + 20}" width="48" height="${W - 40}" rx="4" fill="${colors.vehicleTrim}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <rect x="${-halfL * 0.52}" y="${-halfW + 20}" width="44" height="${W - 40}" rx="4" fill="${colors.vehicleTrim}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <rect x="${-halfL * 0.78}" y="${-halfW + 27}" width="22" height="${W - 54}" rx="3" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="1.1"/>
    <line x1="${-halfL + 8}" y1="${-halfW + 20}" x2="${-halfL + 8}" y2="${halfW - 20}" stroke="${colors.vehicleOutline}" stroke-width="2.2" stroke-dasharray="5 5"/>
    ${svgLights(halfL - 1, -halfL + 1, halfW, colors, 6.5, 5.5)}
  `;
}

function buildTruck(box, colors, bodyColor) {
  const { W, halfL, halfW } = box;
  const cabLen = 82;
  const gap = 10;
  const cargoLen = box.L - cabLen - gap;
  const cabX = halfL - cabLen;
  const cargoX = -halfL;
  const cabFill = bodyColor || colors.vehicleTruckCab;

  return `
    ${svgRoundedShadow(cargoX, -halfW, cargoLen, W, 6, colors)}
    ${svgRoundedShadow(cabX, -halfW + 3, cabLen, W - 6, 10, colors)}
    ${svgWheelPair(halfL - 26, halfW, 27, 6.5, colors)}
    ${svgWheelPair(cargoX + 42, halfW, 26, 6.5, colors)}
    ${svgWheelPair(cargoX + 78, halfW, 26, 6.5, colors)}
    ${svgMirrors(halfL - 20, halfW - 3, colors, 6.5)}
    <rect x="${cargoX + cargoLen - 4}" y="${-halfW * 0.34}" width="${gap + 8}" height="${W * 0.34}" rx="2" fill="${colors.vehicleOutline}"/>
    <rect x="${cargoX}" y="${-halfW}" width="${cargoLen}" height="${W}" rx="5" fill="${colors.vehicleTruckCargo}" stroke="${colors.vehicleOutline}" stroke-width="2.5"/>
    <line x1="${cargoX + 12}" y1="${-halfW + 16}" x2="${cargoX + cargoLen - 12}" y2="${-halfW + 16}" stroke="${colors.vehicleTrim}" stroke-width="2.2"/>
    <line x1="${cargoX + 12}" y1="0" x2="${cargoX + cargoLen - 12}" y2="0" stroke="${colors.vehicleTrim}" stroke-width="2.2"/>
    <line x1="${cargoX + 12}" y1="${halfW - 16}" x2="${cargoX + cargoLen - 12}" y2="${halfW - 16}" stroke="${colors.vehicleTrim}" stroke-width="2.2"/>
    <line x1="${cargoX + 5}" y1="${-halfW + 8}" x2="${cargoX + 5}" y2="${halfW - 8}" stroke="${colors.vehicleOutline}" stroke-width="2.2"/>
    <rect x="${cabX}" y="${-halfW + 3}" width="${cabLen}" height="${W - 6}" rx="10" fill="${cabFill}" stroke="${colors.vehicleOutline}" stroke-width="2.4"/>
    <path d="M ${halfL - 29} ${-halfW + 10} L ${halfL - 9} ${-halfW + 14} L ${halfL - 9} ${halfW - 14} L ${halfL - 29} ${halfW - 10} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.4"/>
    <line x1="${halfL - 22}" y1="${-halfW + 16}" x2="${halfL - 13}" y2="${-halfW + 30}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2.2" stroke-linecap="round"/>
    <rect x="${cabX + 10}" y="${-halfW + 14}" width="${cabLen - 44}" height="${W - 28}" rx="4" fill="${colors.vehicleTruckCargo}" opacity="0.6" stroke="${colors.vehicleTrim}" stroke-width="1.2"/>
    ${svgLights(halfL - 1, cargoX + 1, halfW, colors, 6, 5)}
  `;
}

function buildMotorbike(box, colors, bodyColor) {
  const { halfL, halfW } = box;
  const fill = bodyColor || colors.vehicleMotorbikeBody;
  return `
    <ellipse cx="3.5" cy="4" rx="${halfL - 2}" ry="${halfW * 0.65}" fill="${colors.vehicleShadowOuter}"/>
    <ellipse cx="2" cy="2.5" rx="${halfL - 4}" ry="${halfW * 0.55}" fill="${colors.vehicleShadowInner}"/>
    <rect x="${halfL - 18}" y="-3.5" width="18" height="7" rx="3.5" fill="${colors.vehicleWheel}"/>
    <rect x="${-halfL}" y="-4" width="18" height="8" rx="4" fill="${colors.vehicleWheel}"/>
    <line x1="${halfL * 0.34}" y1="${-halfW}" x2="${halfL * 0.24}" y2="${halfW}" stroke="${colors.vehicleOutline}" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="${halfL * 0.34}" cy="${-halfW}" r="2.5" fill="${colors.vehicleMirror}"/>
    <circle cx="${halfL * 0.34}" cy="${halfW}" r="2.5" fill="${colors.vehicleMirror}"/>
    <path d="M ${-halfL + 8} -8.5 L ${halfL * 0.15} -10.5 C ${halfL * 0.55} -10.5 ${halfL - 7} -5.5 ${halfL - 7} 0 C ${halfL - 7} 5.5 ${halfL * 0.55} 10.5 ${halfL * 0.15} 10.5 L ${-halfL + 8} 8.5 Z" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2"/>
    <path d="M ${halfL * 0.34} -7.5 L ${halfL * 0.62} -4.5 L ${halfL * 0.62} 4.5 L ${halfL * 0.34} 7.5 Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1"/>
    <rect x="${-halfL + 11}" y="-6" width="${halfL * 0.72}" height="12" rx="4.5" fill="${colors.vehicleMotorbikeSeat}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <circle cx="${halfL - 9}" cy="0" r="3.2" fill="${colors.vehicleHeadlight}" stroke="${colors.vehicleOutline}" stroke-width="0.9"/>
    <rect x="${-halfL + 7}" y="-3" width="3.5" height="6" rx="1.5" fill="${colors.vehicleTaillight}"/>
  `;
}

function buildAutorickshaw(box, colors, bodyColor) {
  const { halfL, halfW } = box;
  const fill = bodyColor || colors.vehicleAutorickshawBody;
  const bodyPath = `M ${-halfL} ${-halfW + 4} L ${halfL * 0.15} ${-halfW + 4} C ${halfL * 0.64} ${-halfW + 6} ${halfL} -10 ${halfL} 0 C ${halfL} 10 ${halfL * 0.64} ${halfW - 6} ${halfL * 0.15} ${halfW - 4} L ${-halfL} ${halfW - 4} Z`;
  return `
    <path d="${bodyPath}" transform="translate(4.5, 5.5)" fill="${colors.vehicleShadowOuter}"/>
    <path d="${bodyPath}" transform="translate(2.5, 3.2)" fill="${colors.vehicleShadowInner}"/>
    <rect x="${halfL - 12}" y="-4" width="16" height="8" rx="4" fill="${colors.vehicleWheel}"/>
    ${svgWheelPair(-halfL * 0.56, halfW - 3, 19, 6, colors)}
    ${svgMirrors(halfL * 0.34, halfW - 7, colors, 5)}
    <path d="${bodyPath}" fill="${fill}" stroke="${colors.vehicleOutline}" stroke-width="2.2"/>
    <path d="M ${halfL * 0.18} ${-halfW + 9} Q ${halfL * 0.64} 0 ${halfL * 0.18} ${halfW - 9} L ${halfL * 0.42} ${halfW - 10} Q ${halfL * 0.80} 0 ${halfL * 0.42} ${-halfW + 10} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <rect x="${-halfL + 4}" y="${-halfW + 7}" width="${halfL * 1.15}" height="${box.W - 14}" rx="7" fill="${colors.vehicleAutorickshawCanopy}" stroke="${colors.vehicleOutline}" stroke-width="1.5"/>
    <line x1="${-halfL + 20}" y1="${-halfW + 9}" x2="${-halfL + 20}" y2="${halfW - 9}" stroke="${colors.vehicleTrim}" stroke-width="1.5"/>
    <rect x="${-halfL + 6}" y="${-halfW + 14}" width="5" height="${box.W - 28}" rx="2" fill="${colors.vehicleGlass}"/>
    <circle cx="${halfL - 5}" cy="0" r="3.6" fill="${colors.vehicleHeadlight}" stroke="${colors.vehicleOutline}" stroke-width="0.9"/>
    <rect x="${-halfL + 1}" y="${-halfW + 8}" width="4" height="7" rx="1.5" fill="${colors.vehicleTaillight}"/>
    <rect x="${-halfL + 1}" y="${halfW - 15}" width="4" height="7" rx="1.5" fill="${colors.vehicleTaillight}"/>
  `;
}

function buildAmbulance(box, colors, lightsActive) {
  const { L, W, halfL, halfW } = box;
  const boxLen = L * 0.65;
  const boxX = -halfL;
  const hoodX = boxX + boxLen;
  const leftLight = lightsActive ? colors.vehicleAmbulanceLightLeftOn : colors.vehicleAmbulanceLightLeftOff;
  const rightLight = lightsActive ? colors.vehicleAmbulanceLightRightOn : colors.vehicleAmbulanceLightRightOff;
  const glow = lightsActive
    ? `<circle cx="${hoodX - 6}" cy="${-10}" r="14" fill="${colors.vehicleAmbulanceLightGlow}"/>
       <circle cx="${hoodX - 6}" cy="${10}" r="14" fill="${colors.vehicleAmbulanceLightGlow}"/>`
    : '';

  return `
    ${svgRoundedShadow(-halfL, -halfW, L, W, 9, colors)}
    ${svgWheelPair(halfL * 0.65, halfW, 23, 6.5, colors)}
    ${svgWheelPair(-halfL * 0.56, halfW, 23, 6.5, colors)}
    ${svgMirrors(hoodX + 14, halfW, colors, 6)}
    <rect x="${-halfL}" y="${-halfW}" width="${L}" height="${W}" rx="10" fill="${colors.vehicleAmbulanceBody}" stroke="${colors.vehicleOutline}" stroke-width="2.3"/>
    <rect x="${boxX + 3}" y="${-halfW + 4}" width="${boxLen - 4}" height="${W - 8}" rx="5" fill="${colors.vehicleAmbulanceBody}" stroke="${colors.vehicleTrim}" stroke-width="1.4"/>
    <line x1="${boxX + 6}" y1="${-halfW + 6}" x2="${hoodX - 4}" y2="${-halfW + 6}" stroke="${colors.vehicleAmbulanceStripe}" stroke-width="3.2"/>
    <line x1="${boxX + 6}" y1="${halfW - 6}" x2="${hoodX - 4}" y2="${halfW - 6}" stroke="${colors.vehicleAmbulanceStripe}" stroke-width="3.2"/>
    <path d="M ${hoodX + 4} ${-halfW + 8} L ${hoodX + 28} ${-halfW + 11} L ${hoodX + 28} ${halfW - 11} L ${hoodX + 4} ${halfW - 8} Z" fill="${colors.vehicleGlass}" stroke="${colors.vehicleOutline}" stroke-width="1.3"/>
    <line x1="${hoodX + 12}" y1="${-halfW + 13}" x2="${hoodX + 21}" y2="${-halfW + 25}" stroke="${colors.vehicleGlassHighlight}" stroke-width="2" stroke-linecap="round"/>
    <rect x="${boxX + 18}" y="-11" width="22" height="22" rx="3" fill="${colors.vehicleTrim}" stroke="${colors.vehicleOutline}" stroke-width="1.1"/>
    <rect x="${boxX + boxLen * 0.57 - 5}" y="-14" width="10" height="28" rx="1.5" fill="${colors.vehicleAmbulanceCross}"/>
    <rect x="${boxX + boxLen * 0.57 - 14}" y="-5" width="28" height="10" rx="1.5" fill="${colors.vehicleAmbulanceCross}"/>
    <line x1="${boxX + 3}" y1="-16" x2="${boxX + 3}" y2="16" stroke="${colors.vehicleOutline}" stroke-width="1.8"/>
    ${glow}
    <rect x="${hoodX - 11}" y="-21" width="10" height="42" rx="3" fill="${colors.vehicleAmbulanceLightBarBase}" stroke="${colors.vehicleOutline}" stroke-width="1.2"/>
    <rect x="${hoodX - 9.5}" y="-18" width="7" height="14" rx="2" fill="${leftLight}"/>
    <rect x="${hoodX - 9.5}" y="4" width="7" height="14" rx="2" fill="${rightLight}"/>
    <rect x="${hoodX - 8.5}" y="-3" width="5" height="6" rx="1" fill="${colors.vehicleTrim}"/>
    ${svgLights(halfL - 1, -halfL + 1, halfW, colors, 6, 5)}
  `;
}

export function buildVehicleSvg(type, colors, options = {}) {
  const { lightsActive = false, bodyColor = null } = options;
  const box = getSpriteUnitBox(type);

  let bodyMarkup;
  if (type === 'car_hatchback') bodyMarkup = buildCarHatchback(box, colors, bodyColor);
  else if (type === 'car_suv') bodyMarkup = buildCarSuv(box, colors, bodyColor);
  else if (type === 'bus') bodyMarkup = buildBus(box, colors, bodyColor);
  else if (type === 'truck') bodyMarkup = buildTruck(box, colors, bodyColor);
  else if (type === 'motorbike') bodyMarkup = buildMotorbike(box, colors, bodyColor);
  else if (type === 'autorickshaw') bodyMarkup = buildAutorickshaw(box, colors, bodyColor);
  else if (type === 'ambulance') bodyMarkup = buildAmbulance(box, colors, lightsActive);
  else bodyMarkup = buildCarSedan(box, colors, bodyColor);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.viewX} ${box.viewY} ${box.viewW} ${box.viewH}" width="${box.viewW}" height="${box.viewH}">${bodyMarkup}</svg>`;
}

const spriteImageCache = new Map();

function getOrLoadSpriteImage(type, colors, options, onReady) {
  const { lightsActive = false, bodyColor = null } = options;
  const svg = buildVehicleSvg(type, colors, { lightsActive, bodyColor });
  const cacheKey = `${type}:${bodyColor || 'default'}:${lightsActive ? 'on' : 'off'}`;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const existing = spriteImageCache.get(cacheKey);
  if (existing && existing.src === src) {
    return existing;
  }

  const img = new Image();
  img.onload = () => {
    if (typeof onReady === 'function') onReady();
  };
  img.src = src;
  spriteImageCache.set(cacheKey, img);
  return img;
}

export function preloadVehicleSprites(colors, onAllReady) {
  const entries = [];
  for (const type of VEHICLE_TYPES) {
    if (type === 'ambulance') {
      entries.push({ type, lightsActive: false });
      entries.push({ type, lightsActive: true });
    } else {
      entries.push({ type, lightsActive: false });
    }
  }

  let pending = entries.length;
  for (const item of entries) {
    const img = getOrLoadSpriteImage(item.type, colors, { lightsActive: item.lightsActive }, () => {
      pending--;
      if (pending <= 0 && typeof onAllReady === 'function') {
        onAllReady();
      }
    });
    if (img.complete) pending--;
  }

  if (pending <= 0 && typeof onAllReady === 'function') {
    onAllReady();
  }
}

export function drawVehicleSprite(
  ctx,
  type,
  x,
  y,
  angle,
  laneWidth = LANE_WIDTH,
  colors,
  options = {}
) {
  const {
    lightsActive = false,
    bodyColor = null,
    exaggeration = VEHICLE_SIZE_EXAGGERATION,
    onReady = null,
  } = options;
  const img = getOrLoadSpriteImage(type, colors, { lightsActive, bodyColor }, onReady);
  if (!img || !img.complete || img.naturalWidth === 0) return;

  const box = getSpriteUnitBox(type);
  const { length } = getVehicleDimensions(type, laneWidth, exaggeration);
  const scale = length / box.L;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.drawImage(
    img,
    box.viewX * scale,
    box.viewY * scale,
    box.viewW * scale,
    box.viewH * scale
  );
  ctx.restore();
}
