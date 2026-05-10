import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { WorkspaceCommandHelper } from '../../../../main/storage/workspace/utils/WorkspaceCommandHelper'

test('WorkspaceCommandHelper keeps the tail when command output is truncated', () => {
  const helper = new WorkspaceCommandHelper()
  const buffer = helper.createOutputBuffer(5)

  helper.appendOutput(buffer, 'abcdef')

  assert.equal(buffer.text, 'bcdef')
  assert.equal(buffer.truncated, true)

  helper.appendOutput(buffer, 'XYZ')

  assert.equal(buffer.text, 'efXYZ')
})
