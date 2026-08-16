# 桌宠管家「哈基米」（Hajimi Pet Butler）

> 状态：已实现。桌宠现为随包官方可选 Mod `velaros.pet`，默认关闭；Mod Loader 激活态是窗口、管家、主动陪伴、实时语音与 Hook 的唯一总闸。

## 产品行为

给猫发消息 → 猫收起菜单、站定进入**思考动画**（idle/眯眼混帧 + 头顶「…」像素泡）→
主进程 headless agent 跑完 → **回复气泡弹在猫头顶**（点猫/点泡/60s 超时收起，猫保持固定位置）。
全程**不创建正式会话**；管家经 hooks 控制面驱动 app 本体，重活才派正式会话。
停用 Mod 会立即收起窗口、终止在途管家回合并拒绝新的宠物聊天；临时对话窗不会跨激活期保留。

## 架构

```text
PetWindowPage (renderer)
  Pet_Chat (invoke, 受理即返回) ──→ PetButlerService (main, apps/desktop/src/main/pet/)
  Pet_ChatReply (event, 回复/错误码) ←─┘   │
                                          ├─ SoloExecutionService.run   headless 配方同 scheduled-task：
                                          │    sourceSessionId = `pet:butler`（不进会话列表）
                                          │    unattended + never-ask + 主聊天模型 + 精确工具白名单
                                          │    persona 以 primer 消息对注入（恒定前缀，缓存友好）
                                          │    最终文本从 ExecutionEventBus text-delta tap 累积
                                          └─ MemoryDomain.captureEvidence   裁剪沉淀（见下）
```

## 管家工具族（`apps/desktop/src/main/tools/collections/builtin/PetButler.tool.ts`）

`pet_manual`（查产品手册）/ `pet_navigate` / `pet_app_config`（op 按 patch 有无推断）/
`pet_dispatch_task`（send_task 包装，返回派发的 sessionId）/ `pet_create_scheduled_task`。

- 全部是 `VelarHookCommandGateway.execute` 的薄包装（模块级绑定，先例 flag_task），
  与外部 agent 同一条控制面；navigate/guide/config 的 official/administrator 门控原样生效。
- **可见性按 `sessionId.startsWith('pet:')` 门控**（hideWhenUnavailable），普通会话/定时任务看不到。

## 产品手册（`apps/desktop/src/main/pet/ProductManual.ts`）

管家回答「功能怎么用/配置在哪」的资料单源：16 个条目（聊天/空间/工作台/任务/模型/记忆/
技能/插件/权限/agent/连接器/归档/用量/引导重看/桌宠/语音），素材与新手引导 tour 文案同宗。
每条带 `location`（直接喂 `pet_navigate`），所以管家能「答得出 → 带得到」。静态 onboarding
仍可独立维护 `anchorId`，但哈基米不再生成聚光引导。检索是加权关键词匹配（名称>别名>正文），空查询返回全目录；
人设铁律要求「先查手册再回答，没覆盖就承认不知道」。

**维护约定**：新功能上线或入口搬家时同步更新该表。内容为中文素材，其他语言由管家翻译。

## 临时对话窗口（内存管理铁律）

对话只活在内存，三重上限任一越界即裁：**24 条 / 12K 字符 / 15 分钟空闲过期**。
永不落盘、进程重启即消失。被裁的旧对话不是直接丢——写成记忆树 `conversation` 证据：

- `scopeType/scopeId = global`：管家是全局管家，它听到的是用户级信息（偏好、习惯、常做的事），
  必须跨 project/browser/system 空间可召回；语义提炼（归并出 preference/fact）交给 MemoryDream，
  写入层不做二次蒸馏、不伪造分类。
- `trustLevel = system_observed`（宿主观测到的对话，混含猫的回复，不得标 user_stated）。
- 稳定 `sourceId = pet-butler:<窗口纪元>:<序号>:<时间戳>`，(source_type, source_id) 幂等防重复沉淀。
- 尊重 `systemConfig.memory.enabled`；写入失败只 warn 不阻塞（临时对话，丢了不致命）。

## 窗口位置与鼠标命中

鼠标悬浮猫本体时显示张开的手；长按后光标变为握紧的手并可拖动，松开立即停止。猫咪动画不因悬浮或抓取改变，也不会跟随光标或自动漫游。无语泡时原生窗口收缩到 `96×96`
雪碧画布；语泡出现时才以猫本体为锚点向左上扩展，收起后立即恢复紧凑窗口。透明区域继续按
当前雪碧帧的 alpha 穿透，因此猫周围和隐藏面板所在区域不会拦截下方应用点击。

渲染端思考态有 200s 兜底护栏，事件丢失也不会卡在思考动画。

## 已知边界 / 后续

- surface 暂复用 `scheduled-task`；按 ai-guide-control-plane S4 规划，后续可立独立 `guide`/`butler`
  surface + `AuxiliaryModelTaskId`（给管家配更快的小模型）。
- 管家一次只想一件事（busy 拒绝 + `pet:butler` 会话互斥兜底）；无流式，回复整段弹出。
- 错误走错误码（model-missing/failed）由渲染层 i18n，主进程不产 UI 文案。
