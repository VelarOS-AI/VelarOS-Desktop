/**
 * 空间运行门关着时的**界面文案**——徽标 + 一句可执行的指路。
 *
 * 补救路径不在这里编：它是 `SpaceRuntimeGateRemedy.settingsPath` 的声明值，本文件只负责把它
 * 插进本地化句子。界面轴刻意可缺席（出厂不可达的门只有 headless 命令一条路），缺席时换一句
 * 不指路的文案——**指一条死路比不指路更坏**：用户照着导航过去什么都没有，然后把"门还关着"
 * 误判成别的毛病。还没接回当前 Platform 的空间用户无从开启，只说明暂不可用。
 */
import type { ClosedSpaceRuntimeGate } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import type { MessageKey, TranslateParams } from '@/i18n'

type Translate = (key: MessageKey, params?: TranslateParams) => string

export function resolveSpaceRuntimeGateHint(gate: ClosedSpaceRuntimeGate, t: Translate): string {
  if (gate.reasonCode === 'mod-disconnected') return t('workspace.runtimeGateDisconnectedHint')
  return gate.settingsPath
    ? t('workspace.runtimeGateDisabledHint', { path: gate.settingsPath })
    : t('workspace.runtimeGateDisabledHintNoSettings')
}
