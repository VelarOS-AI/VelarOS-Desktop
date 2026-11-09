import type { SourceAlias } from '../../../../scripts/build/sourceAliases.mjs'

import type { CheckRunContext } from '../engine/core/defineCheck'

export function readProjectSourceAliases(
  context: Pick<CheckRunContext, 'rootDir' | 'cache'>
): SourceAlias[]
export function resolveSourceAlias(
  aliases: readonly SourceAlias[],
  specifier: string
): string | null
export function isAppSourceAliasImport(
  rootDir: string,
  aliases: readonly SourceAlias[],
  specifier: string
): boolean
export function toArchGuardAliases(
  rootDir: string,
  aliases: readonly SourceAlias[]
): Array<{ prefix: string; target: string }>
