/**
 * 渲染进程的全局样式表，按级联顺序排好：共享 UI 包的设计令牌 → 共享原语 → 跨产品共享层（三者由
 * `styles/entry/tailwind.css` 引入）→ Desktop 自己的全局层（Tailwind 各层、KaTeX 与 Streamdown、
 * 基础元素、全局工具类），全部经 `styles/index.css` 聚合。
 *
 * 同特异性的规则后写者胜。全局样式表必须排在所有 CSS Module 之前，共享包各组件与 Desktop 自己的组件
 * 样式才能覆盖原语，而不是反过来被 `.velar-button`、`.velar-text-tone-default` 这类同为单类的全局原语
 * 盖掉。开发态样式按模块求值顺序注入，所以 main.tsx 必须第一个导入本模块；生产构建里 Vite 先链接入口
 * 所引共享块的样式、最后才链接入口自己的样式，由 `rendererGlobalStylesheet` 插件把本模块单独成块，
 * 再把它的样式表挪到所有样式表之前。本模块是 .ts 副作用模块：入口按惯例把裸 CSS 导入放在末尾，
 * 副作用模块则留在最前。
 */
import './index.css'
