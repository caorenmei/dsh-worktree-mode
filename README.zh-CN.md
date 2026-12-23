# Git 工作树（`@caorenmei/dsh-worktree-mode`）

[![CI](https://github.com/caorenmei/dsh-worktree-mode/actions/workflows/ci.yml/badge.svg)](https://github.com/caorenmei/dsh-worktree-mode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md)

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的「标准模式」提供 **本地 / 工作树** 下拉框（选「工作树」时额外显示 **基准分支** 下拉），在发送首条消息时进行**不可跳过的分支名确认**，并以**原子事务**创建 Git 工作树。

项目采用严格 TypeScript 编写（Host 与浏览器端两个独立 tsconfig 程序隔离检查），产出带 `.d.ts` 类型声明的 ESM Host 代码和 `__ModuleLoader__` 浏览器 lazy-CJS 产物；运行配置通过 `@deepseek-ai/schemastery` 的 `Config` schema 校验，可在「插件」页面直接编辑。

## 功能特性

- **不新建 Agent 模式/预设**：模式下拉仍是原生预设列表（标准模式、聊天模式等），预设数量和条目完全不变。
- **模式按钮右侧的工作位置与基准下拉框**（仅在 **标准模式** 且处于 **空白新会话** 时显示）：
  1. **`本地 / 工作树`** —— 默认 **`本地`**。选「本地」不改动任何分支或目录。
  2. **`基准：<分支>`** —— **仅当选中「工作树」时显示**（选「本地」时不显示）。这是新分支从这里拉出的**基准分支 `from`**（默认当前 `HEAD`）。列出当前 `HEAD`、本地分支、远程默认分支以及按 remote 分组的远程分支，支持搜索与键盘上下键导航。
  - 切到「本地」会隐藏基准下拉（同会话内之前选过的基准会记住，切回「工作树」自动恢复），且**绝不会在本地执行 `git checkout`**。
  - 工作区**不是 Git 仓库**时，`工作树` 选项禁用并写明原因，基准分支下拉始终隐藏；切到「聊天模式」等非标准预设时工作位置与基准下拉框都隐藏。
- **不可跳过的首消息分支名确认**：
  - 选中「工作树」后发送首条消息时，消息被挂起在 `agent.runMaintenance` 里（**尚未写 `turn/start`，尚未调用主对话模型**），由一次轻量 LLM 调用根据首条消息生成建议分支名候选。
  - 弹窗显示可点选的候选列表（支持 **`换一批`** 重新生成）和带实时 Git 规则校验的可编辑输入框。
  - **只有两个出口，没有跳过按钮**：
    - **`确认创建`**：执行原子创建。创建过程中弹窗不关闭；失败时原位显示错误并自动回滚，可改名字后重试；弹窗**只在原子事务真正提交成功后关闭**。
    - **`取消`**（同样包括右上角 ×、Esc、点击遮罩）：中止并回滚正在进行的创建，**只撤回这一条挂起消息**，把文本退回输入框草稿，**绝不写 `turn/start`**。其他来源排队的消息绝不被误吞。
  - 不会超时自动确认，也**绝不会静默创建工作树或静默在原目录执行**——即使在极端漏拦截的 `pre-step` 兜底分支，也只会拒绝该步骤并通过草稿恢复通道把文字退回输入框。
- **取消后保持工作树布防（无底部额外状态条）**：
  - 输入框上方**不再渲染任何额外状态条**，由下拉框本身展示工作位置与（工作树模式下的）基准分支。
  - 取消后该会话在 Host 上仍保持工作树布防，这样你修改退回的草稿后直接重发会再次进入分支名确认弹窗，而不是悄悄改为本地执行。
- **兼容计划模式（`/plan <需求>` 与先开计划模式再发消息）**：
  - 同时支持 `/plan <需求>`（内部通过 `agent.steer` 把首消息放进 `inbox.next-step`）以及先开启计划模式开关再正常发送首条消息。被 steer 的用户消息会在随后的 `wakeDriver` 之前被同步暂取出并挂起在 `runMaintenance` 中——**确认前绝不写 `turn/start`**。
  - 点「确认创建」会原子创建工作树并切换会话实时工作目录，然后才把用户消息（连同计划模式通知）放回 inbox 放行——**首条消息在新工作树内以计划模式正常开始**（模型收到计划指导与 `exit_plan_mode`）。
  - 点「取消」只把用户提示词文本退回草稿（不会把计划切换通知混进草稿），同时清理随本次提交附带的切换通知避免触发空转回合，并保持工作树布防。计划模式开关本身保持你的原设置不变。
- **目录由内置服务决定 + 原子创建 + 更新实时工作目录**：
  - 复用官方 `@deepseek-ai/dsh-experimental-worktree`（`ctx.worktrees`）服务。目录池完全由内置 `worktree` 行的 `directory` 配置决定（默认 `.agents/worktrees`），本插件不硬编码目录。
  - 外层原子事务：前置断言分支与目标目录/登记事先不存在（因此回滚**绝不会误删你原有的分支或目录**）、按仓库 git common dir 互斥串行、调用 `worktrees.create`（建分支 → 建 worktree → `workingDirectory.set`），失败或取消时用独立 30 秒超时信号做补偿回滚并复核残留。
  - 成功后内置服务已完成 `workingDirectory.set`，随后才放行首条消息——首条系统提示与所有 shell/文件工具的 cwd 都在新工作树内。`session.header.cwd` 初始元数据按 DSH 设计保持不变，侧边栏仍把会话归在原项目分组下。
- **侧边栏工作树图标与悬停详情**：
  - 在工作区会话行尾部显示非交互工作树图标（`sidebar.session.row.trailing`），并在悬停卡片中显示分支与路径（`sidebar.session.row.hover`）。
  - **非工作树会话行对齐显示本地小图标**：所有非工作树会话行在同一尾部位置显示 13px 弱化中性色本地文件夹小图标（不抢工作树图标的强调色），悬停 tooltip 显示「本地工作目录」及本地路径；两种图标严格互斥，让每一行都有对齐的位置图标。悬停卡片仍只为工作树行附加文字行。
  - 只通过 `useSessions` 读取被动的会话摘要投影（`worktree` 和 `workingDirectory`），**从不 `bind` 或 `retain`** 任何会话；刷新页面后依然准确。
- **会话菜单「删除工作树」（确认后同时归档会话）**：
  - 通过官方现代数据驱动菜单接口 **`ctx.contextMenus.register({ target: 'session', ... })`** 注册（非 legacy 槽位），在工作区会话行的 `···` 菜单按钮与右键菜单中出现。**仅当会话当前工作目录位于记录的工作树内时显示**（与侧栏工作树图标的显隐条件完全一致）；`resolve` 同步返回结果，不占用菜单异步解析时间预算。
  - 点击红色危险项 `删除工作树` 会弹出提示卡片，展示客观状态字段：分支、目录、基线分支，以及明确的合并状态——**未合并时注明 `未合并到基线分支`**（附未合并提交数）、**已合并时注明 `已合并到基线分支`**（基线不可用时如实说明未确认合并状态），并列出工作树是否有未提交/未跟踪文件。文案为状态事实陈述，不写恐吓式丢失警告。
  - 点击确定（`删除工作树`）按严格顺序执行：若有正在执行的任务先停止并等待收敛 → 若会话实时目录在 worktree 内则先切回源仓库根目录（官方 `worktrees.exit` / `workingDirectory.set`）→ 删除 worktree 目录与 git 登记（`git worktree remove --force` + `worktree prune`，**绝不删除 Git 分支**）→ 通过官方客户端工作区控制器**归档该会话**（`archiveSession(sessionId, { stopActivity: true })`）。
  - **分支保留、会话历史保留**（归档后可在已归档会话列表查看；日后取消归档时工作目录已在源仓库），成功后通过内置 `contextMenus.notify` 弹出轻量提示；失败时弹窗不关闭并原位显示错误原因。

## 版本兼容与插件共存

- `engines.dsh`：`^0.3.0-rc.4`（按 DSH 预发布 SemVer 规则覆盖 `0.3.0-rc.4` 到 `0.3.x` 兼容版本）。
- 需要 `PATH` 中有支持 `git worktree` 的 `git`。
- **第三方 `dsh-task-worktree`**：
  - **单独安装本 Bundle 时**：如果你的 profile 另有 `dsh-task-worktree` 行，本 Bundle 自己的 `cordis.patch.yml` 会在独立 Bundle 启用期间将其覆盖为 `disabled: true`；在插件页关闭或移除这个独立 Bundle 会撤销该覆盖并恢复它。
  - **通过 `my-dsh-plugins` 合集安装时（本机当前方式）**：合集 `my-dsh-plugins`（v0.2.0+）通过 `link:../dsh-worktree-mode` 依赖本包，并在合集自己的 `cordis.patch.yml` 里统一挂载 `worktree`（内置服务行）与 `worktree-mode` 行，同时把 `dsh-task-worktree` 随合集安装但设为 `disabled: true`。此时 profile 里**只安装 `my-dsh-plugins` 合集**（不要同时再单独安装本插件的独立 Bundle，否则 `worktree` / `worktree-mode` 行重复冲突）。需要切换时可在插件页先停用 `worktree-mode` 行再手动启用 `dsh-task-worktree` 行；关闭或移除整个合集则所有这些行一起停用/卸载。
- **不要与官方 `forge-bundle` 或 `tool-worktree` bundle 同时开启**：它们同样插入 `id: worktree` 行（导致 Loader 重复行冲突）并带各自的首消息 worktree 逻辑。

## 安装

### 0. 通过 `my-dsh-plugins` 合集安装（当前本机安装方式）

本插件已收录进 [`caorenmei/my-dsh-plugins`](https://github.com/caorenmei/my-dsh-plugins)（`dependencies` 中以 `link:../dsh-worktree-mode` 引用，行 `worktree` 与 `worktree-mode` 由合集的 `cordis.patch.yml` 挂载）。通过合集安装步骤：

1. 将 `my-dsh-plugins` 和 `dsh-worktree-mode` 作为同级目录克隆，分别在 `dsh-worktree-mode`（生成 `lib/`）和 `my-dsh-plugins` 目录下执行 `pnpm install`。
2. 在插件页「添加插件」（或 `plugin_manager` `install_bundle`）中**只添加合集** `link:<路径>/my-dsh-plugins`。
3. **不要**再单独添加本插件的独立 Bundle，否则 `worktree` / `worktree-mode` 行重复会导致冲突。

下面的独立安装说明仅在**不通过 `my-dsh-plugins`** 安装本插件时适用。

### 1. 本地 `link:` 独立安装（开发）

构建需要 Node `^24.22.3 || >=26.13.1`（与官方 DSH 自身的 Node 引擎范围一致）和 pnpm 11：

```sh
git clone https://github.com/caorenmei/dsh-worktree-mode.git
cd dsh-worktree-mode
pnpm install   # prepare 脚本会自动执行构建
# 或显式执行：pnpm build
```

在 DSH **插件 → 添加插件** 中填入包根目录的本地链接路径：

```text
link:D:/path/to/dsh-worktree-mode
```

- 请保留该被链接的源码目录，不要移动或删除（`link:` 直接引用此目录）。
- 本地 `link:` 前 `lib/` 已构建好，安装时无需触发任何构建脚本审批。

### 2. 从 GitHub 安装

在 **插件 → 添加插件**（或通过 `plugin_manager` 的 `install_bundle`）中使用 GitHub 仓库地址（如 `https://github.com/caorenmei/dsh-worktree-mode` 或 `github:caorenmei/dsh-worktree-mode`）：

- `package.json` 声明了 `prepare`（运行 `npm run build`），pnpm 在从 Git 安装包时会执行 `tsdown` 生成 `lib/`。
- pnpm 默认拦截 Git 依赖的构建脚本：当 DSH 插件管理器提示待批准构建脚本时，请批准本插件的 `prepare`（或在 `plugin_manager` 中显式批准 `approvedBuilds`）。
- `exports["./client"]` 指向 `./lib/client.js`，同时声明了 `dsh.client`（浏览器名册发现）和 `dsh.bundle.patch`（Loader patch 层）。

## 配置说明

### 本插件行 `worktree-mode` 的 `config`

可在 DSH **插件** 设置页编辑（由导出的 `Config` schema 驱动），也可在 profile patch 中覆盖。**注意非 insert 覆盖会替换整份 `config`，请写全需要的字段。**

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `candidateCount` | number | `4` | 弹窗显示的建议分支名数量（收敛范围 2–8） |
| `branchPrefix` | string | `''` | 建议分支名的可选统一前缀（留空不加前缀） |
| `timeoutMs` | number | `20000` | 单次命名 LLM 调用超时（毫秒，收敛范围 5,000–90,000） |
| `maxInputChars` | number | `4000` | 送入命名模型的首条消息最大字符数（收敛范围 500–32,000） |
| `fetchRemote` | boolean | `false` | 当基准为 `refs/remotes/` 下的远程跟踪分支时，创建前是否先 `git fetch` |
| `worktreeInclude` | boolean | `true` | 原子创建提交后按源检出根目录 `.worktreeinclude` 把命中的 gitignored 本地文件复制进新工作树 |
| `provider` / `model` | string | 未设置 | 可选指定命名用的 LLM provider / model（必须成对设置）；默认用会话模型或全局默认模型 |

### `.worktreeinclude` 本地文件自动带入协议

兼容通用的 **`.worktreeinclude`** 跨工具协议（Claude Code Desktop / paseo / JetBrains / worktrunk 生态共用同一份文件）。在**仓库根目录**放一份可提交共享的 `.worktreeinclude`：

```gitignore
# 每个新工作树都要带上的本地环境与证书
.env
.env.local
certs/
packages/*/config.local.json
!packages/api/config.local.json
```

- **规则匹配**：直接使用 **Git 引擎**执行 gitignore 语法（忽略空行与 `#` 注释、支持 UTF-8 BOM 与 CRLF；无斜杠模式匹配任意深度，以 `/` 开头或中间带 `/` 相对仓库根，支持 `*`、`?`、`[...]`、`**`、末尾 `/` 目录模式以及按顺序生效的 `!` 排除）。**与 `.gitignore` 相同的父目录规则**：一旦目录整体模式（如 `certs/`）匹配了目录本身，其下子项不能再被 `!` 取反排除；想按子文件排除时应写 `certs/*` 再配 `!certs/skip.pem`。
- **复制的双重条件**：文件必须同时满足 (1) 命中 `.worktreeinclude` 规则，且 (2) 在源检出中是**未跟踪且被 git 忽略**的文件（通过 `git ls-files` 与 `git check-ignore` 双重判定）。**被跟踪的文件永不复制或覆盖**；没被清单列出的忽略文件也绝不复制；像 `node_modules/` 这种整体忽略的大目录，除非清单明确点名或写到其内部路径，否则不会去遍历复制。
- **源与时机**：从源检出（`repositoryRoot`）读取清单并复制文件内容；时机在原子创建事务提交成功、`workingDirectory.set` 完成之后——因此首轮模型开始执行时本地 `.env` 与配置已在工作树内就位，且复制过来的文件依然受 `.gitignore` 忽略（`git status` 保持干净）。
- **安全边界与上限**：
  - `.worktreeinclude` 本身必须是普通文件（符号链接形式的清单视为不存在）。
  - **绝不覆盖**新工作树里已存在的文件或符号链接；目标父目录若含符号链接一律跳过不顺着写；路径不得逃出仓库根且绝不触碰 `.git` 目录；源文件若是符号链接，仅在解析目标仍在源检出内且不在任何 `.git` 目录内时复制其目标内容。
  - 批量上限：**最多 1,000 个文件、合计最多 100 MiB**——任一上限超出即整批跳过并记警告。
  - **绝不影响 worktree 创建结果**：复制发生在原子事务提交成功之后，任何复制失败、超限或异常都不会回滚已建好的工作树、也不会阻断首回合执行，只写入日志与 `poll.includes` 报告（每个会话含 `copied`、`skippedExisting`、`skippedUnsafe`、`failed`、`limitExceeded` 字段）。如需关闭，把行配置中的 `worktreeInclude` 设为 `false`。

### 内置 `worktree` 行的目录池与归档回收

目录池位置和归档回收属于内置 `@deepseek-ai/dsh-experimental-worktree` 行（id 为 `worktree`）。如需修改，在 profile 的 `cordis.patch.yml` 覆盖其 `config`（同样会整份替换 `config`）：

```yaml
- id: worktree
  name: '@deepseek-ai/dsh-experimental-worktree'
  config:
    directory: .agents/worktrees   # 仓库内相对目录（默认 .agents/worktrees）
    retainOnArchive: false         # false：归档时回收干净且无其他会话引用的自建 worktree 目录（分支保留）
```

## 使用须知与限制

1. **Windows 沙箱权限**：在「工作区内修改」（`workspace-write`）下，在仓库目录池里创建工作树和写文件通常没问题；但在 worktree 内执行 `git add` / `git commit` 需要写主仓库共享的 `.git` 目录（Windows 上 `sandbox-policy-git` 不授予其写权限），可能弹出审批提升请求或需要切换到「完全权限」。**本插件绝不会自动修改权限策略。**
2. **干净检出 + `.worktreeinclude`**：新 worktree 只检出所选基准 commit，普通的未提交修改、未跟踪且未忽略文件、未列入清单的忽略文件以及子模块初始化都**不会**复制；只有仓库根 `.worktreeinclude` 显式声明且被 gitignore 的本地文件会按协议自动复制进去。
3. **不会静默改名**：确认的名字若已存在，前置检查会报错并保持弹窗供你换名（绝不会在你确认的名字上偷偷加 `-2`）。回滚只清理事务开始前已验证不存在的产物。
4. **纯图片/附件首消息**：没有文本时跳过 LLM 命名，直接给出本地兜底候选；取消只能退回文本草稿（附件本身需要重新添加）。
5. **暂存持久化与草稿备份**：每个会话的下拉选择（`env`、`from`、`label`）保存在浏览器 `localStorage`，在页面加载及 `connection/reset` 时重新同步给 Host（仅限尚未开始 turn 的会话）。取消/中止时的草稿恢复采用「先写 localStorage 备份、写进输入框并回读校验成功后才删备份」的策略，切换会话也不会丢文字。

## 开发与构建

- **工具链**：Node `^24.22.3 || >=26.13.1` 与 pnpm `11`（`pnpm-workspace.yaml` 使用 `nodeLinker: hoisted` 与 `autoInstallPeers: false`；DSH 相关包只作为 `devDependencies` 提供类型、绝不打包进产物）。唯一的运行时包依赖是 `@deepseek-ai/schemastery`（Host `Config` schema，在 `lib/index.js` 中 external 并从本包自身 `node_modules` 解析）；DSH 运行版本兼容由 `engines.dsh` 统一门禁，因此 `link:` 安装不受 peer 解析限制。

| 命令 | 作用 |
|---|---|
| `pnpm install` | 安装依赖并通过 `prepare` 自动构建 `lib/` |
| `pnpm typecheck` | 分别运行两个严格 `tsc --noEmit` 程序（`tsconfig.json` 检查 Host，`tsconfig.client.json` 检查浏览器端），隔离两者对 `Context` 的不同类型扩展 |
| `pnpm test:unit` | 运行 vitest 测试（共享纯函数、真实临时 git 仓库原子回滚测试、hold 全生命周期、客户端 store 与草稿恢复） |
| `pnpm build` | 先执行 `scripts/clean.mjs` 清空 `lib/`，再运行 `tsdown` 生成 Host ESM（含 `.d.ts`）与 Client lazy-CJS 包 |
| `pnpm test` | 完整本地门禁：`typecheck` + `vitest run` + `build` + `scripts/verify-build.mjs` + `scripts/verify-pack.mjs` |
| `node scripts/verify-build.mjs` | 检查产物文件、manifest 一致性、`__ModuleLoader__` 注册 id、`require()` 基线白名单、Host ESM 可导入性与 `Config` 默认值 |
| `node scripts/verify-pack.mjs` | 执行 `npm pack --dry-run` 并核对发布文件清单完整且不含测试与 `node_modules` |

### 目录结构

```text
src/
  index.ts                    Host 入口：导出 name、inject、Config schema、apply
  config.ts                   Config 接口、schemastery 配置 Schema、默认值与范围收敛
  shared/                     Host 与浏览器共用的纯 TS 模块（零 node:/Host 包运行时依赖）
  host/                       原子创建事务、git 检查、LLM 候选生成、hold 状态机、RPC 分发
  client/                     浏览器入口、poll store、草稿恢复器、本地存储、i18n 与 React TSX 组件
scripts/                      clean.mjs、verify-build.mjs、verify-pack.mjs
test/                         vitest 测试与真实 git Harness
tsdown.config.ts              Host ESM 与 Client lazy-CJS bundle 配置
```

CI（`.github/workflows/ci.yml`）在每次 push 和 Pull Request 上执行类型检查、测试、构建与发布包清单校验。

## 许可证

[MIT](LICENSE)
