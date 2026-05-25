import {
  createFileFilterProvider,
  createRecommendedWorkspace,
  createSecretRedactionProvider,
  type WorkspaceKernel,
} from '../index.js'
import { createNodeCommandProvider } from '../providers/index.js'

export interface CreateWorkspaceCliWorkspaceOptions {
  cwd: string
}

export async function createWorkspaceCliWorkspace(
  options: CreateWorkspaceCliWorkspaceOptions
): Promise<WorkspaceKernel> {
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
