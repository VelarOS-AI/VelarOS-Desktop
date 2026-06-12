import { z } from 'zod'

import type { ActiveContextArtifact } from '@velaros/core/types'

const directiveTypeSchema = z.enum([
  'prohibition',
  'preference',
  'process',
  'requirement',
  'other',
])

type ActiveDirectiveType = z.infer<typeof directiveTypeSchema>

interface ActiveDirectiveMetadata {
  directive?: unknown
  directiveType?: unknown
}

function getDirectiveMetadata(artifact: ActiveContextArtifact): ActiveDirectiveMetadata {
  return isObject(artifact.metadata) ? (artifact.metadata as ActiveDirectiveMetadata) : {}
}

function isActiveDirectiveArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'requirement' && isTrue(getDirectiveMetadata(artifact).directive)
}

function getDirectiveType(artifact: ActiveContextArtifact): Nullable<ActiveDirectiveType> {
  const raw = getDirectiveMetadata(artifact).directiveType
  const parsed = directiveTypeSchema.safeParse(raw)

  return parsed.success ? parsed.data : null
}

function matchesDirectiveTitle(
  artifact: ActiveContextArtifact,
  title: Nullable<string>
): boolean {
  if (!title) return true

  return artifact.title.toLowerCase().includes(title.toLowerCase())
}

export {
  type ActiveDirectiveType,
  directiveTypeSchema,
  getDirectiveType,
  isActiveDirectiveArtifact,
  matchesDirectiveTitle,
}
