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
import { widgetVisualOutputSkillMarkdown } from './bundled/widgetVisualOutput'
import { workspaceChangePlannerSkillMarkdown } from './bundled/workspaceChangePlanner'

interface BundledSkillCatalogEntry {
  id: string
  version: string
  content: string
  userVisible: boolean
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
    id: 'browser-workspace-tasks',
    version: '1.0.0',
    content: browserWorkspaceOperatorSkillMarkdown,
    userVisible: true,
    workspaceSpaces: [WorkspaceSpaceKind.Browser],
  },
  {
    id: 'project-bug-debugging',
    version: '1.0.0',
    content: bugReproDebuggerSkillMarkdown,
    userVisible: true,
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
  {
    id: 'computer-use-desktop-control',
    version: '1.0.0',
    content: computerUseOperatorSkillMarkdown,
    userVisible: true,
    autoInjectPromptFeatures: ['computer-use'],
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'skill-discovery',
    version: '1.0.0',
    content: findSkillsSkillMarkdown,
    userVisible: false,
  },
  {
    id: 'office-file-handling',
    version: '1.0.0',
    content: officeArtifactOperatorSkillMarkdown,
    userVisible: true,
    autoInjectPromptFeatures: OfficePromptFeatureIds,
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'scheduled-task-creation',
    version: '1.0.0',
    content: scheduledTaskCreatorSkillMarkdown,
    userVisible: true,
  },
  {
    id: 'scheduled-task-maintenance',
    version: '1.0.0',
    content: scheduledTaskManagerSkillMarkdown,
    userVisible: false,
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'skill-security-review',
    version: '1.0.0',
    content: skillVetterSkillMarkdown,
    userVisible: false,
  },
  {
    id: 'tool-capability-routing',
    version: '1.0.0',
    content: toolCapabilityRouterSkillMarkdown,
    userVisible: false,
  },
  {
    id: 'widget-visual-output',
    version: '1.0.0',
    content: widgetVisualOutputSkillMarkdown,
    userVisible: false,
    autoInjectPromptFeatures: ['widget'],
  },
  {
    id: 'project-workspace-changes',
    version: '1.0.0',
    content: workspaceChangePlannerSkillMarkdown,
    userVisible: true,
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
]

export { BundledSkillCatalog }
export type { BundledSkillCatalogEntry }
