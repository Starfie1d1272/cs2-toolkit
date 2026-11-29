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
  ...PLAYER_COMPONENTS,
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

const UNSAFE_VDF_RE = /["\\\x00-\x1f\x7f]/;

function assertSafeVdfString(value: string, field: string): string {
  if (UNSAFE_VDF_RE.test(value)) {
    throw new Error(
      `Invalid GSI CFG ${field}: must not contain quotes, backslashes, or control characters`,
    );
  }
  return value;
}

function assertValidUri(uri: string): string {
  assertSafeVdfString(uri, 'uri');
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error(`Invalid GSI CFG uri: "${uri}" is not a valid URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Invalid GSI CFG uri: protocol must be http: or https:, got ${parsed.protocol}`,
    );
  }
  return uri;
}

function formatPositiveFloat(value: number, field: string): string {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Expected finite number > 0 for GSI CFG ${field}, got ${value}`);
  }
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

function formatNonNegativeFloat(value: number, field: string): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Expected finite number >= 0 for GSI CFG ${field}, got ${value}`);
  }
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

function formatInt(value: number, field: string): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Expected non-negative safe integer for GSI CFG ${field}, got ${value}`);
  }
  return String(value);
}

export function renderGsiCfg(options: RenderGsiCfgOptions): string {
  const name = assertSafeVdfString(options.name ?? 'cs2-toolkit', 'name');
  const uri = assertValidUri(options.uri);
  const timeout = formatPositiveFloat(options.timeout ?? 1.1, 'timeout');
  const buffer = formatNonNegativeFloat(options.buffer ?? 0.1, 'buffer');
  const throttle = formatNonNegativeFloat(options.throttle ?? 1.0, 'throttle');
  const heartbeat = formatPositiveFloat(options.heartbeat ?? 60.0, 'heartbeat');
  const precisionTime = formatInt(options.precisionTime ?? 3, 'precisionTime');
  const precisionPosition = formatInt(options.precisionPosition ?? 1, 'precisionPosition');
  const precisionVector = formatInt(options.precisionVector ?? 3, 'precisionVector');
  const components = options.components ?? PLAYER_COMPONENTS;

  const lines: string[] = [
    `"${name}"`,
    '{',
    `  "uri" "${uri}"`,
    `  "timeout" "${timeout}"`,
    `  "buffer" "${buffer}"`,
    `  "throttle" "${throttle}"`,
    `  "heartbeat" "${heartbeat}"`,
  ];

  if (options.token !== undefined) {
    if (options.token.length === 0) {
      throw new RangeError('GSI CFG token must be a non-empty string when provided');
    }
    const token = assertSafeVdfString(options.token, 'token');
    lines.push('  "auth"', '  {', `    "token" "${token}"`, '  }');
  }

  lines.push(
    '  "output"',
    '  {',
    `    "precision_time" "${precisionTime}"`,
    `    "precision_position" "${precisionPosition}"`,
    `    "precision_vector" "${precisionVector}"`,
    '  }',
    '  "data"',
    '  {',
  );

  for (const component of components) {
    lines.push(`    "${assertSafeVdfString(component, 'component')}" "1"`);
  }

  lines.push('  }', '}');
  return lines.join('\n') + '\n';
}
