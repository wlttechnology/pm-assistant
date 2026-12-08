/**
 * pm-assistant · PRD 分片纯函数模块（阶段二 · P2：按「模块 × 开发平台」切，**不按字符切**）
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 切分判据（**核心口径**）：
 *   谁要照它实现，正文就归谁那片；纯契约/清单才独立成片；跨片处一律留指针。
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * 维度顺序：平台（BS / APP / 通用）→ 章节类型（共享口径层 / 功能层 / 接口契约层 / 留痕层 / 验收层）
 *           → 功能模块（**页面级 §7.x.y**：一个页面 / 一个子流程 / 一张报表 / 一个菜单）。
 *
 * 本模块**只做纯计算、不写文件**（便于测试与复用）；落盘由 index.ts 的 pm_prd_split 负责。
 *   ——**落盘逻辑的唯一实现在本文件的 `applySplit`**（导出、可测）：pm_prd_split 与回归脚本都调它，
 *     避免「工具里一套、测试里又抄一套」→ 双实现必然分叉。
 *
 * 【为什么不按字符切】实测（WMS8.7 备货 12248，2026-10-16）：
 *   BS 100,605 字符 / APP 84,375 字符，§七 各占 69% / 73%；
 *   只切到端（§7.4 = 33.4k / §7.3 = 45.0k）**仍超单片硬上限 3 万**；
 *   再下钻一层到 §7.x.y（页面级）最大 13.4k / 13.6k —— 全部达标。
 *   ⇒ 真正的战场是 §七，粒度落到「一次开发任务」。
 *
 * 【切分规则】
 *   1. 功能层：§七 按平台 × 模块切到页面级（§7.x.y）；无下级小节的 §7.x 自身为一个单元；
 *      单元按原文顺序**贪心装箱**（单片 ≤ target 即够）；单单元 > hard → 独立成片 + 报「需人工指定切点」。
 *   2. 横向层：文首（H1 + 文档信息）+ §一~§六 + §八 + §十一 + §七 未移走的小节 → 02-共享口径.md。
 *   3. 纯契约：只有「标题含接口类词 且 标题与正文都不含端侧实现任务」的小节才进 03-接口与对接.md。
 *   4. 留痕：§十 + 已作废口径 → 04-变更与留痕.md（禁喂 AI）。
 *   5. 验收：验收章（**标题含「验收」优先**；无标题命中时取 §九）→ 05-验收标准.md；
 *      **一个都没有则不生成该片**（索引里写「无」）。
 *      —— 判据是「谁读它 / 谁要照它实现」：验收的读者是测试与验收人，与开发不同，故独立成片。
 *   6. 跨片：被移走的小节在原位置**只留一行合并指针**（连续且同目标的合并），保证零重复。
 *
 * 【5 项守恒】见 computeChecks（脚本核，不靠"记得"）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// ─────────────────────────────────────────────────────────────────────────────
// 类型
// ─────────────────────────────────────────────────────────────────────────────
export type PieceKind = 'index' | 'shared' | 'api' | 'log' | 'accept' | 'module';

export interface Piece {
    name: string;
    content: string;
    kind: PieceKind;
    chars: number;
    sections: string[];
}

/** `_切分表.json` 的形态（人可编辑；重跑时 map 传它即可覆盖默认切分） */
export interface SplitMapEntry {
    /** 片名（含 .md）：模块片须为 `NN-<平台>-<§号>-<模块名>.md` */
    片名: string;
    平台?: string;
    /** 该片装的小节号（§7.x.y 形式，不带 §），如 ["7.4.2"] */
    小节?: string[];
    字符?: number;
}
export interface SplitMap {
    版本?: string;
    源?: string;
    源指纹?: string;
    target?: number;
    hard?: number;
    片?: SplitMapEntry[];
    说明?: string;
}

export interface Report {
    pieceCount: number;
    /** 片名 → 字符 */
    sizes: Record<string, number>;
    /** 守恒 1：逐行覆盖（源有效行 → 各片正文行；未覆盖 / 重复须为 0） */
    coverage: { sourceLines: number; pieceLines: number; uncovered: number; duplicate: number; ok: boolean };
    /** 守恒 2：标题守恒 */
    headings: { source: number; pieces: number; ok: boolean };
    /** 守恒 3：§引用断链 */
    refs: { total: number; broken: number; ok: boolean; brokenList: string[]; sourceBrokenList: string[] };
    /** 守恒 4：表格列数一致（源 + 各片异常处数） */
    tables: { anomalies: number; ok: boolean };
    /** 守恒 5：代码块与图（``` 围栏块数与围栏总行数） */
    fences: { sourceBlocks: number; pieceBlocks: number; sourceLines: number; pieceLines: number; ok: boolean };
    /** ⚠️ 需人工指定切点：单个单元 > hard（**不许机械切**） */
    overHard: { unit: string; name: string; chars: number; pieces: string[] }[];
    /** 体积提示（含横向层超 hard 的说明） */
    warnings: string[];
    /** 未在任何片中的小节（应为空） */
    unmapped: string[];
    /** 键冲突明细（同 key 被注册多次；**只报不删**） */
    conflicts?: { key: string; titles: string[] }[];
    /** **守恒硬闸门**：不通过 → 产物不可交付（报告 / 索引顶部都要红字） */
    gate?: { ok: boolean; banner: string };
    /** > target 的片（≤ hard：体积只作校验、不作切法，"够用即可"） */
    overTarget: { name: string; chars: number }[];
    /** 是否按 map 切分 */
    mapUsed: boolean;
    notes: string[];
}

export interface SplitOptions {
    target?: number;
    hard?: number;
    map?: SplitMap | null;
    prdName?: string;
    version?: string;
    demo?: string;
    /** 片名前缀（**默认 = PRD 文件名去扩展名**）——片与 PRD 平铺同目录，多份 PRD 靠它区分 */
    prefix?: string;
}

export interface SplitResult {
    pieces: Piece[];
    indexMd: string;
    mapJson: string;
    report: Report;
    /** 本份 PRD 的片名前缀（= PRD 文件名去 `.md`；`_切分表.json` 也带它） */
    prefix: string;
    /** 本次产物清单（含前缀的片名 + `<prefix>-切分表.json`） */
    outFiles: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// 常量与工具
// ─────────────────────────────────────────────────────────────────────────────
export const DEFAULT_TARGET = 20000;
export const DEFAULT_HARD = 20000;   // 2026-10-16 口径：与文档级阈值统一为 2 万（原 3 万）

/** PRD 文件名去扩展名（**片名前缀的来源**：`12346.…需求文档.md` → `12346.…需求文档`） */
export function prdStem(prdName: string): string {
    return String(prdName || '').trim().replace(/\.(md|markdown)$/i, '');
}
export const stemOf = prdStem;

/** 固定片名（横向层；无纯契约小节时 03 不生成、无 §九 时 05 不生成）。
 *  ⚠️ **这些是「不带前缀」的逻辑名**：内部识别、`_切分表.json` 的 `_片` 键归属都用它；
 *  实际落盘文件名 = `片名前缀()` + 逻辑名（见 `naming()`）。 */
export const NAME_INDEX = '01-索引.md';
export const NAME_SHARED = '02-共享口径.md';
export const NAME_API = '03-接口与对接.md';
export const NAME_LOG = '04-变更与留痕.md';
export const NAME_ACCEPT = '05-验收标准.md';
/** 片名前缀与逻辑名之间的分隔符（统一 `-`：片 `<stem>-01-索引.md`、切分表 `<stem>-切分表.json`） */
const STEM_SEP = '-';
/** `_切分表.json` 的**逻辑名**（实际文件名 = `<stem>-切分表.json`，见 `naming()`） */
export const NAME_MAP = '切分表.json';
/** 模块片起始序号（固定槽位：01 索引 / 02 共享口径 / 03 接口 / 04 留痕 / 05 验收 → 功能片从 06 起） */
const MODULE_START = 6;
/** 片头标记（陈旧片判据：文件头含此串才允许被本工具删除） */
export const MARK = '[pm-split]';

// ─────────────────────────────────────────────────────────────────────────────
// 命名（2026-10-16 需求方拍板：**不再建 `split/<版本>/` 目录**）
//   ① 分片产物**与真源 PRD 同目录平铺**（`dirname(prdPath)`），不创建任何子目录；
//   ② 平台（BS / APP / 通用）**也平铺**，不建平台子目录；
//   ③ 片名 = `prdStem(prdName)` + '-' + 逻辑名 —— 同一目录下多份 PRD 靠前缀区分。
// ─────────────────────────────────────────────────────────────────────────────
/** 本轮片名前缀（由 `planSplit` 设置；同一进程内串行使用） */
let PREFIX = '';

export function setPrefix(p: string): void {
    PREFIX = String(p || '');
}
/** 片名前缀（**默认空**：未设置前缀时「逻辑名 == 文件名」，`buildMapJson` 与测试可假定无前缀） */
export function prefixOf(): string {
    return PREFIX;
}
/** 逻辑名 → 落盘文件名（带前缀；分隔符统一 `-`） */
export function withPrefix(name: string): string {
    return name ? `${PREFIX}${STEM_SEP}${name}` : '';
}
export const prefixName = withPrefix;
/** 落盘文件名 → 逻辑名（map 的片名可能是带前缀的，也可能是不带前缀的旧表）。
 *  ⚠️ 必须连**分隔符**一起切掉：`<stem>-02-共享口径.md` → `02-共享口径.md`（只切 stem 会留下前导 `-`，
 *  再经 `withPrefix` 拼回就变成 `<stem>--02-…` → map 往返与默认切分分叉）。 */
export function stripPrefix(name: string, prefix = PREFIX): string {
    const n = String(name || '');
    if (!prefix) return n;
    const withSep = prefix + STEM_SEP;
    if (n.startsWith(withSep)) return n.slice(withSep.length);
    return n.startsWith(prefix) ? n.slice(prefix.length) : n;
}
export const stripName = stripPrefix;
/** 一次算齐命名（report / 落盘 / 脚本都从这里取，杜绝三处各拼一次）。`stem` = 片名前缀（= PRD 文件名去 `.md`）。
 *  **所有实际文件名都形如 `<stem>-XX-….md` / `<stem>-切分表.json`**（同一目录下多份 PRD 靠 `<stem>-` 区分）。 */
export function naming(stem: string, version: string) {
    const prefix = String(stem || '');
    const withP = (n: string) => `${prefix}${STEM_SEP}${n}`;    return {
        prefix,
        version,
        index: withP(NAME_INDEX),
        shared: withP(NAME_SHARED),
        api: withP(NAME_API),
        log: withP(NAME_LOG),
        accept: withP(NAME_ACCEPT),
        map: withP(NAME_MAP),
    };
}

const ILLEGAL = /[\/\\:*?"<>|]/g;
const API_WORD = /接口|对接|报文|API/;
const END_SIDE = /页面|按钮|扫码|作业|端/;
const LOG_SEC = /变更记录|留痕|修改说明|已作废|修改历史/;
/** 表格分隔行：| --- | :--: | 之类 */
const SEP_LINE = /^\|?[\s:|-]+\|?$/;
const FENCE_LINE = /^(```|~~~)/;

/** token 粗估：字符 × 0.7（只为判断会不会触发压缩，不求精确） */
export const est = (n: number): number => Math.round(n * 0.7);
/** 词数换算常量：≈词数 = Math.round(字符数 × 0.52)（**只用于显示**，判定一律按字符精确算）
 *  依据（2026-10-16 口径，需求方拍板）：需求方看的是编辑器**词数**，本工具阈值全部按**字符**算，
 *  两个单位对不上 → 一律把「≈词数」摆在字符旁边，避免再次认知错位。
 *  标定实测：需求方编辑器对 12248.BS 计 **7,749 词 / 15,623 字符** → 1 词 ≈ 2.016 字符（≈0.496 词/字符）；
 *  按「去空白字符」口径为 1.923 字符/词（≈0.520 词/字符）→ 取两侧折中口径 **0.52**，统一按字符数算。 */
export const WORDS_PER_CHAR = 0.52;
/** 显示用「≈词数」；**不进任何判定**（阈值仍按字符：文档级 1.5 万词 ≈ 3 万字符、片级目标 8k–20k 字符 ≈ 4k–10k 词、硬上限 2 万字符 ≈ 1 万词） */
export const approxWords = (chars: number): number => Math.round(chars * WORDS_PER_CHAR);
/** 人类可读字符数 */
export const kb = (n: number): string => (n >= 10000 ? (n / 1000).toFixed(1) + 'k' : String(n));
export const sha12 = (s: string): string => createHash('sha256').update(s, 'utf-8').digest('hex').slice(0, 12);

const rtrim = (s: string): string => s.replace(/[\s\uFEFF]+$/, '');
const pad2 = (n: number): string => String(n).padStart(2, '0');

// ─────────────────────────────────────────────────────────────────────────────
// 保真核查硬闸门（**本工具第一判据 = 不能丢失**）
//   未覆盖 / 重复 / 标题丢失 / §引用断链 任一 > 0 → 产物不可交付：
//   报告最顶部 + `01-索引.md` 顶部都要出同样的 ⛔（人打开索引第一眼就能看到）。
// ─────────────────────────────────────────────────────────────────────────────
function fidelityBanner(n: { uncovered: number; duplicate: number; lostH: number; broken: number }): string {
    return `⛔ 保真核查未通过（未覆盖 ${n.uncovered} / 重复 ${n.duplicate} / 标题丢失 ${n.lostH} / §引用断链 ${n.broken}）——本产物不可交付，请人工指定切点或修文档结构`;
}
/** 去掉标题里的 markdown 修饰（**加粗**、`代码`、链接） */
const plainTitle = (t: string): string => t.replace(/\*\*/g, '').replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
/** 小数编号型小节号：'7.4.2 备货任务菜单' → '7.4.2'、'7.13 关键口径' → '7.13'（用于 h3/h4… 下钻与 §引用定位）
 *  ⚠️ 边界必须是「分隔符或行尾」：`口径 1：…`（无小数）与 `口径 2：广告拉取…`（冒号）都不得误抽，
 *  否则又会退化成「h4 抽出顶层章号」那个根因。**最少一个点**（`\d+(\.\d+)+`），纯数字不成小节号。 */
const DOT_NO = /^\s*(?:§\s*)?(\d+(?:\.\d+)+(?=[\s、．：:]|$))/;
/** 顶层章号：'## 七、需求说明' → '7'、'## 6. 权限' → '6'
 *  ⚠️ **只认 h2 且只认顶层章号**（中文序号＋`、`，或数字＋`、`/`.`/`．`）。
 *  实测（12251，2026-10-16）：`#### 口径 1：…`（h4）曾被抽出章号 `1`…`6`，
 *  与顶层 `## 一、需求背景`…`## 六、权限与配置` **撞号** → register 同 key 覆盖 → 顶层 6 章被从
 *  可搬运项里删除、正文不进任何片（未覆盖 99 行 / 丢标题 12 / §6.1–§6.3 断链）。
 *  故：**h3/h4/h5/h6、以及 h2 上的非顶层写法一律不抽章号**。 */
const CN_NUM: Record<string, string> = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10', 十一: '11', 十二: '12' };
function chapNo(t: string, lvl?: number): string {
    if (lvl === undefined || lvl !== 2) return '';
    const s = String(t).trim();
    if (/^§?\s*\d+\.\d/.test(s)) return '';   // `7.1 功能一` 是**小节号**，不是顶层章号（勿抽成 `7`）
    const cn = s.match(/^\s*§?\s*(十二|十一|十|[一二三四五六七八九])\s*[、.．]/);
    if (cn) return CN_NUM[cn[1]] || '';
    const ar = s.match(/^\s*(\d+)\s*[、.．](?!\d)/);
    return ar ? ar[1] : '';
}
/** 小节号（用于下钻 / 映射 / §引用）：h3/h4… 取小数编号；h2 取顶层章号 */
function secNo(t: string, lvl: number): string {
    if (lvl >= 2) {
        const top = chapNo(t, lvl);
        if (top) return top;
    }
    const m = String(t).match(DOT_NO);
    return m ? m[1] : '';
}
/** 文件名安全化：非法字符换 -；最长 30 字（**截断时补 `…`**：片名里出现半截词/半截英文没人看得出是被截断） */
function safeName(t: string): string {
    const cleaned = plainTitle(t).replace(/^§?\s*\d+(\.\d+)*\s*/, '').replace(ILLEGAL, '-').replace(/\s+/g, ' ').trim();
    const s = cleaned || '未命名';
    // 尾字符不留空格，`…` 是「被截断」的可见标记（与片名前缀 `NN-平台-§号-` 拼后总长 ≤ 31）
    return s.length > 30 ? s.slice(0, 28).replace(/\s+$/, '') + '…' : s;
}
const secLabel = (n: string): string => (n ? '§' + n : '文首');
/** 验收章节判据（**两段式**，返回 h2 槽位对象集合——按对象身份认，避免无编号章与「文首」撞车）：
 *   ① **标题含「验收」的 h2 章优先**——实测 12251 的章序是「§九 影响范围 / §十 验收标准」，
 *      若只认 §九 号，会把「影响范围」装进 05-验收标准.md（片名与内容不符）；
 *   ② 标题一个都没命中时，才把 §九 视为验收章（本标准模板「九、验收标准」）。
 *   ⚠️ 必须限定 lvl === 2：否则 §7.x 容器（如「7.12 验收相关」）会被误当验收章、把功能小节整段抢进 05。 */
function acceptSlotsOf(slots: { num: string; title: string; lvl: number; isLog: boolean }[]): Set<object> {
    const top = slots.filter((x) => x.lvl === 2 && !x.isLog);
    const byTitle = top.filter((x) => /验收/.test(plainTitle(String(x.title))));
    const hit = byTitle.length ? byTitle : top.filter((x) => String(x.num) === '9');
    return new Set<object>(hit);
}

// ─────────────────────────────────────────────────────────────────────────────
// 行扫描与文本重建
//   **不做位置运算**（不用 indexOf 去推算下标——那类代码一旦差一位就静默切错行）：
//   只按行下标范围取行、用 '\n' 重新拼，行尾统一归一为 LF（PRD 里没有「必须保留行尾风格」的诉求）。
// ─────────────────────────────────────────────────────────────────────────────
/** 按行切分（返回的每一行都不含行尾符） */
export function splitLines(md: string): string[] {
    const raw = md.split(/\r?\n/);
    // 末行若是空串（源以换行结尾），去掉——否则「最后一行」是空行，会污染逐行守恒的分母
    if (raw.length > 1 && raw[raw.length - 1] === '') raw.pop();
    return raw;
}
/** 行范围 [a,b) → 文本（LF 连接，**不带行尾换行**——带换行会在段间 join 时多出空行、
 *  并让相邻槽位/单元多共享一行，造成守恒里的「重复」） */
function textOf(lines: string[], a: number, b: number): string {
    if (b <= a) return '';
    return lines.slice(a, b).join('\n');
}

interface H { n: number; lvl: number; text: string; }
/** 标题扫描（跳过围栏内，避免把代码里的 # 当标题） */
function scanHeadings(lines: string[]): H[] {
    const hs: H[] = [];
    let fence = false;
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (FENCE_LINE.test(t)) { fence = !fence; continue; }
        if (fence) continue;
        const m = lines[i].match(/^(#{1,6})\s+(.*)$/);
        if (m) hs.push({ n: i, lvl: m[1].length, text: plainTitle(m[2]) });
    }
    return hs;
}

interface Unit {
    num: string;
    title: string;
    platform: string;
    a: number;
    b: number;
    /** 单元全文（含结尾分隔） */
    text: string;
    /** 归属的 §7.x（7.4.2 → 7.4） */
    parent: string;
}
interface Slot {
    num: string;
    title: string;
    lvl: number;
    a: number;
    b: number;
    /** 留 02 的文本（已减去被移走的小节） */
    sectionText: string;
    units: Unit[];
    isLog: boolean;
}

/** 平台推断：从 §7.x / 单元标题里的「BS 端 / APP 端 / Web / PC 端」推断；**两端都提 → 通用**；推不出用「通用」
 *  实测（2026-10-16）：`Web + APP`（未带「端」字）曾被误推成 APP → 片名写「APP」而实为通用。
 *  故 `Web` / `网页端` / `PC 端` / `BS` 一律归 BS；两端词都出现 → 通用。 */
function platformOf(s: string, fallback = '通用'): string {
    const bs = /BS\s*端|WEB\s*端|Web\s*端|网页端|电脑端|PC\s*端/i.test(s) || /\bBS\b/i.test(s) || /\bWeb\b/i.test(s);
    const app = /APP\s*端|App\s*端|手机端|移动端/i.test(s) || /\bAPP\b/i.test(s);
    if (bs && app) return '通用';        // 「Web + APP」这类跨端小节归通用，不要误判成某一端
    if (bs) return 'BS';
    if (app) return 'APP';
    return fallback;
}

/**
 * 把文档切成「槽位」（横向层按 § 级，§七 下钻到 §7.x 与 §7.x.y 单元）。
 * 槽位与单元在行轴上**互不重叠**：单元边界即父槽位的结束位置 → 拼回后无重复、无遗漏。
 */
function buildSlots(lines: string[], hs: H[]): Slot[] {
    const slots: Slot[] = [];
    const top = hs.filter((h) => h.lvl === 2);
    for (let i = 0; i < top.length; i++) {
        const a = top[i].n;
        const b = i + 1 < top.length ? top[i + 1].n : lines.length;
        slots.push({
            num: chapNo(top[i].text, top[i].lvl), title: top[i].text, lvl: 2, a, b,
            sectionText: textOf(lines, a, b), units: [], isLog: LOG_SEC.test(top[i].text),
        });
    }
    const sevenIdx = slots.findIndex((x) => /^7(\.|$)/.test(x.num));
    if (sevenIdx < 0) return slots;
    const seven = slots[sevenIdx];
    const sub: { h: H; end: number; children: H[] }[] = [];
    for (const h of hs) {
        if (h.n <= seven.a || h.n >= seven.b || h.lvl < 3) continue;
        if (h.lvl === 3) sub.push({ h, end: seven.b, children: [] });
        else if (sub.length) sub[sub.length - 1].children.push(h);
    }
    for (let i = 0; i < sub.length; i++) sub[i].end = i + 1 < sub.length ? sub[i + 1].h.n : seven.b;
    const newSlots: Slot[] = [];
    // §七 自身：只留「标题 → 首个 §7.x」之间的引导内容
    const sevenEnd = sub.length ? sub[0].h.n : seven.b;
    newSlots.push({
        num: seven.num, title: seven.title, lvl: 2, a: seven.a, b: sevenEnd,
        sectionText: textOf(lines, seven.a, sevenEnd), units: [], isLog: false,
    });
    for (const x of sub) {
        const kids = x.children.slice().sort((p, q) => p.n - q.n);
        const parentPlatform = platformOf(x.h.text);
        const units: Unit[] = [];
        // 单元 = §7.x.y（页面级 / 一次开发任务）；**若某 §7.x 下没有下级小节 → 该 §7.x 自身作为一个单元**
        // （§7.1/§7.2 共享口径、§7.8 查询口径、§7.9 决议留痕、§7.11 开发自定事项 都属于这一类，各自成片。）
        if (kids.length === 0) {
            units.push({
                num: secNo(x.h.text, x.h.lvl), title: x.h.text, platform: parentPlatform,
                a: x.h.n, b: x.end, parent: secNo(x.h.text, x.h.lvl), text: textOf(lines, x.h.n, x.end),
            });
        } else {
            for (let k = 0; k < kids.length; k++) {
                const a = kids[k].n;
                const b = k + 1 < kids.length ? kids[k + 1].n : x.end;
                units.push({
                    num: secNo(kids[k].text, kids[k].lvl), title: kids[k].text,
                    platform: platformOf(kids[k].text, parentPlatform),
                    a, b, parent: secNo(x.h.text, x.h.lvl), text: textOf(lines, a, b),
                });
            }
        }
        // 容器文本 = 标题行（下方紧邻 `---` 分隔线时一并留在横向层），**不含**任何单元正文
        const firstUnitA = units.length ? units[0].a : x.end;
        let containerEnd = firstUnitA;
        while (containerEnd > x.h.n && /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[containerEnd - 1])) containerEnd--;
        newSlots.push({
            num: secNo(x.h.text, x.h.lvl), title: x.h.text, lvl: 3, a: x.h.n, b: x.end,
            sectionText: textOf(lines, x.h.n, containerEnd), units, isLog: false,
        });
    }
    slots.splice(sevenIdx, 1, ...newSlots);
    return slots;
}

function frontMatter(lines: string[], hs: H[]): string {
    const firstTop = hs.find((h) => h.lvl === 2);
    return textOf(lines, 0, firstTop ? firstTop.n : 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// 版本 / 需求编号解析
// ─────────────────────────────────────────────────────────────────────────────
/** 版本解析：参数 > 「文档信息」表**最后一行** > 「版本：」行 > 全文首个表格版本格 > 文件名（由调用方兜底） */
export function parseVersion(md: string, hint?: string): string {
    const norm = (v: string) => (/^v/i.test(v) ? v : 'v' + v);
    const arg = String(hint || '').replace(/\*/g, '').trim().match(/v?\d+(?:\.\d+)+/);
    if (arg) return norm(arg[0]);
    const doc = md.match(/^##\s*文档信息[\s\S]*?(?=^##\s|\Z)/m);
    const zone = doc ? doc[0] : md;
    const rows = zone.split(/\r?\n/).filter((l) => /^\s*\|/.test(l));
    for (let i = rows.length - 1; i >= 0; i--) {
        const m = rows[i].match(/\|\s*\**\s*(v?\d+(?:\.\d+)+)\s*\**\s*[|\s]/i);
        if (m) return norm(m[1]);
    }
    const bullet = zone.match(/[-*]\s*\**版本\**\s*[：:]\s*\**\s*(v?\d+(?:\.\d+)+)/);
    if (bullet) return norm(bullet[1]);
    const anywhere = md.match(/^\s*\|\s*\**\s*(v?\d+(?:\.\d+)+)\s*\**\s*\|/m);
    if (anywhere) return norm(anywhere[1]);
    return '';
}
/** 文档信息里的需求编号（禅道） */
export function parseReqNo(md: string): string {
    const m = md.match(/需求编号\**\s*[：:]\s*\**\s*(\d{3,})/) || md.match(/^\s*\|\s*(\d{5})\s*\|/m);
    return m ? m[1] : '';
}

// ─────────────────────────────────────────────────────────────────────────────
// 行级工具（守恒核查共用）
// ─────────────────────────────────────────────────────────────────────────────
const isEffective = (t: string): boolean => t.trim() !== '' && !SEP_LINE.test(t.trim());

function cellCount(t: string): number {
    let x = t.trim();
    if (x.startsWith('|')) x = x.slice(1);
    if (x.endsWith('|')) x = x.slice(0, -1);
    return x.split('|').length;
}
/** 每行是否在围栏内（含围栏行本身） */
function fenceFlags(lines: string[]): boolean[] {
    const out: boolean[] = [];
    let fence = false;
    for (const l of lines) {
        const t = l.trim();
        if (FENCE_LINE.test(t)) { out.push(true); fence = !fence; continue; }
        out.push(fence);
    }
    return out;
}
/** 表格行标记（**按空行分段**：markdown 表格块以空行分隔，去掉空行会把相邻两张表并成一张 → 假报列数异常） */
function tableFlags(lines: string[]): boolean[] {
    const f = fenceFlags(lines);
    const out: boolean[] = [];
    for (let i = 0; i < lines.length; i++) {
        const isRow = !f[i] && /^\s*\|/.test(lines[i]);
        const prevIsRow = i > 0 && out[i - 1];
        const prevBlank = i === 0 || lines[i - 1].trim() === '';
        out.push(isRow && (prevIsRow || prevBlank));   // 表块起点 = 该行前后仍是表格行，或紧跟在空行之后
    }
    return out;
}
function fenceStats(lines: string[]): { blocks: number; lines: number } {
    let blocks = 0, n = 0, inFence = false;
    for (const l of lines) {
        const t = l.trim();
        if (FENCE_LINE.test(t)) {
            n++;
            inFence = !inFence;
            if (inFence) blocks++;
            continue;
        }
        if (inFence) n++;
    }
    return { blocks, lines: n };
}
function countHeadings(lines: string[]): number {
    let fence = false, c = 0;
    for (const l of lines) {
        const t = l.trim();
        if (FENCE_LINE.test(t)) { fence = !fence; continue; }
        if (fence) continue;
        if (/^#{1,6}\s/.test(l)) c++;
    }
    return c;
}
/** 表格列数异常处数：表头行（非分隔行）列数 vs 其后数据行（非分隔行）列数 */
function tableAnomalies(lines: string[]): number {
    const tf = tableFlags(lines);
    let bad = 0, i = 0;
    while (i < lines.length) {
        if (!tf[i]) { i++; continue; }
        let j = i;
        while (j < lines.length && tf[j]) j++;
        const block = lines.slice(i, j).filter((l) => !SEP_LINE.test(l.trim()));
        if (block.length >= 2) {
            const head = cellCount(block[0]);
            for (let k = 1; k < block.length; k++) if (cellCount(block[k]) !== head) bad++;
        }
        i = j;
    }
    return bad;
}
/** 小节号集合（用于 §引用断链判定） */
function headingIndex(lines: string[]): Set<string> {
    const set = new Set<string>();
    let fence = false;
    for (const l of lines) {
        const t = l.trim();
        if (FENCE_LINE.test(t)) { fence = !fence; continue; }
        if (fence) continue;
        const m = l.match(/^(#{1,6})\s+(.*)$/);
        if (m) {
            const no = secNo(m[2], m[1].length);
            if (no) set.add(no);
        }
    }
    return set;
}
/** 扫全文 §引用（§7.4.2 / §十 等） */
function collectRefs(text: string): string[] {
    const out: string[] = [];
    const re = /§\s*(\d+(?:\.\d+)*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) out.push(m[1]);
    return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5 项守恒
// ─────────────────────────────────────────────────────────────────────────────
/** 片正文行（**保留空行、只去片头**）——表格列数核查必须看得见空行，否则相邻两表会被并成一张 */
function bodyLinesRaw(content: string): string[] {
    return content.split(/\r?\n/).slice(HEADER_LINES);
}
/** 片正文行（**固定**跳过 5 行片头；只留「有效行」——与源侧同口径，否则表格分隔行会被误判成「重复」）
 *  注意 1：不能按「首个空行」定位——文首（文档信息）本身就有 `> **UI 依据**…` 引用块，会被误判成片头。
 *  注意 2：过滤口径必须与 `isEffective` 一致（非空 且 非纯表格分隔行）。 */
function bodyLines(content: string): string[] {
    return bodyLinesRaw(content).filter((l) => isEffective(l));
}
function computeChecks(lines: string[], pieces: Piece[], extras: string[]) {
    const src = new Map<string, number>();
    let srcEff = 0;
    for (const l of lines) {
        if (!isEffective(l)) continue;
        srcEff++;
        const k = l.trim();
        src.set(k, (src.get(k) || 0) + 1);
    }
    const got = new Map<string, number>();
    const all: string[] = [];
    for (const p of pieces) for (const raw of bodyLines(p.content)) { all.push(raw); const k = raw.trim(); got.set(k, (got.get(k) || 0) + 1); }
    // 原位指针（被移走小节的替代物）计入「覆盖」，但不计入「片正文」
    const extra = new Map<string, number>();
    for (const t of extras) for (const l of t.split(/\r?\n/)) {
        if (l.trim() === '') continue;
        const k = l.trim();
        extra.set(k, (extra.get(k) || 0) + 1);
    }
    let uncovered = 0;
    for (const [k, n] of src) {
        const have = (got.get(k) || 0) + (extra.get(k) || 0);
        if (have < n) uncovered += n - have;
    }
    let duplicate = 0;
    for (const [k, n] of got) {
        const allowed = (src.get(k) || 0) + (extra.get(k) || 0);
        if (n > allowed) duplicate += n - allowed;
    }
    const coverage = { sourceLines: srcEff, pieceLines: all.length, uncovered, duplicate, ok: uncovered === 0 && duplicate === 0 };

    const srcH = countHeadings(lines);
    const pieceH = pieces.reduce((a, p) => a + countHeadings(bodyLines(p.content)), 0);
    const headings = { source: srcH, pieces: pieceH, ok: srcH === pieceH };

    /** 守恒 3：§引用断链
     *  两种口径都要报，否则会把「PRD 本来就引用了别的小节的编号」误算成「分片切断了引用」：
     *    - sourceBroken：源文里**本来就找不到**目标标题的引用（跨文档引用「见《APP端备货功能需求文档》§7.3.4」等）→ 分片无关；
     *    - broken：分片后**各片里都找不到**目标的引用（= 真的被切断了）→ 必须为 0。 */
    const idx = headingIndex(lines);
    const refsAll = collectRefs(lines.join('\n'));
    const srcMissing = [...new Set(refsAll.filter((r) => !idx.has(r)).map((r) => '§' + r))];
    const pieceHeads = new Set<string>();
    for (const p of pieces) for (const h of headingIndex(bodyLines(p.content))) pieceHeads.add(h);
    const brokenList = [...new Set(refsAll.filter((r) => idx.has(r) && !pieceHeads.has(r)).map((r) => '§' + r))];
    const refs = {
        total: refsAll.length, broken: brokenList.length, ok: brokenList.length === 0,
        brokenList, sourceBrokenList: srcMissing,
    };

    const srcBad = tableAnomalies(lines);
    const pieceBad = pieces.reduce((a, p) => a + tableAnomalies(bodyLinesRaw(p.content)), 0);
    const tables = { anomalies: srcBad + pieceBad, ok: srcBad + pieceBad === 0 };

    const sf = fenceStats(lines);
    let pb = 0, pl = 0;
    for (const p of pieces) {
        const f = fenceStats(bodyLinesRaw(p.content));   // 围栏行数守恒：**保留空行**（用 bodyLines 会把代码块内空行滤掉 → 12251 假报 295→292 ❌）
        pb += f.blocks;
        pl += f.lines;
    }
    const fences = { sourceBlocks: sf.blocks, pieceBlocks: pb, sourceLines: sf.lines, pieceLines: pl, ok: sf.blocks === pb && sf.lines === pl };
    return { coverage, headings, refs, tables, fences };
}

// ─────────────────────────────────────────────────────────────────────────────
// 主入口
// ─────────────────────────────────────────────────────────────────────────────
export function planSplit(md: string, opts: SplitOptions = {}): SplitResult {
    const target = opts.target && opts.target > 0 ? opts.target : DEFAULT_TARGET;
    const hard = opts.hard && opts.hard > 0 ? opts.hard : DEFAULT_HARD;
    const useMap = !!(opts.map && Array.isArray(opts.map.片) && opts.map.片.length > 0);
    const map = useMap ? (opts.map as SplitMap) : null;
    const prdName = opts.prdName || 'PRD.md';
    const version = opts.version || parseVersion(md) || '未标版本';
    const fingerprint = sha12(md);
    const reqNo = parseReqNo(md);
    // 片名前缀：**默认 = PRD 文件名去扩展名**（片与 PRD 平铺同目录；多份 PRD 靠它区分）。
    // 由 planSplit 自己设置 → 任何调用方（工具 / 测试脚本）都拿到同一套带前缀片名。
    const prefix = opts.prefix === undefined ? prdStem(prdName) : String(opts.prefix || '');
    setPrefix(prefix);
    const named = naming(prefix, version);

    const lines = splitLines(md);
    const hs = scanHeadings(lines);
    const slots = buildSlots(lines, hs);
    /** 验收章（§九 / 标题含「验收」）→ 05-验收标准.md；一个都没有 → 不生成该片 */
    const acceptSet = acceptSlotsOf(slots);
    const isAccept = (sl: Slot): boolean => acceptSet.has(sl);
    // 文首 = H1（到第一个 ## 为止）+ **无编号的 h2 槽位**（如 `## 文档信息`：它是 h2 却没有「一、二」编号）
    const front = frontMatter(lines, hs);
    const allUnits: Unit[] = [];
    for (const sl of slots) for (const u of sl.units) allUnits.push(u);
    /** 所有单元的「号 → 显示标签」：**无号单元（`#### 口径 1：…`）也登记**，
     *  否则索引里它的片只显示成裸 `§` / 空串（实测 12251 的 07 片出现过 `§ / § / §`）。 */
    const allLabels = new Map<string, string>();
    for (const u of allUnits) if (!allLabels.has(u.num)) allLabels.set(u.num, u.num ? '§' + u.num : `「${plainTitle(u.title)}」`);

    const notes: string[] = [];
    const unmapped: string[] = [];
    const overHard: { unit: string; name: string; chars: number; pieces: string[] }[] = [];
    const warnings: string[] = [];
    const RESERVED = new Set<string>([NAME_SHARED, NAME_API, NAME_LOG, NAME_ACCEPT]);

    // ── 可搬运项（Movable）：§七 的页面级单元 + 横向层小节（§一~§六 / §八 / §九 / §十一 / §七 容器）
    //    为什么横向层也要可搬运：`_切分表.json` 里记了每一片装哪些小节（含 02/04 的小节），
    //    若只认单元，**把工具自己生成的表再传回来就不能复现同一套切分**（表与产物分叉）。
    //    所以横向层按「未认领者归位」重建：map 没认领的横向小节仍留在 02/04。
    interface Movable { slot: Slot; unit?: Unit; key: string; label: string; a: number; b: number; text: string; }
    const movables: Movable[] = [];
    /** 身份索引：**位置键 → 唯一一项**（位置键天然唯一 → 永不冲突，杜绝互删） */
    const byPos = new Map<string, Movable>();
    /** 台账索引：§号（含顶层章号）→ 各项。**只用于 `map` 认领与冲突体检，绝不据此互删** */
    const byNum = new Map<string, Movable[]>();
    /** 键冲突明细：key → 各标题（**只报不删**）。位置键下不可能非空；非空即真冲突 → 由 report.conflicts 暴露给人看 */
    const keyConflicts = new Map<string, string[]>();
    /** **位置唯一键**：`h<level>#<源行号>` —— 同一行的键必然唯一。
     *  根因（12251，2026-10-16）：旧键用「小节号」，`#### 口径 1：…` 抽出章号 `1` 与顶层
     *  `## 一、需求背景`（章号 `1`）同 key → 后注册的 h4 单元把顶层章从 movables 里删掉 → 正文丢失。 */
    const posKey = (lvl: number, line: number): string => `h${lvl}#${line}`;
    /** §七 **根槽位**（`## 七、需求说明`，其 §7.x 单元挂在别的槽位上）：它不是可搬运项，
     *  只是一个容器标题 → 恒由 02 输出，`_切分表.json` 也不登记它。
     *  否则 map 里 02 那一行宣告的 §7 会把它搬进功能片，与默认切分分叉（依赖「恰好被 02 认领」这种巧合）。 */
    const isSevenRoot = (sl: Slot): boolean => sl.lvl === 2 && sl.num === '7';
    /** 显示用标签：有 §号用 §号，没有（`#### 口径 1：…` 这类无编号标题）用标题 */
    const labelOf = (sl: Slot, u?: Unit): string => (u ? (u.num ? '§' + u.num : `「${plainTitle(u.title)}」`) : (sl.num ? '§' + sl.num : `「${plainTitle(sl.title)}」`));
    /** 注册可搬运项：**同 key 一律保留两者**（不再「后注册者取代先前项」）——
     *  静默删除正是 12251 丢内容的根因；真冲突进 report.conflicts，由人裁定。
     *  `alias`（§号）只进台账，供 `map` 按小节号认领。 */
    const register = (mv: Movable, alias?: string) => {
        if (mv.b <= mv.a) return;
        const dup = byPos.get(mv.key);
        if (dup) {
            const titles = keyConflicts.get(mv.key) || [dup.unit?.title || dup.slot.title];
            titles.push(mv.unit?.title || mv.slot.title);
            keyConflicts.set(mv.key, titles);
        } else {
            byPos.set(mv.key, mv);
        }
        if (alias) {
            const list = byNum.get(alias) || [];
            list.push(mv);
            byNum.set(alias, list);
        }
        movables.push(mv);
        movables.sort((p, q) => p.a - q.a);
    };
    for (const sl of slots) {
        // ① §7.x **容器**（有下级单元）：**只登记位置、不登记 §号别名**。
        //    - 完全不登记 → 标题行从 movables 里消失：`### 7.4 BS 端功能` 曾因此静默丢标题（丢 1 标题 / 断 §7.4）；
        //    - 登记 §号别名 → `map`（02 那一行会宣告 §7.x）会把它连标题搬进功能片、与单元重复输出、map 往返分叉。
        //    只按位置登记：**守恒盖得上，map 也搬不走它**（它只是容器标题，正文都在单元里）。
        //    ⚠️ 「叶子 §7.x」（无下级小节 → 它自己就是一个单元）已由 ④ 整段登记，**此处不得再登记**，
        //       否则同一标题会被输出两次（02 的 singleLine + 单元正文）→ 重复。
        if (!sl.isLog && sl.units.length && !sl.units.some((u) => u.num === sl.num && u.num)) {
            register({ slot: sl, key: posKey(sl.lvl, sl.a), label: labelOf(sl), a: sl.a, b: sl.a + 1, text: lines[sl.a] });
        }
        // ② 非 §七 的横向小节（§一~§六 / §八 / §九 / §十一）：整段正文可搬运
        //    无编号的 h2（`## 文档信息`）用 '文首' 当 key 注册（它不属于任何 § 号，但必须能进 02）
        if (!sl.isLog && !sl.units.length && !isSevenRoot(sl)) {
            register({
                slot: sl, key: sl.num || '文首', label: labelOf(sl), a: sl.a, b: sl.b, text: sl.sectionText,
            }, sl.num);
        }
        // ③ 留痕章节（§十）：整段
        if (sl.isLog && !sl.units.length && sl.num) {
            register({
                slot: sl, key: sl.num, label: labelOf(sl), a: sl.a, b: sl.b, text: sl.sectionText,
            }, sl.num);
        }
        // ④ §7.x.y 单元，**按标题行位置认领**（不再按小节号——撞号会互删）；§号当台账别名供 map 认领
        for (const u of sl.units) {
            register({
                slot: sl, unit: u, key: posKey(4, u.a), label: labelOf(sl, u), a: u.a, b: u.b,
                text: lines.slice(u.a, u.b).join('\n'),
            }, u.num);
        }
    }
    // 片名规范化：接受 "06-….md" 原样；也接受带备注的 "xx.md（§1 §7）" → 抠出 §号
    const normName = (raw: string): string => {
        const t = raw.trim();
        const fileHit = t.match(/^(.+?\.md)/i);
        if (fileHit) return fileHit[1].trim();
        const secHit = t.match(/§\s*\d+(?:\.\d+)*/g);
        if (secHit) return secHit.map((x) => x.replace(/§\s*/, '')).join('-') + '.md';
        return t;
    };
    /** 抽取小节号：① 标题里认得出的顶层章号（**仅 h2 写法**） ② §nn[.nn] ③ 纯数字 */
    const keyOf = (s: string): string[] => {
        const out: string[] = [];
        const clean = plainTitle(s);
        const no = chapNo(clean, 2);
        if (no && /^\s*(§|#{1,6}\s|(\d+(\.\d+)*)(\s|[、.．]|$))/.test(clean)) out.push(no);
        for (const x of clean.match(/§\s*(\d+(?:\.\d+)*)/g) || []) out.push(x.replace(/§\s*/, ''));
        const bare = clean.match(/^(\d+(?:\.\d+)*)$/);
        if (bare) out.push(bare[1]);
        return [...new Set(out)];
    };

    const bins: { name: string; platform: string; shapes: Movable[] }[] = [];
    const sectionToPiece = new Map<string, string>();
    const unitToPiece = new Map<Unit, string>();
    const preclaimed = new Set<string>();          // map 指定的片名（不再改名）
    let seq = MODULE_START;

    const uniqueName = (base: string): string => {
        if (RESERVED.has(base)) return base;       // 横向层片名固定
        let name = base;
        let n = 1;
        while (preclaimed.has(name) || bins.some((b) => b.name === name)) { n++; name = base.replace(/\.md$/, `-${n}.md`); }
        return name;
    };
    const binFor = (name: string, platform: string) => {
        let b = bins.find((x) => x.name === name);
        if (!b) { b = { name, platform, shapes: [] }; bins.push(b); }
        return b;
    };

    // ── 归属：一个可搬运项**只能归一个片**（ownerOf）——后面的原位指针、02/04/05 重建、片头全由它派生 ──
    //    默认模式：§7.x.y 单元按原文顺序贪心装箱进功能片；横向小节（§一~§六 / §八 / §十一 / §7 各界）留 02；
    //    §九 验收 → 05；留痕 §十 → 04
    //    map 模式：按表宣告（一个项只归第一个宣告者），表里没提到的横向小节仍留 02/04/05
    /** 横向小节（非 §7.x.y 单元）的归属：留痕 → 04，验收章 → 05，其余 → 02 */
    const lateralHome = (sl: Slot): string => (sl.isLog ? NAME_LOG : isAccept(sl) ? NAME_ACCEPT : NAME_SHARED);
    const singleLine = (s: string): string => {
        const ls = s.split('\n');
        return ls.length ? ls[0] : '';
    };
    const labelMapAll = new Map<string, string>();   // 小节号 → 显示标签（索引渲染用；无号单元的标签也要在）
    const addLabel = (no: string, label: string) => { if (!labelMapAll.has(no)) labelMapAll.set(no, label); };
    const pieces: Piece[] = [];
    const pointerLines: string[] = [];     // 原位指针（守恒里既不算丢失也不算重复）
    /** 显示用标签（**绝不外泄内部位置键 `h3#187`**）：有 §号用 §号，无号标题使用带引号的标题 */
    const secRef = (u?: Unit): string => (u && u.num ? '§' + u.num : `「${plainTitle(String(u?.title || ''))}」`);
    const pointersOf = (shapes: Movable[]): string[] => {
        const out: string[] = [];
        let i = 0;
        while (i < shapes.length) {
            const t = ownerOf.get(shapes[i]) as string;
            let j = i;
            while (j + 1 < shapes.length && ownerOf.get(shapes[j + 1]) === t) j++;
            const from = shapes[i].label, to = shapes[j].label;
            out.push(`> 📎 本节（${from === to ? from : `${from}~${to}`}）已移至 \`${t}\`；本片不再重复（避免双份分叉）。`);
            i = j + 1;
        }
        pointerLines.push(...out);
        return out;
    };
    const ownerOf = new Map<Movable, string>();
    {
        /** 默认装箱（按原文顺序贪心；单片 ≤ target 即够；单单元 > hard → 独立成片 + 记「需人工指定切点」） */
        const defaultBin = (units: Movable[]): void => {
            let cur: { name: string; platform: string; shapes: Movable[] } | null = null;
            let curChars = 0;
            for (const shp of units) {
                const u = shp.unit as Unit;
                const len = shp.text.length;
                const alone = len > hard;
                if (!cur || (curChars > 0 && curChars + len > target) || alone) {
                    cur = binFor(uniqueName(`${pad2(seq++)}-${u.platform}-${u.num ? u.num + '-' : ''}${safeName(plainTitle(u.title))}.md`), u.platform);
                    curChars = 0;
                }
                cur.shapes.push(shp);
                ownerOf.set(shp, cur.name);
                curChars += len;
                if (alone) {
                    overHard.push({ unit: '§' + u.num, name: cur.name, chars: len, pieces: [cur.name] });
                    cur = null;
                    curChars = 0;
                }
            }
        };
        if (map) {
            // **两趟**：先处理功能片（它们的小节优先归位），再处理 02。
            // 否则 `_切分表.json` 里 02 那一行（历史模板会列出 §1~§11）会先把 §7.1 之类抢走 → 功能片全空。
            const entries = (map.片 as SplitMapEntry[]).map((e) => ({ e, want: stripPrefix(normName(String(e.片名 || ''))) }))
                .filter((x) => x.want === NAME_SHARED || !RESERVED.has(x.want));
            entries.sort((x, y) => Number(x.want === NAME_SHARED) - Number(y.want === NAME_SHARED));
            for (const { e, want } of entries) {
                if (!/\.md$/i.test(want)) { notes.push(`map 片名非法（须含 .md），已忽略：${e.片名}`); continue; }
                if (RESERVED.has(want) && want !== NAME_SHARED) continue;   // 03 只装纯契约、04 恒为留痕：忽略对其的宣告
                const keys = (e.小节 || []).flatMap((x) => keyOf(String(x)));
                if (!keys.length) { notes.push(`map 片「${want}」未给可识别的小节号，已忽略`); continue; }
                const name = RESERVED.has(want) ? want : uniqueName(want);
                preclaimed.add(name);
                const b = binFor(name, e.平台 && e.平台 !== '通用' ? e.平台 : '通用');
                for (const k of keys) {
                    const list = byNum.get(k);
                    if (!list || !list.length) { notes.push(`map 片「${name}」的小节 §${k} 在本 PRD 里找不到，已忽略`); continue; }
                    for (const mv of list) {
                        const prev = ownerOf.get(mv);
                        if (prev) { if (prev !== name) notes.push(`小节 §${k} 在 map 里被多个片宣告，仅取首个（${prev}）`); continue; }
                        if (mv.slot.isLog && name !== NAME_LOG) { notes.push(`小节 §${k} 是留痕章节，恒归 ${NAME_LOG}（忽略「${name}」的宣告）`); continue; }
                        if (isAccept(mv.slot) && name !== NAME_ACCEPT) { notes.push(`小节 §${k} 是验收章节，恒归 ${NAME_ACCEPT}（忽略「${name}」的宣告）`); continue; }
                        ownerOf.set(mv, name);
                        b.shapes.push(mv);
                    }
                }
            }
            // 表里没提到的单元 → 默认装箱（横向小节下面统一兜底归 02/04）
            defaultBin(movables.filter((m) => m.unit && !ownerOf.has(m)));
            notes.push(`按 map 切分：表中宣告 ${movables.filter((m) => m.unit && ![NAME_SHARED, NAME_LOG].includes(ownerOf.get(m) as string)).length} 个单元；未提到的按默认规则装箱`);
        } else {
            defaultBin(movables.filter((m) => m.unit));
        }
        // 兜底归属：横向小节归 02（验收章节 §九 归 05、留痕章节归 04）（§7.x.y 单元的归属已在上一步定完）
        for (const m of movables) if (!ownerOf.has(m)) ownerOf.set(m, lateralHome(m.slot));
    }

    // ── ③ 纯契约小节（标题含接口类词 且 标题与正文都不含端侧实现任务）→ 03（无则不生成）──
    const apiUnits = movables.filter((m) => m.unit && API_WORD.test(m.unit.title) && !END_SIDE.test(m.unit.title) && !END_SIDE.test(m.unit.text))
        .map((m) => m.unit as Unit);
    if (apiUnits.length) {
        for (const u of apiUnits) {
            for (const b of bins) b.shapes = b.shapes.filter((s) => s.unit !== u);
        }
        const apiBin = binFor(NAME_API, '通用');
        for (const m of movables) if (m.unit && apiUnits.includes(m.unit)) apiBin.shapes.push(m);
        notes.push(`纯契约小节 ${apiUnits.length} 个 → ${NAME_API}：${apiUnits.map((u) => '§' + u.num).join(' ')}`);
    } else {
        notes.push(`无纯契约小节 → **不生成 ${NAME_API}**（索引里写「无」）`);
    }

    // ── ④ 单元/小节 → 片（原位指针与索引映射都用它） ──────────────────────
    for (const u of allUnits) {
        const shp = movables.find((m) => m.unit === u);
        const owner = shp ? ownerOf.get(shp) : undefined;
        if (owner && !RESERVED.has(owner)) unitToPiece.set(u, owner);
    }
    for (const u of allUnits) if (!unitToPiece.has(u)) unmapped.push('§' + u.num);
    for (const m of movables) sectionToPiece.set(m.key, ownerOf.get(m) || lateralHome(m.slot));

    // ── ⑤ 成片（横向层永远在 02/04/05；功能片按片名排序，序号稳定） ────────────
    // 02-共享口径：由 ownerOf 派生（自己的出正文，被搬走的留指针）
    {
        const parts: string[] = [rtrim(front)];
        for (const sl of slots) {
            if (sl.isLog) continue;
            // §七 **根槽位**（`## 七、需求说明`）：它不是可搬运项（只是容器标题），由 02 直接输出整段引导内容。
            // 否则它会退化成「已被移到某功能片」的指针，而那片里根本没有这段文字。
            if (isSevenRoot(sl)) {
                const root = rtrim(textOf(lines, sl.a, sl.b));
                if (root.trim()) parts.push(root);
                continue;
            }
            // 该槽位「非单元」的本体（§一~§六 / §八 / §十一，或 §7.x 各界标题）：02 拥有才出正文
            for (const m of movables) {
                if (m.slot !== sl || m.unit) continue;
                if (ownerOf.get(m) === NAME_SHARED) {
                    const head = rtrim(sl.units.length ? singleLine(m.text) : m.text);
                    if (head.trim()) parts.push(head);
                } else {
                    // 本体被搬到别的片（§7.x 各界标题 / §九 验收）→ 原位留一行指针，保证「零重复、有指引」
                    parts.push(`> 📎 本节（${m.label}）已移至 \`${ownerOf.get(m)}\`；本片不再重复（避免双份分叉）。`);
                    pointerLines.push(`> 📎 本节（${m.label}）已移至 \`${ownerOf.get(m)}\`；本片不再重复（避免双份分叉）。`);
                }
            }
            // 单元循环：只处理该槽位下的 §7.x.y 单元（容器标题在上面「非单元」块已输出，别重复）
            const kids = movables.filter((m) => m.slot === sl && m.unit);
            const moved = kids.filter((m) => ownerOf.get(m) !== NAME_SHARED);
            const stay = kids.filter((m) => ownerOf.get(m) === NAME_SHARED);
            if (moved.length) parts.push(...pointersOf(moved));
            for (const m of stay) parts.push(rtrim(m.text));
        }
        const body = rtrim(parts.filter((x) => x !== '').join('\n\n')) + '\n';
        // 真正装在本片的小节（不含只留指针的）——索引的 §→片 映射要按它来，别把「指针」说成「内容」。
        // ⚠️ 值用 `label`（`§7.2` / `「口径 1：…」`），键是 `sections` 里记的**小节号**；
        //    显示一律走 label——内部位置键（`h3#187`）绝不外泄。
        const contentSecs = new Map<string, string>();
        for (const m of movables) {
            if (ownerOf.get(m) !== NAME_SHARED || m.key === '文首' || m.key === '7') continue;
            // 键优先用小节号（非单元项用槽位号，如 §7.4 容器标题）——`h3#395` 这类内部位置键绝不外泄
            contentSecs.set(m.unit ? m.unit.num : (m.slot.num || m.key), m.label);
        }
        for (const [k, v] of contentSecs) addLabel(k, v);
        pieces.push({
            name: withPrefix(NAME_SHARED), kind: 'shared', chars: body.length, sections: [...contentSecs.keys()],
            content: makeHeader({
                name: withPrefix(NAME_SHARED), platform: '通用',
                moduleLabel: '横向层（文首 + §一~§六 + §八 + §十一 + §7 各界的共享小节）',
                contains: [...contentSecs.values()].join(' / ') + `（${kb(body.length)} 字符）`,
                deps: '（本片为横向层，**必载**）',
                sync: [...new Set([...sectionToPiece.values()].filter((x) => x && x !== NAME_SHARED))].join('、') || '（无下游片）',
            }, version, fingerprint, prdName) + body,
        });
    }
    // 03-接口与对接（仅纯契约；无则不生成）
    if (apiUnits.length) {
        const body = rtrim(apiUnits.map((u) => rtrim(u.text)).join('\n\n')) + '\n';
        pieces.push({
            name: withPrefix(NAME_API), kind: 'api', chars: body.length, sections: apiUnits.map((u) => u.num),
            content: makeHeader({
                name: withPrefix(NAME_API), platform: '通用', moduleLabel: '纯契约 / 清单（不含端侧实现任务）',
                contains: apiUnits.map((u) => `${secRef(u)}（${kb(u.text.length)} 字符）`).join(' / '),
                deps: `${NAME_SHARED}（术语表 / 权限与配置 / 全局口径）`,
                sync: [...new Set(apiUnits.map((u) => sectionToPiece.get(u.parent) || NAME_SHARED))].join('、'),
            }, version, fingerprint, prdName) + body,
        });
    }
    // 04-变更与留痕
    {
        const logs = slots.filter((x) => x.isLog);
        // 留痕章节恒在 04：正文一律取自身（map 若把 §十 指到别的片会在加载时被忽略并记说明）
        const logsMoved = logs.map((x) => movables.find((m) => m.slot === x && !m.unit)).filter(Boolean) as Movable[];
        const body = rtrim(logs.length
            ? logsMoved.map((m) => rtrim(m.text)).join('\n\n')
            : '（本 PRD 内无残留历史留痕章节。变更流水真源在需求文件夹内的变更清单文档，PRD §十 只有一行指针。）') + '\n';
        pieces.push({
            name: withPrefix(NAME_LOG), kind: 'log', chars: body.length, sections: logs.map((x) => x.num),
            content: makeHeader({
                name: withPrefix(NAME_LOG), platform: '通用', moduleLabel: '历史留痕 / 已作废口径（**禁喂 AI**，只给人追溯）',
                contains: logs.length ? logs.map((x) => `§${x.num}`).join(' / ') : '（无）',
                deps: '（无）',
                sync: '（无：本片禁喂 AI，任何角色都不要把它当口径来源）',
            }, version, fingerprint, prdName) + body,
        });
    }
    // 05-验收标准（横向层：验收章；**无验收章则不生成**——索引里写「无」）
    {
        const accSlots = slots.filter((x) => isAccept(x));
        // 验收章节恒在 05：正文一律取自身（map 对它的宣告在本工具里被忽略）
        const accMoved = accSlots.map((x) => movables.find((m) => m.slot === x && !m.unit)).filter(Boolean) as Movable[];
        if (accMoved.length) {
            const body = rtrim(accMoved.map((m) => rtrim(m.text)).join('\n\n')) + '\n';
            const accSync = new Set<string>();
            for (const r of collectRefs(accMoved.map((m) => m.text).join('\n'))) {
                const t = sectionToPiece.get(r);
                if (t && t !== NAME_ACCEPT) accSync.add(t);
            }
            pieces.push({
                name: withPrefix(NAME_ACCEPT), kind: 'accept', chars: body.length, sections: accSlots.map((x) => x.num).filter(Boolean),
                content: makeHeader({
                    name: withPrefix(NAME_ACCEPT), platform: '通用',
                    moduleLabel: '验收标准（§九）——测试 / 验收人读，开发按它对号入座',
                    contains: accMoved.map((m) => `${m.label}（${kb(m.text.length)} 字符）`).join(' / '),
                    deps: `${NAME_SHARED}（术语表 / 权限与配置 / 全局口径）`,
                    sync: [...accSync].join('、') || `（无下游片：改验收口径请同步 ${NAME_SHARED}）`,
                }, version, fingerprint, prdName) + body,
            });
        } else {
            notes.push(`无 §九 验收章节 → **不生成 ${NAME_ACCEPT}**（索引里写「无」）`);
        }
    }
    // 06… 功能片（按片名排序 → 序号稳定，与默认装箱/ map 都给同一套编号）
    const moduleBins = bins.filter((b) => !RESERVED.has(b.name) && b.shapes.length);
    moduleBins.sort((x, y) => x.name.localeCompare(y.name, 'zh-Hans-CN'));
    for (const b of moduleBins) {
        if (b.name === NAME_SHARED || b.name === NAME_LOG) continue;
        const units = b.shapes.filter((s) => s.unit).map((s) => s.unit as Unit);
        // ⚠️ 合成「§七 根标题」项（key='7'，正文=标题行）不是真正的单元：它是容器标题，
        //    恒留在 02。若把它放进功能片，`_切分表.json` 会宣告 §7 → 重跑（map）时把标题搬进功能片，
        //    与默认切分分叉（片内多出 `## 七、需求说明` + 02 多出一行指针）。**功能片只收真有 unit 的项**。
        const shapes = b.shapes.filter((s) => s.unit);
        const body = rtrim(shapes.map((s) => rtrim(s.text)).join('\n\n')) + '\n';
        // 平台：某端独占 → 该端；跨端混装 → 通用（片名与片头都不许出现「名为 BS 实为通用」）
        const counts = new Map<string, number>();
        for (const u of units) counts.set(u.platform, (counts.get(u.platform) || 0) + 1);
        const distinct = [...counts.keys()];
        const plat = distinct.length === 1 ? distinct[0] : (counts.get('通用') || 0) >= 1 ? '通用' : (b.platform || '通用');
        const syncSet = new Set<string>([NAME_SHARED]);
        for (const r of collectRefs(shapes.map((s) => s.text).join('\n'))) {
            const t = sectionToPiece.get(r);
            if (t && t !== b.name) syncSet.add(t);
        }
        pieces.push({
            name: withPrefix(b.name), kind: 'module', chars: body.length, sections: units.map((u) => u.num),
            content: makeHeader({
                name: withPrefix(b.name), platform: plat,
                // 「§7.6.16 账套展示与切换」——有号：标号 + 去掉号后的标题；无号（`#### 口径 1：…`）：直接用标签
                moduleLabel: units.map((u) => {
                    const t = plainTitle(u.title);
                    return u.num ? `${secRef(u)} ${t.replace(/^§?\s*\d+(?:\.\d+)+\s*/, '')}` : secRef(u);
                }).join(' + ') || '（横向小节）',
                contains: shapes.map((s) => `${s.label}（${kb(s.text.length)} 字符）`).join(' / '),
                deps: `${NAME_SHARED}（术语表 / 权限与配置 / 全局口径）`,
                sync: [...syncSet].map((x) => (x === NAME_SHARED ? `${NAME_SHARED}（术语表 / 权限 / 提示语）` : x)).join('、'),
            }, version, fingerprint, prdName) + body,
        });
        for (const u of units) sectionToPiece.set(u.num, b.name);
    }

    // ── 守恒 + 体检 ───────────────────────────────────────────────────────
    const checks = computeChecks(lines, pieces, pointerLines);
    for (const u of allUnits) {
        if (u.text.length <= hard) continue;
        if (overHard.some((x) => x.unit === '§' + u.num)) continue;
        overHard.push({ unit: '§' + u.num, name: unitToPiece.get(u) || '（未落片）', chars: u.text.length, pieces: unitToPiece.get(u) ? [unitToPiece.get(u) as string] : [] });
    }
    for (const p of pieces) {
        if (p.chars > hard && (p.kind === 'shared' || p.kind === 'accept')) {
            warnings.push(`${p.name}（${kb(p.chars)} 字符）是**横向层**，不可再下钻——按任务加载即可（只喂 02 + 本次要做的功能片）。`);
        }
    }
    const overTarget = pieces.filter((p) => p.chars > target).map((p) => ({ name: p.name, chars: p.chars }));
    const sizes: Record<string, number> = {};
    for (const p of pieces) sizes[p.name] = p.chars;
    const conflicts = [...keyConflicts.entries()].map(([key, titles]) => ({ key, titles }));
    // ── 守恒硬闸门（第一判据「不能丢失」）：未覆盖 / 重复 / 标题丢失 / §引用断链 任一 > 0 → 不可交付 ──
    const lostH = Math.max(0, checks.headings.source - checks.headings.pieces);
    const gate = {
        ok: checks.coverage.ok && lostH === 0 && checks.refs.broken === 0,
        banner: '',
    };
    if (!gate.ok) gate.banner = fidelityBanner({
        uncovered: checks.coverage.uncovered, duplicate: checks.coverage.duplicate,
        lostH, broken: checks.refs.broken,
    });
    const report: Report = {
        pieceCount: pieces.length, sizes,
        coverage: checks.coverage, headings: checks.headings, refs: checks.refs, tables: checks.tables, fences: checks.fences,
        overHard, warnings, unmapped: [...new Set(unmapped)], overTarget, mapUsed: useMap, notes,
        conflicts, gate,
    };

    const indexMd = buildIndex({
        version, prdName, fingerprint, mdChars: md.length, reqNo, demo: opts.demo, target, hard,
        pieces, report, slots, sectionToPiece, apiCount: apiUnits.length,
        secLabels: [...allLabels.entries()], naming: named,
    });
    const mapJson = buildMapJson({ version, prdName, fingerprint, target, hard, pieces, prefix });
    // 本次产物清单（含前缀）：片 + `<前缀>-切分表.json`。陈旧片清理（applySplit）按它判「本轮有没有它」
    const outFiles = [...pieces.map((p) => p.name), named.map];
    return { pieces, indexMd, mapJson, report, prefix, outFiles };
}

/** 片头行数（1 行 HTML 注释 + 4 行引用块 = 5；**不含**其后的空行——makeHeader 的 join 末尾就是它）。
 *  守恒核查从这里之后开始算正文，所以必须是 5，不能是 6（6 会把正文第一行也算掉）。 */
const HEADER_LINES = 5;

/** 片头：固定 5 行（HTML 注释 1 行 + 引用块 4 行）+ 1 空行，源码级可见、不污染正文 */
function makeHeader(
    p: { name: string; platform: string; moduleLabel: string; contains: string; deps: string; sync: string },
    version: string, fingerprint: string, prdName: string,
): string {
    const stem = p.name.replace(/\.md$/, '');    return [
        `<!-- ${MARK} 自动生成，勿手改 ｜ 真源：${prdName} ｜ 版本 ${version} ｜ 源指纹 sha256:${fingerprint} -->`,
        `> **片**：${stem} ｜ **平台**：${p.platform} ｜ **模块**：${p.moduleLabel} ｜ **适用版本**：${version}`,
        `> **内含章节**：${p.contains}`,
        `> **上游依赖**：${p.deps}`,
        `> **⚠️ 改本片须同步**：${p.sync}`,
        '',
    ].join('\n');
}

// ─────────────────────────────────────────────────────────────────────────────
// 索引
// ─────────────────────────────────────────────────────────────────────────────
function buildIndex(a: {
    version: string; prdName: string; fingerprint: string; mdChars: number; reqNo: string; demo?: string;
    target: number; hard: number; pieces: Piece[]; report: Report;
    slots: Slot[]; sectionToPiece: Map<string, string>; apiCount: number;
    /** 小节号 → 显示标签（`7.2` → `§7.2`；无号标题 → `「口径 1：…」`）——**显示一律走它，绝不外泄内部位置键** */
    secLabels?: [string, string][];
    /** 命名（前缀 + 片名），由 `naming()` 算好后传入 */
    naming: { prefix: string; version: string; index: string; shared: string; api: string; log: string; accept: string; map: string };
}): string {
    const { version, prdName, fingerprint, pieces, report } = a;
    const named = a.naming;
    /** §→片 映射里的「片」必须写成**带前缀的真实文件名**（人是照这个去打开的）
     *  ——内部台账（sectionToPiece）存的是不带前缀的逻辑名（与 RESERVED 常量比对要用它）。 */
    const fileOf = (n?: string): string => (n ? withPrefix(n) : '（无）');
    const labelMap = new Map(a.secLabels || []);
    /** §号列表 → 显示文本：有号用 `§号`，无号标题用标签（`「口径 1：…」`），
     *  **空号一律不渲染成裸 `§`**（否则索引里会出现 `§ / § / §` 这种畸形串） */
    const secs = (list: string[]): string => list
        .map((x) => (x ? labelMap.get(x) || '§' + x : null))
        .filter((x): x is string => !!x)
        .join('、');
    const L: string[] = [];
    const chk = (b: boolean) => (b ? '✅' : '❌');
    const shared = pieces.find((p) => p.kind === 'shared');
    const apiP = pieces.find((p) => p.kind === 'api');
    const logP = pieces.find((p) => p.kind === 'log');
    const acceptP = pieces.find((p) => p.kind === 'accept');
    const mods = pieces.filter((p) => p.kind === 'module');
    const secToFile = new Map<string, string>();
    for (const p of pieces) for (const x of p.sections) secToFile.set(x, p.name);

    L.push(`# PRD 分片索引 · ${version}（${MARK} 自动生成，勿手改）`);
    L.push('');
    // **守恒硬闸门**：不通过就把 ⛔ 与明细摆在索引最顶部——人打开索引第一眼就能看到
    if (!report.gate?.ok) {
        const gc = report.coverage, gh = report.headings, gr = report.refs;
        L.push(`> ## ${report.gate?.banner || '⛔ 保真核查未通过——本产物不可交付'}`);
        L.push('> ');
        L.push(`> - 未覆盖 **${gc.uncovered}** 行 / 重复 **${gc.duplicate}** 行（源有效行 ${gc.sourceLines} → 各片正文 ${gc.pieceLines}）`);
        L.push(`> - 标题丢失 **${Math.max(0, gh.source - gh.pieces)}**（源 ${gh.source} → 各片合计 ${gh.pieces}）`);
        L.push(`> - §引用断链 **${gr.broken}**${gr.brokenList.length ? '：' + gr.brokenList.join(' ') : ''}`);
        if (report.unmapped.length) L.push(`> - 未落片小节：${report.unmapped.join(' ')}`);
        if (report.conflicts?.length) for (const c of report.conflicts) L.push(`> - 键冲突 \`${c.key}\`：${c.titles.join(' ｜ ')}`);
        L.push('> ');
        L.push('> **处置**：人工指定切点（改 `<PRD文件名>-切分表.json` + `map` 重跑）或修 PRD 文档结构（顶层章号重复等），**通过前不要把本目录交给开发 / AI IDE**。');
        L.push('');
    }
    L.push(`> **真源（唯一）**：\`${prdName}\` —— **分片是派生物**：只改 PRD，改完**重跑 \`pm_prd_split\`**；绝不手工同步两份（手工同步必然漂移）。`);
    L.push(`> **重跑命令**：\`pm_prd_split({ prd: "${prdName}" })\`；按表重跑：再加 \`map="${named.map}"\``);
    L.push(`> 源指纹 sha256:${fingerprint} ｜ 全文 **${a.mdChars.toLocaleString()}** 字符（**≈ ${approxWords(a.mdChars).toLocaleString()} 词**，≈${est(a.mdChars).toLocaleString()} token 粗估）｜ 生成 ${new Date().toISOString()}${a.reqNo ? ` ｜ 需求编号 ${a.reqNo}` : ''}`);
    // 需求方看的是编辑器**词数**，本工具阈值按**字符** → 两个单位必须在**同一行旁边**讲清，避免再次认知错位
    L.push(`> **单位换算**：\`≈词数\` = 非空白字符 × 0.52（需求方编辑器口径 1 词 ≈ 2 字符）；**判定仍按字符精确执行**（文档级阈值 1.5 万词 ≈ 3 万字符，片级目标 8k–20k 字符 / 硬上限 2 万字符）。`);
    L.push(`> **切法**：按「模块 × 开发平台」切，**不按字符切**。判据——**谁要照它实现，正文就归谁那片；纯契约/清单才独立成片；跨片处一律留指针。**`);
    L.push('');
    L.push('## 一、目录关系（片名 + 一句话用途）');
    L.push('');
    L.push('```');
    // 目录关系树：**与 PRD 同目录平铺**（不再有 split/<版本>/，也不建平台子目录）——
    // 两侧留同宽空位，一眼看清 bs / app 片平铺在一起。
    const treePad = 60;
    const treeRow = (text: string, use: string) => `  ${text.padEnd(Math.max(2, treePad - 2))}← ${use}`;
    const treeHead = treeRow('📁 本目录', '片与 PRD **同目录平铺**（有需求文件夹时 = 文件夹内平铺；不建 split/ 子目录、不建平台子目录；bs / app 平铺在一起；`_评审/` 在上一级）');
    L.push(treeHead);
    for (const p of pieces) {
        const use = p.kind === 'shared' ? '横向层：术语 / 权限 / 状态体系 / 全局口径（**必载**）'
            : p.kind === 'api' ? '纯契约：接口 / 报文 / 对接（改接口时载）'
                : p.kind === 'log' ? '历史留痕与已作废口径（**禁喂 AI**）'
                    : p.kind === 'accept' ? '验收层：§九 验收标准（写验收 / 测试用例时载，测试 / 验收人读）'
                        : `功能片：${secs(p.sections) || '（横向小节）'}（只做该模块时载）`;
        L.push(treeRow(p.name, use));
    }
    if (!apiP) L.push(treeRow(`（${named.api}：无——本文档没有「纯契约」小节）`, `含端侧实现任务的接口小节留在对应功能片`));
    if (!acceptP) L.push(treeRow(`（${named.accept}：无——本文档没有 §九 章）`, ''));
    L.push(treeRow(named.map, '人可编辑的切分表（改它 → map 重跑）'));
    L.push('```');
    L.push('');
    L.push('## 二、章节 → 文件映射（给个 §号就能找到片）');
    L.push('');
    L.push('| § 号 | 片 |');
    L.push('|---|---|');
    L.push(`| 文首（H1 + 文档信息） | \`${shared?.name}\` |`);
    L.push(`| §七 未移走的 §7.x（横向口径） | \`${shared?.name}\` |`);
    for (const p of mods) L.push(`| ${secs(p.sections)} | \`${p.name}\` |`);
    if (acceptP) L.push(`| ${acceptP.sections.length ? secs(acceptP.sections) : '§九'}（验收标准） | \`${acceptP.name}\` |`);
    if (apiP) L.push(`| ${secs(apiP.sections)}（纯契约） | \`${apiP.name}\` |`);
    if (logP) L.push(`| ${logP.sections.length ? secs(logP.sections) : '§十（无残留留痕）'} | \`${logP.name}\`（**禁喂 AI**） |`);
    L.push('');
    L.push(`<details><summary>逐 § 对照（全部 ${a.slots.length} 个 § 槽位）</summary>`);
    L.push('');
    L.push('| § 号 | 标题 | 片 |');
    L.push('|---|---|---|');
    for (const sl of a.slots) {
        const lbl = sl.num ? '§' + sl.num : '文首';
        const nm = sl.num ? plainTitle(sl.title) : plainTitle(sl.title) || '（H1 + 文档信息）';
        L.push(`| ${lbl} | ${nm} | \`${fileOf(secToFile.get(sl.num))}\` |`);
    }
    for (const p of mods) for (const x of p.sections) {
        if (a.slots.some((sl) => sl.num === x)) continue;
        L.push(`| §${x} | （§7.x.y 单元，见片头「内含章节」） | \`${p.name}\` |`);
    }
    L.push('');
    L.push('</details>');
    L.push('');
    L.push('## 三、加载组合（按任务 · 我要做什么 → 读哪几片）');
    L.push('');
    L.push('| 我要做的任务 | 加载 | 字符 |');
    L.push('|---|---|---|');
    const comboOf = (list: string[]) => {
        const names = [named.shared, ...list];                                      // 一律带前缀的真实文件名
        const chars = names.reduce((t, n) => t + (pieces.find((p) => p.name === n)?.chars || 0), 0);
        return `| 只做 ${list.map((n) => '`' + n + '`').join(' + ')} | ${names.map((n) => '`' + n + '`').join(' + ')} | ${chars.toLocaleString()} |`;
    };
    const rows: string[] = [];
    for (const p of mods.slice(0, 3)) rows.push(comboOf([p.name]));
    if (mods.length >= 3) rows.push(comboOf(mods.slice(0, 3).map((p) => p.name)));
    if (apiP) rows.push(comboOf([apiP.name]));
    for (const r of rows.slice(0, 5)) L.push(r);
    if (acceptP) {
        const names = [acceptP.name, named.shared];
        const chars = names.reduce((t, n) => t + (pieces.find((p) => p.name === n)?.chars || 0), 0);
        L.push(`| 要写验收 / 测试用例 | ${names.map((n) => '`' + n + '`').join(' + ')} | ${chars.toLocaleString()} |`);
    }
    if (!mods.length) L.push(`| 通读 | \`${named.shared}\` | ${(shared?.chars || 0).toLocaleString()} |`);
    L.push('');
    L.push('## 四、体积表（字符 / ≈词数 / token 粗估 / 何时加载）');
    L.push('');
    L.push('| 片 | 字符 | ≈词数 | token(粗估) | 何时加载 |');
    L.push('|---|---|---|---|---|');
    for (const p of pieces) {
        const when = p.kind === 'shared' ? '**先读它 + 本片必载**'
            : p.kind === 'api' ? '改接口 / 改对接时'
                : p.kind === 'log' ? '**禁载**（仅人追溯）'
                    : p.kind === 'accept' ? '写验收 / 测试用例时'
                        : '只做该模块时';
        L.push(`| \`${p.name}\` | ${p.chars.toLocaleString()} | ${approxWords(p.chars).toLocaleString()} | ${est(p.chars).toLocaleString()} | ${when} |`);
    }
    const total = pieces.reduce((t, p) => t + p.chars, 0);
    L.push(`| **合计** | **${total.toLocaleString()}** | ${approxWords(total).toLocaleString()} | ${est(total).toLocaleString()} | 全文 ${a.mdChars.toLocaleString()} 字符（≈ ${approxWords(a.mdChars).toLocaleString()} 词） |`);
    L.push('');
    const c = report.coverage, h = report.headings, r = report.refs, t = report.tables, f = report.fences;
    /** 各片正文里出现的全部 §引用（去重；3b「指针完整性」与「源文自身断链」都用它） */
    const refsInPieces = new Set(collectRefs(String(a.pieces.map((p) => p.content).join('\n'))));
    /** 指针完整性：每个 §引用都能定位到「哪个片装着目标小节」（取最长的、能对上的小节号前缀） */
    const refTargetOk = (() => {
        const keys = [...a.sectionToPiece.keys()].filter(Boolean).sort((x, y) => y.length - x.length);
        let ok = 0;
        for (const ref of refsInPieces) {
            if (!keys.some((k) => k === ref || ref.startsWith(k + '.'))) continue;
            // 目标小节必须真的落在某一篇里（而不是只在 02 里留了指针）
            const file = a.sectionToPiece.get(ref) || a.sectionToPiece.get(keys.find((k) => ref.startsWith(k + '.')) as string);
            if (file && a.pieces.some((p) => p.name === file)) ok++;
        }
        return ok;
    })();
    const refTotal = refsInPieces.size;
    /** 「3b 定位不到」的两种锅必须分开报（2026-10-16 实测 12248.BS：定位不到 3 处，**全部**是源文自身断链）：
     *   - refTotal - refTargetOk = 定位不到的引用总数；
     *   - 其中源文自身就找不到目标的（`refs.sourceBrokenList`，跨文档引用 / 源文档笔误）→ **与分片无关**；
     *   - 余下的才是**分片造成的缺失**（真❌）——引用的目标存在于源文，却没有任何一篇装着它。
     *   ⚠️ 源文自身断链**不算 3b 失败**：否则真源的问题会被显示成分片的锅（需求方 2026-10-16 反馈）。 */
    const srcBroken = new Set(r.sourceBrokenList);
    const refUnlocated = Math.max(0, refTotal - refTargetOk);
    const srcBrokenInPieces = [...new Set(refsInPieces)].filter((x) => srcBroken.has('§' + x)).length;
    const refPieceBroken = Math.max(0, refUnlocated - srcBrokenInPieces);
    /** 3b 结果三态：真分片缺失 ❌ / 只有源文自身断链 ⚠️ / 全定位 ✅ */
    const ref3b = refPieceBroken > 0 ? '❌' : refUnlocated > 0 ? '⚠️' : '✅';
    const ref3bNote = refPieceBroken > 0
        ? `⚠️ 其中 **${refPieceBroken}** 处是**分片造成的缺失**（引用目标在源文里存在，但没有任何一篇装着它）——须人工指定切点或修 \`<PRD文件名>-切分表.json\` 后重跑`
        : refUnlocated > 0
            ? `⚠️ 其中 **${refUnlocated}** 处为**源文档自身断链（与分片无关）**：${[...new Set(refsInPieces)].filter((x) => srcBroken.has('§' + x)).map((x) => '§' + x).join(' ')}`
            : '';
    L.push('## 五、保真核查（5 项守恒 · 每次重跑自动执行，全部须为 ✅）');
    L.push('');
    L.push('| # | 判据 | 源 | 各片合计 | 结果 |');
    L.push('|---|---|---|---|---|');
    L.push(`| 1 | 逐行覆盖（有效行；未覆盖 / 重复须为 0） | ${c.sourceLines} | ${c.pieceLines}（未覆盖 **${c.uncovered}** / 重复 **${c.duplicate}**） | ${chk(c.ok)} |`);
    L.push(`| 2 | 标题守恒（\`^#{1,6} \`） | ${h.source} | ${h.pieces}（丢失 ${h.source - h.pieces}） | ${chk(h.ok)} |`);
    L.push(`| 3 | §引用不断链 | ${r.total} 处引用 | 断链 **${r.broken}**${r.brokenList.length ? '：' + r.brokenList.join(' ') : ''} | ${chk(r.ok)} |`);
    L.push(`| 3b | ↳ 指针完整性（引用所在片 → 目标片） | — | 目标落在单片的引用 ${refTargetOk}/${refTotal} 处可定位${ref3bNote ? '；' + ref3bNote : ''} | ${ref3b} |`);
    L.push(`| 4 | 表格列数一致（块内异常处数） | — | ${t.anomalies} | ${chk(t.ok)} |`);
    L.push(`| 5 | 代码块与图（\`\`\` 围栏块数 / 围栏行数） | ${f.sourceBlocks} 块 / ${f.sourceLines} 行 | ${f.pieceBlocks} 块 / ${f.pieceLines} 行 | ${chk(f.ok)} |`);
    L.push('');
    L.push('> 守恒口径：**片头（5 行）、原位指针、本索引自身不计入各片正文**；源「有效行」= `trim()` 非空且非纯表格分隔行；原位指针计入「覆盖」不减「正文行数」。');
    L.push('> `≈词数` 换算口径 = **非空白字符 × 0.52**（需求方编辑器口径 1 词 ≈ 2 字符）；**判定仍按字符精确执行**（体积阈值、5 项守恒一律按字符）。');
    if (r.sourceBrokenList.length) {
        L.push(`> ℹ️ 源文本身就有 ${r.sourceBrokenList.length} 个 §引用在本文件里找不到目标标题（**与分片无关**，通常是跨文档引用或源文档笔误）：${r.sourceBrokenList.join(' ')}——**分片未切断任何引用**；如需修，请改 PRD 真源。`);
    }
    if (report.overHard.length || report.warnings.length || report.overTarget.length) {
        L.push('');
        L.push('### 体积体检');
        for (const o of report.overHard) L.push(`- ⚠️ **需人工指定切点**：\`${o.unit}\` ${o.chars.toLocaleString()} 字符 > 硬上限 ${a.hard.toLocaleString()}（片 \`${o.name}\`）——本工具**不机械按字符切**，请人工指定切点后用 \`map\` 固定。`);
        for (const w of report.warnings) L.push(`- ⚠️ ${w}`);
        for (const o of report.overTarget) {
            if (report.overHard.some((x) => x.name === o.name)) continue;
            L.push(`- ℹ️ \`${o.name}\` ${o.chars.toLocaleString()} 字符 > 目标 ${a.target.toLocaleString()}（≤ 硬上限 → **够用即可**：体积只作校验、不作切法）。`);
        }
    }
    if (report.notes.length) {
        L.push('');
        L.push('### 分片说明');
        for (const n of report.notes) L.push(`- ${n}`);
    }
    L.push('');
    L.push('## 六、禁止加载清单');
    L.push('');
    L.push(`- 🚫 \`${named.log}\`（§十 变更记录 + 已作废口径）——**任何角色都不要喂给 AI**`);
    L.push('- 🚫 完整 PRD 本身（含留痕、且体积大）——只作真源给人 / 脚本用');
    L.push('- 🚫 本目录下历史遗留的 `split/` 目录（旧 P0 形态，已废弃）——不要喂 AI、也不要用它当口径来源');
    L.push('- ⏭ 需求文件夹内的变更清单（PRD_SVN `<PRD 文件名去 .md>-变更点清单.md` / 工作区 `PRD-<功能名>-v<版本>-变更清单.md`；存量在 `docs/changes/` 或主题目录 `0.<主题>-变更点清单.md`，不迁移）——变更流水**单一真源**，PRD §十 只有一行指针；**按需加载**：只读相关章节，**不整份喂**');
    L.push('- ⏭ `docs/confirm/<需求号>-可确认项.md`——**按需加载**（确认留痕件；规则真源仍是 PRD §七）');
    L.push(`- ⏭ \`${named.map}\`——维护用，不喂 AI`);
    L.push('');
    L.push('## 七、demo 加载策略');
    L.push('');
    if (a.demo) L.push(`- 配套 demo：\`${a.demo}\``);
    else L.push('- 本需求未登记 demo（若产出物含 demo，请用 `demo` 参数传入，或在此补一行）。');
    L.push('- **默认不整份喂 AI**（demo 常比 PRD 还大）——只作「理解需求」的参照；需要时**按页面截图**查看。');
    L.push('- **效力**：以 PRD「文档信息 → UI 依据」为准（demo 页为准 / UI 设计稿为准 / 无界面变更）；demo 与 PRD 冲突时**以 PRD 为准**。');
    L.push('- demo 画面只含功能本体（说明类内容在 demo 目录《说明.md》与 HTML 注释里，画面内不出现）。');
    L.push('');
    L.push('## 八、改需求的正确姿势');
    L.push('');
    L.push(`1. 只改 **PRD 真源**（\`${prdName}\`）；`);
    L.push('2. 重跑 `pm_prd_split`（工具**就地覆盖**带本 PRD 前缀的片、清理陈旧片；不再生成版本子目录，也不写 `OBSOLETE.md`）；');
    L.push(`3. **不要手工编辑任何片**——手工同步必然漂移；要改切法就改 \`${named.map}\` 并 \`map\` 重跑。`);
    L.push('');
    return L.join('\n');
}

/** `<PRD文件名>-切分表.json`（人可编辑；map 传它即覆盖默认切分；旧的 `_切分表.json` 也认）
 *  `片名` **写带前缀的实际文件名**（人照抄即可用）；`planSplit` 读表时会 `stripPrefix` 掉前缀再认领小节。 */
function buildMapJson(a: { version: string; prdName: string; fingerprint: string; target: number; hard: number; pieces: Piece[]; prefix: string }): string {
    const obj: SplitMap = {
        版本: a.version,
        源: a.prdName,
        源指纹: a.fingerprint,
        target: a.target,
        hard: a.hard,
        片: a.pieces.map((p) => {
            const m = String(stripPrefix(p.name)).match(/^\d+-([^-]+)-/);
            return {
                片名: p.name,
                ...(m ? { 平台: m[1] } : {}),
                // 合成「§七 根标题」项（'7'）不算内容 → 不进表（否则重跑时被当成 §7 被宣告而搬走，与默认切分分叉）
                小节: p.sections.filter((x) => x && x !== '7'),
                字符: p.chars,
            };
        }),
        说明: '改本表后重跑 pm_prd_split 并传 map=<本文件路径> 即可覆盖默认切分；片名带本 PRD 文件名前缀（片与 PRD 同目录平铺，有需求文件夹时在文件夹内）。改需求一律改主 PRD 后重跑。',
    };
    return JSON.stringify(obj, null, 2) + '\n';
}

// ─────────────────────────────────────────────────────────────────────────────
// 落盘（**唯一实现**：`pm_prd_split` 与回归脚本都调它 → 不会出现「工具里一套、测试里又抄一套」）
//   形态（2026-10-16 需求方拍板）：
//     ① 产物**与 PRD 同目录平铺**（`dirname(prdPath)`），**不建任何子目录**；平台（BS/APP）也平铺；
//     ② 片名 = `<PRD 文件名去 .md>` + '-' + 逻辑名；切分表 = `<同名>-切分表.json`；
//     ③ 陈旧片清理 = **双重判据**（文件名以 `<前缀>-` 开头 + 文件头前 3 行含 `[pm-split]` + 本轮清单里没有它）；
//        PRD 本体 / 原型 .html / `0.<主题>-…` 置顶件 / `_归档-*` / 任何人工文件一律不动；
//     ④ 就地覆盖（未上线期间沿用同一版本号 → 同名片直接覆盖）；**不再生成 `OBSOLETE.md`**；
//     ⑤ 目录下若已存在历史 `split/` 目录（旧 P0 产物）→ **不动它**，只在索引顶部加一行废弃提示。
// ─────────────────────────────────────────────────────────────────────────────
export interface SplitLayout {
    /** 输出目录 = **PRD 所在目录**（与真源同目录平铺） */
    outDir: string;
    /** 本轮产物文件名（带前缀的全名；含索引与切分表） */
    files: string[];
    /** 被清理的陈旧片（带前缀全名） */
    removed: string[];
    /** 保留下来的同前缀人工文件（带前缀全名；不带 `[pm-split]` 标记） */
    keptManual: string[];
    /** 本目录下存在历史 `split/` 目录（旧 P0 产物，本工具不动它，只在索引里加提示）——要打印 <行头> */
    legacySplitDir: boolean;
    /** 索引里实际注入的废弃提示行（未注入 = 空串） */
    legacyNotice: string;
}

/** 历史 `split/` 目录废弃提示（加在 `01-索引` 顶部，紧跟 H1；**不动那个目录本身**） */
export const LEGACY_SPLIT_NOTICE =
    '> ⚠️ 本目录下历史 `split/` 目录已废弃（分片改为与 PRD 同目录平铺）；确认无用后可人工删除。';

/** 把「同目录平铺」这条形态写进索引顶部（放在 H1 之后 = 「顶部 15 行」可见位置）。
 *  返回：新索引文本 + 实际注入的提示行（未注入 = 空串）。 */
export function splitIndexWithLayout(indexMd: string, legacySplitDir: boolean): { index: string; notice: string } {
    if (!legacySplitDir) return { index: indexMd, notice: '' };
    const ls = String(indexMd).split('\n');
    const at = ls.findIndex((l) => /^#\s/.test(l));
    const ins = at < 0 ? 0 : at + 1;
    ls.splice(ins, 0, '', LEGACY_SPLIT_NOTICE);
    return { index: ls.join('\n'), notice: LEGACY_SPLIT_NOTICE };
}

/**
 * 落盘（**唯一实现**）：`res` = `planSplit` 的结果，`prdPath` = 完整 PRD 路径（决定输出目录与前缀）。
 * 副作用只有：写产物文件 / 删陈旧片。**不建任何子目录**（PRD 所在目录必须已存在）。
 */
export function applySplit(prdPath: string, res: SplitResult): SplitLayout {
    const outDir = dirname(prdPath);
    if (!existsSync(outDir)) throw new Error(`输出目录不存在：${outDir}`);
    mkdirSync(outDir, { recursive: true });
    const prefix = res.prefix || prdStem(String(prdPath).split(/[\\/]/).pop() || '');
    const named = naming(prefix, '');
    /** 切分表文件名（**以 planSplit 的产物清单为准**，本处不再拼一次——两处各拼必然分叉） */
    const mapName = res.outFiles[res.outFiles.length - 1] || named.map;
    // 历史 split/ 目录：只探、不动（旧 P0 产物，删不删由人定）
    let legacySplitDir = false;
    try { legacySplitDir = statSync(join(outDir, 'split')).isDirectory(); } catch { legacySplitDir = false; }
    const { index, notice } = splitIndexWithLayout(res.indexMd, legacySplitDir);

    // ① 写本轮产物（就地覆盖；顺序：片 → 索引 → 切分表）
    const ordered = res.pieces.slice().sort((a, b) =>
        (a.name === named.index ? -1 : b.name === named.index ? 1 : a.name.localeCompare(b.name)));
    for (const p of ordered) writeFileSync(join(outDir, p.name), p.content, 'utf-8');
    writeFileSync(join(outDir, named.index), index, 'utf-8');
    writeFileSync(join(outDir, named.map), res.mapJson, 'utf-8');
    const files = [...res.outFiles];

    // ② 陈旧片清理 —— **双重判据，绝不误删**：
    //    ① 文件名以 `<前缀>-` 开头  ② 文件头（前 3 行）含 `[pm-split]`  ③ 本轮产物清单里没有它
    const keep = new Set<string>([named.index, named.map, ...res.pieces.map((p) => p.name)]);
    const owner = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-');
    const removed: string[] = [];
    const keptManual: string[] = [];
    try {
        for (const e of readdirSync(outDir, { withFileTypes: true })) {
            if (!e.isFile() || !owner.test(e.name)) continue;
            if (keep.has(e.name)) continue;
            let head = '';
            try { head = readFileSync(join(outDir, e.name), 'utf-8').split(/\r?\n/).slice(0, 3).join('\n'); } catch { continue; }
            // 判据 ②：**没有 `[pm-split]` 标记 = 人工文件** → 一个字节都不动
            if (!head.includes(MARK)) { keptManual.push(e.name); continue; }
            rmSync(join(outDir, e.name), { force: true });
            removed.push(e.name);
        }
    } catch { /* 目录读不到就跳过清理，不影响本轮产物 */ }
    return { outDir, files, removed, keptManual, legacySplitDir, legacyNotice: notice };
}
