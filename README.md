# dsh-kaiqiao

DSH 插件：在左侧边栏固定「开窍」入口，点击后在主区域用**原生 React 面板**打开开窍互动课。

开窍是 **dsh-Grind 的姊妹项目**：

- **开窍**：一道具体的题、一个卡住的概念、一张题目照片 → 可动手的互动讲解。
- **dsh-Grind**：整门课、整个板块的系统教学。

开窍不替代 dsh-Grind 的整门课程教学。它不启动 8787 服务，也不使用 iframe。

## 它做什么

- 在 DSH 左侧边栏注册「开窍」面板。
- 在主区域渲染开窍的 React UI：写题目/概念/贴照片 → 生成互动课 → 拖滑块 → 问老师 → 小测 → 作业检查。
- 提供 `kaiqiao_lesson` Agent 工具：当用户只想弄懂一道具体的题时，Agent 可以直接生成互动课；生成后告诉用户在「开窍」面板的「最近的问题」里打开。整门课/整个板块的教学请交给 dsh-Grind。
- 课程生成、导师对话、小测批改使用 **DSH 当前配置的默认模型**（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 `LLM_BASE_URL` / `LLM_API_KEY`。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`（`auth: 'required'`），不再占用 8787 端口。

## 设计与体验

视觉和交互向 dsh-Grind 看齐，同时保留开窍自己的学习产品识别：

- **宿主主题**：颜色、字体、阴影、圆角使用 `--dsw-alias-*` / `--dsw-static-deepseek-*` 等 DSH 主题变量，并支持深色模式。
- **主页**：一个抬起的出题卡（26px 圆角、输入 17px、hover/focus 反馈）、「接着上次」继续行、带封面的「试试这些题」与「最近的问题」。
- **课程页**：左侧互动图 + 讲解与答案卡，右侧问老师；窄容器下问老师变为底部抽屉，题目操作条固定在面板底部。
- **小测**：面板内独立覆盖层，选项键盘方向键切换、焦点陷阱、Esc 关闭并把焦点还给触发按钮。
- **响应式**：使用容器查询（`@container kaiqiao-root` / `kaiqiao-home`），跟随 DSH 主面板宽度而不是整个窗口宽度。
- **边界**：开窍只做单题/单概念；主页底部明确写出与 dsh-Grind 的分工。

## 运行与权限逻辑

- 前端请求带序号/会话 ID 守卫：切换课程、取消生成、提问流式返回、批改、重置小测时，旧请求不会覆盖新状态；离开课程会中止正在进行的导师请求。
- 生成取消后保留题目和图片；失败/取消在首页或当前页面给出明确反馈；主页记录加载失败可重试。
- 题目照片会先存入 DSH 附件服务，再以 `ImageBlock` 交给默认模型；不会在消息转换时被静默丢弃，附件被拒绝或服务不可用时会明确报错。
- 调用默认模型时尊重 planner/tutor 的 `reasoning_effort`（`none` 映射为 DSH 的 `off`），避免高推理档位耗尽输出预算；模型不支持该档位时回退到最低可用档位，遇到 `max-tokens` 截断会自动提高预算重试。
- 工具 `kaiqiao_lesson` 支持 DSH 运行取消信号（`signal`），并校验输入长度、图片 data URL 格式与大小；只做单题，不做整门课程规划。
- API 校验：请求体大小、JSON 格式、题目/追问长度、图片格式与大小、会话 ID 白名单；删除/读取不存在的会话返回 404。
- 会话存储对 ID 做白名单校验，避免路径穿越；写文件使用临时文件 + rename。
- 小测/结果/加载/空状态都有明确文案，避免把「没有记录」和「读不到记录」混在一起。

## 安装

在 DSH 插件页「添加插件」填：

```text
github:yongyih056-sudo/dsh-kaiqiao
```

或命令行：

```powershell
dsh plugin --profile desktop add github:yongyih056-sudo/dsh-kaiqiao
```

装完重启 DSH（或刷新页面）。左侧边栏会出现「开窍」；如果没有，点侧边栏的 **更多** 菜单把「开窍」固定回来。

## 开发

```powershell
npm install
npm run build:client
```

`client.js` 是构建产物，已提交；修改 `src/client/` 后重新构建即可。`src/client/styles.css` 是样式源，`npm run build:client` 会先用 `scripts/scope-css.mjs` 生成 `src/client/styles.js`（作用域前缀 + 容器查询），再打包；不要直接改 `styles.js`。

`app/` 是开窍的 API 端，由插件宿主半部挂到 DSH 的 `webServer` 上。它是**纯 Node HTTP handler**（无 Express、无 `app.listen`）；路由在 `app/server/app.mjs`，会话存储在 `app/server/store.mjs`。

不调用模型的边界检查：

```powershell
npm test
```

其中 `tests/api-validation.mjs` 覆盖 API 边界与会话存储，`tests/dsh-image-messages.mjs` 用模拟的 DSH 模型/附件服务验证题目照片确实以 `ImageBlock` 进入模型请求、重试时仍保留图片、推理档位正确映射与截断重试，以及附件失败不会被静默忽略。

## 与旧版的关系

- 旧的 `kaiqiao` skill 已移除；本插件是它的替代品。
- 旧的 `dsh-kaiqiao-sidebar` 插件（iframe 版）已从 profile 移除，仓库已归档。
- 旧的 `kaiqiao-skill` 仓库已归档。
- `app/README.md` 是早期独立运行版的说明，部分内容（8787、Express、手机扫码 relay）已不适用于现在的 DSH 插件形态。

## 许可

原开窍项目未声明许可证；本仓库为私有，未额外授权。
