# 开窍 KaiQiao

在 DSH 左侧边栏固定「开窍」入口，点击后在主区域用原生 React 面板打开开窍互动课。

- 输入题目、概念或照片，生成可拖动的互动课。
- 课程生成、导师对话、小测批改使用 DSH 当前配置的默认模型（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 API Key。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`，不占用 8787 端口。
- 手机传图：可使用 DSH 的 `dsh-webui-mobile` 插件在输入栏直接传图；开窍面板内也支持原生相册/拍照选择。
