# @dsh-external/pm-assistant

**PM 工作流助手** —— 给产品经理用的 DSH 插件。让 AI 助手具备规范的 PM 工作方法：

- 需求不清晰时先追问（不是瞎猜）
- 输出 PRD 前做矛盾自检
- 术语跨会话沉淀（不重复定义）
- 生成 demo 页面并自动截图自检（和开发沟通更清晰）
- 需求**定稿**后自动把决策沉淀进跨会话记忆

> 本包为**自包含完整包**：已内置运行时依赖（`node_modules` 仅含 `@deepseek-ai/*` 等）。**注意**：装到 profile 时**不要**手动往 `profiles\<名>\node_modules` 里塞（DSH 升级可能清理它），正确做法见下方「安装」。

---

## 功能清单（13 个工具 + 1 条工作流守则）

| 工具 | 作用 |
| --- | --- |
| `pm_recall` | 开工前**召回**：一次并发查「术语表 + cardian + 已装记忆后端（engram / graph-memory）+ 工作区台账」，去重后输出「历史结论 / 被否方案 / 硬约束 / 术语」四段 |
| `pm_clarify` | 需求**澄清**：§0 第一性原理定性 → 四维事实（概念 / 数据来源 / 范围 / 验收）→ 交付项补问 |
| `pm_selfcheck` | 产品**自查**：按「需求类型 + 平台」输出裁剪后的自查清单（★ 核心项 / 全表 119 项）；结论不外发、不落进 PRD |
| `pm_prd_check` | PRD **三段式自检**：信息完整性 11 项 → 章节齐备性 → 前后矛盾。传 `covered` 自动判定达成标准；传 `status="定稿"` 追加「**第四段 · 定稿沉淀**」（探测可用记忆后端 + 必沉淀 4 类清单 + 降级链） |
| `pm_validate` | **校验（不等于定稿）**：校验六维评审记录（通过 + 含六维），记录 PRD / 评审记录哈希，生成 `runId`；**不改状态、不冻结、不沉淀**；修改后需重新校验 |
| `pm_finalize` | **定稿（必须用户同意）**：带 `pm_validate` 的 `runId`，校验 PRD/评审哈希后由用户确认才把状态改成定稿、冻结并进入定稿沉淀；`pm_svn_commit` 必须带这个 `runId`；PRD 或评审记录改动 → runId 失效 |
| `pm_prd_split` | PRD **分片**：`docs/split/<版本>/` 生成 `change-log.md`（整段切出、不再进 AI 主上下文）与 `index.md`（加载矩阵 / 体积估算 / 禁载清单 / demo 策略） |
| `pm_glossary_add` | 术语落库：新定义写入术语表（重名自动更新） |
| `pm_glossary_get` | 读取术语表：写 PRD 前引用一致术语 |
| `pm_memory_check` | 沉淀写入自检：校验候选记忆「标题｜摘要」能否被**字面检索**召回，不合格给改写意见 |
| `pm_ui_precedent` | **设计先例检索**：本机 demo 原型库 + 工作区 PRD 台账 + 记忆后端；命中就对齐并写明对齐对象 |
| `pm_demo` | 生成静态单文件 HTML demo 并用 Chrome headless 截图，返回截图路径供自检 |
| `pm_svn_commit` | **SVN 提交**（两段式）：默认预演列清单（新增 / 修改 / 删除 + 已改索引表 + 被排除内部件），`confirm=true` 才 `svn add` + `svn commit`；范围 = 当前需求文件夹白名单（PRD / 原型 / 分片 / 变更清单），`_评审`/`_归档`/`confirm`/`split` 自动排除；未版本化目录自动展开；**提交消息 = 标题 + 「本次变更」1–N 条（助手按会话实际改动写，必填）+ 涉及文件清单**；**摘要硬校验：必须含 § 章节引用与「同步」说明（新建写「同步：无」），缺任一拒绝提交**；预演另给**「改动定位」（每个 § 的行范围与 +a/-b）**；工具 diff 摘要只在预演里供核对；冲突 / 锁定 / 认证失败即停；svn 走 PATH → 系统环境变量注册表 → 常见安装目录三层探测（可配 `svnExe`），不写死盘符 |
| 系统提示词守则 | 每轮自动注入完整工作流：**0 召回 → 1 澄清 → 2 梳理 → 3 输出 PRD（正文准入三条）→ 3.5 分片 → 3.6 可确认项前置确认（查询条件/列/空值口径先出稿确认再动工，未确认不得定稿/开发）→ 4 自检 → 5 术语落库 → 6 定稿沉淀（定稿前补文档）→ 7 开发确认项处理 → 8 基线后变更（§十 一行指针，流水落需求文件夹内的变更清单）＋ **需求文件夹归档**（交付物 ≥ 2 个文件即建与 PRD 同名的文件夹，全部交付物进夹、夹内平铺；`_评审/` 在夹外；存量不迁移）**；另三条口径：**版本号递增判据 = 是否已上线（上线前含研发中一律沿用同一版本号；每次输出/改写前先确认「版本是否增加」）**、**报表先定信息架构（管理者视角：汇总区 → 异常定位 → 穿透明细，默认不铺明细）**、**设计需求从第一性原理出发**；**SVN 提交**（说「提交SVN」才动作：先预演列清单 → 确认后提交；定稿只提醒、不自动提；范围白名单、冲突即停）；**知识库 MCP 分级**（L0 纯展示/L1 纯前端不调、L2 规则查 kb+rules、L3 后台加源码；每次标「现状核实：Lx」） |

**工作目录约定**（写在用户目录，跨会话保留）：
- 术语表：`~/.dsh/pm-assistant/glossary.md`
- demo 产物：`~/.dsh/pm-assistant/demos/<时间戳>-<标题>/index.html` + `preview.png`

**记忆后端（可选依赖）**：定稿沉淀按可用后端逐级降级 —— **engram 记忆图谱 → cardian 知识中心 → 仅术语表**（engram 可用时额外再用 cardian 写一条聚合摘要兜改写提问）。插件对它们**只做机会式探测**（`ctx.tools.get` / `ctx.get`），**不写进 `inject`**，所以一个都没装也不影响上面这 6 个工具。

> ⚠️「装上了 ≠ 能用」：`graph-memory` 默认**无向量**（`Embedding: fts-only` / `Vectors: 0/N`），`engram` 默认引擎是**词汇 + 图 + 共现**（非嵌入）。判据与对策见套件 `INSTALL.md`。

---

## 安装

**推荐**：用套件根目录的 `install.ps1`（一条命令完成登记 + 实体化依赖 + 装配自检 + 安装 9 个技能）：

```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```

它会依次：复制本包到 `~/.dsh/plugin-src/pm-assistant` → 往 profile 的 `dependencies` 加 `link:`、`dsh.profile.bundles` 加包名（**无 BOM** 写入且写后自检）→ 跑 `dsh plugin install` 把依赖实体化 → 用 `dsh --dump-config` **断言 bundle 没被 DSH 跳过** → 装技能与术语表种子 → **重启 DSH 生效**。

**已装 `dsh-super-injector` 时**（免重启热装配，仅适合临时试用 —— 重启后可能不恢复）：

```
dev_inject_plugin <套件目录>\plugin\pm-assistant
```

> ⚠️ **不要**手动把本包复制到 `profiles\<名>\node_modules\@dsh-external\pm-assistant` 就完事：那样只有文件、既没实体化依赖也没进 `bundles`，DSH 组合时会**静默跳过**该层，重启后 `pm_*` 工具根本不出现（而包能被 import，预检还会"假通过"）。

---

## 验证是否生效

1. 重启 DSH 后让助手调用 `pm_glossary_get` —— **能返回术语表内容即安装成功**
2. 想确认"确实走 bundles 装配、重启不丢"：`dsh --profile web --dump-config`，应能看到 `- id: pm-assistant`；若出现 `... skipped — cannot resolve it`，执行 `dsh plugin --profile web install` 后重试
3. 定稿沉淀是否可用：让助手执行 `pm_prd_check` 并带 `status="定稿"`，看「第四段」里的后端探测结果

---

## 使用示例

```
你：帮我分析一下「报表导出」这个需求
助手：pm_clarify 追问四维 → 梳理成 PRD → pm_prd_check 自检 → 术语落库

你：给「报表导出中心」做个 demo 页面
助手：生成 HTML → pm_demo 截图 → view_image 自检 → 迭代修正 → 交付

你：这个需求定稿了
助手：状态改「定稿」→ pm_prd_check status="定稿" → 按清单把 4 类决策沉淀进记忆图谱
```

---

## 构建（lib 由 src 生成，**禁止手改 lib**）

| 命令 | 作用 |
| --- | --- |
| `npm run build` | 编译 `src/index.ts` → `lib/`（`index.js` + `index.js.map` + `types/`） |
| `npm run check` | **只校验**：编译到临时目录并与 `lib/` 逐字节比对（`index.js`、`types/index.d.ts` 必须一致）——用来抓「手改 lib 导致的分叉」与「src 改了没重编译」 |
| `npm run typecheck` | 只做类型检查，不产出文件 |

- tsc 探测链：`$PM_TSC` → `$DSH_CHECKOUT/node_modules/.bin/tsc` → 本包 `node_modules/typescript`（找不到就提示 `npm install`）。
- `scripts/build.mjs` 是**跨平台**实现（不依赖 bash）；`scripts/build.sh` 是原 dsh-super-injector 脚手架版本，保留给 posix / 套件构建机。
- 手改 `lib/` 会让 `index.js.map` 过期、并与 `src/` 永久分叉 —— 一律走 `npm run build`。
- **改完必须重启 DSH**：服务端插件不热重载（客户端插件才有 HMR）。

---

## 备注

- 本包依赖 DSH 运行环境（`@deepseek-ai/dsh-tools`、`cordis`、`schemastery` **已内置**）。
- 自检 demo 需要本机安装 Chrome 或 Edge（绝大多数 Windows 机器已有；如无，`pm_demo` 会提示）。
- 版本：**1.15.0**（对应套件 `pm-workflow-kit v1.17.0`）· 许可证：BSD-3-Clause
