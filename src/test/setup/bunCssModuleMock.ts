/**
 * CSS / CSS Module 的 bun test 加载器：组件渲染测试会沿依赖树 import 样式文件，
 * 测试环境不需要真实样式——CSS Module 返回「键名即类名」的 Proxy，普通 CSS 返回空对象。
 */
interface BunCssMockOnLoadResult {
  exports: Record<string, unknown>
  loader: string
}

// tsconfig.node 未加载 bun-types（types 锁定为 electron-vite/node），这里做最小声明。
declare const Bun: {
  plugin: (config: {
    name: string
    setup: (build: {
      onLoad: (
        constraints: { filter: RegExp },
        callback: () => BunCssMockOnLoadResult
      ) => void
    }) => void
  }) => void
}

Bun.plugin({
  name: 'css-module-mock',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, () => ({
      exports: {
        default: new Proxy(
          {},
          {
            get: (_target, key) => (typeof key === 'string' ? key : ''),
          }
        ),
      },
      loader: 'object',
    }))
  },
})
