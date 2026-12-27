import type { ReplayRound } from './contract.js';
/** Missing observations stay unknown. Weights are effective enemy HP at the chosen endpoint. */
export function damageHeatmapPoints(
  round: Pick<ReplayRound, 'damages'>,
  endpoint: 'attacker' | 'victim',
) {
  if (!round.damages || round.damages.some((d) => d.enemy === undefined)) return null;
  return round.damages.flatMap((d) => {
    if (d.enemy !== true || !Number.isFinite(d.healthDamage) || d.healthDamage <= 0) return [];
    const point = endpoint === 'attacker' ? d.attackerPosition : d.victimPosition;
    const steamId64 = endpoint === 'attacker' ? d.attackerSteamId64 : d.victimSteamId64;
    if (!point || !steamId64 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return [];
    return [
      {
        tick: d.tick,
        steamId64,
        x: point.x,
        y: point.y,
        z: point.z ?? null,
        healthDamage: d.healthDamage,
      },
    ];
  });
}

/** Adapted from simpleheat (BSD-2-Clause). See THIRD-PARTY-NOTICES.md. */
export class HeatmapRenderer {
  private ctx: CanvasRenderingContext2D;
  private stamp: HTMLCanvasElement;
  private gradient = new Uint8ClampedArray(256 * 4);
  private radius = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    this.stamp = this.ctx.canvas.ownerDocument.createElement('canvas');
  }

  setRadius(r: number, blur = 15) {
    const ctx = this.stamp.getContext('2d') as CanvasRenderingContext2D;
    this.radius = r + blur;
    this.stamp.width = this.radius * 2;
    this.stamp.height = this.radius * 2;
    ctx.clearRect(0, 0, this.stamp.width, this.stamp.height);
    // Draw the circle off-canvas; only its shadow falls within bounds.
    ctx.shadowOffsetX = ctx.shadowOffsetY = this.radius * 2;
    ctx.shadowBlur = blur;
    ctx.shadowColor = 'black';
    ctx.beginPath();
    ctx.arc(-this.radius, -this.radius, r, 0, Math.PI * 2, true);
    ctx.closePath();
    ctx.fill();
  }

  setGradient(stops: Record<number, string>) {
    const canvas = this.ctx.canvas.ownerDocument.createElement('canvas');
    canvas.width = 1;
    canvas.height = 256;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    for (const [stop, color] of Object.entries(stops)) {
      grad.addColorStop(Number(stop), color);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1, 256);
    this.gradient = ctx.getImageData(0, 0, 1, 256).data;
  }

  draw(
    points: readonly (readonly [number, number, number?])[],
    stampAlpha: number,
    finalAlpha: number,
  ) {
    const { ctx } = this;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);

    for (const [x, y, weight = 1] of points) {
      if (!Number.isFinite(weight) || weight <= 0) continue;
      ctx.globalAlpha = Math.min(1, stampAlpha * weight);
      ctx.drawImage(this.stamp, x - this.radius, y - this.radius);
    }

    if (width > 0 && height > 0) {
      const image = ctx.getImageData(0, 0, width, height);
      this.colorize(image.data, finalAlpha);
      ctx.putImageData(image, 0, 0);
    }
  }

  private colorize(pixels: Uint8ClampedArray, alpha: number) {
    const { gradient } = this;
    for (let i = 0; i < pixels.length; i += 4) {
      const j = pixels[i + 3]! * 4;
      if (j) {
        pixels[i] = gradient[j]!;
        pixels[i + 1] = gradient[j + 1]!;
        pixels[i + 2] = gradient[j + 2]!;
        pixels[i + 3] = pixels[i + 3]! * alpha;
      }
    }
  }
}
