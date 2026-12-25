/** 外部客户端只可切换列出的页面，不能传入 URL、脚本或内部深链。 */
import { z } from 'zod'
import { DesktopPageRoutes } from '../../domain/rules/DesktopPageRoutes'
import type { PublicApiOperation } from './PublicApiCapabilities'

const FocusInput = z.strictObject({ page: z.enum(['chat', 'settings']) })

export function focusWindowOperation(
  focus: (pagePath: string, recheck: () => void) => Promise<void>
): PublicApiOperation<z.infer<typeof FocusInput>> {
  return {
    mcp: {
      name: 'velaros_focus_window',
      description: 'Bring VelarOS to the foreground and open chat or settings.',
    },
    scope: 'windows:focus',
    label: { 'zh-CN': '打开聊天或设置页面', 'en-US': 'Show chat or settings' },
    input: FocusInput,
    async handle({ recheck }, { page }) {
      await focus(DesktopPageRoutes[page], recheck)
    },
  }
}
