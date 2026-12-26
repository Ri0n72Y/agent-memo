# DSH 会话记忆

此插件将当前 DSH 会话的轮次摘要写入 Agent Memo。DSH 原始会话日志仍由 DSH 管理。Memo 保存 TSP，插件在本机保存待确认草稿和会话压缩摘要。插件不会替换发给模型的原生对话历史。

## 兼容性

- 目标版本：DSH `0.3.0-rc.4`；插件声明兼容 `0.3.0-rc.4` 及以上版本。
- Node.js `^24.22.3` 或 `>=26.13.1`。
- Host、Client 和测试均使用 TypeScript。浏览器侧通过 DSH Client Module Loader 的 lazy-CJS factory 加载。
- 需要启用 MCP Manager、Credentials、LLM、Connection 和右侧栏的 DSH 配置。

## 安装前

- 部署包含 `POST /tsp/create` 的 agent-memo。自动保存只使用该接口；旧版服务会使草稿停留在待核对状态。
- 在 DSH 凭据管理中设置 `AGENT_MEMO_KEY`，使用 Memo 的 API Key 原值。请勿填入管理面板登录 Token。
- 如果已经手动添加过名为 `agent_memo` 的 MCP 服务，先移除重复配置。插件会随自身生命周期注册和注销该名称。
- 启用后会自动将普通会话的经历写入指定的私人 Memo。请只在个人、可信的 DSH 环境启用。每个 DSH 配置应使用独立的草稿目录。同一目录只允许一个 Host 持有写锁，冲突时第二个实例停止加载插件。退出后锁自动释放。切换账号前请先核对并处理旧草稿，避免新账号恢复旧稿。

## 工程结构

源码位于 `src/`，Host 入口为 `src/index.ts`，React Client 入口为 `src/client/index.ts`。记忆服务、会话事件、TSP 与前端组件分别维护。Host 输出至 `lib/`，Client 输出至 `dist/`，通过 package exports 加载。

## 构建与加载

```bash
(
  cd plugins/dsh-agent-memo
  pnpm install --ignore-workspace
  pnpm check
)
dsh plugin --profile web add "link:$PWD/plugins/dsh-agent-memo"
```

使用其他配置时将 `web` 替换为对应名称。上面的本地目录安装是 link：先在插件目录执行 `pnpm install`（会触发 `prepare`）再安装，DSH 不会替 link 目标自动执行构建。

分发构建产物时，在插件目录执行 `pnpm pack`。将生成的 tgz 安装到已有运行时依赖的 DSH 配置中，例如 `dsh plugin --profile web add "$PWD/dsh-agent-memo-0.2.0.tgz"`。包内已包含 Host、Client 和补丁，无需在目标机器编译源码。修改源码后重新构建并打包。

本插件位于仓库子目录，不能将仓库根目录直接作为插件安装。

远程部署时，将插件配置中的 `url` 改成 Memo 的 HTTPS API 源地址，不带 `/mcp`。默认地址 `http://127.0.0.1:3182` 指向 DSH Host 所在机器。

| 配置 | 默认值 | 含义 |
| --- | --- | --- |
| url | http://127.0.0.1:3182 | API 源地址 |
| credential | AGENT_MEMO_KEY | DSH 密钥引用 |
| graceSeconds | 60 | 草稿生成后自动保存的等待秒数，范围 1 至 86400 |
| directory | ~/.dsh/agent-memo | Host 本地文件夹，按 API 地址和凭据名分隔 |


重启对应 DSH 配置后使用。

## 使用

1. 调用 `mcp__agent_memo__ping_local` 核对连接。工具由 DSH 的 MCP Manager 从服务端发现。
2. 从右侧栏新标签页选择「会话记忆」。每个正常完成的主会话轮次使用本轮实际请求的模型生成一条第一人称草稿。中止、失败、子 Agent 和侧会话不会自动记录。仅记录启用插件后的轮次。
3. 草稿显示截止时间。在截止前点击编辑会暂停自动保存，点击保存提交当前版本，放弃只清除本地草稿。不打开面板也会自动保存。编辑中的文字暂存在当前标签页，关闭标签前请保存。Host 重启后会恢复待保存草稿和原截止时间。
4. 历史按 `dsh:<sessionId>` 读取，最新轮次在前。保存后模型基于已有摘要和新增经历增量压缩。历史内容有修订时，点击刷新后选择更新摘要，按原始 TSP 重算。会话摘要独立于 Task 摘要和按日期组织的日记。
5. 保存结果不确定时，先刷新核对。相同正文会自动对账，冲突时保留人工版本和草稿。需要修订已保存的 TSP 时使用 Memo 控制台。

模型调用会消耗所选模型的额度。生成草稿时输入本轮对话文本、工具名及成败，长文本保留首尾各 12000 个字符。插件不提取隐藏推理、工具参数或工具返回正文。用户或助手在对话正文中写出的敏感内容仍可能进入模型输入及摘要。

## 本地测试

在本目录运行 `pnpm test`。联调时使用独立测试数据库，检查编辑暂停、超时保存、切换会话、断线后对账以及旧版本并发写入。请勿在生产库创建验收记录。
