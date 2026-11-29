export const PLAYER_COMPONENTS = [
  'provider',
  'map',
  'map_round_wins',
  'round',
  'player_id',
  'player_state',
  'player_weapons',
  'player_match_stats',
] as const;

export const OBSERVER_COMPONENTS = [
  'provider',
  'map',
  'map_round_wins',
  'round',
  'player_id',
  'player_state',
  'player_weapons',
  'player_match_stats',
  'player_position',
  'phase_countdowns',
  'allplayers_id',
  'allplayers_state',
  'allplayers_match_stats',
  'allplayers_weapons',
  'allplayers_position',
  'allgrenades',
  'bomb',
] as const;

export interface RenderGsiCfgOptions {
  name?: string;
  uri: string;
  timeout?: number;
  buffer?: number;
  throttle?: number;
  heartbeat?: number;
  token?: string;
  precisionTime?: number;
  precisionPosition?: number;
  precisionVector?: number;
  components?: readonly string[];
}

function escapeVdfString(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    if (ch === '\\') {
      out += '\\\\';
    } else if (ch === '"') {
      out += '\\"';
    } else if (ch === '\n') {
      out += '\\n';
    } else if (ch === '\r') {
      out += '\\r';
    } else if (ch === '\t') {
      out += '\\t';
    } else if (code < 0x20 || code === 0x7f) {
      // Strip other ASCII control characters to prevent VDF injection
      continue;
    } else {
      out += ch;
    }
  }
  return out;
}

function formatFloat(value: number): string {
  if (!Number.isFinite(value)) {
    throw new RangeError(`Expected finite number for GSI CFG option, got ${value}`);
  }
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

function formatInt(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Expected non-negative safe integer for GSI CFG precision, got ${value}`);
  }
  return String(value);
}

export function renderGsiCfg(options: RenderGsiCfgOptions): string {
  const name = options.name ?? 'cs2-toolkit';
  const timeout = options.timeout ?? 1.1;
  const buffer = options.buffer ?? 0.1;
  const throttle = options.throttle ?? 1.0;
  const heartbeat = options.heartbeat ?? 60.0;
  const precisionTime = options.precisionTime ?? 3;
  const precisionPosition = options.precisionPosition ?? 1;
  const precisionVector = options.precisionVector ?? 3;
  const components = options.components ?? PLAYER_COMPONENTS;

  const lines: string[] = [
    `"${escapeVdfString(name)}"`,
    '{',
    `  "uri" "${escapeVdfString(options.uri)}"`,
    `  "timeout" "${formatFloat(timeout)}"`,
    `  "buffer" "${formatFloat(buffer)}"`,
    `  "throttle" "${formatFloat(throttle)}"`,
    `  "heartbeat" "${formatFloat(heartbeat)}"`,
  ];

  if (options.token !== undefined && options.token.length > 0) {
    lines.push('  "auth"', '  {', `    "token" "${escapeVdfString(options.token)}"`, '  }');
  }

  lines.push(
    '  "output"',
    '  {',
    `    "precision_time" "${formatInt(precisionTime)}"`,
    `    "precision_position" "${formatInt(precisionPosition)}"`,
    `    "precision_vector" "${formatInt(precisionVector)}"`,
    '  }',
    '  "data"',
    '  {',
  );

  for (const component of components) {
    lines.push(`    "${escapeVdfString(component)}" "1"`);
  }

  lines.push('  }', '}');
  return lines.join('\n') + '\n';
}
