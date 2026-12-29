# dsh-kaiqiao

DSH 插件：在左侧边栏固定「开窍」入口，点击后在主区域用**原生 React 面板**打开开窍互动课。它不再启动 8787 服务，也不使用 iframe。

## 它做什么

- 在 DSH 左侧边栏注册「开窍」面板（默认固定）。
- 在主区域渲染开窍的 React UI：输入题目/概念/照片 → 生成互动课 → 拖动滑块 → 问老师 → 小测 → 作业检查。
- 课程生成、导师对话、小测批改使用 **DSH 当前配置的默认模型**（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 `LLM_BASE_URL` / `LLM_API_KEY`。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`，不再占用 8787 端口。

## 安装

在 DSH 插件页「添加插件」填：

```text
github:yongyih056-sudo/dsh-kaiqiao
```

或命令行：

```powershell
dsh plugin --profile desktop add github:yongyih056-sudo/dsh-kaiqiao
```

装完重启 DSH（或刷新页面）。左侧边栏会出现「开窍」；如果没有，点侧边栏的 **More** 菜单把「开窍」固定回来。

## 开发

```powershell
npm install
node node_modules/tsdown/dist/run.mjs --config tsdown.config.mjs
```

`client.js` 是构建产物，已提交；修改 `src/client/` 后重新构建即可。`app/` 是开窍的 API 端（Express），由插件宿主半部挂到 DSH 的 `webServer` 上。

## 与旧版的关系

- 旧的 `kaiqiao` skill 已移除；本插件是它的替代品。
- 旧的 `dsh-kaiqiao-sidebar` 插件（iframe 版）已从 profile 移除，仓库已归档。
- 旧的 `kaiqiao-skill` 仓库已归档。

## 许可

原开窍项目未声明许可证；本仓库为私有，未额外授权。
