import { describe, expect, it } from 'vitest';
import { OBSERVER_COMPONENTS, PLAYER_COMPONENTS, renderGsiCfg } from '../src/index.js';

describe('renderGsiCfg', () => {
  it('renders BOM-free Valve VDF with default timeout 1.1 and PLAYER_COMPONENTS', () => {
    const cfg = renderGsiCfg({ uri: 'http://127.0.0.1:3000/gsi' });
    expect(cfg.startsWith('\uFEFF')).toBe(false);
    expect(cfg).toContain('"cs2-toolkit"');
    expect(cfg).toContain('"uri" "http://127.0.0.1:3000/gsi"');
    expect(cfg).toContain('"timeout" "1.1"');
    expect(cfg).not.toContain('"auth"');
    for (const comp of PLAYER_COMPONENTS) {
      expect(cfg).toContain(`"${comp}" "1"`);
    }
    expect(cfg).not.toContain('"allplayers_id"');
    expect(cfg).not.toContain('"bomb"');
  });

  it('renders auth block and OBSERVER_COMPONENTS when configured', () => {
    const cfg = renderGsiCfg({
      name: 'Mizar',
      uri: 'http://127.0.0.1:4000/gsi',
      token: 'abc-123',
      buffer: 0,
      throttle: 0,
      heartbeat: 10,
      components: OBSERVER_COMPONENTS,
    });
    expect(cfg).toContain('"Mizar"');
    expect(cfg).toContain('"auth"');
    expect(cfg).toContain('"token" "abc-123"');
    expect(cfg).toContain('"buffer" "0.0"');
    expect(cfg).toContain('"throttle" "0.0"');
    expect(cfg).toContain('"heartbeat" "10.0"');
    for (const comp of OBSERVER_COMPONENTS) {
      expect(cfg).toContain(`"${comp}" "1"`);
    }
  });

  it('escapes quotes, backslashes, newlines, and strips control characters', () => {
    const cfg = renderGsiCfg({
      name: 'Bad"Name\nLine',
      uri: 'http://127.0.0.1:3000/gsi\x00\x07',
      token: 'tok"en\\val',
    });
    expect(cfg).toContain('"Bad\\"Name\\nLine"');
    expect(cfg).toContain('"uri" "http://127.0.0.1:3000/gsi"');
    expect(cfg).toContain('"token" "tok\\"en\\\\val"');
  });
});
