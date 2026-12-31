# DeepSeek Harness 0.3.0-rc.4 草稿接入核查

2026-12-31 · 只读核对上游 [`dsh-v0.3.0-rc.4`](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.3.0-rc.4) 的公开文档和源码，标签对应 [`22a53e17f6b4`](https://github.com/deepseek-ai/deepseek-harness/commit/22a53e17f6b4c38096bfa655da76c46f2f9887b3)。未启动宿主、读取个人会话、安装插件或发送消息。

**目前继续由用户确认复制。** 该版支持带草稿修订号的可撤销插入，值得在隔离环境做插件探针。仅移动光标不会改变修订号。公开输入接口也未提供同时比较项目、会话、轮次和选区再写入的事务，不能只靠修订号保护原稿。

## 已核对的能力和限制

| 环节 | 源码或文档依据 | Heimdall 应如何处理 |
| --- | --- | --- |
| 读取草稿 | [会话 UI](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/README.zh.md#shell-and-standard-props) 提供 `useInput` 和 `inputActions`。[InputState](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/contract/input.ts#L299-L320) 含草稿、修订号、阶段、引用和附件 ID。草稿文本是剪贴板表示，引用会展开。 | 只对已绑定的普通纯文本输入尝试合并。有命令、引用、附件、引文或不能确定表示一致时，保留复制。禁止用 `setDraft` 覆盖原稿。 |
| 选区和写入 | [InputActions](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/contract/input.ts#L260-L288) 的 `captureInsertion()` 取 [起止位置与修订号](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/contract/draft-editor.ts#L7-L12)。[`insertText`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/input/facade.ts#L182-L191) 同步检查冻结、释放和内容修订号。仅[移动选区](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/input/facade.ts#L245-L255)不增加修订号。[编辑器](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/src/client/input/editor/runtime.ts#L287-L323) 会替换指定区间并形成一次撤销，缺失选区时回退到末尾。 | 预览、确认两次取选区，核对起止位置、原文、修订号和阶段。首次只考虑零宽光标，非空选区先请用户指定插入点。不能把文本长度当作结构化编辑器坐标。写入返回 false 就停，成功后还需回读，不自动重试。 |
| 项目、会话、助手和轮次 | [SessionSummary 与 SessionBinding](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/api/session-controller/src/client/sessions/service.ts#L27-L110) 提供会话 ID、可选工作目录等。[Agent 注册](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/agent/src/index.ts#L513-L522) 要求 Agent ID 与会话 ID 相同。[openTurn](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/client/ui-conversation/README.zh.md#conversation-assembly) 仅在已加载且未结束的轮次可用。 | 授权时绑定具体项目和主会话。标题、目录简称、后台仍保留的绑定都不能证明它仍在前台。确认前复核当前绑定和轮次事件，核验不了项目或事件有缺口就停。两个时点的 `openTurn` 都为空也不能排除中间已跑完一轮。 |
| 提交与回执 | [Session Controller](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/api/session-controller/README.zh.md#L47-L51) 可用请求 ID 和消息来源的 `rpcId` 关联宿主提交。[会话事件](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/packages/core/session/src/types.ts#L265-L292) 包含轮次边界和 `user/message`，后者也可能来自合成上下文。[Agent.steer](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/subsystems/core.zh.md#L107-L114) 可唤醒空闲任务。 | 复制、草稿写入、队列接收各记自己的结果。只有目标会话与轮次、人工消息来源、消息身份及最终内容都能对应，才记录进入会话。手工粘贴可能没有可关联的请求 ID，归属不明就保留待核对。首版不调用提交或唤醒方法。 |

## 下一步只在隔离环境验证

按[官方插件教程](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/user/develop/basic/index.zh.md)准备同标签的独立上游源码目录、临时配置和两个一次性会话。Web 与桌面端分别验收，禁止挂接日常会话。只在测试插件实现后执行，当前 Windows 语音复测可跳过这一步。

1. 先只读观察工作区、当前主会话、切换和轮次事件。确认插件能识别失焦、后台保留会话和断线重连，检查是否能区分普通文本与引文。缺一项就停留在复制。
2. 在测试环境预览空稿和已有「保留这行」的纯文本。取消后原文、选区不变。确认后只插一次，撤销一次还原。只移动光标、改字、选中文字、换工作区或会话、换轮、重连时，旧确认调用插入次数均应为零。
3. 只记录版本、平台、场景、调用次数和通过与否，不保存草稿与个人标识。送达回执先用隔离夹具回放，真实消息投递仍未验收。后续安排见[宿主探针](mvp-and-competition.md#interfaces)。
