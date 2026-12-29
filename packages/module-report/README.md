# 模块关系与测试覆盖

在仓库根目录使用 Node 26 和项目指定的 pnpm。根目录安装依赖后，运行 `pnpm report:modules` 导出 `dist/module-report/modules.md`，无需构建、数据库或 DSH 依赖。

首次统计覆盖率前先运行 `pnpm --dir plugins/dsh-agent-memo install --frozen-lockfile`。运行 `pnpm report:coverage` 会构建管理端、Host 和插件，运行已有单元测试与集成测试，重新生成关系图，并在同一目录输出以下文件。

- `coverage.md` 列出执行文件的行、分支、函数覆盖率与未进入统计的候选文件。
- `core.lcov` 和 `dsh.lcov` 可供 LCOV 工具读取，路径分别相对仓库根目录和插件目录。

只使用命令成功后的结果。图基于 TypeScript 中的静态声明，Cordis 识别字面量 inject、ctx.provide 和 HTTP dispatch，DSH 展示本地静态导入。它们不表示完整运行时调用链。覆盖率按 Node 实际执行的文件统计，排除测试夹具和重复打包的 Host，不包含浏览器交互、真实模型和隔离 SurrealDB 验收。连接器测试使用旧存储夹具，不能据此判断生产事务已覆盖。
