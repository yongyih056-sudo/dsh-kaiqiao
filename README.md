# dsh-kaiqiao

DSH 插件：在左侧边栏固定「开窍」入口，点击后在主区域用**原生 React 面板**打开开窍互动课。

开窍是 **dsh-Grind 的姊妹项目**：

- **开窍**：一道具体的题、一个卡住的概念、一张题目照片 → 可动手的互动讲解。
- **dsh-Grind**：整门课、整个板块的系统教学。

开窍不替代 dsh-Grind 的整门课程教学。它不启动 8787 服务；AI 互动演示使用受限的沙箱 iframe（禁网、无同源、不能访问宿主）运行，不嵌入外部页面。

## 它做什么

- 在 DSH 左侧边栏注册「开窍」面板。
- 在主区域渲染开窍的 React UI：写题目/概念/贴照片 → 生成互动课或 AI 互动演示 → 拖滑块/操作演示 → 问老师 → 小测 → 作业检查。
- 提供 `kaiqiao_lesson` / `kaiqiao_demo` Agent 工具：当用户只想弄懂一道具体的题时，Agent 可以直接生成互动课或 AI 互动演示；生成后告诉用户在「开窍」面板的「最近的问题」里打开。整门课/整个板块的教学请交给 dsh-Grind。
- 课程生成、导师对话、小测批改使用 **DSH 当前配置的默认模型**（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 `LLM_BASE_URL` / `LLM_API_KEY`；每次请求都会重新读取当前默认选择，在 DSH 设置里切换模型/推理档位后无需重启插件。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`（`auth: 'required'`），不再占用 8787 端口。

## 设计与体验

视觉和交互向 dsh-Grind 看齐，同时保留开窍自己的学习产品识别：

- **宿主主题**：颜色、字体、阴影、圆角使用 `--dsw-alias-*` / `--dsw-static-deepseek-*` 等 DSH 主题变量，并支持深色模式。
- **主页**：一个抬起的出题卡（26px 圆角、输入 17px、hover/focus 反馈）、「接着上次」继续行与只保留标题的「最近的问题」。
- **课程页**：左侧互动图 + 讲解与答案卡，右侧问老师；窄容器下问老师变为底部抽屉，题目操作条固定在面板底部。
- **自动演示**：点「演示」始终可用（即使系统开启「减少动态」）。演示会依次平滑扫过每个可调变量（最大值停留 → 最小值停留 → 回到起始值），带进度条、当前滑块高亮与脉冲光环；暂停/继续、重置、手动拖动、导师改值或切换课程都会正确接管。演示动效由用户主动触发且可暂停，因此保留；其他界面仍遵循减少动态。
- **AI 互动演示**：首页选「互动演示」，从题目生成自包含 HTML 演示（主图、滑块、分步提示），在沙箱 iframe 中播放；支持全屏、下载离线 HTML、重新生成和「改一改」。提示词、校验器与滑块主题来自 WeduBoard（AGPL-3.0，见许可）；生成预算 32k token、总时限 4 分钟、空闲 45 秒即判超时，生成后只做结构/脚本/离线安全校验，教学内容仍需核对。
- **生成实时进度**（来自 WeduBoard 创作面板的做法）：备课/做演示时，面板实时显示模型正在写的内容、已接收字数、平均速度与第几次请求；阶段条随模型步骤推进。超过时限或长时间无输出会明确报错并可重试，不会出现「时间在走但永远转不完」。
- **答案正确性：独立解题（开启推理）**：备课分两步且并行——快速 planner 写课程结构，同时另开一路**开启推理档位（high）**的独立解题，用完整输出窗口（32k token）把题重新解一遍；lesson 的最终 `answer` 与 `steps` 取自这一路（覆盖 planner 的猜测），校验项里会写明“答案与解题步骤来自开启推理的独立求解”。整节请求时限 240 秒（`KAIQIAO_LESSON_DEADLINE_MS`），planner 自己有 120 秒切片和最多 3 轮校验修正（含针对常见错误的修复提示）；`KAIQIAO_SOLVER=0` 可关闭解题通道，`KAIQIAO_SOLVER_EFFORT`（默认 high）与 `KAIQIAO_PLAN_EFFORT`（默认 none）可调推理档位。
- **模型 JSON 修复增强**：漏写结尾括号会自动补齐；忘记闭合 `solution` 导致 `visual/tutor/assessment` 被套进 `solution` 时，校验前会把它们提回 `lesson` 顶层；网络瞬断（连接超时/重置）自动重试一次，归类为 `llm_unreachable`。
- **重试不再提高推理档位**：所有备课/演示调用都用 `reasoning_effort: none`（映射到 DSH 的 `off`）。此前「难题重试时升到 low」会让思考模型把整个输出预算烧在隐藏推理上（实测一次重试 35 秒只产出 15k 字思考、0 字正文，接着 90 秒超时）。
- **模型 JSON 容错**：字符串里未转义的引号、裸换行/制表符、尾逗号、`<think>` 块和代码围栏会先自动修复再解析；仍失败才触发 JSON 重试。planner 提示词把必填的 `solution` 放到 `visual` 之前并要求完整闭合；自测题 `answer` 写成选项字母（A/B/C/D）时自动映射到对应选项文本。
- 诊断日志：`~/.dsh/kaiqiao/generation-debug.log` 记录每次模型调用的起止、分片类型计数、结束原因、校验错误与 JSON 解析失败原因（只有大小/类型/错误码，不记录题目、照片或模型答案；`KAIQIAO_DEBUG=0` 关闭）；演示的 `demo-debug.log` 会写明被拒 HTML 命中的具体片段。
- **手机拍照**：桌面端「图片 → 用手机拍」生成一次性二维码；手机和电脑连同一 Wi-Fi，扫码后直接调用后置摄像头拍照或从相册选图，照片自动传回并填入输入框。手机端菜单直接显示「拍照 / 从相册选」。首次使用若手机打不开链接，请确认 Windows 防火墙允许 Node/DSH 访问专用网络。
- **精简文字**：最近的问题卡片去掉封面图，只保留标题；首页说明小字、导师空闲副标题、舞台小标签/提示等已移除；问老师头像改为渐变「窍」+ 星芒。
- **小测**：面板内独立覆盖层，选项键盘方向键切换、焦点陷阱、Esc 关闭并把焦点还给触发按钮。
- **响应式**：使用容器查询（`@container kaiqiao-root` / `kaiqiao-home`），跟随 DSH 主面板宽度而不是整个窗口宽度。
- **边界**：开窍只做单题/单概念；整门课程的系统教学请用 dsh-Grind。

## 运行与权限逻辑

- 前端请求带序号/会话 ID 守卫：切换课程、取消生成、提问流式返回、批改、重置小测时，旧请求不会覆盖新状态；离开课程会中止正在进行的导师请求。
- 生成取消后保留题目和图片；失败/取消在首页或当前页面给出明确反馈；主页记录加载失败可重试。
- 题目照片会先存入 DSH 附件服务，再以 `ImageBlock` 交给默认模型；不会在消息转换时被静默丢弃，附件被拒绝或服务不可用时会明确报错。
- 调用默认模型时尊重 planner/tutor 的 `reasoning_effort`（`none` 映射为 DSH 的 `off`），避免高推理档位耗尽输出预算；模型不支持该档位时回退到最低可用档位，遇到 `max-tokens` 截断会自动提高预算重试。
- 默认模型动态跟随：`MODELS`、`/api/kaiqiao/health` 的 `models` 与 `llmLocal` 均按当前 selection 计算；`llmLocal` 不再依据旧 `app/.env` 的 `LLM_BASE_URL` 误报。
- 启动去重只处理带 `instant === true` 或明确 `templateId` 的现成课记录；仅标题相同的用户自建课程不会被复用、合并或删除。
- 取消与超时：DSH 流式/非流式调用都有插件侧 `timeoutMs` 与 `AbortSignal` 控制；另有**空闲超时**（默认 45 秒没有任何分片就中止，推理模型的思考分片也算活动）和**总时限**（整节备课 150 秒、互动演示 240 秒、作业检查 120 秒，校验重试、JSON 修复与预算提升都算在内）；超时返回 `llm_timeout` 并在面板给出可重试的提示，`/lesson`、`/demo` 另有响应层兜底定时器保证流一定结束。时限可用 `KAIQIAO_LESSON_DEADLINE_MS` / `KAIQIAO_DEMO_DEADLINE_MS` / `KAIQIAO_HOMEWORK_DEADLINE_MS` 调整，planner 空闲超时可用 `KAIQIAO_PLAN_IDLE_MS` 调整；`/lesson`、`/ask` 与工具在创建/保存前检查取消；DELETE 会中止并等待在途请求（有上限），并用删除墓碑阻止已删会话被迟到的保存复活（`store.saveSession` 同样拒绝已删 id）；非流式 `/ask` 也传入取消信号。
- 工具 `kaiqiao_lesson` 支持 DSH 运行取消信号（`signal`），并校验输入长度、图片 data URL 格式与大小；调用卡片 `presentCall` 的 `rawInput` 不会带出 `imageDataUrl`；只做单题，不做整门课程规划。
- 视觉课程生成：提示词要求 controls 绑定舞台数据；planner 对所有交互工具做舞台数值响应探针（默认值 vs 每个控制极值），舞台不动就重试；旧版 `place_value` / `vertical` 的常量配置在渲染时绑定到 controls。
- AI 互动演示：`/api/kaiqiao/demo` 生成自包含 HTML；服务端只做静态校验（禁外部资源、网络、导航、存储，脚本只做语法解析，不执行模型代码），客户端用 `sandbox="allow-scripts"` + 严格 CSP 的 iframe 播放。提示词/校验器来自 WeduBoard（AGPL-3.0）；完整 HTML 文档会先归一化为片段，模型输出预算 32k token（与 DSH 输出上限一致），总时限 4 分钟，空闲 45 秒判超时。
- API 校验：请求体大小、JSON 格式、题目/追问长度、图片格式与大小、会话 ID 白名单；`hint` ≤ 500 字；`varValues` 只允许当前课程 `contract.vars` 的 id 且值为有限数字；小测 `answers` 只允许题目 id、单值 ≤ 2000 字且总量 ≤ 32KB；`learnerId` 为 ≤ 64 字短字符串。超限/非法返回 400。旧的 `alt` / `previousSpec` 字段未实现，已从 API 忽略。删除/读取不存在的会话返回 404。
- 自检接口：`POST /api/kaiqiao/selftest`，默认关闭；设置环境变量 `KAIQIAO_SELFTEST=1` 后可用，全局 10 秒最多一次。旧的无 signal `GET` 形式已移除。
- 会话存储对 ID 做白名单校验，避免路径穿越；写文件使用临时文件 + rename。
- 小测/结果/加载/空状态都有明确文案，避免把「没有记录」和「读不到记录」混在一起。
- 题目照片依赖 DSH 附件服务（桌面版默认提供）；当前插件把 `attachments` 声明为必需注入，缺少该服务的自定义组合不会激活插件。
- 手机拍照 relay：一次性 token（10 分钟）、监听 `0.0.0.0` 随机端口（靠一次性 token 保护）、只提供拍照页与单次上传；上传限制为真实图片 data URL 且 ≤12MB（校验文件头）；桌面端通过受认证的 `/api/kaiqiao/relay` 领取一次，关闭弹窗或卸载插件会关闭服务。手机与电脑需在同一 Wi-Fi；手机页不依赖 DSH 登录。

## 安装

在 DSH 插件页「添加插件」填：

```text
github:yongyih056-sudo/dsh-kaiqiao#v1.4.2
```

或命令行：

```powershell
dsh plugin --profile desktop add github:yongyih056-sudo/dsh-kaiqiao#v1.4.2
```

当前版本 `1.4.2`，要求 DSH `^0.4.0-rc.1`（`package.json` 的 `engines.dsh`）；若插件页提示版本不兼容，请先升级 DSH。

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

测试全部使用模拟模型/附件服务，不发起真实模型调用：

- `tests/api-validation.mjs`：API 边界与会话存储。
- `tests/dsh-image-messages.mjs`：题目照片以 `ImageBlock` 进入模型请求、重试保留图片、推理档位映射与截断重试、附件失败不静默忽略。
- `tests/calc-safety.mjs`：导师 `calc` 白名单/上限/恶意表达式回归。
- `tests/verification.mjs`：planner 结构/表达式校验与答案启发式检查。
- `tests/planner-retry.mjs`：校验异常转重试、答案命中时 `checks_failed`。
- `tests/lifecycle.mjs`：动态默认模型、启动去重安全、输入边界、selftest、超时/取消、DELETE 与在途请求竞态，以及临时 fixture 的 `npm pack` 内容检查（确认 `.env`/`data`/legacy 文件不会被打包）。
- `tests/generation-guard.mjs`：卡死类回归——流停住时按空闲超时快速失败、预算提升不越过总时限、`/lesson` 与 `/demo` 在时限内必定以 `error` 事件结束、实时进度（字数/预览/速度/请求次数）确实到达客户端。

`npm pack --dry-run` 可用于发布前人工核对：`files` 只列出运行时路径，另有 `.npmignore` 兜底排除 `.env`、`data` 与旧版 standalone 文件。

## 与旧版的关系

- 旧的 `kaiqiao` skill 已移除；本插件是它的替代品。
- 旧的 `dsh-kaiqiao-sidebar` 插件（iframe 版）已从 profile 移除，仓库已归档。
- 旧的 `kaiqiao-skill` 仓库已归档。
- `app/README.md`、`app/docs/`、`app/.env.example`、`app/package.json` 是早期独立运行版的遗留文件，部分内容（8787、Express、手机扫码 relay）已不适用于现在的 DSH 插件形态；它们保留在仓库作历史参考，但不会进入 npm tarball。

## 许可

本仓库包含来自 [WeduBoard](https://github.com/wy51ai/weduboard) 的 AGPL-3.0 代码/提示词（互动演示的提示词、校验器与滑块主题），因此整体按 **GNU Affero General Public License v3.0** 分发；详见 [LICENSE](LICENSE) 与 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。如果你分发或通过网络提供本插件，需要遵守 AGPL-3.0，向使用者提供对应源码。
