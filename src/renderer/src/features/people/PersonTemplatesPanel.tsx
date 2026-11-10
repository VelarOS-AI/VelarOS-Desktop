// 人才模板展示能力画像，自定义模板修改仅作用于未来创建的人员。
import type { PersonTemplate } from '@velaros/ipc'
import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Grid } from '@velaros-ai/ui/primitives/layout/Grid'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'

import { useI18n } from '@/i18n/core/I18nContext'

import { PersonTemplateMessages } from './peoplePresentation'

interface PersonTemplatesPanelProps {
  templates: readonly PersonTemplate[]
  onEdit(template: PersonTemplate): void
}

export function PersonTemplatesPanel({
  templates,
  onEdit,
}: PersonTemplatesPanelProps): ReactElement {
  const { t } = useI18n()
  return (
    <Grid minChildWidth="min(100%, 20rem)">
      {templates.map((template) => {
        const messages = PersonTemplateMessages[template.id]
        return (
          <ActionCard
            key={template.id}
            layout="stack"
            title={messages ? t(messages.title) : template.name}
            description={messages ? t(messages.description) : template.description}
            actions={
              template.origin === 'custom' && (
                <Button variant="outline" size="sm" onClick={() => onEdit(template)}>
                  {t('people.editTemplate')}
                </Button>
              )
            }
          >
            <Inline wrap="wrap" gap="xs">
              <Tag variant="secondary">
                {t(
                  template.origin === 'system' ? 'people.systemTemplate' : 'people.customTemplate'
                )}
              </Tag>
              <Tag variant="outline">
                {t('people.templateVersion', { version: template.version })}
              </Tag>
              {template.categoryPath.length > 0 && (
                <Tag variant="outline">{template.categoryPath.join(' / ')}</Tag>
              )}
              {template.tags.map((tag) => (
                <Tag key={tag} variant="outline">
                  {tag}
                </Tag>
              ))}
            </Inline>
          </ActionCard>
        )
      })}
    </Grid>
  )
}
