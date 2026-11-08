# 引导输入的安全边界

引导的接纳、归档和应用由 Platform 的 Agent 与 Runtime 持有，Desktop 负责投递和展示回执。接纳后通过既有输入写队列持久化；返回接纳回执不表示模型已使用该输入。

`input-applied` 在绑定本次输入的 `model-request` 审计写成功后发出。请求审计只保存有界元数据和实际发布的帧引用，不复制完整请求正文，也不证明供应商已收到请求。

## 主请求与已接受程序

追加引导不取消在途主模型请求。主请求仍受运行级取消、请求收尾和截止时间控制；用户明确停止会取消运行。

完整响应一旦被协议接受，其中的程序必须派发，引导影响下一次决策。即使引导在 `frames.acknowledge` 或 executing 事件期间到达，也不能抹掉已接受程序；实际执行仍受运行级停止控制。已有 executionId、Kernel 回执、后台 finalizer 和真实效果由原所有者继续收尾，不撤销或重放。

尚未接受的响应遇到失败时，可以在请求边界应用待处理引导并重新构造下一帧。输入持久化失败仍会终止运行，不能作为普通通知忽略。接纳、模型响应接受、实际派发与操作提交分别保留各自的事实。

## 整理与完成边界

引导仍会使 `turnSignal` 失效，用于唤醒工具返回窗口、后台等待及使旧完成验收失效。它不抢占主模型请求，也不撤销已接受程序。

上下文整理使用独立的 maintenanceSignal，其中仍包含 turnSignal；整理支线可以被新引导取消。封段、叙事及整理结果保留其版本和取消保护，不能把过期结果写回。目标追加与完成继续受现有 CAS 约束；完成已经获胜时，引导明确拒绝。

## 依赖交付与回归

根因在 Platform 修复并验证后，由 Desktop 消费固定归档；不在 Desktop 维护 Agent 补丁，不直接改 node_modules，也不为旧归档保留修复分支。发布快照的来源和完整性由现有快照门维护。

[Desktop 运行回归](../tests/scripts/conversation/runtime.test.mjs)覆盖在途请求、引导接纳与应用、停止后的未应用输入和异步执行生命周期；Platform Agent 验收覆盖引导在 acknowledge 期间到达仍派发已接受程序。针对性通过不能代替完整集成或真实供应商行为验证。

```sh
node --test --test-name-pattern="guidance|cancel interrupts model|async script completion|confirmation identity" tests/scripts/conversation/runtime.test.mjs
```
