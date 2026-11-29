import { describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RADAR_CANVAS_GEOMETRY,
  classifyMapLayer,
  clientPointToNormalized,
  radarCanvasPoint,
  radarCanvasRadius,
  resolveRadarCanvasPlacement,
  resolveRadarSiteBadges,
  worldToCanvasPoint,
} from '../src/geometry.js';

describe('@cs2-toolkit/radar/geometry', () => {
  it('projects world coordinates to canvas points and respects single/multi-floor calibration', () => {
    const snap = getLatestSnapshot();
    const mirage = getMap(snap, 'de_mirage')!;
    const nuke = getMap(snap, 'de_nuke')!;

    expect(classifyMapLayer(0, nuke.calibration)).toBe('default');
    expect(classifyMapLayer(-600, nuke.calibration)).toBe('lower');
    expect(classifyMapLayer(0, mirage.calibration)).toBe('single');

    const originPt = worldToCanvasPoint(
      { x: mirage.calibration.posX, y: mirage.calibration.posY },
      mirage.calibration,
    );
    expect(originPt.x).toBeCloseTo(RADAR_CANVAS_GEOMETRY.inset, 6);
    expect(originPt.y).toBeCloseTo(RADAR_CANVAS_GEOMETRY.inset, 6);

    const rFull = radarCanvasRadius(0.1, null, null);
    expect(rFull).toBeCloseTo(0.1 * RADAR_CANVAS_GEOMETRY.artworkSize, 6);
  });

  it('supports clean, broadcast, canonical, and custom Nuke detached-floor placements and rejects mismatched calibrations', () => {
    const nukeCal = getMap(getLatestSnapshot(), 'de_nuke')!.calibration.calibrationSha256;
    const cleanDefault = resolveRadarCanvasPlacement(
      'de_nuke',
      'default',
      'clean',
      undefined,
      nukeCal,
    );
    const cleanLower = resolveRadarCanvasPlacement('de_nuke', 'lower', 'clean', undefined, nukeCal);
    const broadcastLower = resolveRadarCanvasPlacement(
      'de_nuke',
      'lower',
      'broadcast',
      undefined,
      nukeCal,
    );
    const canonical = resolveRadarCanvasPlacement(
      'de_nuke',
      'default',
      'canonical',
      undefined,
      nukeCal,
    );

    expect(cleanDefault).not.toBeNull();
    expect(cleanLower).not.toBeNull();
    expect(broadcastLower).not.toBeNull();
    expect(canonical).toBeNull();
    expect(broadcastLower!.rect.x).not.toBe(cleanLower!.rect.x);
    expect(resolveRadarSiteBadges('de_nuke', nukeCal)).toHaveLength(2);

    // Unknown or historical calibration falls back to canonical layout with no hardcoded site badges.
    expect(
      resolveRadarCanvasPlacement('de_nuke', 'default', 'clean', undefined, 'old-cal'),
    ).toBeNull();
    expect(resolveRadarCanvasPlacement('de_nuke', 'default', 'clean')).toBeNull();
    expect(resolveRadarSiteBadges('de_nuke', 'old-cal')).toEqual([]);

    const custom = resolveRadarCanvasPlacement('de_nuke', 'lower', 'clean', {
      de_nuke: {
        lower: {
          viewport: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
          rect: { x: 100, y: 100, width: 200, height: 200 },
        },
      },
    });
    expect(custom).toEqual({
      viewport: { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
      rect: { x: 100, y: 100, width: 200, height: 200 },
    });

    // Explicit null for a floor disables cropping for that floor instead of falling back to default
    const explicitNullFloor = resolveRadarCanvasPlacement('de_nuke', 'lower', 'clean', {
      de_nuke: {
        default: {
          viewport: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
          rect: { x: 0, y: 0, width: 500, height: 500 },
        },
        lower: null,
      },
    });
    expect(explicitNullFloor).toBeNull();
  });

  it('round-trips clientPointToNormalized across canonical, detached-floor, and zoomed views', () => {
    const nukeCal = getMap(getLatestSnapshot(), 'de_nuke')!.calibration.calibrationSha256;
    const canvasRect = { left: 120, top: 80, width: 600, height: 600 };
    const cases = [
      {
        placement: null,
        zoom: { x: 0.5, y: 0.5, scale: 1 },
        target: { x: 0.37, y: 0.64 },
      },
      {
        placement: resolveRadarCanvasPlacement('de_nuke', 'default', 'clean', undefined, nukeCal),
        zoom: { x: 0.5, y: 0.5, scale: 1 },
        target: { x: 0.55, y: 0.48 },
      },
      {
        placement: resolveRadarCanvasPlacement('de_nuke', 'lower', 'broadcast', undefined, nukeCal),
        zoom: { x: 0.35, y: 0.62, scale: 1.8 },
        target: { x: 0.58, y: 0.52 },
      },
    ];

    for (const c of cases) {
      const logical = radarCanvasPoint(
        c.target,
        c.placement?.viewport ?? null,
        c.placement?.rect ?? null,
      );
      const zoomedX =
        (logical.x - c.zoom.x * RADAR_CANVAS_GEOMETRY.logicalSize) * c.zoom.scale +
        RADAR_CANVAS_GEOMETRY.logicalSize * 0.5;
      const zoomedY =
        (logical.y - c.zoom.y * RADAR_CANVAS_GEOMETRY.logicalSize) * c.zoom.scale +
        RADAR_CANVAS_GEOMETRY.logicalSize * 0.5;
      const clientPt = {
        x: canvasRect.left + (zoomedX / RADAR_CANVAS_GEOMETRY.logicalSize) * canvasRect.width,
        y: canvasRect.top + (zoomedY / RADAR_CANVAS_GEOMETRY.logicalSize) * canvasRect.height,
      };

      const recovered = clientPointToNormalized(clientPt, canvasRect, c.placement, c.zoom);
      expect(recovered).not.toBeNull();
      expect(recovered!.x).toBeCloseTo(c.target.x, 9);
      expect(recovered!.y).toBeCloseTo(c.target.y, 9);
    }

    expect(
      clientPointToNormalized({ x: 200, y: 200 }, { left: 0, top: 0, width: 0, height: 600 }),
    ).toBeNull();
    expect(
      clientPointToNormalized({ x: 200, y: 200 }, canvasRect, null, { x: 0.5, y: 0.5, scale: 0 }),
    ).toBeNull();
  });
});
