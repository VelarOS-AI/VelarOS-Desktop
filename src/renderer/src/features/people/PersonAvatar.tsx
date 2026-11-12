// 本地人物头像按稳定身份分配，改名和界面切换不改变同一人员的头像。
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'

import portrait01 from '@/assets/people/avatars/portrait-01.webp'
import portrait02 from '@/assets/people/avatars/portrait-02.webp'
import portrait03 from '@/assets/people/avatars/portrait-03.webp'
import portrait04 from '@/assets/people/avatars/portrait-04.webp'
import portrait05 from '@/assets/people/avatars/portrait-05.webp'
import portrait06 from '@/assets/people/avatars/portrait-06.webp'

import styles from '@/styles/features/people/PersonAvatar.module.css'

const cx = StyleUtils.bindCx(styles)
const Portraits = [portrait01, portrait02, portrait03, portrait04, portrait05, portrait06]
const SeedMultiplier = 31

export function PersonAvatar({
  seed,
  size = 'sm',
}: {
  seed: string
  size?: 'sm' | 'md' | 'lg'
}): ReactElement {
  let hash = 0
  for (const character of seed) hash = (hash * SeedMultiplier + character.charCodeAt(0)) >>> 0
  return (
    <img
      src={Portraits[hash % Portraits.length]!}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      className={cx('avatar', size === 'sm' && 'sm', size === 'md' && 'md', size === 'lg' && 'lg')}
    />
  )
}
