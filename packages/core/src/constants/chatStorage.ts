/** 当前 Desktop 唯一支持的聊天存储格式。历史格式只能由外置迁移转换器读取。 */
export const CHAT_STORAGE_FORMAT_VERSION = 6 as const

/** chat 根目录下稳定的格式引导头；只用于决定是否迁移，不承载聊天数据。 */
export const CHAT_STORAGE_FORMAT_FILE = 'storage-format.json'

export const ChatFolderAvailabilityValues = ['available', 'migration-failed'] as const
export type ChatFolderAvailability = (typeof ChatFolderAvailabilityValues)[number]

export function isChatFolderAvailability(value: unknown): value is ChatFolderAvailability {
  return isString(value) && ChatFolderAvailabilityValues.includes(value as ChatFolderAvailability)
}
