// 内部身份标识映射到产品文案，人员快照不依赖界面语言。
import type { MessageKey } from '@/i18n/messages/index'

export const PersonTemplateMessages: Readonly<
  Partial<
    Record<
      string,
      {
        title: MessageKey
        description: MessageKey
      }
    >
  >
> = {
  leader: {
    title: 'people.templates.leader.title',
    description: 'people.templates.leader.description',
  },
  product: {
    title: 'people.templates.product.title',
    description: 'people.templates.product.description',
  },
  engineering: {
    title: 'people.templates.engineering.title',
    description: 'people.templates.engineering.description',
  },
  design: {
    title: 'people.templates.design.title',
    description: 'people.templates.design.description',
  },
  quality: {
    title: 'people.templates.quality.title',
    description: 'people.templates.quality.description',
  },
  research: {
    title: 'people.templates.research.title',
    description: 'people.templates.research.description',
  },
}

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
