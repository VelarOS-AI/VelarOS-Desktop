/**
 * IDE-level refactor tools: search-replace across files, symbol rename, move file.
 *
 * All file mutations now use the @velaros/workspace kernel transaction model:
 * collect all file changes in memory → single prepareEdit → single applyEdit.
 * This gives the user one approval dialog and one rollback point for the whole
 * operation instead of a stream of individual file writes.
 */
import nodePath from 'node:path'

import { z } from 'zod'

import type { ToolCapabilitySchema } from '@velaros/core/types'
import { withApprovalContext } from '@velaros/workspace/velaros'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation } from './Helpers'
import type { VelaTool } from './Types'

export const NonTransactionalWorkspaceWriteCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'non-transactional',
    arbitraryRead: true,
  },
  concurrency: 'unsafe',
  phaseHints: [],
  reason: 'legacy non-transactional workspace refactor wrapper',
} satisfies ToolCapabilitySchema

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function toRelativeImportPath(targetAbs: string, fromDir: string): string {
  const rel = nodePath.relative(fromDir, targetAbs)
  return rel.startsWith('.') ? rel : `./${rel}`
}
