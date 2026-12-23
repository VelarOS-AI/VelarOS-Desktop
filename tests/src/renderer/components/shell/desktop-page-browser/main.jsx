// 用途：使用桌面管理页的页签、搜索框与按钮比较页头布局。
import { createRoot } from 'react-dom/client'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { DesktopPage } from '@/components/shell/DesktopPage'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { SettingsTabRouteDefinitions } from '@/pages/registry/settingsRouteContract'
import '@/styles/index.css'

const t = (key) => translateMessage('zh-CN', key)
const pageTabs = (items) => ({ value: items[0].value, items, onValueChange() {} })
const pages = [
  {
    title: t('people.directoryTitle'),
    description: t('people.directoryDescription'),
    tabs: pageTabs([
      { value: 'members', label: t('people.members') },
      { value: 'library', label: t('people.title') },
    ]),
  },
  {
    title: t('tasksPage.scheduledTitle'),
    description: t('tasksPage.scheduledDescription'),
    action: <Button>{t('tasksPage.newTask')}</Button>,
  },
  {
    title: t('settings.title'),
    tabs: pageTabs(
      SettingsTabRouteDefinitions.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))
    ),
  },
  {
    title: t('archive.title'),
    description: t('archive.description'),
    action: <SearchField size="default" aria-label={t('archive.searchPlaceholder')} />,
  },
]
createRoot(document.getElementById('root')).render(
  pages.map((props) => (
    <DesktopPage key={props.title} {...props}>
      <div />
    </DesktopPage>
  ))
)
