# Velar 设置域：无边框浅色表面（UI 约定）

> 适用范围：`apps/desktop/src/renderer` 中 **设置页、记忆/Skill 等业务弹窗、只读详情、配置列表**。  
> 目标：少写一次性边框样式，用统一原语表达「分组块」和「表格」。

## 视觉原则

- **块级内容**：不用描边盒子；用 **极浅中性底**（`rgba(15, 15, 15, 0.03–0.05)` 量级）区分层次即可。
- **弹窗**：外层 `SettingsPanelDialog` 仍保留 **整壳描边**（与页面分离）；**头/体/底** 在业务场景用 **`chroming="soft"`** — 去掉头/底与正文之间的 **分割线**，三段同一浅底，避免「框套框」。
- **表格**：设置列表、记忆列表等统一 **`BusinessDataTable`**（默认 `borderless`），与 `DataTable` 的灰阶无边框行一致。

## 组件速查

| 组件 | 路径 | 用途 |
| --- | --- | --- |
| `BusinessSurface` | `components/ui/layout/BusinessSurface.tsx` | 详情/表单里的 **摘要、正文、代码块、错误说明** 等分组；`variant`: `default` \| `code` \| `danger`；`padded` 默认 `true`。 |
| `BusinessDataTable` | `components/ui/layout/BusinessDataTable.tsx` | 业务/设置列表：**默认 `borderless`**，其余 props 与 `DataTable` 相同。 |
| `SettingsPanelDialog` | `components/ui/overlays/SettingsPanelDialog.tsx` | 弹窗壳；业务向设置对齐时传 **`chroming="soft"`**。 |

## 迁移指引

- **新代码**：弹窗内分组内容优先 `BusinessSurface`；设置内表格优先 `BusinessDataTable`。
- **记忆详情**：`MemoryRecordDetail` 已用 `BusinessSurface` 渲染各 section，勿再为同类块新增 `border` + `bg-white` 组合。
- **Skill 新建上传区**：使用 `BusinessSurface` + 布局 class，避免虚线边框盒子。

## 与规则文档的关系

渲染层硬约束仍以 [renderer-rules.md](./renderer-rules.md) 为准；本文件描述 **Velar Desktop v1 在设置/弹窗域的默认表面语义**，新增同类 UI 时应先对齐此处再考虑例外。
