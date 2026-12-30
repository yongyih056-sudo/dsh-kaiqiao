# 开窍 KaiQiao

在 DSH 左侧边栏固定「开窍」入口，点击后在主区域用原生 React 面板打开开窍互动课。

当前版本 1.4.2，要求 DSH `^0.4.0-rc.1`（`engines.dsh`）。

- 输入题目、概念或照片，生成可拖动的互动课。
- 生成实时进度（借鉴 WeduBoard 创作面板）：备课/做演示时面板实时显示模型正在写的内容、已接收字数、平均速度、第几次请求，以及「还在等第一个字 / 模型暂时没有新输出」提示；阶段条随步骤推进。
- 独立解题通道（solver，默认开启）：与 planner 并行，开启推理（默认 high，32k 输出窗口）重新解一遍题，答案与步骤覆盖 planner 的 solution；测试照片连续多次给出正确 HF=2（约 75–120 秒，思考越长越慢）；`KAIQIAO_SOLVER=0` 关闭。
- JSON 修复：补全缺失的结尾括号；把误套进 solution 的 visual/tutor/assessment 提回 lesson；网络瞬断自动重试一次。
- 重试始终用 `reasoning_effort: none`：升档会让思考模型把输出预算全花在隐藏推理上（实测 15k 字思考、0 字正文、随后超时）。
- 模型 JSON 容错：未转义引号、字符串内裸换行/制表符、尾逗号、`<think>` 块、代码围栏先自动修复再解析；`solution` 在提示词骨架里排在 `visual` 之前并强调必须完整闭合；自测题字母答案（A/B/C/D）映射到选项文本；`answer` 缺失等单点错误只做一轮修正。
- 诊断日志 `~/.dsh/kaiqiao/generation-debug.log`（起止/分片计数/结束原因/校验错误/JSON 失败原因，不含用户内容；`KAIQIAO_DEBUG=0` 关闭）；演示被拒时写明命中的禁用片段。
- 不会无限转圈：模型调用有**空闲超时**（45 秒无任何分片即中止，思考分片也算活动）与**总时限**（备课 150 秒、互动演示 240 秒、作业检查 120 秒，校验重试、JSON 修复、预算提升都计入）；超时返回 `llm_timeout`，面板给出可重试提示；客户端另有 170 秒 / 270 秒看门狗兜底。时限可用 `KAIQIAO_LESSON_DEADLINE_MS`、`KAIQIAO_DEMO_DEADLINE_MS`、`KAIQIAO_HOMEWORK_DEADLINE_MS`、`KAIQIAO_PLAN_IDLE_MS` 调整。
- 互动演示：始终可用（含系统「减少动态」）；依次平滑扫过所有可调变量，带进度条、当前滑块高亮与脉冲光环；支持暂停/继续、重置、后台自动暂停，手动拖动、导师改值或切换课程会停止演示。
- AI 互动演示：首页选「互动演示」，从题目生成自包含 HTML 演示（主图、滑块、分步提示），在沙箱 iframe 中播放；支持全屏、下载离线 HTML、重新生成与「改一改」；服务端只做静态安全校验，不执行模型代码。提示词、校验器与滑块主题来自 WeduBoard（AGPL-3.0）；生成预算 32k token、总时限 4 分钟、空闲 45 秒判超时。
- 舞台跟随：提示词要求 controls 绑定舞台数据；planner 对所有交互工具做舞台数值响应探针（默认 vs 控制极值），舞台不动则重试；旧版 place_value / vertical 常量配置在渲染时绑定到 controls。
- 手机拍照：桌面端「用手机拍」生成一次性二维码；手机与电脑同一 Wi-Fi，扫码后调用后置摄像头拍照或从相册选图，照片经局域网 relay 自动传回输入框；手机端直接显示「拍照 / 从相册选」。relay 使用 10 分钟一次性 token、监听 0.0.0.0 随机端口、校验图片文件头，上传限制 12MB，桌面通过受认证 API 领取一次。
- 界面精简：最近的问题卡片去掉封面图，只保留标题；首页说明小字、导师空闲副标题、舞台小标签/提示已移除；问老师头像改为渐变「窍」+ 星芒。
- 课程生成、导师对话、小测批改使用 DSH 当前配置的默认模型（`ctx.llm` + `ctx.agentDefaultModel`），不需要单独的 API Key。每次请求读取 live selection，切换默认模型后下一次请求即生效；`MODELS`、`/api/kaiqiao/health` 的 `models`/`llmLocal` 也按当前 selection 计算。
- 学习记录保存在 `~/.dsh/kaiqiao/`。
- API 挂在 DSH 自己的 Web 服务下：`/api/kaiqiao/*`，不占用 8787 端口。
- 手机传图：可使用 DSH 的 `dsh-webui-mobile` 插件在输入栏直接传图；开窍面板内也支持原生相册/拍照选择。
- 启动去重只作用于 `instant === true` 或带明确 `templateId` 的现成课；仅标题相同的用户自建课程不会被复用或删除。
- 输入边界：`hint` ≤ 500 字；`varValues` 只允许当前课程 `contract.vars` 的 id 且值为有限数字；小测 `answers` 只允许题目 id（单值 ≤ 2000 字、总量 ≤ 32KB）；`learnerId` ≤ 64 字。非法输入返回 400。`alt`/`previousSpec` 已不再使用并被忽略。
- 取消/超时：DSH 调用带插件侧 `timeoutMs`、空闲超时与 `AbortSignal`；`/lesson`、`/demo` 另有响应层兜底定时器，到时限必发 `error` 事件并结束流；`/lesson`、`/ask` 与工具在创建/保存前检查取消；DELETE 会中止并等待在途请求（默认最多 3 秒，可用 `KAIQIAO_DELETE_WAIT_MS` 调整），并用删除墓碑阻止已删会话被迟到的保存复活（`store.saveSession` 也会拒绝已删 id）；非流式 `/ask` 同样传取消信号。
- 自检：`POST /api/kaiqiao/selftest`，默认关闭；`KAIQIAO_SELFTEST=1` 开启后全局 10 秒最多一次。旧 `GET` 已移除。
- 打包：`files` 只包含运行时路径（`index.js`、`client.js`、`cordis.patch.yml`、`locale/*.json`、`icon.svg`、`docs/DETAIL.md`、`app/server/**`）；`.npmignore` 兜底排除 `.env`、`data` 与旧版 standalone 文件。
- 题目照片依赖 DSH 附件服务；当前 `attachments` 为必需注入。
