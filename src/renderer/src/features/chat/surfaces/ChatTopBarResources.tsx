/** 绑定入口仅在启用时挂载，目录和最近项目由各自的首次打开触发。 */
import { lazy, type ReactElement, Suspense, useState } from 'react'

import { FolderPlusIcon } from '@phosphor-icons/react/dist/csr/FolderPlus'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { UserPlusIcon } from '@phosphor-icons/react/dist/csr/UserPlus'

import { fileNameOfPath } from '@/features/codeViewer/codeViewerPaths'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { useI18n } from '@/i18n/core/I18nContext'
import { usePeople } from '@/features/people/usePeople'
import { PersonAvatar } from '@/features/people/PersonAvatar'
import { BindingPicker } from './BindingPicker'
import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import type { useExecutionResources } from '@/features/people/useExecutionResources'
import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

const PersonPicker = lazy(() => import('./ChatPersonPicker'))
const ProjectPicker = lazy(() => import('./ChatProjectPicker'))

type ProjectResources = ReturnType<typeof useExecutionResources>

function PersonBinding(): ReactElement {
  const { t } = useI18n()
  const { session } = useChatAppShell()
  const [open, setOpen] = useState(false)
  const people = usePeople(open || !!session.personId)
  const selected = people.people?.find((person) => person.id === session.personId)
  const name = session.personId
    ? (selected?.name ?? t(people.loading ? 'common.loading' : 'workbench.personUnavailable'))
    : null
  return (
    <BindingPicker
      open={open}
      onOpenChange={setOpen}
      label={t('workbench.bindPerson')}
      title={t('workbench.person')}
      name={name}
      icon={
        selected ? (
          <PersonAvatar seed={selected.templateId} portrait={selected.portrait} />
        ) : (
          <UserPlusIcon size={18} />
        )
      }
    >
      {open && (
        <Suspense fallback={null}>
          <PersonPicker people={people} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </BindingPicker>
  )
}

function ProjectBinding({ resources }: { resources: ProjectResources }): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const projects = resources.overview?.projectRoots ?? []
  const active = projects.find((project) => project.active) ?? projects[0]
  function changeOpen(next: boolean): void {
    setOpen(next)
    if (next) void resources.loadRecentProjects()
  }
  return (
    <BindingPicker
      open={open}
      onOpenChange={changeOpen}
      label={t('workbench.addProject')}
      title={t('workbench.chooseProject')}
      showHeading={false}
      name={active ? fileNameOfPath(active.path) : null}
      extraCount={projects.length - 1}
      icon={active ? <FolderSimpleIcon size={18} /> : <FolderPlusIcon size={18} />}
    >
      {open && (
        <Suspense fallback={null}>
          <ProjectPicker resources={resources} />
        </Suspense>
      )}
    </BindingPicker>
  )
}

export function ChatTopBarResources({ resources }: { resources: ProjectResources }): ReactElement {
  const { features } = useFeatureCatalog()
  return (
    <div className={styles.bindings} data-tour-id="workbench-tools">
      {hasEnabledFeature(features, DesktopFeatureIds.people) && <PersonBinding />}
      {hasEnabledFeature(features, DesktopFeatureIds.project) && (
        <ProjectBinding resources={resources} />
      )}
    </div>
  )
}
