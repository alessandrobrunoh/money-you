/**
 * M3 Expressive shape outlines, extracted verbatim from the mockups' `clip-path` values
 * (`data-pencil-name="Shape <name>"`). Each path is kept in the coordinate space of the largest
 * instance found in the mockups; `box` is that instance's size, used as the SVG viewBox so the
 * shape scales to any size without distortion.
 */
export interface ShapePath {
  box: number;
  d: string;
}

export const SHAPE_PATHS = {
  /** 7-sided rounded polygon ("Shape cookie" – 2.1 aderenza badge, 1.7 PIN avatar, account avatars). */
  cookie: {
    box: 150,
    d: 'M66.227 3.193C71.894 1.131 78.106 1.131 83.773 3.193L114.436 14.353C120.103 16.416 124.862 20.409 127.877 25.632L144.192 53.891C147.208 59.114 148.287 65.232 147.239 71.171L141.573 103.305C140.526 109.245 137.42 114.625 132.8 118.501L107.804 139.476C103.184 143.352 97.346 145.477 91.315 145.477L58.685 145.477C52.654 145.477 46.816 143.352 42.196 139.476L17.2 118.501C12.58 114.625 9.474 109.245 8.427 103.305L2.761 71.171C1.713 65.232 2.792 59.114 5.808 53.891L22.123 25.632C25.138 20.409 29.897 16.416 35.564 14.353L66.227 3.193Z',
  },
  /** 8-sided soft octagon ("Shape flower" – 8.6 "6" badge, goal icons, 1.6 profile). */
  flower: {
    box: 120,
    d: 'M51.581 3.487C56.972 1.254 63.028 1.254 68.419 3.487L94.007 14.086C99.398 16.319 103.681 20.602 105.914 25.993L116.513 51.581C118.746 56.972 118.746 63.028 116.513 68.419L105.914 94.007C103.681 99.398 99.398 103.681 94.007 105.914L68.419 116.513C63.028 118.746 56.972 118.746 51.581 116.513L25.993 105.914C20.602 103.681 16.319 99.398 14.086 94.007L3.487 68.419C1.254 63.028 1.254 56.972 3.487 51.581L14.086 25.993C16.319 20.602 20.602 16.319 25.993 14.086L51.581 3.487Z',
  },
  /** Rounded hexagon ("Shape gem" – 2.1 "Rischio" quick action, list icons). */
  gem: {
    box: 56,
    d: 'M22 3.464C25.713 1.321 30.287 1.321 34 3.464L46.249 10.536C49.962 12.679 52.249 16.641 52.249 20.928L52.249 35.072C52.249 39.359 49.962 43.321 46.249 45.464L34 52.536C30.287 54.679 25.713 54.679 22 52.536L9.751 45.464C6.038 43.321 3.751 39.359 3.751 35.072L3.751 20.928C3.751 16.641 6.038 12.679 9.751 10.536L22 3.464Z',
  },
  /** 12-sided "sunny" burst ("Shape burst" – agent card icon, 7.x headers). */
  burst: {
    box: 56,
    d: 'M26.965 0.277C27.643 0.096 28.357 0.096 29.035 0.277L40.965 3.474C41.643 3.656 42.261 4.013 42.758 4.509L51.491 13.242C51.987 13.739 52.344 14.357 52.526 15.035L55.723 26.965C55.904 27.643 55.904 28.357 55.723 29.035L52.526 40.965C52.344 41.643 51.987 42.261 51.491 42.758L42.758 51.491C42.261 51.987 41.643 52.344 40.965 52.526L29.035 55.723C28.357 55.904 27.643 55.904 26.965 55.723L15.035 52.526C14.357 52.344 13.739 51.987 13.242 51.491L4.509 42.758C4.013 42.261 3.656 41.643 3.474 40.965L0.277 29.035C0.096 28.357 0.096 27.643 0.277 26.965L3.474 15.035C3.656 14.357 4.013 13.739 4.509 13.242L13.242 4.509C13.739 4.013 14.357 3.656 15.035 3.474L26.965 0.277Z',
  },
  /** Rounded pentagon ("Shape clover" – 8.1 "Cointestato", 7.12 memory header). */
  clover: {
    box: 52,
    d: 'M17.017 6.526C22.374 2.635 29.626 2.635 34.983 6.526L41.745 11.439C47.101 15.331 49.342 22.229 47.296 28.525L44.714 36.475C42.668 42.771 36.8 47.034 30.179 47.034L21.821 47.034C15.2 47.034 9.332 42.771 7.286 36.475L4.704 28.525C2.658 22.229 4.899 15.331 10.255 11.439L17.017 6.526Z',
  },
  /** 4-lobed soft square ("Shape cookie4" – 2.1 "Tasse" quick action). */
  cookie4: {
    box: 56,
    d: 'M15.272 12.728C18.648 9.352 23.226 7.456 28 7.456C32.774 7.456 37.352 9.352 40.728 12.728L43.272 15.272C46.648 18.648 48.544 23.226 48.544 28C48.544 32.774 46.648 37.352 43.272 40.728L40.728 43.272C33.698 50.302 22.302 50.302 15.272 43.272L12.728 40.728C5.698 33.698 5.698 22.302 12.728 15.272L15.272 12.728Z',
  },
} satisfies Record<string, ShapePath>;

export type PathShape = keyof typeof SHAPE_PATHS;

/** Shapes drawn with CSS border-radius (radii from the mockups, proportional to size). */
export type RadiusShape = 'circle' | 'square' | 'leaf' | 'pill' | 'arch';

/**
 * Every shape name accepted by `mu-shape` / `mu-avatar` / `mu-list-icon`.
 * Names match the mockups' `Shape <name>` layers (`sq` → `square`). Aliases:
 * `heptagon`=cookie, `octagon`=flower, `hexagon`=gem, `sunny`=burst, `pentagon`=clover.
 */
export type ShapeName = PathShape | RadiusShape | 'heptagon' | 'octagon' | 'hexagon' | 'sunny' | 'pentagon';

const ALIASES: Partial<Record<ShapeName, PathShape>> = {
  heptagon: 'cookie',
  octagon: 'flower',
  hexagon: 'gem',
  sunny: 'burst',
  pentagon: 'clover',
};

export function resolveShape(name: ShapeName): PathShape | RadiusShape {
  return ALIASES[name] ?? (name as PathShape | RadiusShape);
}

export function isPathShape(name: PathShape | RadiusShape): name is PathShape {
  return name in SHAPE_PATHS;
}

/** CSS border-radius for the radius-based shapes at a given size. */
export function shapeRadius(name: RadiusShape, size: number): string {
  const r = (f: number) => `${+(size * f).toFixed(2)}px`;
  switch (name) {
    case 'circle':
      return '50%';
    case 'square':
      return r(0.3); // 40 → 12px, 56 → 17px (mockup "Shape sq")
    case 'leaf':
      return `${r(0.5)} ${r(0.125)}`; // 40 → 20px 5px 20px 5px
    case 'pill':
      return `${r(0.5)} ${r(0.2)}`; // 40 → 20px 8px 20px 8px
    case 'arch':
      return `${r(0.5)} ${r(0.5)} ${r(0.14)} ${r(0.14)}`;
  }
}
