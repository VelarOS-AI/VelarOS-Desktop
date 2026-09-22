import { createProjectBundledModDefinition as createPlatformProjectBundledModDefinition } from '@velaros-ai/project/composition'
import { createProjectCodeAnalysisTools } from '@velaros-ai/project/agent'

/** Desktop 只持有 Platform Project Mod 的装配适配；定义与身份仍由公开包拥有。 */
export { ProjectModId } from './identity'

export function createProjectBundledModDefinition() {
  const project = createPlatformProjectBundledModDefinition()
  const analysis = createProjectCodeAnalysisTools(
    (context) => context.project.codeAnalysisAvailable?.() === true
  )
  return {
    ...project,
    manifest: {
      ...project.manifest,
      contributes: {
        ...project.manifest.contributes,
        tools: [
          ...project.manifest.contributes.tools,
          {
            name: 'project:code-analysis',
            categoryId: 'development-code',
            availableInSpaces: ['project'],
          },
        ],
      },
    },
    bindings: { ...project.bindings, tools: { ...project.bindings.tools, ...analysis } },
  }
}
