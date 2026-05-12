import type { FileAdapter, FileAdapterFactory, AdapterSearchHit } from "../types/adapter.js";
import type { FileSnapshot } from "../types/snapshot.js";
import type { ResolveTargetInput, ResolveTargetResult, ResolvedTarget } from "../types/target.js";
import { id } from "../utils/id.js";
import { offsetToLine, rangeFromOffsets, uniqueIndexOf, lineToOffset } from "../utils/text.js";

function makeTarget(snapshot: FileSnapshot, range: { startOffset: number; endOffset: number }, input: ResolveTargetInput, confidence: number, adapterId = "core.text"): ResolvedTarget {
  const exactSnippet = snapshot.content?.slice(range.startOffset, range.endOffset);
  return {
    targetId: id("target"),
    path: snapshot.path,
    baseRevision: snapshot.revision,
    sha256: snapshot.sha256,
    kind: input.target?.symbol ? "symbol" : "range",
    range: rangeFromOffsets(snapshot.content ?? "", range.startOffset, range.endOffset),
    symbol: input.target?.symbol
      ? {
          kind: input.target.symbol.kind ?? "unknown",
          name: input.target.symbol.name,
          container: input.target.symbol.container,
        }
      : undefined,
    anchors: {
      exactSnippet,
      before: input.target?.anchors?.before,
      after: input.target?.anchors?.after,
      mustContain: input.target?.anchors?.mustContain,
      startSnippet: exactSnippet?.slice(0, 80),
      endSnippet: exactSnippet?.slice(-80),
    },
    confidence,
    expectedMatches: input.expectedMatches ?? 1,
    adapterId,
  };
}

export function createTextAdapter(snapshot: FileSnapshot): FileAdapter {
  return {
    id: "core.text",
    kind: "text",
    priority: 0,
    capabilities: ["read", "search", "resolve", "prepare_edit", "validate"],
    search(input): AdapterSearchHit[] {
      const content = input.snapshot.content ?? "";
      if (!content) return [];
      const hits: AdapterSearchHit[] = [];
      const regex = input.regex
        ? new RegExp(input.query, input.caseSensitive === false ? "gi" : "g")
        : undefined;
      if (regex) {
        let match: RegExpExecArray | null;
        while ((match = regex.exec(content)) && hits.length < (input.maxResults ?? 20)) {
          const start = match.index;
          const end = start + match[0].length;
          hits.push({
            path: input.snapshot.path,
            score: 1,
            kind: "text",
            range: rangeFromOffsets(content, start, end),
            snippet: content.slice(Math.max(0, start - 120), Math.min(content.length, end + 120)),
            adapterId: "core.text",
          });
        }
        return hits;
      }
      let from = 0;
      const q = input.query;
      const haystack = input.caseSensitive === false ? content.toLowerCase() : content;
      const needle = input.caseSensitive === false ? q.toLowerCase() : q;
      while (hits.length < (input.maxResults ?? 20)) {
        const index = haystack.indexOf(needle, from);
        if (index === -1) break;
        hits.push({
          path: input.snapshot.path,
          score: 1,
          kind: "text",
          range: rangeFromOffsets(content, index, index + needle.length),
          snippet: content.slice(Math.max(0, index - 120), Math.min(content.length, index + needle.length + 120)),
          adapterId: "core.text",
        });
        from = index + Math.max(1, needle.length);
      }
      return hits;
    },
    resolveTarget(input: ResolveTargetInput & { snapshot: FileSnapshot }): ResolveTargetResult {
      const content = input.snapshot.content ?? "";
      if (input.baseRevision && input.baseRevision !== input.snapshot.revision) {
        return { status: "not_found", reason: `baseRevision mismatch: ${input.baseRevision} != ${input.snapshot.revision}` };
      }
      const exact = input.target?.exactSnippet;
      if (exact) {
        const found = uniqueIndexOf(content, exact);
        const expected = input.expectedMatches ?? 1;
        if (found.count === expected) {
          return { status: "resolved", target: makeTarget(input.snapshot, { startOffset: found.index, endOffset: found.index + exact.length }, input, 0.99) };
        }
        if (found.count > expected) {
          const candidates: ResolvedTarget[] = [];
          let from = 0;
          while (true) {
            const idx = content.indexOf(exact, from);
            if (idx === -1) break;
            candidates.push(makeTarget(input.snapshot, { startOffset: idx, endOffset: idx + exact.length }, input, 0.75));
            from = idx + exact.length;
          }
          return { status: "ambiguous", candidates, reason: `Expected ${expected} match(es), found ${found.count}` };
        }
        return { status: "not_found", reason: "Exact snippet not found" };
      }
      const anchors = input.target?.anchors;
      if (anchors?.before || anchors?.after || anchors?.mustContain?.length) {
        let start = 0;
        let end = content.length;
        if (anchors.before) {
          const idx = content.indexOf(anchors.before);
          if (idx === -1) return { status: "not_found", reason: "before anchor not found" };
          start = idx + anchors.before.length;
        }
        if (anchors.after) {
          const idx = content.indexOf(anchors.after, start);
          if (idx === -1) return { status: "not_found", reason: "after anchor not found" };
          end = idx;
        }
        const slice = content.slice(start, end);
        for (const must of anchors.mustContain ?? []) {
          if (!slice.includes(must)) return { status: "not_found", reason: `mustContain anchor not found inside range: ${must}` };
        }
        return { status: "resolved", target: makeTarget(input.snapshot, { startOffset: start, endOffset: end }, input, 0.85) };
      }
      const hint = input.target?.lineHint;
      if (hint) {
        const start = lineToOffset(content, hint.startLine);
        const end = lineToOffset(content, hint.endLine + 1);
        return { status: "resolved", target: makeTarget(input.snapshot, { startOffset: start, endOffset: end }, input, 0.55) };
      }
      return { status: "not_found", reason: "No exactSnippet, anchors, or lineHint provided" };
    },
    validate(input) {
      const content = input.changedContent ?? input.snapshot.content ?? "";
      return { ok: typeof content === "string", diagnostics: [], checks: [{ id: "core.text", ok: true }] };
    },
  };
}

export function textAdapterFactory(): FileAdapterFactory {
  return {
    id: "core.text.factory",
    canHandle(snapshot) {
      return snapshot.exists && !snapshot.isDirectory && !snapshot.isBinary;
    },
    create({ snapshot }) {
      return createTextAdapter(snapshot);
    },
  };
}
