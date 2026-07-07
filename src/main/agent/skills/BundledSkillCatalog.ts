import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ChatPromptFeatureId } from '@velaros/core/types'

import { browserWorkspaceOperatorSkillMarkdown } from './bundled/browserWorkspaceOperator'
import { bugReproDebuggerSkillMarkdown } from './bundled/bugReproDebugger'
import { computerUseOperatorSkillMarkdown } from './bundled/computerUseOperator'
import { findSkillsSkillMarkdown } from './bundled/findSkills'
import { officeArtifactOperatorSkillMarkdown } from './bundled/officeArtifactOperator'
import { scheduledTaskCreatorSkillMarkdown } from './bundled/scheduledTaskCreator'
import { scheduledTaskManagerSkillMarkdown } from './bundled/scheduledTaskManager'
import { skillVetterSkillMarkdown } from './bundled/skillVetter'
import { toolCapabilityRouterSkillMarkdown } from './bundled/toolCapabilityRouter'
import { workspaceChangePlannerSkillMarkdown } from './bundled/workspaceChangePlanner'

interface BundledSkillCatalogEntry {
  id: string
  version: string
  content: string
  autoInjectPromptFeatures?: readonly ChatPromptFeatureId[]
  workspaceSpaces?: readonly WorkspaceSpaceKind[]
}

const OfficePromptFeatureIds = [
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
] as const satisfies readonly ChatPromptFeatureId[]

const BundledSkillCatalog: readonly BundledSkillCatalogEntry[] = [
  {
    id: 'browser-workspace-operator',
    version: '1.0.0',
    content: browserWorkspaceOperatorSkillMarkdown,
    workspaceSpaces: [WorkspaceSpaceKind.Browser],
  },
  {
    id: 'bug-repro-debugger',
    version: '1.0.0',
    content: bugReproDebuggerSkillMarkdown,
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
  {
    id: 'computer-use-operator',
    version: '1.0.0',
    content: computerUseOperatorSkillMarkdown,
    autoInjectPromptFeatures: ['computer-use'],
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'find-skills',
    version: '1.0.0',
    content: findSkillsSkillMarkdown,
  },
  {
    id: 'office-artifact-operator',
    version: '1.0.0',
    content: officeArtifactOperatorSkillMarkdown,
    autoInjectPromptFeatures: OfficePromptFeatureIds,
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'scheduled-task-creator',
    version: '1.0.0',
    content: scheduledTaskCreatorSkillMarkdown,
  },
  {
    id: 'scheduled-task-manager',
    version: '1.0.0',
    content: scheduledTaskManagerSkillMarkdown,
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'skill-vetter',
    version: '1.0.0',
    content: skillVetterSkillMarkdown,
  },
  {
    id: 'tool-capability-router',
    version: '1.0.0',
    content: toolCapabilityRouterSkillMarkdown,
  },
  {
    id: 'workspace-change-planner',
    version: '1.0.0',
    content: workspaceChangePlannerSkillMarkdown,
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
]

export { BundledSkillCatalog }
export type { BundledSkillCatalogEntry }
