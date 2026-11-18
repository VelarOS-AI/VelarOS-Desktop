import { app } from 'electron'

import type { DataRootLockHolder } from '../types/StorageTypes'

/**
 * 启动期阻断对话框的**主进程双语文案**。
 *
 * ## 为什么这一份不能走渲染层 i18n
 * 数据根锁、数据格式代际与必需配置都在主窗口创建前判定，
 * 那时没有 renderer 可以翻译。这些路径也是用户能看到的启动失败解释：
 * 判定失败即 `app.exit(1)`，界面永远起不来。所以文案必须在主进程本地完成本地化，
 * 这是 `@shared/UserFacingError` 那条「结构化错误码 + 渲染层翻译」通道的**唯一例外**，
 * 例外范围也就限死在「主窗口存在之前」这几条 fail-closed 分支上。
 *
 * ## 语言判定
 * 用系统 locale（`app.getLocale()`）而不是应用内语言设置：应用设置住在数据目录里，
 * 而这些门在数据目录或配置不可读时也会触发，不能再依赖它们读取语言设置。
 */

type StartupDialogLocale = 'zh-CN' | 'en-US'

function resolveStartupDialogLocale(): StartupDialogLocale {
  return app.getLocale().toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

function pick(copy: Record<StartupDialogLocale, string>): string {
  return copy[resolveStartupDialogLocale()]
}

/** 「标签：值」一行。分隔符跟着语言走——英文界面里出现全角冒号本身就是这条门要修的那种混排。 */
function labelledLine(label: Record<StartupDialogLocale, string>, value: unknown): string {
  return `${pick(label)}${pick({ 'zh-CN': '：', 'en-US': ': ' })}${String(value)}`
}

/** 配置损坏时保留原件，明确指出需要修正的文件，不自动换成另一套服务配置。 */
export function buildConfigLoadFailureDialog(
  path: string,
  reason: string
): { title: string; detail: string } {
  return {
    title: pick({
      'zh-CN': '无法加载应用配置',
      'en-US': 'Unable to load application configuration',
    }),
    detail: [
      pick({
        'zh-CN':
          '无法加载应用配置，已取消启动。请检查以下文件和权限后重试；已有配置不会重置为默认值。',
        'en-US':
          'Startup was cancelled because the application configuration could not be loaded. Check this file and its permissions, then try again. Existing settings are not reset to defaults.',
      }),
      '',
      labelledLine({ 'zh-CN': '配置文件', 'en-US': 'Configuration file' }, path),
      labelledLine({ 'zh-CN': '原因', 'en-US': 'Reason' }, reason),
    ].join('\n'),
  }
}

export function buildDataRootLockedDialog(input: DataRootLockHolder): {
  title: string
  detail: string
} {
  return {
    title: pick({
      'zh-CN': '数据目录已被占用',
      'en-US': 'Data directory is already in use',
    }),
    detail: [
      pick({
        'zh-CN': '另一个 VelarOS 进程正在使用同一数据目录，为避免数据损坏，本次启动已取消。',
        'en-US':
          'Another VelarOS process is using this data directory. Startup was cancelled to prevent data corruption.',
      }),
      '',
      ...('unknown' in input
        ? [
            pick({
              'zh-CN':
                '另一进程正在初始化或持有数据目录，持锁者信息暂不可用。请等待或退出其它 VelarOS 进程后重试。',
              'en-US':
                'Another process is initializing or holding the data directory. Holder details are not yet available. Wait or quit other VelarOS processes before retrying.',
            }),
          ]
        : [
            labelledLine({ 'zh-CN': '占用进程 PID', 'en-US': 'Holder PID' }, input.pid),
            labelledLine({ 'zh-CN': '版本', 'en-US': 'Version' }, input.version),
            labelledLine({ 'zh-CN': '启动时间', 'en-US': 'Started at' }, input.startedAt),
          ]),
    ].join('\n'),
  }
}
