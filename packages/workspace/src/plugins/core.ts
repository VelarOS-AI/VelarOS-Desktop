import type { WorkspacePlugin } from "../types/plugin.js";
import { textAdapterFactory } from "../adapters/text-adapter.js";
import { jsonAdapterFactory } from "../adapters/json-adapter.js";
import { markdownAdapterFactory } from "../adapters/markdown-adapter.js";
import { codeAdapterFactory } from "../adapters/code-adapter.js";
import { jsTsAdapterFactory } from "../adapters/jsts-adapter.js";
import { textPatchStrategy } from "../patch/text-strategy.js";
import { jsonPatchStrategy } from "../patch/json-strategy.js";
import { jsTsPatchStrategy } from "../patch/jsts-strategy.js";
import { scopeValidator, postconditionValidator } from "../validation/builtin.js";

export function corePlugin(): WorkspacePlugin {
  return {
    name: "@velaros/workspace/core",
    version: "0.9.0",
    setup(ctx) {
      ctx.registerAdapterFactory(textAdapterFactory());
      ctx.registerAdapterFactory(jsonAdapterFactory());
      ctx.registerAdapterFactory(markdownAdapterFactory());
      ctx.registerAdapterFactory(codeAdapterFactory());
      ctx.registerAdapterFactory(jsTsAdapterFactory());
      ctx.registerPatchStrategy(jsonPatchStrategy());
      ctx.registerPatchStrategy(jsTsPatchStrategy());
      ctx.registerPatchStrategy(textPatchStrategy());
      ctx.registerValidator(scopeValidator());
      ctx.registerValidator(postconditionValidator());
    },
  };
}
