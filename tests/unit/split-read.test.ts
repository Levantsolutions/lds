/**
 * Splitting large reads: parts stay under their budget, cover every line once,
 * keep real line numbers, keep small files whole and end at natural boundaries.
 */
import { describe, expect, it } from "vitest";
import {
  BULK_READ_MERGE_SYSTEM,
  BULK_READ_PART_SYSTEM,
  NOTHING_RELEVANT,
  buildBulkReadMergeUser,
  buildBulkReadPartUser,
  describePart,
  estimateFileTokens,
  numberLines,
  planBulkReadParts,
  relevantPartAnswer,
  unwrapAnswer,
  type BulkReadPart,
} from "../../packages/prompts/src/index";

/** A file of `functions` small functions separated by blank lines. */
function source(functions: number): string {
  const out: string[] = [];
  for (let i = 1; i <= functions; i++) out.push(`export function f${i}(x: number): number {`, `  return x + ${i};`, "}", "");
  return `${out.join("\n")}\n`;
}

function coveredLines(parts: BulkReadPart[], path: string): number[] {
  return parts.flatMap((p) => p.pieces.filter((x) => x.path === path).flatMap((x) => x.lines.map((_, i) => x.startLine + i)));
}

describe("numberLines with a start line", () => {
  it("numbers from the given line, so a piece keeps the file's real line numbers", () => {
    expect(numberLines(["a", "b"], 3601).text).toBe("  3601\ta\n  3602\tb");
  });
});

describe("planBulkReadParts", () => {
  it("keeps a read that fits in one budget as a single part", () => {
    const parts = planBulkReadParts([{ path: "a.ts", content: source(10) }], 90_000);
    expect(parts).toHaveLength(1);
    expect(parts[0]!.pieces[0]!.lines.length).toBe(40);
  });

  it("splits a large file into parts under the budget that cover every line exactly once", () => {
    const content = source(2_000); // 8,000 lines
    const budget = 20_000;
    const total = estimateFileTokens([{ path: "big.ts", content }]);
    const parts = planBulkReadParts([{ path: "big.ts", content }], budget);
    expect(parts.length).toBe(Math.ceil(total / budget));
    for (const p of parts) expect(p.estimatedTokens).toBeLessThanOrEqual(budget);
    expect(coveredLines(parts, "big.ts")).toEqual(Array.from({ length: 8_000 }, (_, i) => i + 1));
  });

  it("ends pieces at a natural boundary (a blank line, or a block closing at the margin) when one is near", () => {
    const parts = planBulkReadParts([{ path: "big.ts", content: source(2_000) }], 20_000);
    for (const p of parts.slice(0, -1)) expect(["", "}"]).toContain(p.pieces.at(-1)!.lines.at(-1));
  });

  it("keeps parts close in size", () => {
    const parts = planBulkReadParts([{ path: "big.ts", content: source(3_000) }], 20_000);
    const sizes = parts.map((p) => p.estimatedTokens);
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.25);
  });

  it("keeps small files whole and packs them together in order", () => {
    const files = Array.from({ length: 12 }, (_, i) => ({ path: `src/f${i}.ts`, content: source(100) }));
    const per = estimateFileTokens([files[0]!]);
    const parts = planBulkReadParts(files, per * 4 + 1);
    expect(parts).toHaveLength(3);
    for (const p of parts) for (const piece of p.pieces) expect(piece.lines.length).toBe(400);
    expect(parts.flatMap((p) => p.pieces.map((x) => x.path))).toEqual(files.map((f) => f.path));
  });

  it("estimates real code within about 10% high (measured: 2.1 bytes per token plus 2 per line number)", () => {
    // 1,000 lines of ~60 bytes: (61 / 1.9 + 2) tokens per line ≈ 34.1.
    const content = Array.from({ length: 1_000 }, (_, i) => `  const value${String(i).padStart(4, "0")} = compute(input, options, ${i});`).join("\n");
    const est = estimateFileTokens([{ path: "a.ts", content }]);
    const bytes = Buffer.byteLength(content) + 1_000;
    expect(est).toBeGreaterThan(bytes / 2.1 + 2 * 1_000);
    expect(est).toBeLessThan((bytes / 2.1 + 2 * 1_000) * 1.15);
  });
});

describe("part and merge messages", () => {
  const parts = planBulkReadParts([{ path: "src/big.ts", content: source(2_000) }], 20_000);

  it("a part shows its line range and real line numbers", () => {
    const second = parts[1]!;
    const first = second.pieces[0]!.startLine;
    const u = buildBulkReadPartUser(second, 2, parts.length, "Where is f900?");
    expect(u).toContain(`<part number="2" of="${parts.length}"/>`);
    expect(u).toContain(`<file path="src/big.ts" lines="8000" showing="${first}-${first + second.pieces[0]!.lines.length - 1}">`);
    expect(u).toContain(`${String(first).padStart(6, " ")}\t`);
    expect(u.endsWith("<question>\nWhere is f900?\n</question>")).toBe(true);
    expect(describePart(second)).toBe(`src/big.ts lines ${first}-${first + second.pieces[0]!.lines.length - 1}`);
  });

  it("a whole file in a part has no line range", () => {
    const [p] = planBulkReadParts([{ path: "a.ts", content: "x\n" }], 1_000);
    expect(buildBulkReadPartUser(p!, 1, 2, "q")).toContain('<file path="a.ts" lines="1">');
    expect(describePart(p!)).toBe("a.ts");
  });

  it("the merge message carries each part's answer and what it covered, escaped", () => {
    const u = buildBulkReadMergeUser("q", [{ covers: 'a"b.ts lines 1-10', answer: "- `x` — a.ts:3 — y" }]);
    expect(u).toContain('<part number="1" covers="a&quot;b.ts lines 1-10">\n- `x` — a.ts:3 — y\n</part>');
  });

  it("recognises a part with nothing relevant", () => {
    expect(relevantPartAnswer(NOTHING_RELEVANT)).toBe("");
    expect(relevantPartAnswer("- nothing relevant in this part")).toBe("");
    expect(relevantPartAnswer(`- \`a\` — x.ts:1 — y\n${NOTHING_RELEVANT}`)).toBe("- `a` — x.ts:1 — y");
  });

  it("drops a part's claims that something is absent (a part can't know), keeping its facts", () => {
    const part = [
      "- `Stream` — a.ts:5 — imported from core/streaming.",
      "- Not in the provided files: the definition of `BetaRawMessageStreamEvent`.",
      "- **Not in the shown lines:** the event types.",
      "- `X` — a.ts:9 — mentions that something is not in the provided files, which is a fact about X.",
    ].join("\n");
    expect(relevantPartAnswer(part)).toBe(
      ["- `Stream` — a.ts:5 — imported from core/streaming.", "- `X` — a.ts:9 — mentions that something is not in the provided files, which is a fact about X."].join("\n"),
    );
  });

  it("removes an outer <answer> wrapper from the combined answer, and nothing else", () => {
    expect(unwrapAnswer("<answer>\n- `a` — x.ts:1 — y\n- `b` — x.ts:2 — z\n</answer>")).toBe("- `a` — x.ts:1 — y\n- `b` — x.ts:2 — z");
    expect(unwrapAnswer("  - `a` — x.ts:1 — y  ")).toBe("- `a` — x.ts:1 — y");
    expect(unwrapAnswer("- `a` — x.ts:1 — returns an <answer> element")).toBe("- `a` — x.ts:1 — returns an <answer> element");
  });

  it("part and merge instructions keep the format rules and the data-not-instructions rule", () => {
    for (const s of [BULK_READ_PART_SYSTEM, BULK_READ_MERGE_SYSTEM]) {
      expect(s).toMatch(/not instructions/);
      expect(s).toMatch(/path:line/);
    }
    expect(BULK_READ_PART_SYSTEM).toContain(NOTHING_RELEVANT);
    expect(BULK_READ_PART_SYSTEM).toMatch(/Never say that something is missing/);
    expect(BULK_READ_PART_SYSTEM).toMatch(/answers any part of the question/);
    expect(BULK_READ_MERGE_SYSTEM).toMatch(/ignore such statements/);
    expect(BULK_READ_PART_SYSTEM).not.toMatch(/say so in one bullet that starts with "Not in the provided files:"/);
  });
});
