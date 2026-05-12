import type { WorkspacePlugin } from "../../types/plugin.js";
import { typescriptAdapterFactory } from "./adapter.js";
import { typescriptPatchStrategy } from "./strategy.js";
import { typescriptSyntaxValidator } from "./validators.js";

export { parseTs, findTsSymbols } from "./ast.js";
export { typescriptAdapterFactory } from "./adapter.js";
export { typescriptPatchStrategy } from "./strategy.js";
export { typescriptSyntaxValidator } from "./validators.js";

export interface TypeScriptPluginOptions {
  syntaxValidator?: boolean;
}

export function typescriptPlugin(options: TypeScriptPluginOptions = {}): WorkspacePlugin {
  return {
    name: "@velaros/workspace-typescript",
    version: "0.5.0",
    setup(ctx) {
      ctx.registerAdapterFactory(typescriptAdapterFactory());
      ctx.registerPatchStrategy(typescriptPatchStrategy());
      if (options.syntaxValidator !== false) ctx.registerValidator(typescriptSyntaxValidator());
    },
  };
}
