import type { BoardObject } from "../sync";
type Point = { x: number; y: number };

export function endpoints(o: BoardObject): [Point, Point] {
  return [
    { x: o.x, y: o.y },
    { x: o.x + o.w * (o.sx ?? 1), y: o.y + o.h * (o.sy ?? 1) },
  ];
}

export function moveEndpoint(
  o: BoardObject,
  index: number,
  point: Point,
  zoom: number,
) {
  const pair = endpoints(o);
  const fixed = pair[1 - index];
  const tolerance = 6 / zoom;
  const dx = Math.abs(point.x - fixed.x);
  const dy = Math.abs(point.y - fixed.y);
  pair[index] = {
    x: dx < tolerance && dx < dy ? fixed.x : point.x,
    y: dy < tolerance && dy < dx ? fixed.y : point.y,
  };
  const [start, end] = pair;
  const width = end.x - start.x,
    height = end.y - start.y;
  if (!width && !height) return o;
  // Keep positive dimensions for the API. A zero direction makes an axis flat.
  return {
    ...start,
    w: Math.abs(width) || 1,
    h: Math.abs(height) || 1,
    sx: Math.sign(width),
    sy: Math.sign(height),
  };
}
