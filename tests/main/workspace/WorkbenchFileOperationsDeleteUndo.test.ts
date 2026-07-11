import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { DirectoryEntries } from '../../../src/main/workspace/workbench/FileEntries'
import { FileOperations } from '../../../src/main/workspace/workbench/FileOperations'
import { PathResolver } from '../../../src/main/workspace/workbench/PathResolver'

function createFileOperations(
  onTrackNewFiles: (paths: readonly string[]) => void = () => undefined
): FileOperations {
  const paths = new PathResolver()
  const entries = new DirectoryEntries(paths)
  return new FileOperations(paths, entries, {
    trackNewFiles: async (_rootPath: string, trackedPaths: readonly string[]) => {
      onTrackNewFiles(trackedPaths)
    },
  } as any)
}

describe('WorkbenchFileOperations delete undo', () => {
  test('asks the Git tracker to add files created manually in Workbench', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-workbench-create-track-'))
    const trackedPaths: string[] = []

    try {
      const files = createFileOperations((paths) => trackedPaths.push(...paths))
      await files.createEntry({ projectRoot, parentPath: '.', name: 'created.txt', type: 'file' })

      expect(trackedPaths).toEqual([realpathSync(join(projectRoot, 'created.txt'))])
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })

  test('deletes through a restorable undo token and restores the original file', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-workbench-delete-undo-'))
    const filePath = join(projectRoot, 'note.txt')
    writeFileSync(filePath, 'hello from workbench', 'utf8')

    try {
      const files = createFileOperations()
      const deleted = await files.deleteEntry({ projectRoot, path: 'note.txt' })

      expect(deleted.deletedPath).toBe('note.txt')
      expect(typeof deleted.restoreId).toBe('string')
      expect(deleted.restoreId.length).toBeGreaterThan(0)
      expect(existsSync(filePath)).toBe(false)

      const restored = await (files as any).restoreDeletedEntry({
        projectRoot,
        restoreId: deleted.restoreId,
      })

      expect(restored.parentPath).toBe('.')
      expect(restored.entry.path).toBe('note.txt')
      expect(readFileSync(filePath, 'utf8')).toBe('hello from workbench')
    } finally {
      rmSync(projectRoot, { recursive: true, force: true })
    }
  })
})
