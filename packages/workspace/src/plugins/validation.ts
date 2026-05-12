import type { WorkspacePlugin } from "../types/plugin.js";
import { commandValidator, eslintValidator, prettierValidator, tscValidator, type CommandValidatorOptions } from "../validation/command.js";

export interface ValidationPluginOptions {
  prettier?: boolean | string[];
  eslint?: boolean | string[];
  tsc?: boolean | string[];
  commands?: CommandValidatorOptions[];
}

export function validationPlugin(options: ValidationPluginOptions = {}): WorkspacePlugin {
  return {
    name: "@velaros/workspace/validation",
    version: "0.9.0",
    setup(ctx) {
      if (options.prettier) ctx.registerValidator(prettierValidator(Array.isArray(options.prettier) ? options.prettier : undefined));
      if (options.eslint) ctx.registerValidator(eslintValidator(Array.isArray(options.eslint) ? options.eslint : undefined));
      if (options.tsc) ctx.registerValidator(tscValidator(Array.isArray(options.tsc) ? options.tsc : undefined));
      for (const command of options.commands ?? []) ctx.registerValidator(commandValidator(command));
    },
  };
}

export { commandValidator, prettierValidator, eslintValidator, tscValidator } from "../validation/command.js";
