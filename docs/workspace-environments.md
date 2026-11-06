# 工作区任务环境

三类内置工作区共用 Node/npm、执行协议和通用宿主入口。任务提示词、默认领域模块与默认 Skill 由 `src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts` 的描述表声明。Platform 的基础运行说明不根据某个模块存在就追加项目开发规则。

日常工作区面向通用事务，默认不加载领域 Skill；项目工作区提供项目事务、代码查询、项目看图及搜索、修改、验证指导；浏览器工作区默认加载 browser，提供页面观察和交互的常用合同。主会话和 worker 使用同一工作区任务说明。当前目录、页面和执行状态继续进入运行事实，不拼进固定任务说明。

已安装的扩展可以发现；只有默认、显式选择或已加载的扩展能力进入当前会话。一次执行使用启动时的能力快照；加载扩展后下一次程序获得新能力，不把整个安装库的合同投递给模型。

## Feature 贡献入口

`spaceRegistry.register(descriptor)` 注册任务环境，返回幂等释放函数。Feature 的产品装配器在主进程和 renderer 注册同一份可信描述，并在关闭贡献时释放。此入口只负责工作区，不接管 Feature 的安装、清单解析、权限和运行资源。

描述包含稳定 `id`、展示文字与图标、`binding`、`toolScope`、记忆作用域、默认 Skill 和 `environment: { instructions, modules }`。新增任务工作区沿用 `none`、`root`、`site` 三种资源绑定；任务身份与资源绑定独立，不需要增加一种 Node 执行器。

Feature 工作区的 `defaultForBinding` 必须为 `false`，避免安装扩展改变仅带项目根或网址时的隐式落点。`showInLauncher` 控制启动页、侧栏新建菜单和顶部工作区快捷入口。注册表通知使现有页面同步刷新，视图按身份即时查询描述，不缓存启动时的空间闭集。Feature 自带的展示文字可以作为自身本地化 key，由其产品装配器提供语言资源。

```ts
const releaseWorkspace = spaceRegistry.register({
  ...spaceRegistry.get('system'),
  id: 'research',
  defaultForBinding: false,
  showInLauncher: true,
  text: {
    labelKey: 'feature.research.title',
    hintKey: 'feature.research.hint',
    startTitleKey: 'feature.research.start',
  },
  environment: {
    modules: [],
    instructions: '围绕用户的研究任务收集资料、核实来源并交付结论。',
  },
})
```

会话、持久化和 IPC 携带注册身份，入口按注册表校验。绑定项目根不会把自定义工作区重新归类成内置 project；同一目录上不同工作区的成员保持各自身份。Feature 装配器须先同步工作区描述，再开放快捷入口和恢复相关会话。

## 验证

`tests/scripts/conversation/workspace-environment.test.mjs` 通过真实 Node 和模型请求验证三类工作区的提示词与能力目录、日常按需加载 browser、Feature 自定义任务说明。注册通知、入口、成员身份和发送投影另由镜像路径的 Bun 回归验证。
