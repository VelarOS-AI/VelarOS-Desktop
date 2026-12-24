import { join } from 'node:path'

import {
  type OfficeOperationContext,
  type OfficeOperationsMarkdownApi,
  type OfficeSpacePort,
  officeOperations,
} from '@velaros-ai/capabilities/office'
import { VelarMarkitdownModule, VelarOfficeModule } from '@velaros-ai/capabilities/office/contracts'
import type { SkillSessionApi } from '@velaros-ai/capabilities/skills'
import { createCapabilityModule } from '@velaros-ai/velaros'
import type { OperationContext } from '@velaros-ai/velaros/kernel'

import { runOfficeOperation } from '../../infrastructure/native/OfficeExecution'
import type { FeatureService } from '../services/FeatureService'
import { conversationFeatureHost } from './ConversationFeatureHostRefresh'

interface OfficeModuleOptions {
  features: FeatureService
  node: string
  cwd: string
  office: OfficeSpacePort
  session(id: string): SkillSessionApi | undefined
}

// MarkItDown 单独安装时只需 Platform 的 Markdown 分派。
const markdown: OfficeOperationsMarkdownApi = {
  toMarkdown: (input, context) => officeOperations.toMarkdown(input, context),
}

/** 会话统一负责授权、租约和撤销；每项能力只绑定自己的官方资源目录。 */
export function conversationOfficeHosts({
  features,
  node,
  cwd,
  office,
  session,
}: OfficeModuleOptions) {
  const context = (call: OperationContext): OfficeOperationContext => ({
    abortSignal: call.signal,
    office,
    recordEffect: call.recordEffect,
    attachImage: (image) => call.attach({ type: 'image-data', ...image }),
  })
  const providers = [
    ['office', VelarOfficeModule],
    ['markitdown', VelarMarkitdownModule],
  ] as const
  return providers.map(([id, surface]) =>
    conversationFeatureHost({
      features,
      session,
      surface,
      owner: (record) =>
        record.manifest.name === `@velaros-ai/skill-${id}` &&
        features.resourceRoot(id) === join(record.directory, 'resources'),
      bind: ({ directory, generation }) => {
        const runtime = join(directory, 'resources/office/runtime')
        const implementation =
          id === 'markitdown'
            ? markdown
            : Object.fromEntries(
                surface.methods.map((operation) => [
                  operation,
                  (input: unknown, context: OfficeOperationContext) =>
                    runOfficeOperation({ runtime, node, cwd, operation, input, context }),
                ])
              )
        return createCapabilityModule({ surface, implementation, instanceId: generation, context })
      },
    })
  )
}
