/**
 * ============================================================================
 * URBANFLOW SETTINGS (Grid, Dimensions, Seed & Light Daytime City Colors)
 * ============================================================================
 * Change GRID_SIZE, LANE_WIDTH, BLOCK_SIZE, CITY_SEED, vehicle sizes, or any
 * value in COLORS below. Every color used on the page lives in COLORS.
 */

// Grid & Geometry Settings
export const GRID_SIZE = 3; // 3 = 3x3 intersections (9 junctions)
export const LEFT_HAND_TRAFFIC = true; // true = left-hand traffic (India); false = right-hand traffic
export const LANE_WIDTH = 18; // Width of one driving lane in pixels
export const LANE_WIDTH_METERS = 3.5; // Real-world width of one driving lane in meters
export const PIXELS_PER_METER = LANE_WIDTH / LANE_WIDTH_METERS; // Derived scale (~5.14 px/m)
export const VEHICLE_SIZE_EXAGGERATION = 0.9; // Uniform visual enlargement factor for all vehicles
export const MAX_VEHICLE_LANE_WIDTH_RATIO = 0.9; // Safety cap: no vehicle wider than 90% of lane
export const SIDEWALK_WIDTH = 6; // Width of sidewalk along each side of a road
export const BLOCK_SIZE = 160; // Base interior block size between road corridors
export const CITY_SEED = 202612; // Seed for reproducible building, park & parking layouts

// Vehicle Movement & Queuing Settings (Intelligent Driver Model)
export const FIXED_SIM_STEP_SECONDS = 0.05; // Fixed simulation physics step in seconds (20 Hz)
export const VEHICLE_MAX_SPEED_MPS = 11; // Fallback top city speed in meters/second
export const VEHICLE_ACCELERATION_MPS2 = 2.0; // Fallback smooth acceleration in m/s^2
export const VEHICLE_BRAKING_MPS2 = 2.5; // Comfortable braking rate in m/s^2
export const IDM_COMFORTABLE_DECEL_MPS2 = 2.5; // Comfortable IDM braking deceleration (m/s^2)
export const IDM_MAX_BRAKE_MPS2 = 6.0; // Emergency maximum braking deceleration (m/s^2)
export const IDM_TIME_HEADWAY_SECONDS = 1.4; // Desired speed-dependent time gap (s)
export const VEHICLE_REACTION_TIME_SECONDS = 0.8; // Delay before a stopped vehicle starts moving (s)
export const TURN_SPEED_LEFT_MPS = 5.0; // Speed cap inside left turns (m/s)
export const TURN_SPEED_RIGHT_MPS = 4.0; // Speed cap inside right turns (m/s)
export const WARM_START_SECONDS = 60; // Silent pre-run seconds before displaying live simulation
export const MIN_VEHICLE_GAP_METERS = 2.0; // Minimum bumper-to-bumper gap between vehicles (m)
export const VEHICLE_DYNAMICS = {
  motorbike: { maxSpeedMps: 11, maxAccelMps2: 2.5 },
  car_hatchback: { maxSpeedMps: 11, maxAccelMps2: 2.0 },
  car_sedan: { maxSpeedMps: 11, maxAccelMps2: 2.0 },
  car_suv: { maxSpeedMps: 11, maxAccelMps2: 2.0 },
  autorickshaw: { maxSpeedMps: 9, maxAccelMps2: 1.5 },
  bus: { maxSpeedMps: 9, maxAccelMps2: 1.2 },
  truck: { maxSpeedMps: 8, maxAccelMps2: 1.0 },
  ambulance: { maxSpeedMps: 13, maxAccelMps2: 2.5 },
};

// Traffic Spawning & Mix Settings
export const TRAFFIC_DENSITY_VPM = 3; // Default spawn rate: vehicles per minute per entry point
export const TRAFFIC_DENSITY_LEVELS = [
  { id: 'light', label: 'Light', vpmPerEntry: 1.5 },
  { id: 'normal', label: 'Normal', vpmPerEntry: 3 },
  { id: 'rush_hour', label: 'Rush Hour', vpmPerEntry: 6 },
];
export const VEHICLE_TYPE_WEIGHTS = {
  car_sedan: 29,
  car_hatchback: 24,
  car_suv: 17,
  motorbike: 12,
  autorickshaw: 8,
  bus: 5,
  truck: 5,
};

// Traffic Demand Scenarios (weights scale so total network demand equals the selected density)
export const RANDOM_SCENARIO_WEIGHT_RANGE = { min: 0.3, max: 2.0 };
export const BENCHMARK_SCENARIO_SEEDS = [
  CITY_SEED + 500,
  CITY_SEED + 501,
  CITY_SEED + 502,
];
export const BENCHMARK_RANDOM_SCENARIO_SEEDS = [
  CITY_SEED + 601,
  CITY_SEED + 602,
  CITY_SEED + 603,
  CITY_SEED + 604,
  CITY_SEED + 605,
];
export const SCENARIO_COMPARISON_EQUAL_TOLERANCE_PCT = 2.0;

export const TRAFFIC_SCENARIOS = [
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Uniform arrival weights across all 12 entries with balanced turns.',
    edgeMultipliers: { north: 1.0, south: 1.0, east: 1.0, west: 1.0 },
    entryMultipliers: {},
    turnMix: { straight: 0.45, left: 0.275, right: 0.275 },
    burst: null,
    vehicleTypeWeights: { ...VEHICLE_TYPE_WEIGHTS },
  },
  {
    id: 'ns_heavy',
    label: 'North-South heavy',
    description: 'Vertical North and South entries carry 3x relative arrival weight.',
    edgeMultipliers: { north: 3.0, south: 3.0, east: 1.0, west: 1.0 },
    entryMultipliers: {},
    turnMix: { straight: 0.55, left: 0.225, right: 0.225 },
    burst: null,
    vehicleTypeWeights: {
      car_sedan: 30,
      car_hatchback: 24,
      car_suv: 18,
      motorbike: 11,
      autorickshaw: 7,
      bus: 6,
      truck: 4,
    },
  },
  {
    id: 'ew_heavy',
    label: 'East-West heavy',
    description: 'Horizontal East and West entries carry 3x relative arrival weight.',
    edgeMultipliers: { north: 1.0, south: 1.0, east: 3.0, west: 3.0 },
    entryMultipliers: {},
    turnMix: { straight: 0.55, left: 0.225, right: 0.225 },
    burst: null,
    vehicleTypeWeights: {
      car_sedan: 30,
      car_hatchback: 24,
      car_suv: 18,
      motorbike: 11,
      autorickshaw: 7,
      bus: 6,
      truck: 4,
    },
  },
  {
    id: 'corridor_surge',
    label: 'Single corridor surge',
    description: 'Main West entry E_W_1 carries 4x relative arrival weight across the corridor.',
    edgeMultipliers: { north: 1.0, south: 1.0, east: 1.0, west: 1.0 },
    entryMultipliers: { E_W_1: 4.0 },
    turnMix: { straight: 0.6, left: 0.2, right: 0.2 },
    burst: null,
    vehicleTypeWeights: {
      car_sedan: 27,
      car_hatchback: 21,
      car_suv: 17,
      motorbike: 10,
      autorickshaw: 8,
      bus: 8,
      truck: 9,
    },
  },
  {
    id: 'event_exit',
    label: 'Event exit',
    description: 'South center entry E_S_1 bursts for 60 s (30s–90s) as a venue empties.',
    edgeMultipliers: { north: 1.0, south: 1.0, east: 1.0, west: 1.0 },
    entryMultipliers: {},
    turnMix: { straight: 0.35, left: 0.325, right: 0.325 },
    burst: {
      entryId: 'E_S_1',
      startSeconds: 30,
      durationSeconds: 60,
      multiplier: 5.0,
    },
    vehicleTypeWeights: {
      car_sedan: 30,
      car_hatchback: 26,
      car_suv: 18,
      motorbike: 12,
      autorickshaw: 10,
      bus: 4,
      truck: 0,
    },
  },
  {
    id: 'random',
    label: 'Random mix',
    description: 'Entry weights drawn from the seed between 0.3x and 2.0x.',
    isRandomWeights: true,
    edgeMultipliers: { north: 1.0, south: 1.0, east: 1.0, west: 1.0 },
    entryMultipliers: {},
    turnMix: { straight: 0.45, left: 0.275, right: 0.275 },
    burst: null,
    vehicleTypeWeights: { ...VEHICLE_TYPE_WEIGHTS },
  },
];

// Fixed-Time Signal Timing Settings (seconds)
export const SIGNAL_GREEN_DURATION = 25; // Green phase duration for NS / EW
export const SIGNAL_YELLOW_DURATION = 3; // Yellow clearance duration
export const SIGNAL_ALL_RED_DURATION = 1.5; // All-red clearance between phases

// Smart Neighbor-Aware Signal Controller Settings
export const SMART_MIN_GREEN_SECONDS = 10; // Minimum green time before switching phases
export const SMART_MAX_GREEN_SECONDS = 45; // Maximum green time when conflicting phase has demand
export const SMART_GAP_OUT_SECONDS = 3.0; // Gap-out threshold: seconds without stop-line crossing to end green early
export const SMART_PLATOON_DISTANCE_METERS = 60; // Upstream lookahead distance for incoming platoons (m)
export const SMART_SPILLBACK_THRESHOLD = 0.75; // Outgoing road fullness (0..1) above which spillback penalty applies
export const SMART_MAX_RED_SECONDS = 90; // Fairness cap: max red wait time before forced service (s)
export const SMART_PLATOON_WEIGHT = 0.8; // Demand weight per arriving upstream vehicle in platoon window
export const SMART_SPILLBACK_PENALTY = 4.0; // Score penalty scale when downstream road exceeds spillback threshold
export const SMART_WAIT_WEIGHT = 0.08; // Score weight per second of head-vehicle red wait time
export const SMART_NEIGHBOR_COORD_BONUS = 2.0; // Bonus for neighbor platoon progression / upstream spillback relief
export const SMART_DECISION_LOG_LIMIT = 10; // Maximum stored plain-word decisions per junction
export const SMART_PREEMPTION_DISTANCE_METERS = 80; // Upstream lookahead distance to preempt signals for an approaching ambulance

// Deterministic 10-Ambulance Preemption Test Suite (identical shared schedule in both panels)
export const AMBULANCE_TEST_DURATION_MINUTES = 10;
export const AMBULANCE_TEST_SCHEDULE = [
  { scheduledTime: 35, entryNodeId: 'E_N_0', exitNodeId: 'E_S_2' },
  { scheduledTime: 75, entryNodeId: 'E_W_1', exitNodeId: 'E_E_1' },
  { scheduledTime: 115, entryNodeId: 'E_S_2', exitNodeId: 'E_N_0' },
  { scheduledTime: 155, entryNodeId: 'E_E_0', exitNodeId: 'E_W_2' },
  { scheduledTime: 195, entryNodeId: 'E_N_1', exitNodeId: 'E_S_1' },
  { scheduledTime: 235, entryNodeId: 'E_W_2', exitNodeId: 'E_E_0' },
  { scheduledTime: 275, entryNodeId: 'E_S_0', exitNodeId: 'E_N_2' },
  { scheduledTime: 315, entryNodeId: 'E_E_2', exitNodeId: 'E_W_0' },
  { scheduledTime: 355, entryNodeId: 'E_N_2', exitNodeId: 'E_S_0' },
  { scheduledTime: 395, entryNodeId: 'E_W_0', exitNodeId: 'E_E_2' },
];

// Gridlock Detection
export const GRIDLOCK_TIMEOUT_SECONDS = 60; // Warn if all vehicles stay stopped this long

// Metrics & Benchmark Settings
export const QUEUE_SPEED_THRESHOLD_MPS = 1.0; // Vehicles at or below this speed near a stop line count as queued
export const QUEUE_MAX_DISTANCE_METERS = 35; // Max distance upstream of stop line to count as queued
export const METRICS_WARMUP_SECONDS = 30; // Ignore initial seconds before collecting averages
export const BENCHMARK_DURATION_MINUTES = 5; // Simulated minutes per single headless benchmark run
export const BENCHMARK_FIXED_GREEN_OPTIONS = [15, 20, 25, 30, 35, 40]; // Green durations tested in best-timing search
export const BENCHMARK_COMPARISON_MINUTES = 10; // Simulated minutes per comparison benchmark run
export const BENCHMARK_COMPARISON_SEEDS = [
  CITY_SEED + 500,
  CITY_SEED + 501,
  CITY_SEED + 502,
  CITY_SEED + 503,
  CITY_SEED + 504,
]; // 5 deterministic seeds for Fixed vs Smart comparison benchmark

// Real-World Vehicle Dimensions in Meters (length x width)
export const VEHICLE_REAL_DIMENSIONS_METERS = {
  motorbike: { length: 2.0, width: 0.8 },
  autorickshaw: { length: 2.7, width: 1.4 },
  car_hatchback: { length: 3.8, width: 1.7 },
  car_sedan: { length: 4.5, width: 1.8 },
  car_suv: { length: 4.6, width: 1.9 },
  ambulance: { length: 5.2, width: 2.0 },
  truck: { length: 9.0, width: 2.5 },
  bus: { length: 11.0, width: 2.5 },
};

// Color Settings (Light Daytime City Theme — customize freely)
export const COLORS = {
  // Page & Layout
  pageBackground: '#f2f4f7',
  panelBackground: '#ffffff',
  canvasBackground: '#e6ebe0',
  canvasBorder: '#cfd6de',
  textPrimary: '#1e293b',
  textSecondary: '#586577',

  // Land & Building Blocks (areas between roads)
  ground: '#e4eadc',
  buildingBlock: '#dbe2d2',
  buildingBlockBorder: '#c1cab7',

  // Buildings
  buildingShadow: 'rgba(24, 34, 48, 0.16)',
  buildingRoofLight: '#ece7de',
  buildingRoofMedium: '#d8d0c4',
  buildingRoofDark: '#b6c0cb',
  buildingRoofBorder: '#8d96a2',
  buildingRoofDetail: '#99a3af',

  // Parks & Nature
  parkGround: '#b7db9b',
  parkPath: '#efe8d5',
  parkTree: '#589854',
  parkTreeInner: '#78be72',

  // Parking Lots
  parkingSurface: '#6b727c',
  parkingBorder: '#979fa9',
  parkingLine: '#f2f4f7',

  // Sidewalks & Curbs
  sidewalk: '#d7dad5',
  sidewalkJoint: '#c0c5be',
  curb: '#9aa1ab',

  // Road Surface & Lane Markings
  asphalt: '#3e444e',
  intersectionAsphalt: '#383e47',
  edgeLine: '#f4f6f8',
  centerDivider: '#f2c744',
  laneDivider: '#edf1f5',
  stopLine: '#ffffff',
  zebraStripe: '#f8fafc',

  // Traffic Signal Heads (conventional red, yellow, green — inactive by default)
  signalPole: '#5a636e',
  signalHousing: '#202429',
  signalHousingBorder: '#6f7883',
  signalLampRing: '#3e444d',
  signalLampRedInactive: '#7a2e2a',
  signalLampYellowInactive: '#826a1f',
  signalLampGreenInactive: '#27693e',
  signalLampRedActive: '#ff3b30',
  signalLampYellowActive: '#ffd426',
  signalLampGreenActive: '#2ee56b',
  signalStopBarInactive: 'rgba(160, 170, 182, 0.28)',
  signalStopBarRed: 'rgba(255, 59, 48, 0.78)',
  signalStopBarYellow: 'rgba(255, 212, 38, 0.78)',
  signalStopBarGreen: 'rgba(46, 229, 107, 0.78)',

  // Vehicles — Common Trim, Glass & Lights
  vehicleShadowOuter: 'rgba(16, 24, 36, 0.11)',
  vehicleShadowInner: 'rgba(16, 24, 36, 0.20)',
  vehicleOutline: '#2c323b',
  vehicleGlass: '#3b4e63',
  vehicleGlassHighlight: '#7c99b8',
  vehicleWheel: '#1c2026',
  vehicleMirror: '#525b66',
  vehicleTrim: '#7a838f',
  vehicleHeadlight: '#fff9d6',
  vehicleTaillight: '#d9382e',

  // Vehicles — Shared Car Body Color Palette (picked via seeded RNG)
  vehiclePaletteWhite: '#f5f6f7',
  vehiclePaletteSilver: '#c5cbd2',
  vehiclePaletteGray: '#7c848f',
  vehiclePaletteBlack: '#2f343b',
  vehiclePaletteRed: '#c93b34',
  vehiclePaletteBlue: '#2f66a8',
  vehiclePaletteTeal: '#2f7f78',
  vehiclePaletteSand: '#cbb896',

  // Vehicles — Typical Body Colors for Buses, Trucks, Motorbikes & Autos
  vehicleBusBody: '#2b6cb0',
  vehicleBusRoof: '#edf2f7',
  vehicleTruckCab: '#375a7f',
  vehicleTruckCargo: '#eef1f4',
  vehicleMotorbikeBody: '#b83232',
  vehicleMotorbikeSeat: '#25292e',
  vehicleAutorickshawBody: '#28854e',
  vehicleAutorickshawCanopy: '#f0c028',

  // Vehicles — Ambulance (high-visibility emergency styling & light bar)
  vehicleAmbulanceBody: '#ffffff',
  vehicleAmbulanceStripe: '#df2f2f',
  vehicleAmbulanceCross: '#df2f2f',
  vehicleAmbulanceLightBarBase: '#272c33',
  vehicleAmbulanceLightLeftOff: '#b92b2b',
  vehicleAmbulanceLightRightOff: '#226ec9',
  vehicleAmbulanceLightLeftOn: '#ff3b30',
  vehicleAmbulanceLightRightOn: '#2e90ff',
  vehicleAmbulanceLightGlow: 'rgba(255, 72, 72, 0.45)',
};

// Keys in COLORS used as realistic varied body colors (selected per vehicle via seeded RNG)
export const VEHICLE_BODY_COLOR_KEYS = {
  car: [
    'vehiclePaletteWhite',
    'vehiclePaletteSilver',
    'vehiclePaletteGray',
    'vehiclePaletteBlack',
    'vehiclePaletteRed',
    'vehiclePaletteBlue',
    'vehiclePaletteTeal',
    'vehiclePaletteSand',
  ],
  bus: ['vehicleBusBody', 'vehiclePaletteWhite', 'vehiclePaletteBlue'],
  truck: ['vehicleTruckCab', 'vehiclePaletteWhite', 'vehiclePaletteRed', 'vehiclePaletteGray'],
  motorbike: ['vehicleMotorbikeBody', 'vehiclePaletteBlack', 'vehiclePaletteBlue', 'vehiclePaletteSilver'],
  autorickshaw: ['vehicleAutorickshawBody'],
};
