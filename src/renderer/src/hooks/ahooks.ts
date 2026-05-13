/**
 * Renderer-wide facade for `ahooks`. Import primitives from here instead of `'ahooks'`
 * so replacements, ESLint bans, or bundle policy stay in one place.
 */
export type { SetState } from 'ahooks/es/useSetState'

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
