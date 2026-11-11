// 展示团队中的独立人员，招募入口统一进入人才库。
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import type { Person, Team } from '@velaros/ipc'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/teams/TeamMembers.module.css'

const cx = StyleUtils.bindCx(styles)

interface TeamMembersPanelProps {
  team: Team
  people: readonly Person[]
}

export function TeamMembersPanel({ team, people }: TeamMembersPanelProps): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()

  return (
    <section className={cx('root')} aria-label={t('teams.members')}>
      <div className={cx('content')}>
        <ul className={cx('members')}>
          {team.members.map((member) => {
            const name =
              people.find((person) => person.id === member.personId)?.name ??
              t('teams.unknownPerson')
            const isLeader = member.personId === team.leaderPersonId
            return (
              <li key={member.personId} className={cx('member')}>
                <span className={cx('portrait')} data-leader={isLeader} aria-hidden="true">
                  <UserCircleIcon size={28} weight="duotone" />
                </span>
                <div className={cx('identity')}>
                  <div className={cx('name')}>
                    <h3>{name}</h3>
                    {isLeader && <Tag variant="secondary">{t('teams.leader')}</Tag>}
                  </div>
                  {member.responsibility && (
                    <p className={cx('responsibility')}>{member.responsibility}</p>
                  )}
                </div>
              </li>
            )
          })}
          {team.archivedAt === null && (
            <li className={cx('recruit')}>
              <Button
                variant="ghost"
                className={cx('recruitButton')}
                onClick={() => void navigate(`/people?${new URLSearchParams({ team: team.id })}`)}
              >
                <PlusIcon size={22} />
                <span>{t('teams.recruitTalent')}</span>
              </Button>
            </li>
          )}
        </ul>
      </div>
    </section>
  )
}
