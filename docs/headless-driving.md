# Headless 驱动手册(velar-hooks)

> `scripts/tools/velar-hooks.mjs` 是从命令行驱动**正在运行的** VelarOS app 的遥控器:发任务、观察、批准、截图、压缩、转交。agent-lab 练习场的底层就是它;单独使用适合调试单个链路。完整命令清单直接跑 `node scripts/tools/velar-hooks.mjs` 看自带 usage,本文只记 usage 里看不出来的东西。

## 能力地图

| 类别 | 命令 | 说明 |
|---|---|---|
| 发现 | `list` | 全部对话+工作区成员(id/space/活跃);不知道 id 先跑这个 |
| 驱动 | `send` / `guide` / `input` | 发任务/中途指导/应答"等待输入"追问 |
| 观察 | `status` / `runtime` / `transcript` / `debug` | debug 是全量上下文钥匙(系统提示词逐段/控制面账本/telemetry) |
| 等待 | `wait` / `stream` / `follow` | 长轮询到空闲/SSE 实时流/监督循环(可 --auto-approve) |
| 干预 | `abort` / `approve` / `reject` | 中止/批准/拒绝待确认工具 |
| 界面 | `focus` / `screenshot` | 窗口前置/截图存 PNG(自证界面反馈) |
| 治理 | `compact` / `arm-handoff` / `resolve-handoff` | 驱动压缩/转交建议卡链路 |
| 运维 | `plugin list\|install\|enable\|disable` | headless 插件市场链路 |
| 控制面 | `navigate` / `config get\|patch` / `bubble show\|wait\|hide` / `schedule-create` | AI 操控应用（页面导航/配置读写/引导气泡/定时任务直建）；**official/administrator 账号门控**，架构见 [ai-guide-control-plane.md](./ai-guide-control-plane.md) |

会话 id 解析:`--session` 既可传对话(folder)id 也可传工作区成员 id,统一解析到最近活跃成员;返回里的 `resolvedSessionId` 告诉你实际命中谁。

## 产品行为契约(依赖这些行为的测试/脚本注意)

- **窗口先行**:`send` 每次把会话窗口带到前台聚焦(操作可见是硬要求);workbench 任务先注册项目工作区+开窗+ready 握手后才投递,不允许后台隐形执行。
- **会话选中跟随**(2026-07-17 补齐):所有 hook 可见性操作(`focus`/`send`/`screenshot`/`approve` 等,凡走 `resolveAndFocusHookWindow` 的)在窗口前置后会发 `Chat_HookFocusSession` 通知 renderer 把目标会话切成界面当前选中(等价侧边栏点击:选中+版本 bump+积压回放+工作区同步),主窗口若停在设置/归档等页面会被拉回聊天页。此前 `focus` 只做 OS 级窗口聚焦、`send` 只在**新建**会话分支激活 folder——对已存在会话界面永远不切换(所有历史自驱测试都新建会话,掩盖了这个缺口)。**例外**:目标 folder 已归档时静默不切(与 UI 点击同策略),命令仍返回 focused:true,以 `sessionFound` 与截图为准。
- **确认链路**:hook 的 `approve` 走专用 IPC(`Chat_HookResolveConfirmation`)让 renderer 正确 re-prime 流——早期版本 hook 批准后会话尾段不落盘,已修;如果观察到"批准后 transcript 冻结在确认点",先怀疑这条链路回归。
- **发送即冻结 turn-context**:hook 发送与 UI 发送同样携带环境上下文冻结(项目根 anchors 等);纯文本 hook 消息也会构造 serialized。
- **模型解析链**:每次发送实际使用的 provider/model = `send --provider/--model`(显式发送配置) > 会话粘性(该会话 composer 上次手选) > **全局 chat 配置**(设置页默认)。hook 无中生有创建的会话没有粘性值,一律落到全局默认——如果你平时只在自己会话里手选过模型(如 AirJelly/Auto),全局默认可能还是出厂 velar,hook 会话就会跑在 Velar 上。要 headless 会话稳定用某模型:发送时带 `--provider airjelly --model auto`,或 `config patch --key chat --json '{"provider":"airjelly","model":"auto"}'` 改全局默认。

## 坑

- **桥依赖 renderer 存活**:renderer HMR(任何并行实例保存前端文件)会杀桥,症状=send accepted 但会话从不落地。自愈:`touch apps/desktop/src/renderer/index.html` 触发整页重载,或重启 app。agent-lab 的 `ensureBridgeAlive` 封装了探测+自愈。
- **探针会话**:桥健康探测使用固定单例会话 `bridge-probe`(不要改成动态 id——历史上时间戳 id 把用户侧边栏刷出 173 个心跳会话)。
- **测试会话是真会话**:会进侧边栏与存储;批量测试后用 `bun tools/agent-lab/clean.mjs --apply`(需停 app)清理。
- **app 重启流程**(main 进程改动不热载):`pkill -f "bun run dev"` → `nohup bun run dev &` → 轮询 `list` 到桥活 → `osascript activate`(不激活窗口时 send 被接受但不执行)。
- **插件 provider 曾被冷启动重置(已修)**:provider-script 动态 provider(如 airjelly)注册晚于配置首读,旧版 ConfigNormalizer 会把 `chat.provider` 判非法→重置回 velar 并**写回磁盘**,表现为"过几天全局默认自己变回 Velar Free"。2026-07-16 修复:归一化以磁盘 providerRuntimeConfigs 里带 providerScript 清单的行为存在证据,原样保留动态 provider 的 chat 配置与运行配置行(apps/desktop/src/main/config/Normalizer.ts)。再见到这个症状先怀疑这条链路回归。

## 相关

- 练习场与套件:[../tools/agent-lab/README.md](../tools/agent-lab/README.md)
- Agent 链路沉淀(铁律/单源/坑):[agent-execution-hardening.md](./agent-execution-hardening.md)
