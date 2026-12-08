# PM 工作流插件 · Git 分发仓库骨架

> 目标是：**你 push 到 GitHub，同事在 DSH「插件 → 发现」里加一个索引 URL，就能安装/更新**，不用再复制粘贴套件。

这个目录就是仓库骨架。把它推到 GitHub（公开仓库），开 GitHub Pages（GitHub Actions 方式），索引地址就是：

```text
https://<你的GitHub用户名>.github.io/<仓库名>/index.json
```

## 目录

```text
market-repo/
├── plugin/pm-assistant/          # DSH 插件包（lib + skills + patch + package.json）
├── market/
│   ├── index.json                # 插件索引（由 tools/make-market-index.mjs 生成/更新）
│   └── icons/pm.svg              # 图标
├── tools/make-market-index.mjs   # 生成索引：读版本 + commit + 仓库 URL
├── .github/workflows/publish-market.yml  # push 时自动生成索引并发布 Pages
└── README.md
```

## 第一次发布（你来做，约 5 分钟）

1. 在 GitHub 建一个**公开**仓库，例如 `pm-workflow-plugin`。
2. 把本目录内容推到仓库 `main` 分支（`plugin/`、`market/`、`tools/`、`.github/`、`README.md` 一起）。
3. 仓库 **Settings → Pages → Build and deployment → Source = GitHub Actions**。
4. push 后 Action 会自动：
   - 读取 `plugin/pm-assistant/package.json` 的版本；
   - 用 `GITHUB_SHA` 生成 `market/index.json`（`source.type=git`、`commit`、`path: plugin/pm-assistant`）；
   - 把 `market/` 发布到 Pages。
5. 索引 URL：`https://<用户名>.github.io/<仓库名>/index.json`。

## 同事安装（一次）

1. DSH → **插件** → **实验性插件** → 打开 **自定义插件索引**；
2. **发现** → **添加索引源** → 填上面的索引 URL；
3. 找到「PM 工作流助手」→ **安装** → 重启 DSH。

## 你以后更新（不用再发包）

1. 改插件代码 / 技能；
2. 改 `plugin/pm-assistant/package.json` 的 `version`（如 `1.36.1`）；
3. push 到 `main`。

Action 会重新生成索引；同事的「发现」页会显示 **有新版本**，点安装即可更新。
**插件自带的技能**会随插件版本同步到 `~/.dsh/skills`（只更新未被同事改过的文件，已改的保留）。

## 本地生成/校验索引（不依赖 Action）

```bash
node tools/make-market-index.mjs \
  --url https://github.com/<用户>/<仓库> \
  --commit <40位commit> \
  --path plugin/pm-assistant \
  --out market/index.json
```

## 注意

- 索引文件必须是 **公网 https**、返回 2xx、不重定向；
- 插件仓库**不要放密钥**；公开仓库最省事；
- **公开仓库不含内部 `CHANGELOG.md`**（内含内部需求号/客户名/本机路径，已从公开包移除；套件内仍保留）；
- `engines.dsh` 写 `>=0.2.0-rc.2`（当前 DSH 0.2.x 均可）；
- 私有仓库需要目标机 git 凭据，且索引本身仍要公网可访问——不推荐。
