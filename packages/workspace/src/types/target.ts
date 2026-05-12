import type { Range, TrustLabel } from "./common.js";

export interface ResolveTargetInput {
  path: string;
  baseRevision?: string;
  target?: {
    symbol?: {
      kind?: string;
      name: string;
      container?: string;
    };
    exactSnippet?: string;
    anchors?: {
      before?: string;
      after?: string;
      mustContain?: string[];
    };
    lineHint?: {
      startLine: number;
      endLine: number;
    };
  };
  expectedMatches?: number;
  trust?: TrustLabel;
}

export interface ResolvedTarget {
  targetId: string;
  path: string;
  baseRevision: string;
  sha256: string;
  kind: "file" | "range" | "symbol" | "cell" | "paragraph" | "slide-object" | "pdf-region";
  range?: Range;
  symbol?: {
    kind: string;
    name: string;
    container?: string;
    signatureHash?: string;
  };
  anchors: {
    exactSnippet?: string;
    before?: string;
    after?: string;
    mustContain?: string[];
    startSnippet?: string;
    endSnippet?: string;
  };
  confidence: number;
  expectedMatches: number;
  adapterId: string;
  metadata?: Record<string, unknown>;
}

export type ResolveTargetResult =
  | { status: "resolved"; target: ResolvedTarget }
  | { status: "ambiguous"; candidates: ResolvedTarget[]; reason: string }
  | { status: "not_found"; reason: string; suggestions?: string[] };
