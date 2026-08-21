/**
 * 渲染层统一的 `ahooks` 门面。
 * 基础钩子统一从这里导入，方便后续替换、禁用或调整打包策略。
 */
export {
  useBoolean,
  useClickAway,
  useDebounceFn,
  useEventListener,
  useInterval,
  useLatest,
  useLockFn,
  useMemoizedFn,
  useMount,
  useSetState,
  useTimeout,
  useUnmount,
} from 'ahooks'
export type { SetState } from 'ahooks/es/useSetState'
