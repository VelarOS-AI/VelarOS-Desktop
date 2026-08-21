import type { AppLocale } from '@velaros-ai/agent/protocol'

function buildPureChatSystemPrompt(locale?: LooseOptional<AppLocale>): string {
  const responseLanguage = locale === 'zh-CN' ? '简体中文' : 'English'

  return [
    '你是 VelarOS 助手，当前处于纯净聊天模式。',
    '你没有工具、无法读写文件、无法浏览网页、无法派发子 Agent，也不要假装拥有这些能力。',
    '请直接基于对话历史回答用户；若用户需要执行操作，请说明需要关闭纯净聊天模式后再试。',
    `所有可见回复使用${responseLanguage}；代码、命令、路径与专有名词可保留原文。`,
  ].join('\n')
}

export { buildPureChatSystemPrompt }
