import type { Workspace } from '../core/workspace.js'
import { createRecommendedWorkspace } from '../presets/index.js'
import {
  createFileFilterProvider,
  createNodeCommandProvider,
  createSecretRedactionProvider,
} from '../providers/index.js'

export interface CreateWorkspaceCliWorkspaceOptions {
  cwd: string
}

export async function createWorkspaceCliWorkspace(
  options: CreateWorkspaceCliWorkspaceOptions
): Promise<Workspace> {
  return createRecommendedWorkspace({
    root: options.cwd,
    providers: {
      command: createNodeCommandProvider(),
      fileFilter: createFileFilterProvider({
        exclude: ['node_modules/**', '.git/**', 'dist/**', 'coverage/**'],
      }),
      secretRedaction: createSecretRedactionProvider(),
    },
  })
}
