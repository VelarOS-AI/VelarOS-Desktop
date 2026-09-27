import { app } from 'electron'

import type { DataRootLockHolder } from '../types/StorageTypes'

/**
 * 启动期阻断对话框的**主进程双语文案**。
 *
 * ## 为什么这一份不能走渲染层 i18n
 * 数据根锁与数据格式代际门都在 `app.whenReady()` 之前判定——那时**主窗口还不存在**，
 * 也就没有 renderer 可以翻译。这两条路径又恰恰是「用户唯一能看到的启动失败解释」：
 * 判定失败即 `app.exit(1)`，界面永远起不来。所以文案必须在主进程本地完成本地化，
 * 这是 `@shared/errors/UserFacingError` 那条「结构化错误码 + 渲染层翻译」通道的**唯一例外**，
 * 例外范围也就限死在「主窗口存在之前」这几条 fail-closed 分支上。
 *
 * ## 语言判定
 * 用系统 locale（`app.getLocale()`）而不是应用内语言设置：应用设置住在数据目录里，
 * 而这两条门恰恰是「数据目录读不得」时触发的——去读它等于用坏掉的东西解释它自己为什么坏。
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

interface SchemaGenerationBlockedDialogInput {
  readonly reason: 'ahead' | (string & {})
  readonly rootGeneration: unknown
  readonly supportedGeneration: unknown
  readonly writerVersion: unknown
}

export function buildSchemaGenerationBlockedDialog(input: SchemaGenerationBlockedDialogInput): {
  title: string
  detail: string
} {
  const recovery = pick({
    'zh-CN': '请升级到最新版本的 VelarOS，或改用其他数据目录（VELAROS_DATA_ROOT / --data-root）。',
    'en-US':
      'Please upgrade to the latest version of VelarOS, or point the app at another data directory (VELAROS_DATA_ROOT / --data-root).',
  })

  const detail =
    input.reason === 'ahead'
      ? [
          pick({
            'zh-CN':
              '此数据目录由更新版本的 VelarOS 写入，当前版本无法安全读写，已取消启动以防数据损坏。',
            'en-US':
              'This data directory was written by a newer version of VelarOS. The current version cannot read or write it safely, so startup was cancelled to prevent data corruption.',
          }),
          '',
          labelledLine(
            { 'zh-CN': '数据格式代际', 'en-US': 'Data format generation' },
            input.rootGeneration
          ),
          labelledLine(
            { 'zh-CN': '本版本支持代际', 'en-US': 'Supported by this version' },
            input.supportedGeneration
          ),
          labelledLine(
            { 'zh-CN': '写入方版本', 'en-US': 'Written by version' },
            input.writerVersion
          ),
          '',
          recovery,
        ]
      : [
          pick({
            'zh-CN': '数据目录的格式标记文件已损坏，无法确认数据格式版本，已取消启动以防数据损坏。',
            'en-US':
              "The data directory's format marker file is corrupted, so the data format version cannot be confirmed. Startup was cancelled to prevent data corruption.",
          }),
          '',
          recovery,
        ]

  return {
    title: pick({
      'zh-CN': '数据格式版本不兼容',
      'en-US': 'Incompatible data format version',
    }),
    detail: detail.join('\n'),
  }
}
