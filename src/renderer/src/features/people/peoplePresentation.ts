// 工具显示名称独立于人员与模板目录，不定义职业角色。
import type { MessageKey } from '@/i18n/messages/index'

export const PersonToolMessages: Readonly<Record<string, MessageKey>> = {
  'velaros:project': 'people.tools.project',
  'velaros:code': 'people.tools.code',
  'velaros:images': 'people.tools.images',
  'velaros:web': 'people.tools.web',
  'velaros:browser': 'people.tools.browser',
  'velaros:devtools': 'people.tools.devtools',
  'velaros:cdp': 'people.tools.devtools',
  'velaros:computer': 'people.tools.computer',
  'velaros:office': 'people.tools.documents',
  'velaros:documents': 'people.tools.documents',
  'velaros:widget': 'people.tools.widget',
}
