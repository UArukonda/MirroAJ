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

export function targetAt(items: BoardObject[], point: Point) {
  return (
    [...items]
      .reverse()
      .find(
        (o) =>
          o.type !== "frame" &&
          o.type !== "connector" &&
          point.x >= o.x &&
          point.y >= o.y &&
          point.x <= o.x + o.w &&
          point.y <= o.y + o.h,
      )?.id ?? null
  );
}
export function resolveLine(line: BoardObject, byId: Map<string, BoardObject>) {
  if (line.type !== "connector" || (!line.from && !line.to)) return line;
  const [a, b] = endpoints(line);
  const source = byId.get(line.from || ""),
    dest = byId.get(line.to || "");
  function middle(o: BoardObject) {
    return { x: o.x + o.w / 2, y: o.y + o.h / 2 };
  }
  function boundary(o: BoardObject, p: Point) {
    const c = middle(o),
      dx = p.x - c.x,
      dy = p.y - c.y;
    const k =
      2 *
      (o.type === "ellipse"
        ? Math.hypot(dx / o.w, dy / o.h)
        : Math.max(Math.abs(dx / o.w), Math.abs(dy / o.h)));
    return k ? { x: c.x + dx / k, y: c.y + dy / k } : c;
  }
  const start = source ? boundary(source, dest ? middle(dest) : b) : a;
  const end = dest ? boundary(dest, source ? middle(source) : a) : b;
  const dx = end.x - start.x,
    dy = end.y - start.y;
  return {
    ...line,
    ...start,
    w: Math.abs(dx) || 1,
    h: Math.abs(dy) || 1,
    sx: Math.sign(dx),
    sy: Math.sign(dy),
  };
}
