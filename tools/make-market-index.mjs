#!/usr/bin/env node
/**
 * 生成 DSH 插件索引（Git 源）
 *
 * 用法：
 *   node tools/make-market-index.mjs --url https://github.com/<user>/<repo> \
 *     --commit <40位SHA> --path plugin/pm-assistant --out market/index.json
 *
 * 不给 --commit 时用 git rev-parse HEAD（本地跑）。
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const pkgPath = arg('pkg', join(ROOT, 'plugin', 'pm-assistant', 'package.json'));
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const commit = (arg('commit', '') || execSync('git rev-parse HEAD', { cwd: ROOT }).toString().trim()).toLowerCase();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('commit 必须是 40 位十六进制 SHA：' + commit);
const url = arg('url', 'https://github.com/wlttechnology/pm-assistant').replace(/\.git$/, '');
const pluginPath = arg('path', 'plugin/pm-assistant');
const out = arg('out', join(ROOT, 'market', 'index.json'));
const version = arg('version', pkg.version);

const index = {
  format: 1,
  title: { en: 'PM Workflow', zh: 'PM 工作流' },
  description: { en: 'PM workflow plugin for DSH', zh: 'DSH 产品经理工作流插件' },
  plugins: [
    {
      name: pkg.name,
      title: { en: 'PM Workflow Assistant', zh: 'PM 工作流助手' },
      description: { en: 'PM workflow + 14 skills for DSH', zh: 'PM 工作流 + 14 个技能（随插件同步）' },
      icon: 'icons/pm.svg',
      author: 'PM Workflow',
      homepage: url,
      repository: { url },
      versions: [
        {
          version,
          publishTimestamp: Math.floor(Date.now() / 1000),
          source: { type: 'git', url, commit, path: pluginPath },
          engines: { dsh: '>=0.2.0-rc.2' }
        }
      ]
    }
  ]
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(index, null, 2) + '\n', 'utf8');
console.log(`index -> ${out}  (${pkg.name}@${version} @ ${commit.slice(0, 8)})`);
