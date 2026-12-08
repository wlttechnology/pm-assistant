# 维护者发版说明（PUBLISHING）

> 这是**维护者**看的：怎么发布新版本、索引怎么生成、Pages 怎么配。产品功能与使用见 [README.md](README.md)。

## 仓库组成

```text
plugin/pm-assistant/   # 可 git 安装的 DSH 插件包（lib + skills + patch + package.json）
market/                # 插件索引（index.json + icons），Action 生成并发布
tools/                 # make-market-index.mjs
.github/workflows/     # publish-market.yml
```

## 发布新版本（日常）

1. 改插件代码 / 技能（本机源码在 `C:\Users\wmw\.dsh\plugin-src\pm-assistant`）。
2. 重新构建：`node scripts/build.mjs`。
3. 把 `plugin/pm-assistant/` 同步成本机最新（lib + skills + package.json），并改 `package.json` 的 `version`（如 `1.36.1`）。
4. commit + push 到 `main`。

push 后 GitHub Actions 会：
- 读取 `plugin/pm-assistant/package.json` 的版本；
- 用 `GITHUB_SHA` 生成 `market/index.json`（Git 源：`url` + `commit` + `path`）；
- 发布 `market/` 到 GitHub Pages。

同事的「发现」页会出现 **有新版本**，点安装即可。

## 首次发布（已完成）

1. 建公开仓库 `wlttechnology/pm-market-repo`；
2. 推送本目录内容（含 `.github/`）；
3. Settings → Pages → Source = **GitHub Actions**；
4. 索引 URL：`https://wlttechnology.github.io/pm-market-repo/index.json`。

## 本地生成索引（不依赖 Action）

```bash
node tools/make-market-index.mjs \
  --url https://github.com/wlttechnology/pm-market-repo \
  --commit <40位commit> \
  --path plugin/pm-assistant \
  --out market/index.json
```

## 注意

- 索引必须公网 **https**、2xx、不重定向；
- 公开仓库**不含**内部 `CHANGELOG.md`（含内部需求号/客户名/本机路径），发版时不要把它放回 `plugin/pm-assistant/`；
- `engines.dsh` 写 `>=0.2.0-rc.2`；
- 私有仓库需要目标机 git 凭据，且索引本身仍要公网可访问——不推荐；
- 推送 workflow 文件需要 token 具备 `workflow` 权限。
