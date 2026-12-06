// Draws the "where your files go" diagram as static SVG: node scripts/draw-flow.mjs site/_partials/flow-diagram.html
import { writeFileSync } from "node:fs";
const MAIN = [
  { t: "Your AI app", s: "asks about a file" },
  { t: "Less Usage", s: "on your computer" },
  { t: "Less Usage relay", s: "in memory, 25 s at most" },
  { t: "AI model you picked", s: ["Anthropic, OpenAI", "or Google"] },
];
const REQ = [["1  asks about", "some files"], ["2  sends files", "encrypted"], ["3  forwards", "storage off"]];
const ANS = [["6  short answer"], ["5  answer", "and its cost"], ["4  answer"]];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mint = "#6ee7b7", soft = "#c9d6f5", red = "#fca5a5", white = "#f8f9fa";
let P = "";
function box(x, y, w, h, title, lines, o = {}) {
  const fill = o.fill || "rgba(255,255,255,.07)";
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${o.stroke || soft}" stroke-width="${o.sw || 1.2}"${o.dash ? ' stroke-dasharray="5 4"' : ""}/>`;
  s += `<text x="${x + 14}" y="${y + 26}" fill="${o.ink || white}" font-size="15" font-weight="700">${esc(title)}</text>`;
  lines.forEach((l, i) => (s += `<text x="${x + 14}" y="${y + 46 + i * 17}" fill="${o.sub || soft}" font-size="13">${esc(l)}</text>`));
  return s;
}
const label = (x, y, lines, anchor, color) => lines.map((l, i) => `<text x="${x}" y="${y + i * 16}" text-anchor="${anchor}" fill="${color}" font-size="13" font-weight="${i ? 400 : 600}">${esc(l)}</text>`).join("");
const r = (n) => Math.round(n * 10) / 10;
const line = (x1, y1, x2, y2, c, w, m, dash) => `<line x1="${r(x1)}" y1="${r(y1)}" x2="${r(x2)}" y2="${r(y2)}" stroke="${c}" stroke-width="${w}"${dash ? ' stroke-dasharray="6 5"' : ""} marker-end="url(#${P}${m})"/>`;
const defs = () => `<defs>${[["am", mint], ["as", soft], ["aw", white], ["ar", red]].map(([id, c]) => `<marker id="${P}${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${c}"/></marker>`).join("")}</defs>`;
const cross = (mx, my, d) => `<g stroke="${red}" stroke-width="3" stroke-linecap="round"><line x1="${r(mx - d)}" y1="${r(my - d)}" x2="${r(mx + d)}" y2="${r(my + d)}"/><line x1="${r(mx + d)}" y1="${r(my - d)}" x2="${r(mx - d)}" y2="${r(my + d)}"/></g>`;

function wide(W) {
  P = "fw-";
  const bw = Math.min(200, (W - 3 * 70) / 4), bh = 78, y = 78, step = (W - bw) / 3;
  const xs = MAIN.map((_, i) => r(i * step));
  let s = defs();
  s += `<rect x="-10" y="18" width="${r(xs[1] + bw + 20)}" height="384" rx="16" fill="none" stroke="${soft}" stroke-opacity=".55" stroke-dasharray="4 5"/>`;
  s += `<text x="4" y="42" fill="${soft}" font-size="13" font-weight="600">Your computer</text>`;
  s += `<text x="${xs[2]}" y="42" fill="${soft}" font-size="13" font-weight="600">Internet, encrypted (HTTPS)</text>`;
  MAIN.forEach((n, i) => (s += box(xs[i], y, bw, bh, n.t, [].concat(n.s), i === 2 ? { stroke: mint, sw: 2 } : {})));
  for (let i = 0; i < 3; i++) {
    const a = xs[i] + bw, b = xs[i + 1], ry = y + 26, ay = y + 54;
    s += line(a + 4, ry, b - 4, ry, mint, 4, "am") + line(b - 4, ay, a + 4, ay, soft, 1.6, "as");
    s += label(r(a + 8), ry - 34, REQ[i], "start", white) + label(r(b - 8), ay + 22, ANS[i], "end", soft);
  }
  const fy = 268, bx = xs[1], rx = xs[2], nx = xs[3];
  s += box(bx, fy, bw, 96, "Folders you chose", ["password and key", "files are skipped"]);
  s += line(bx + bw / 2, fy - 4, bx + bw / 2, y + bh + 6, mint, 4, "am");
  s += label(r(bx + bw / 2 + 10), fy - 54, ["reads only", "when asked"], "start", white);
  s += box(rx, fy, bw, 96, "Kept", ["time, model,", "tokens, cost"], { fill: "rgba(255,255,255,.12)" });
  s += line(rx + bw / 2, y + bh + 4, rx + bw / 2, fy - 6, white, 1.6, "aw");
  s += label(r(rx + bw / 2 + 10), fy - 54, ["numbers only"], "start", white);
  s += box(nx, fy, bw, 96, "Never written", ["file text, questions,", "answers"], { stroke: red, dash: true, ink: red });
  const x1 = rx + bw - 10, y1 = y + bh + 4, x2 = nx + 30, y2 = fy - 6;
  s += line(x1, y1, x2, y2, red, 2, "ar", true) + cross((x1 + x2) / 2, (y1 + y2) / 2, 9);
  return { s, vb: `-14 0 ${W + 28} 410` };
}

function tall(W) {
  P = "ft-";
  const bw = r(Math.max(170, Math.min(230, W * 0.54))), bh = 70, gap = 96, side = W - bw - 34, sx = r(bw + 34);
  const ys = MAIN.map((_, i) => 34 + i * (bh + gap));
  const rqx = 22, anx = bw - 22;
  let s = defs();
  s += `<rect x="-8" y="2" width="${W + 16}" height="${ys[1] + bh + 8}" rx="14" fill="none" stroke="${soft}" stroke-opacity=".55" stroke-dasharray="4 5"/>`;
  s += `<text x="4" y="22" fill="${soft}" font-size="13" font-weight="600">Your computer</text>`;
  MAIN.forEach((n, i) => (s += box(0, ys[i], bw, bh + (Array.isArray(n.s) ? 14 : 0), n.t, [].concat(n.s), i === 2 ? { stroke: mint, sw: 2 } : {})));
  for (let i = 0; i < 3; i++) {
    const a = ys[i] + bh, b = ys[i + 1];
    s += line(rqx, a + 4, rqx, b - 4, mint, 4, "am") + line(anx, b - 4, anx, a + 4, soft, 1.6, "as");
    s += label(rqx + 12, a + 30, REQ[i], "start", white) + label(r(anx - 12), a + 78, ANS[i], "end", soft);
  }
  const sw = r(Math.max(120, side));
  s += box(sx, ys[1] - 4, sw, 78, "Your folders", ["keys skipped"]);
  s += line(sx - 4, ys[1] + 34, bw + 6, ys[1] + 34, mint, 4, "am");
  s += box(sx, ys[2] - 4, sw, 78, "Kept", ["numbers only"], { fill: "rgba(255,255,255,.12)" });
  s += line(bw + 6, ys[2] + 34, sx - 6, ys[2] + 34, white, 1.6, "aw");
  s += box(sx, ys[3] - 4, sw, 78, "Never written", ["file text"], { stroke: red, dash: true, ink: red });
  const x1 = bw - 4, y1 = ys[2] + bh - 4, x2 = sx + sw / 2, y2 = ys[3] - 10;
  s += line(x1, y1, x2, y2, red, 2, "ar", true) + cross((x1 + x2) / 2, (y1 + y2) / 2, 8);
  return { s, vb: `-10 0 ${W + 20} ${ys[3] + bh + 26}` };
}

const ARIA = "How a file travels: your AI app asks Less Usage on your computer about a file; Less Usage reads it only from the folders you chose, skipping password and key files, and sends it encrypted to the Less Usage relay, which holds it in memory for 25 seconds at most and passes it to the AI model you picked. The short answer comes back the same way. The relay keeps only the time, model, token counts and cost. File text, questions and answers are never written anywhere.";
const w = wide(1100), t = tall(360);
const svg = (cls, d) => `<svg class="${cls}" viewBox="${d.vb}" role="img" aria-label="${ARIA}" xmlns="http://www.w3.org/2000/svg">${d.s}</svg>`;
const out = `<figure class="flow">
  ${svg("flow-wide", w)}
  ${svg("flow-tall", t)}
  <figcaption class="flow-key"><span><i class="k-move"></i>your file, moving</span><span><i class="k-back"></i>short answer coming back</span><span><i class="k-never"></i>never written anywhere</span></figcaption>
</figure>
`;
writeFileSync(process.argv[2], out);
