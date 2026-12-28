---
name: velaros-feature-development
description: 为 VelarOS 开发、修改或验证 Feature。Use when building a VelarOS skill, sidebar or settings page, chat or selection action, or a callable operation for another application.
---

# VelarOS Feature development · Feature 开发

Create the requested Feature in its own project folder. Lite and Pro use the same manifest and host API. This skill can be read in VelarOS or any agent that supports `SKILL.md`. Resolve the links below relative to this file.

## 选择交付物 · Choose the package

- **Agent instructions.** A `SKILL.md` with `name` and `description` in YAML frontmatter can be imported as a folder. Keep references and templates in the folder so they travel with the instructions.
- Set one top-level `category` by primary use. Choose `skill` for instructions, `tool` for executable operations or `extension` for host behavior and interface changes. Contributions and permissions are independent.
- **Interface or executable operations.** Start with the working [line counter](assets/line-counter/feature.json). Copy its folder into the user's project, choose a stable package ID, and keep only the contributions the task needs. The sample provides one pure operation and a text-selection action. Its expected result for `one`, a blank line and `two` is `2`. Change the inputs and expected result to fit the user's task.
- **Delivery to another application.** Declare the package's own pure operation in `contributes.api`. A local import can exercise the UI action. MCP discovery and invocation require the controlled publisher catalog and a separate grant from the user. See [contracts and delivery](references/host-api.md).

## 验证 · Verify the result

1. From the Feature folder, run the example module with representative input and confirm the result. A pure module can run directly in Node. For a UI contribution, import the folder in the VelarOS Feature center and open the actual sidebar page, settings page, chat action or selection menu. If working with an external agent without VelarOS installed, deliver the folder and the precise steps for that remaining host check.
2. Check that the Feature’s displayed name and description fit the chosen language. Official Features include English and Chinese. Community Features can use a single language. Test each required dependency with the version range the manifest declares.
3. Disable the installed Feature and check that its UI or operation is withdrawn. When the change includes a public operation, check it with an explicitly authorized application. Package relative file paths with `/` in manifests and ZIPs so the same folder works on macOS, Windows and Linux.

中文开发可先复制[可运行示例](assets/line-counter/feature.json)。保留用户要用的入口，在自己的工程目录中修改并导入功能中心。输入两行非空文本和一个空行，文本选区操作应返回 `2`。官方包的名称与说明需同时提供中英文。宿主版本、接口授予和跨平台交付规则见[合同速查](references/host-api.md)。
