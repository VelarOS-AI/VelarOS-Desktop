export interface SourceAlias {
  /** tsconfig paths 的键；目录别名去掉了末尾的 `/*`。 */
  specifier: string
  wildcard: boolean
  /** 仓库内的绝对路径；目录别名去掉了末尾的 `/*`。 */
  target: string
}

export function readSourceAliases(tsconfigPath: string): SourceAlias[]
export function toViteAliases(
  aliases: readonly SourceAlias[]
): Array<{ find: RegExp; replacement: string }>
