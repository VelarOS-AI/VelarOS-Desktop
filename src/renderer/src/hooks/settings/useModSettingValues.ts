import { useCallback, useEffect, useState } from 'react'

import type { ModSettingsValuesByMod, ModSettingValue } from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import { translateAppErrorMessage, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface ModSettingValuesViewModel {
  /** 全量分片 `mods.<modId>.*`；首读未回来时是空对象（渲染走字段声明的 default）。 */
  values: ModSettingsValuesByMod
  error: Nullable<string>
  setValue: (modId: string, key: string, value: ModSettingValue) => void
}

/**
 * mod 设置值的视图模型。
 *
 * 写路径走**分片 patch**（只碰一个 mod 的命名空间），因此两个 mod 的设置区同时改也不会互相
 * 覆盖；主进程回写后的全量视图直接当新状态落下，省掉一次回读。
 *
 * 乐观更新是刻意的：控件必须立刻响应，失败再回滚——设置开关卡半秒是很糟的手感。
 */
export function useModSettingValues(): ModSettingValuesViewModel {
  const { locale } = useI18n()
  const [values, setValues] = useState<ModSettingsValuesByMod>({})
  const [error, setError] = useState<Nullable<string>>(null)

  const load = useCallback(async () => {
    const result = await rendererIpc.settings.getModSettings()
    if (!result.ok) {
      setError(translateAppErrorMessage(locale, result.error))
      return
    }
    setValues(result.data)
  }, [locale])

  useEffect(() => {
    void load()
  }, [load])

  const setValue = useMemoizedFn((modId: string, key: string, value: ModSettingValue): void => {
    const previous = values
    setValues({ ...previous, [modId]: { ...previous[modId], [key]: value } })
    void rendererIpc.settings
      .patchModSettings({ modId, values: { [key]: value } })
      .then((result) => {
        if (!result.ok) {
          // 回滚到写入前的快照：留一个「看起来生效了其实没落盘」的界面比报错糟得多。
          setValues(previous)
          setError(translateAppErrorMessage(locale, result.error))
          return
        }
        setError(null)
        setValues(result.data)
      })
  })

  return { values, error, setValue }
}
