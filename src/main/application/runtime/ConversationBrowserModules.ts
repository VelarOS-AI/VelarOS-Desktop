import {
  type BrowserOperationContext,
  browserOperations,
  cdpOperations,
  devtoolsOperations,
} from '@velaros-ai/capabilities/browser'
import {
  VelarBrowserModule,
  VelarCdpModule,
  VelarDevtoolsModule,
} from '@velaros-ai/capabilities/browser/contracts'
import { createCapabilityModule } from '@velaros-ai/velaros'
import type {
  OperationContext,
  OperationModuleDefinition,
  OperationSurface,
} from '@velaros-ai/velaros/kernel'

/** 两种目标共用能力包的操作合同，外部页面通过不同的模块名显式选择。 */
export function createConversationBrowserModules(
  instanceId: string,
  target: 'internal' | 'external',
  context: (call: OperationContext) => BrowserOperationContext
): OperationModuleDefinition[] {
  const surface = (original: OperationSurface): OperationSurface =>
    target === 'external'
      ? {
          ...original,
          specifier: externalSpecifier(original.specifier),
          namespace: `external${original.namespace[0]!.toUpperCase()}${original.namespace.slice(1)}`,
          declarations: externalSpecifier(original.declarations),
          template: original.template && externalSpecifier(original.template),
        }
      : original

  return [
    createCapabilityModule({
      surface: surface(VelarBrowserModule),
      implementation: browserOperations,
      instanceId,
      context,
      summary: target === 'external' ? '显式启动和操作独立的外部浏览器页面。' : undefined,
    }),
    createCapabilityModule({
      surface: surface(VelarDevtoolsModule),
      implementation: devtoolsOperations,
      instanceId,
      context,
    }),
    createCapabilityModule({
      surface: surface(VelarCdpModule),
      implementation: cdpOperations,
      instanceId,
      context,
    }),
  ]
}

function externalSpecifier(text: string): string {
  return text.replace(/\bvelaros:(browser|devtools|cdp)\b/gu, 'velaros:external-$1')
}
