import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { classifyShellCollaborationOperations } from './ShellCommandClassifier'

void describe('cross-platform shell collaboration classifier', () => {
  void test('classifies cmd.exe and PowerShell writes as workspace mutations', () => {
    for (const command of [
      'copy source.txt target.txt',
      'del /q target.txt',
      'Remove-Item target -Recurse -Force',
      'Set-Content target.txt value',
    ]) {
      assert.deepEqual(
        classifyShellCollaborationOperations({
          command,
          cwd: 'C:\\repo',
          rootPath: 'C:\\repo',
        }),
        [
          {
            operation: command,
            resourceKind: 'workspace-mutate',
            rootPath: 'C:\\repo',
          },
        ]
      )
    }
  })
})
