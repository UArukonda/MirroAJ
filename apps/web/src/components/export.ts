import type { BoardObject } from "../sync";
import { endpoints } from "./connector";
export function svgBoard(objects: BoardObject[]) {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const shapes = objects.map((o) => {
    const [a, b] = endpoints(o);
    x = Math.min(x, a.x, b.x);
    y = Math.min(y, a.y, b.y);
    right = Math.max(right, a.x, b.x);
    bottom = Math.max(bottom, a.y, b.y);
    const { w, h, type } = o;
    const shape =
      type === "connector"
        ? `<line x2="${b.x - a.x}" y2="${b.y - a.y}" stroke-width="3" marker-end="url(#tip)"/>`
        : type === "ellipse"
          ? `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" fill="#f3deff"/>`
          : type === "text"
            ? ""
            : `<rect width="${w}" height="${h}" rx="5" fill="${type === "sticky" ? "#ffed9e" : type === "frame" ? "none" : "#dceaff"}"/>`;
    const lines = o.text
      .split("\n")
      .flatMap(
        (t) =>
          t.match(
            new RegExp(
              ".{1," +
                Math.max(1, Math.min(10000, Math.floor((w - 20) / 10))) +
                "}",
              "gu",
            ),
          ) || [""],
      );
    const text = lines
      .map(
        (s, i) =>
          `<text x="10" y="${26 + i * 20}" stroke="none" fill="#252740">${s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</text>`,
      )
      .join("");
    return `<g transform="translate(${a.x} ${a.y})">${shape}${text}</g>`;
  });
  const width = right - x + 80,
    height = bottom - y + 80;
  const scale = Math.min(1, 5000 / Math.max(width, height));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(width * scale)}" height="${Math.ceil(height * scale)}" viewBox="${x - 40} ${y - 40} ${width} ${height}" font-family="Arial" font-size="18" stroke="#526591"><defs><marker id="tip" orient="auto" refX="6" refY="3" markerWidth="6" markerHeight="6"><path d="M0 0L6 3L0 6Z" fill="#526591"/></marker></defs>${shapes.join("")}</svg>`;
}
export async function download(items: BoardObject[], format: string) {
  if (!items.length) throw Error("Add an object before exporting.");
  const url = URL.createObjectURL(
    new Blob([svgBoard(items)], { type: "image/svg+xml" }),
  );
  try {
    if (format === "pdf") {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, image.width, image.height);
      ctx.drawImage(image, 0, 0);
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF({
        orientation: image.width > image.height ? "landscape" : "portrait",
        unit: "pt",
        format: [image.width, image.height],
      });
      pdf.addImage(canvas, "PNG", 0, 0, image.width, image.height);
      pdf.save("mirro.pdf");
    } else {
      const link = document.createElement("a");
      link.href = url;
      link.download = "mirro.svg";
      link.click();
    }
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
