import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

const FileTreePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/files/FileTree.tsx'
)
const FileTreeRowPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/files/FileTreeRow.tsx'
)
const FileTreeActionsPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/hooks/useFileTreeActions.ts'
)

describe('workbench file tree render performance', () => {
  test('keeps react-arborist props stable when only selection changes', () => {
    const source = readFileSync(FileTreePath, 'utf8')

    expect(source).toContain('function renderFileTreeNode(')
    expect(source).toContain('const [initialOpenState] = useState(')
    expect(source).toContain('disableEdit={disableTreeEntryMutation}')
    expect(source).toContain('disableDrop={disableTreeDrop}')
    expect(source).toContain('searchMatch={matchFileTreeSearch}')
    expect(source).not.toContain('disableEdit={(data) =>')
    expect(source).not.toContain('searchMatch={(node, term) =>')
  })

  test('updates open and git presentation without rebuilding tree data', () => {
    const treeSource = readFileSync(FileTreePath, 'utf8')
    const rowSource = readFileSync(FileTreeRowPath, 'utf8')

    expect(treeSource).toContain('<FileTreeRowRuntimeContext.Provider value={rowRuntime}>')
    expect(rowSource).toContain('export const FileTreeRow = memo(function FileTreeRow(')
    expect(rowSource).toContain('const expanded = canExpandDirectory && node.isOpen')
    expect(rowSource).not.toContain('expandedPaths.has(entry.path)')
  })

  test('ignores duplicate ResizeObserver measurements', () => {
    const source = readFileSync(FileTreeActionsPath, 'utf8')

    expect(source).toContain(
      'current.width === width && current.height === height ? current : { width, height }'
    )
  })
})
