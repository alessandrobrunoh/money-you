/**
 * Pure geometry helpers shared by the hand-written SVG charts.
 *
 * Angles are in degrees, measured clockwise from 12 o'clock (0° = top, 90° = right),
 * which is how every ring, donut and gauge in the mockups is laid out.
 */

export type Point = readonly [x: number, y: number];

const RAD = Math.PI / 180;

/** Clamp `value` into `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Round to 2 decimals so generated path strings stay short. */
export function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Point on a circle for an angle measured clockwise from 12 o'clock. */
export function polar(cx: number, cy: number, radius: number, deg: number): Point {
  const a = (deg - 90) * RAD;
  return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)];
}

/** Angular size (degrees) of a chord-like length `px` on a circle of `radius`. */
export function pxToDeg(px: number, radius: number): number {
  return radius > 0 ? px / radius / RAD : 0;
}

function pt([x, y]: Point): string {
  return `${r2(x)} ${r2(y)}`;
}

/** Open circular arc (for stroking). Sweeps ≥ 360° are drawn as a closed circle. */
export function arcPath(cx: number, cy: number, radius: number, startDeg: number, endDeg: number): string {
  const sweep = endDeg - startDeg;
  if (sweep <= 0) return '';
  if (sweep >= 359.999) {
    const top = polar(cx, cy, radius, startDeg);
    const bottom = polar(cx, cy, radius, startDeg + 180);
    return `M${pt(top)}A${r2(radius)} ${r2(radius)} 0 1 1 ${pt(bottom)}A${r2(radius)} ${r2(radius)} 0 1 1 ${pt(top)}`;
  }
  const large = sweep > 180 ? 1 : 0;
  return `M${pt(polar(cx, cy, radius, startDeg))}A${r2(radius)} ${r2(radius)} 0 ${large} 1 ${pt(polar(cx, cy, radius, endDeg))}`;
}

/** Full annulus (ring) as a filled path; use with `fill-rule="evenodd"`. */
export function annulusPath(cx: number, cy: number, rOuter: number, rInner: number): string {
  return `${arcPath(cx, cy, rOuter, 0, 360)}Z${arcPath(cx, cy, rInner, 0, 360)}Z`;
}

/**
 * Filled ring segment whose side edges are parallel-offset by `gap` px, so the visual gap
 * between neighbouring segments has the same width at the inner and the outer radius
 * (this is how the mockups' donuts are cut). Returns '' when the segment is too thin.
 */
export function ringSegmentPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startDeg: number,
  endDeg: number,
  gap = 0,
): string {
  const half = gap / 2;
  const o0 = startDeg + pxToDeg(half, rOuter);
  const o1 = endDeg - pxToDeg(half, rOuter);
  const i0 = startDeg + pxToDeg(half, rInner);
  const i1 = endDeg - pxToDeg(half, rInner);
  if (o1 - o0 <= 0.01 || i1 - i0 <= 0.01) return '';
  const largeO = o1 - o0 > 180 ? 1 : 0;
  const largeI = i1 - i0 > 180 ? 1 : 0;
  return (
    `M${pt(polar(cx, cy, rOuter, o0))}` +
    `A${r2(rOuter)} ${r2(rOuter)} 0 ${largeO} 1 ${pt(polar(cx, cy, rOuter, o1))}` +
    `L${pt(polar(cx, cy, rInner, i1))}` +
    `A${r2(rInner)} ${r2(rInner)} 0 ${largeI} 0 ${pt(polar(cx, cy, rInner, i0))}Z`
  );
}

/**
 * Wavy circular arc: radius oscillates `amplitude` px around `radius`, with an integer number
 * of waves around the full circle so the pattern is stable whatever the value.
 */
export function wavyArcPath(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  amplitude: number,
  wavelength: number,
): string {
  const sweep = endDeg - startDeg;
  if (sweep <= 0) return '';
  const waves = Math.max(3, Math.round((2 * Math.PI * radius) / wavelength));
  const steps = Math.max(8, Math.ceil(sweep / 1.5));
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const deg = startDeg + (sweep * i) / steps;
    const r = radius + amplitude * Math.sin(waves * deg * RAD);
    d += (i === 0 ? 'M' : 'L') + pt(polar(cx, cy, r, deg));
  }
  return d;
}

/** Horizontal sine wave centred on `y`, from `x0` to `x1`. `phase` is in px. */
export function wavePath(x0: number, x1: number, y: number, amplitude: number, wavelength: number, phase = 0): string {
  if (x1 <= x0) return '';
  const step = 1.5;
  const k = (2 * Math.PI) / wavelength;
  let d = `M${r2(x0)} ${r2(y + amplitude * Math.sin(k * (x0 + phase)))}`;
  for (let x = x0 + step; x < x1; x += step) {
    d += `L${r2(x)} ${r2(y + amplitude * Math.sin(k * (x + phase)))}`;
  }
  d += `L${r2(x1)} ${r2(y + amplitude * Math.sin(k * (x1 + phase)))}`;
  return d;
}

/** Straight polyline through `points`. */
export function linePath(points: readonly Point[]): string {
  return points.map((p, i) => (i === 0 ? 'M' : 'L') + pt(p)).join('');
}

/**
 * Smooth path through `points` using monotone cubic interpolation (Fritsch–Carlson):
 * curves never overshoot the data, so a smoothed price line never shows a fake peak.
 */
export function smoothPath(points: readonly Point[]): string {
  const n = points.length;
  if (n < 3) return linePath(points);
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1][0] - points[i][0]);
    slope.push((points[i + 1][1] - points[i][1]) / (dx[i] || 1));
  }
  const tangent: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    tangent.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  }
  tangent.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / slope[i];
    const b = tangent[i + 1] / slope[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      tangent[i] = t * a * slope[i];
      tangent[i + 1] = t * b * slope[i];
    }
  }
  let d = `M${pt(points[0])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = dx[i] / 3;
    d += `C${r2(x0 + h)} ${r2(y0 + tangent[i] * h)} ${r2(x1 - h)} ${r2(y1 - tangent[i + 1] * h)} ${pt([x1, y1])}`;
  }
  return d;
}

/** Linear scale factory: maps `[d0, d1]` onto `[r0, r1]`. A flat domain maps to the middle. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

let uidCounter = 0;
/** Unique id for SVG defs (gradients, clip paths) — each chart instance gets its own. */
export function chartUid(prefix: string): string {
  uidCounter += 1;
  return `mu-${prefix}-${uidCounter}`;
}
