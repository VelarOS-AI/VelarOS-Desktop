/**
 * 轻量行级 diff：为查看器的只读 diff 面计算全上下文行序列。
 *
 * 先裁剪公共前后缀,中段跑 LCS;超出预算(超大文件)时退化为「整段删除 + 整段新增」,
 * 保证任何输入都能渲染而不是卡死。
 */
export interface CodeViewerDiffRow {
  kind: 'context' | 'add' | 'remove'
  oldLine: Nullable<number>
  newLine: Nullable<number>
  text: string
}

export interface CodeViewerDiffModel {
  rows: CodeViewerDiffRow[]
  added: number
  removed: number
}

const MaxLcsCells = 4_000_000

function splitLines(content: string): string[] {
  if (!content) return []
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content
  return normalized.split('\n')
}

interface DiffOperation {
  kind: 'context' | 'add' | 'remove'
  text: string
}

function diffOperations(before: string[], after: string[]): DiffOperation[] {
  // 公共前缀 / 后缀直接判 context,LCS 只算中段。
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const beforeMiddle = before.slice(prefix, before.length - suffix)
  const afterMiddle = after.slice(prefix, after.length - suffix)
  const operations: DiffOperation[] = before
    .slice(0, prefix)
    .map((text) => ({ kind: 'context' as const, text }))

  if ((beforeMiddle.length + 1) * (afterMiddle.length + 1) > MaxLcsCells) {
    operations.push(
      ...beforeMiddle.map((text) => ({ kind: 'remove' as const, text })),
      ...afterMiddle.map((text) => ({ kind: 'add' as const, text }))
    )
  } else {
    operations.push(...lcsOperations(beforeMiddle, afterMiddle))
  }

  operations.push(
    ...before.slice(before.length - suffix).map((text) => ({ kind: 'context' as const, text }))
  )
  return operations
}

function lcsOperations(before: string[], after: string[]): DiffOperation[] {
  const rows = before.length + 1
  const columns = after.length + 1
  const table = new Uint32Array(rows * columns)

  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i * columns + j] =
        before[i] === after[j]
          ? table[(i + 1) * columns + j + 1]! + 1
          : Math.max(table[(i + 1) * columns + j]!, table[i * columns + j + 1]!)
    }
  }

  const operations: DiffOperation[] = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      operations.push({ kind: 'context', text: before[i]! })
      i += 1
      j += 1
    } else if (table[(i + 1) * columns + j]! >= table[i * columns + j + 1]!) {
      operations.push({ kind: 'remove', text: before[i]! })
      i += 1
    } else {
      operations.push({ kind: 'add', text: after[j]! })
      j += 1
    }
  }
  while (i < before.length) {
    operations.push({ kind: 'remove', text: before[i]! })
    i += 1
  }
  while (j < after.length) {
    operations.push({ kind: 'add', text: after[j]! })
    j += 1
  }

  return operations
}

export function buildCodeViewerDiffModel(
  beforeContent: string,
  afterContent: string
): CodeViewerDiffModel {
  const operations = diffOperations(splitLines(beforeContent), splitLines(afterContent))
  const rows: CodeViewerDiffRow[] = []
  let added = 0
  let removed = 0
  let oldLine = 1
  let newLine = 1

  for (const operation of operations) {
    if (operation.kind === 'context') {
      rows.push({ kind: 'context', oldLine, newLine, text: operation.text })
      oldLine += 1
      newLine += 1
    } else if (operation.kind === 'remove') {
      rows.push({ kind: 'remove', oldLine, newLine: null, text: operation.text })
      oldLine += 1
      removed += 1
    } else {
      rows.push({ kind: 'add', oldLine: null, newLine, text: operation.text })
      newLine += 1
      added += 1
    }
  }

  return { rows, added, removed }
}
