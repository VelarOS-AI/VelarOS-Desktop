const projectOnboardingSkillMarkdown = `---
name: 项目上手速览
description: 用户接手新项目、问"这个项目是干嘛的/帮我熟悉代码库/架构长什么样"时使用。
version: 1.0.0
---

# 项目上手速览

用最少的读取给出一页可信的架构速览，并把它沉淀下来。

## 工作流程

1. get_project_info + ws_list_files 看顶层结构、技术栈与包管理方式。
2. 有代码索引能力时先 code_build_index，再用 code_explore 定位入口与核心模块；没有就从入口文件（main/index/app）和配置文件开始。
3. ws_read 少量关键文件：入口、核心配置、README、构建脚本——不要全目录遍历。
4. 输出一页速览：项目定位一句话、核心模块与职责、关键数据流、构建/测试命令、值得注意的约定。
5. 用 save_memory 以项目作用域沉淀这份速览，下次会话可直接召回免重扫。

## 硬规则

- 优先索引与结构化工具，禁止为"熟悉项目"逐文件通读。
- 速览里的每个断言都要能指到真实文件，不确定的标注为待确认。
`

export { projectOnboardingSkillMarkdown }
