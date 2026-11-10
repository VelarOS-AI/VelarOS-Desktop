// 模板列表只展示目录元数据和编辑入口，不区分预制角色。
import type { PersonTemplate } from '@velaros/ipc'
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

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
    <div className={cx('templateList')}>
      {!templates.length && <p className={cx('empty')}>{t('people.templatesEmpty')}</p>}
      {templates.map((template) => (
        <article key={template.id} className={cx('templateRow')}>
          <div className={cx('templateMetadata')}>
            <h3 className={cx('templateName')}>{template.name}</h3>
            <p className={cx('templateDescription')}>{template.description}</p>
            {template.categoryPath.length > 0 && (
              <p className={cx('metadata')}>{template.categoryPath.join(' / ')}</p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => onEdit(template)}>
            {t('people.editTemplate')}
          </Button>
        </article>
      ))}
    </div>
  )
}
