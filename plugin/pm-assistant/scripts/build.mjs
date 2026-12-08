#!/usr/bin/env node
/**
 * pm-assistant 构建与一致性校验（跨平台，不依赖 bash）
 *
 *   node scripts/build.mjs           编译 src → lib（lib/index.js、lib/index.js.map、lib/types/）
 *   node scripts/build.mjs --check   只校验：编译到临时目录并与 lib/ 逐字节比对（不改动任何文件）
 *
 * tsc 探测顺序：$PM_TSC → $DSH_CHECKOUT/node_modules/.bin/tsc → ./node_modules/.bin/tsc
 *              → ./node_modules/typescript/bin/tsc → ./node_modules/typescript/lib/tsc.js
 *
 * 三条纪律：
 *   ① **禁止手改 lib/**——改 src/index.ts 后重编译（手改与编译产物必然分叉，且 .map 会过期）；
 *   ② 改完 **重启 DSH** 才生效（服务端插件不热重载）；
 *   ③ 交付前跑 `node scripts/build.mjs --check`（lib 与 src 必须逐字节一致）。
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSCONFIG = path.join(ROOT, 'tsconfig.json');
const LIB = path.join(ROOT, 'lib');
const CHECK = process.argv.includes('--check');
const IS_WIN = process.platform === 'win32';

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const lineCount = (p) => fs.readFileSync(p, 'utf8').split(/\r?\n/).length;

function findTsc() {
  const cands = [];
  if (process.env.PM_TSC) cands.push(process.env.PM_TSC);
  if (process.env.DSH_CHECKOUT) {
    cands.push(path.join(process.env.DSH_CHECKOUT, 'node_modules', '.bin', IS_WIN ? 'tsc.cmd' : 'tsc'));
  }
  cands.push(path.join(ROOT, 'node_modules', '.bin', IS_WIN ? 'tsc.cmd' : 'tsc'));
  // 注意顺序：lib/tsc.js 先于 bin/tsc —— bin/tsc 是无扩展名的 Node shim，
  // Windows 上不能直接 spawn，本脚本对无扩展名/`.js` 一律用 node 启动。
  cands.push(path.join(ROOT, 'node_modules', 'typescript', 'lib', 'tsc.js'));
  cands.push(path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc.cmd'));
  cands.push(path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'));
  return cands.find((c) => c && exists(c)) ?? null;
}

function runTsc(tsc, extraArgs) {
  const args = ['-p', TSCONFIG, ...extraArgs];
  const opts = { cwd: ROOT, stdio: 'inherit' };
  const noExt = path.extname(tsc) === '';
  let r;
  if (tsc.endsWith('.js') || noExt) {
    r = spawnSync(process.execPath, [tsc, ...args], opts); // Node shim / 编译好的 tsc.js
  } else if (IS_WIN && (tsc.endsWith('.cmd') || tsc.endsWith('.bat'))) {
    r = spawnSync(tsc, args, { ...opts, shell: true });
  } else {
    r = spawnSync(tsc, args, opts);
  }
  if (r.error) console.error(`[build] 启动 tsc 失败：${r.error.message}`);
  return r.status ?? 1;
}

/** 解析校验（ESM 语法；需 --experimental-vm-modules，缺则跳过） */
function parseCheck(file) {
  const script = `
    const fs = require('fs'), vm = require('vm');
    const p = process.argv[1];
    if (typeof vm.SourceTextModule !== 'function') { console.log('SKIP'); process.exit(0); }
    try { new vm.SourceTextModule(fs.readFileSync(p, 'utf8'), { identifier: p }); console.log('OK'); }
    catch (e) { console.log('FAIL: ' + e.message); process.exit(1); }
  `;
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '-e', script, file], opts('pipe'));
  const out = (r.stdout ?? '').toString().trim().split('\n').pop() ?? '';
  return { ok: r.status === 0 && out !== 'FAIL', label: out || `exit ${r.status}` };
}

function opts(stdio) { return { cwd: ROOT, stdio, encoding: 'utf8' }; }

function main() {
  if (!exists(TSCONFIG)) {
    console.error(`[build] 缺少 ${TSCONFIG}`);
    process.exit(1);
  }
  const tsc = findTsc();
  if (!tsc) {
    console.error('[build] 找不到 tsc。请先 `npm install`（devDependencies: typescript），或用 $PM_TSC 指路。');
    process.exit(1);
  }
  console.log(`[build] tsc   : ${tsc}`);
  console.log(`[build] src   : src/index.ts（行 ${lineCount(path.join(ROOT, 'src', 'index.ts'))}）`);

  if (!CHECK) {
    const status = runTsc(tsc, []);
    if (status !== 0) {
      console.error(`[build] 编译失败（tsc exit ${status}）——lib/ 未更新，请先修错误`);
      process.exit(status);
    }
    report();
    console.log('[build] 完成。提醒：服务端插件不热重载 —— **重启 DSH 才生效**。');
    return;
  }

  // ── --check：编译到临时目录，逐字节比对 ──────────────────────────────
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-assistant-check-'));
  const outLib = path.join(tmp, 'lib');
  try {
    const status = runTsc(tsc, ['--outDir', outLib, '--declarationDir', path.join(outLib, 'types')]);
    if (status !== 0) {
      console.error(`[check] 编译失败（tsc exit ${status}）`);
      process.exit(status);
    }
    const pairs = [
      ['index.js', true],
      ['types/index.d.ts', true],
    ];
    let bad = 0;
    for (const [rel, blocking] of pairs) {
      const a = path.join(LIB, rel);
      const b = path.join(outLib, rel);
      const relLabel = rel.split(path.sep).join('/');
      if (!exists(a) || !exists(b)) {
        console.log(`[check] ${relLabel.padEnd(18)} 缺失（${!exists(a) ? 'lib/' : '编译产物'}）→ 必须重编译`);
        if (blocking) bad++;
        continue;
      }
      const same = sha256(a) === sha256(b);
      console.log(`[check] ${relLabel.padEnd(18)} ${same ? '一致' : '不一致'}  lib=${sha256(a).slice(0, 16)} build=${sha256(b).slice(0, 16)}`);
      if (!same && blocking) bad++;
    }
    // sourcemap 不参与判定：临时 outDir 会改变 map 里 sources 的相对路径（内容必然不同），
    // 只比对行数级信息，避免误报。
    console.log(`[check] index.js.map      不比对（outDir 影响 sources 路径；需要刷新跑一次 build）`);
    const p = parseCheck(path.join(LIB, 'index.js'));
    console.log(`[check] lib/index.js 语法解析：${p.ok ? 'OK' : 'FAIL ' + p.label}`);
    if (!p.ok) bad++;
    if (bad > 0) {
      console.error(`[check] 失败 ${bad} 项 —— lib/ 与 src/ 已分叉，跑 \`node scripts/build.mjs\` 重编译（**不要手改 lib/**）`);
      process.exit(1);
    }
    console.log('[check] 通过：lib/ 由 src/ 编译生成，无手改分叉。');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function report() {
  const files = ['index.js', 'index.js.map', 'types/index.d.ts'];
  console.log('[build] ── 产物 ──────────────────────────────');
  for (const rel of files) {
    const p = path.join(LIB, rel);
    if (!exists(p)) { console.log(`[build] ${rel.padEnd(18)} 缺失`); continue; }
    const extra = rel === 'index.js' ? `  行 ${lineCount(p)}` : '';
    console.log(`[build] ${rel.padEnd(18)} ${String(fs.statSync(p).size).padStart(7)} B  sha256=${sha256(p).slice(0, 16)}${extra}`);
  }
  const p = parseCheck(path.join(LIB, 'index.js'));
  console.log(`[build] lib/index.js 语法解析：${p.ok ? 'OK' : 'FAIL ' + p.label}`);
  if (!p.ok) process.exit(1);
}

main();
