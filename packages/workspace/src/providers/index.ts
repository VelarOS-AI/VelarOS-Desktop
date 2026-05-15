import type { PolicyDecision, PolicyProvider } from "../types/policy.js";
import type { CommandProvider, FileFilterProvider, SecretRedactionProvider } from "../types/provider.js";
import { matchesAny } from "../utils/glob.js";

export function createFileFilterProvider(options: { include?: Array<string | RegExp>; exclude?: Array<string | RegExp> } = {}): FileFilterProvider {
  return {
    shouldInclude({ path }) {
      const included = !options.include?.length || options.include.some((rule) => (rule instanceof RegExp ? rule.test(path) : matchesAny(path, [rule])));
      const excluded = !!options.exclude?.some((rule) => (rule instanceof RegExp ? rule.test(path) : matchesAny(path, [rule])));
      return included && !excluded;
    },
  };
}

export function createSecretRedactionProvider(): SecretRedactionProvider {
  const patterns = [
    /(sk-[a-zA-Z0-9_-]{12,})/g,
    /((?:api|secret|access|refresh|private)[_ -]?(?:key|token|secret)\s*[:=]\s*)([^\s"']+)/gi,
  ];
  return {
    redact({ content }) {
      let redacted = false;
      let next = content;
      for (const pattern of patterns) {
        next = next.replace(pattern, (...args: unknown[]) => {
          redacted = true;
          if (args.length > 3 && String(args[1]).match(/key|token|secret/i)) return `${args[1]}[REDACTED]`;
          return "[REDACTED]";
        });
      }
      return { content: next, redacted };
    },
  };
}

export function createAllowAllPolicyProvider(): PolicyProvider {
  return {
    decide(): PolicyDecision {
      return { allow: true };
    },
  };
}


export function createNodeCommandProvider(): CommandProvider {
  return {
    async run(input) {
      const { execFile } = await import("node:child_process");
      const startedAt = Date.now();
      return new Promise((resolve) => {
        const child = execFile(input.command, input.args ?? [], { cwd: input.cwd, env: { ...process.env, ...(input.env ?? {}) }, timeout: input.timeoutMs ?? 30_000, maxBuffer: 1024 * 1024 * 8 }, (error, stdout, stderr) => {
          const maybe: any = error;
          resolve({ exitCode: error ? (typeof maybe?.code === "number" ? maybe.code : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? maybe?.message ?? ""), durationMs: Date.now() - startedAt });
        });
        child.on("error", (error) => {
          resolve({ exitCode: 1, stdout: "", stderr: error.message, durationMs: Date.now() - startedAt });
        });
      });
    },
  };
}
