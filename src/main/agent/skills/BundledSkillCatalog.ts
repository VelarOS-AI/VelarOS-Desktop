import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { AgentSkillSystemKind, ChatPromptFeatureId } from '@velaros/core/types'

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
  systemKind?: AgentSkillSystemKind
  /** @deprecated 系统维护的技能用 systemKind 决定设置页展示。 */
  userVisible?: boolean
  autoInjectPromptFeatures?: readonly ChatPromptFeatureId[]
  workspaceSpaces?: readonly WorkspaceSpaceKind[]
}

const DefaultBundledSkillSystemKind = 'system-bound' satisfies AgentSkillSystemKind

function getBundledSkillSystemKind(entry: BundledSkillCatalogEntry): AgentSkillSystemKind {
  return entry.systemKind ?? DefaultBundledSkillSystemKind
}

function isSystemBoundBundledSkill(entry: BundledSkillCatalogEntry): boolean {
  return getBundledSkillSystemKind(entry) === 'system-bound'
}

function isOptionalEnhancementBundledSkill(entry: BundledSkillCatalogEntry): boolean {
  return getBundledSkillSystemKind(entry) === 'optional-enhancement'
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
    systemKind: 'system-bound',
    workspaceSpaces: [WorkspaceSpaceKind.Browser],
  },
  {
    id: 'project-bug-debugging',
    version: '1.0.0',
    content: bugReproDebuggerSkillMarkdown,
    systemKind: 'optional-enhancement',
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
  {
    id: 'computer-use-desktop-control',
    version: '1.0.0',
    content: computerUseOperatorSkillMarkdown,
    systemKind: 'system-bound',
    autoInjectPromptFeatures: ['computer-use'],
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'skill-discovery',
    version: '1.0.0',
    content: findSkillsSkillMarkdown,
    systemKind: 'system-bound',
  },
  {
    id: 'office-file-handling',
    version: '1.0.0',
    content: officeArtifactOperatorSkillMarkdown,
    systemKind: 'system-bound',
    autoInjectPromptFeatures: OfficePromptFeatureIds,
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'scheduled-task-creation',
    version: '1.0.0',
    content: scheduledTaskCreatorSkillMarkdown,
    systemKind: 'system-bound',
  },
  {
    id: 'scheduled-task-maintenance',
    version: '1.0.0',
    content: scheduledTaskManagerSkillMarkdown,
    systemKind: 'system-bound',
    workspaceSpaces: [WorkspaceSpaceKind.System],
  },
  {
    id: 'skill-security-review',
    version: '1.0.0',
    content: skillVetterSkillMarkdown,
    systemKind: 'system-bound',
  },
  {
    id: 'tool-capability-routing',
    version: '1.0.0',
    content: toolCapabilityRouterSkillMarkdown,
    systemKind: 'system-bound',
  },
  {
    id: 'widget-visual-output',
    version: '1.0.0',
    content: widgetVisualOutputSkillMarkdown,
    systemKind: 'system-bound',
    autoInjectPromptFeatures: ['widget'],
  },
  {
    id: 'project-workspace-changes',
    version: '1.0.0',
    content: workspaceChangePlannerSkillMarkdown,
    systemKind: 'optional-enhancement',
    workspaceSpaces: [WorkspaceSpaceKind.Project],
  },
]

export {
  BundledSkillCatalog,
  getBundledSkillSystemKind,
  isOptionalEnhancementBundledSkill,
  isSystemBoundBundledSkill,
}
export type { BundledSkillCatalogEntry }
