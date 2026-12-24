/**
 * ============================================================================
 * TEMPORARY THEME EDITOR PANEL
 * ============================================================================
 * Renders live color pickers for every key in COLORS (settings.js), grouped
 * into Roads, Markings, Buildings, Nature, Vehicles, Signals, and Page, plus
 * a "Copy settings" button that copies ready-to-paste COLORS code.
 */

export const THEME_COLOR_GROUPS = [
  {
    name: 'Roads',
    keys: [
      'asphalt',
      'intersectionAsphalt',
      'sidewalk',
      'sidewalkJoint',
      'curb',
      'parkingSurface',
      'parkingBorder',
    ],
  },
  {
    name: 'Markings',
    keys: [
      'edgeLine',
      'centerDivider',
      'laneDivider',
      'stopLine',
      'zebraStripe',
      'parkingLine',
    ],
  },
  {
    name: 'Buildings',
    keys: [
      'buildingBlock',
      'buildingBlockBorder',
      'buildingRoofLight',
      'buildingRoofMedium',
      'buildingRoofDark',
      'buildingRoofBorder',
      'buildingRoofDetail',
      'buildingShadow',
    ],
  },
  {
    name: 'Nature',
    keys: [
      'ground',
      'parkGround',
      'parkPath',
      'parkTree',
      'parkTreeInner',
    ],
  },
  {
    name: 'Vehicles',
    keys: [
      'vehicleOutline',
      'vehicleGlass',
      'vehicleGlassHighlight',
      'vehicleWheel',
      'vehicleMirror',
      'vehicleTrim',
      'vehicleHeadlight',
      'vehicleTaillight',
      'vehicleShadowOuter',
      'vehicleShadowInner',
      'vehiclePaletteWhite',
      'vehiclePaletteSilver',
      'vehiclePaletteGray',
      'vehiclePaletteBlack',
      'vehiclePaletteRed',
      'vehiclePaletteBlue',
      'vehiclePaletteTeal',
      'vehiclePaletteSand',
      'vehicleBusBody',
      'vehicleBusRoof',
      'vehicleTruckCab',
      'vehicleTruckCargo',
      'vehicleMotorbikeBody',
      'vehicleMotorbikeSeat',
      'vehicleAutorickshawBody',
      'vehicleAutorickshawCanopy',
      'vehicleAmbulanceBody',
      'vehicleAmbulanceStripe',
      'vehicleAmbulanceCross',
      'vehicleAmbulanceLightBarBase',
      'vehicleAmbulanceLightLeftOff',
      'vehicleAmbulanceLightRightOff',
      'vehicleAmbulanceLightLeftOn',
      'vehicleAmbulanceLightRightOn',
      'vehicleAmbulanceLightGlow',
    ],
  },
  {
    name: 'Signals',
    keys: [
      'signalPole',
      'signalHousing',
      'signalHousingBorder',
      'signalLampRing',
      'signalLampRedInactive',
      'signalLampYellowInactive',
      'signalLampGreenInactive',
      'signalLampRedActive',
      'signalLampYellowActive',
      'signalLampGreenActive',
      'signalStopBarInactive',
      'signalStopBarRed',
      'signalStopBarYellow',
      'signalStopBarGreen',
    ],
  },
  {
    name: 'Page',
    keys: [
      'pageBackground',
      'panelBackground',
      'canvasBackground',
      'canvasBorder',
      'textPrimary',
      'textSecondary',
    ],
  },
];

function formatKeyLabel(key) {
  return key
    .replace(/^vehicle/, '')
    .replace(/^signal/, '')
    .replace(/^building/, '')
    .replace(/^park/, '')
    .replace(/([A-Z])/g, ' $1')
    .trim();
}

function parseColorValue(value) {
  if (typeof value === 'string' && value.startsWith('#')) {
    const hex = value.length === 4
      ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`
      : value.slice(0, 7);
    return { hex: hex.toLowerCase(), alpha: null };
  }
  const match = typeof value === 'string'
    ? value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)/i)
    : null;
  if (match) {
    const r = Number(match[1]).toString(16).padStart(2, '0');
    const g = Number(match[2]).toString(16).padStart(2, '0');
    const b = Number(match[3]).toString(16).padStart(2, '0');
    const alpha = match[4] !== undefined ? Number(match[4]) : 1;
    return { hex: `#${r}${g}${b}`, alpha };
  }
  return { hex: '#888888', alpha: null };
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function formatColorsAsCode(colors) {
  const lines = ['export const COLORS = {'];
  for (const group of THEME_COLOR_GROUPS) {
    lines.push(`  // ${group.name}`);
    for (const key of group.keys) {
      if (key in colors) {
        lines.push(`  ${key}: '${colors[key]}',`);
      }
    }
    lines.push('');
  }
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  lines.push('};');
  return lines.join('\n');
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  return ok;
}

export function mountThemeEditor(container, liveColors, initialColors, onChange) {
  const groupsHtml = THEME_COLOR_GROUPS.map((group, index) => {
    const rowsHtml = group.keys
      .filter((key) => key in liveColors)
      .map((key) => {
        const parsed = parseColorValue(liveColors[key]);
        const label = formatKeyLabel(key) || key;
        const alphaNote = parsed.alpha !== null ? ` (${Math.round(parsed.alpha * 100)}%)` : '';
        return `
          <label class="theme-row" title="${key}">
            <span class="theme-label">${label}${alphaNote}</span>
            <span class="theme-control">
              <code class="theme-hex" data-hex-for="${key}">${parsed.hex}</code>
              <input class="theme-picker" type="color" data-color-key="${key}" value="${parsed.hex}"/>
            </span>
          </label>
        `;
      })
      .join('');

    return `
      <details class="theme-group" ${index < 2 ? 'open' : ''}>
        <summary class="theme-group-title">${group.name} (${group.keys.length})</summary>
        <div class="theme-group-list">${rowsHtml}</div>
      </details>
    `;
  }).join('');

  container.innerHTML = `
    <div class="theme-header">
      <div>
        <h2 class="panel-heading">Theme Editor</h2>
        <p class="panel-caption">Edit any color live, then copy for settings.js.</p>
      </div>
      <div class="theme-actions">
        <button id="copy-settings-btn" class="toggle-btn" type="button">Copy settings</button>
        <button id="reset-settings-btn" class="toggle-btn" type="button">Reset</button>
      </div>
    </div>
    <div class="theme-groups">${groupsHtml}</div>
  `;

  const copyBtn = container.querySelector('#copy-settings-btn');
  const resetBtn = container.querySelector('#reset-settings-btn');

  container.addEventListener('input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.colorKey) return;

    const key = input.dataset.colorKey;
    const prevParsed = parseColorValue(liveColors[key]);
    const nextValue = prevParsed.alpha !== null
      ? hexToRgba(input.value, prevParsed.alpha)
      : input.value;

    liveColors[key] = nextValue;
    const hexEl = container.querySelector(`[data-hex-for="${key}"]`);
    if (hexEl) {
      hexEl.textContent = input.value;
    }
    onChange();
  });

  copyBtn.addEventListener('click', async () => {
    const code = formatColorsAsCode(liveColors);
    const copied = await copyText(code);
    copyBtn.textContent = copied ? 'Copied!' : 'Copy failed';
    setTimeout(() => {
      copyBtn.textContent = 'Copy settings';
    }, 1800);
  });

  resetBtn.addEventListener('click', () => {
    Object.assign(liveColors, initialColors);
    for (const key of Object.keys(liveColors)) {
      const picker = container.querySelector(`[data-color-key="${key}"]`);
      const hexEl = container.querySelector(`[data-hex-for="${key}"]`);
      if (picker) {
        const parsed = parseColorValue(liveColors[key]);
        picker.value = parsed.hex;
        if (hexEl) hexEl.textContent = parsed.hex;
      }
    }
    onChange();
  });
}
