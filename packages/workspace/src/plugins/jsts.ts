import { jsTsAdapterFactory } from "../adapters/jsts-adapter.js";
import { jsTsPatchStrategy } from "../patch/jsts-strategy.js";
import type { WorkspacePlugin } from "../types/plugin.js";

export interface JsTsPluginOptions {
  registerAdapter?: boolean;
  registerPatchStrategy?: boolean;
}

export function jsTsPlugin(options: JsTsPluginOptions = {}): WorkspacePlugin {
  const registerAdapter = options.registerAdapter !== false;
  const registerPatchStrategy = options.registerPatchStrategy !== false;
  return {
    name: "@velaros/workspace/jsts",
    version: "0.9.0",
    setup(ctx) {
      if (registerAdapter) ctx.registerAdapterFactory(jsTsAdapterFactory());
      if (registerPatchStrategy) ctx.registerPatchStrategy(jsTsPatchStrategy());
    },
  };
}

export { findJsTsSymbols,jsTsAdapterFactory } from "../adapters/jsts-adapter.js";
export { jsTsPatchStrategy } from "../patch/jsts-strategy.js";
