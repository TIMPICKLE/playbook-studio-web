// Normalized coordinates of the editor's eleven-player diagram. Positive
// route depth is measured upfield from the line of scrimmage.
export const SCRIMMAGE_Y = 67;
export const UNITS_PER_YARD_X = 100 / 53.333333;
export const UNITS_PER_YARD_Y = 2;
export const routeDepthYards = y => (SCRIMMAGE_Y - y) / UNITS_PER_YARD_Y;

// Keep geometry-only consumers (including the Worker) independent of the
// SVG renderer and its browser-side localization and display dependencies.
export const project = p => ({ x: 18 + p.x * 9.64, y: 20 + p.y * 7.6 });

// Both drawing and animation use the same Catmull–Rom cubic segments.
export function cubicSegments(points) {
  return points.slice(1).map((p2, i) => {
    const p1 = points[i], p0 = points[Math.max(0, i - 1)], p3 = points[Math.min(points.length - 1, i + 2)];
    return [p1, { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 }, { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 }, p2];
  });
}
// Every cubic segment uses the same 16 interpolation parameters.
const cubicWeights = Array.from({ length: 16 }, (_, index) => {
  const t = (index + 1) / 16, u = 1 - t;
  return [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
});
export function sampledRoute(route) {
  if (!route.smooth || route.points.length < 3) return route.points;
  const out = [route.points[0]];
  for (const [a, b, c, d] of cubicSegments(route.points)) for (const [w0, w1, w2, w3] of cubicWeights) {
    out.push({ x: w0 * a.x + w1 * b.x + w2 * c.x + w3 * d.x, y: w0 * a.y + w1 * b.y + w2 * c.y + w3 * d.y });
  }
  return out;
}
