import { toErrorObject } from '../errors.js'
import type { FixInput, FixResult, WorkspaceFixContext, WorkspaceFixer } from '../types/fix.js'

function emptyResult(transactionId: string): FixResult {
  return {
    ok: true,
    changed: false,
    transactionId,
    changedFiles: [],
    fixes: [],
    diagnostics: [],
  }
}

function fixerErrorResult(
  transactionId: string,
  fixerId: string,
  phase: string,
  error: unknown
): FixResult {
  const errorObject = toErrorObject(error)
  const message =
    typeof errorObject.message === 'string' && errorObject.message.trim()
      ? errorObject.message
      : `Fixer ${fixerId} failed during ${phase}.`
  return {
    ok: false,
    changed: false,
    transactionId,
    changedFiles: [],
    fixes: [],
    diagnostics: [
      {
        severity: 'error',
        source: `${fixerId}.${phase}`,
        message,
        data: errorObject,
      },
    ],
  }
}

function mergeFixResults(current: FixResult, next: FixResult, transactionId: string): FixResult {
  return {
    ok: current.ok && next.ok,
    changed: current.changed || next.changed,
    transactionId,
    changedFiles: [...new Set([...current.changedFiles, ...next.changedFiles])],
    fixes: [...current.fixes, ...next.fixes],
    diagnostics: [...current.diagnostics, ...next.diagnostics],
    toolRequirements: [...(current.toolRequirements ?? []), ...(next.toolRequirements ?? [])].length
      ? [...(current.toolRequirements ?? []), ...(next.toolRequirements ?? [])]
      : undefined,
  }
}

export class FixerRegistry {
  private fixers: WorkspaceFixer[] = []

  public register(fixer: WorkspaceFixer): void {
    this.fixers.push(fixer)
  }

  public listIds(): string[] {
    return this.fixers.map((fixer) => fixer.id)
  }

  public async fix(input: FixInput, ctx: WorkspaceFixContext): Promise<FixResult> {
    let result = emptyResult(input.transactionId)
    for (const fixer of this.fixers) {
      if (input.checks?.length && !input.checks.includes(fixer.id)) continue
      let canFix = false
      try {
        canFix = await fixer.canFix(input, ctx)
      } catch (error) {
        result = mergeFixResults(
          result,
          fixerErrorResult(input.transactionId, fixer.id, 'canFix', error),
          input.transactionId
        )
        continue
      }
      if (!canFix) continue

      try {
        const next = await fixer.fix(input, ctx)
        result = mergeFixResults(result, next, input.transactionId)
      } catch (error) {
        result = mergeFixResults(
          result,
          fixerErrorResult(input.transactionId, fixer.id, 'fix', error),
          input.transactionId
        )
      }
    }
    return result
  }
}
