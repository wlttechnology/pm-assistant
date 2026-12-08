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
    coverage: {
        sourceLines: number;
        pieceLines: number;
        uncovered: number;
        duplicate: number;
        ok: boolean;
    };
    /** 守恒 2：标题守恒 */
    headings: {
        source: number;
        pieces: number;
        ok: boolean;
    };
    /** 守恒 3：§引用断链 */
    refs: {
        total: number;
        broken: number;
        ok: boolean;
        brokenList: string[];
        sourceBrokenList: string[];
    };
    /** 守恒 4：表格列数一致（源 + 各片异常处数） */
    tables: {
        anomalies: number;
        ok: boolean;
    };
    /** 守恒 5：代码块与图（``` 围栏块数与围栏总行数） */
    fences: {
        sourceBlocks: number;
        pieceBlocks: number;
        sourceLines: number;
        pieceLines: number;
        ok: boolean;
    };
    /** ⚠️ 需人工指定切点：单个单元 > hard（**不许机械切**） */
    overHard: {
        unit: string;
        name: string;
        chars: number;
        pieces: string[];
    }[];
    /** 体积提示（含横向层超 hard 的说明） */
    warnings: string[];
    /** 未在任何片中的小节（应为空） */
    unmapped: string[];
    /** 键冲突明细（同 key 被注册多次；**只报不删**） */
    conflicts?: {
        key: string;
        titles: string[];
    }[];
    /** **守恒硬闸门**：不通过 → 产物不可交付（报告 / 索引顶部都要红字） */
    gate?: {
        ok: boolean;
        banner: string;
    };
    /** > target 的片（≤ hard：体积只作校验、不作切法，"够用即可"） */
    overTarget: {
        name: string;
        chars: number;
    }[];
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
export declare const DEFAULT_TARGET = 20000;
export declare const DEFAULT_HARD = 20000;
/** PRD 文件名去扩展名（**片名前缀的来源**：`12346.…需求文档.md` → `12346.…需求文档`） */
export declare function prdStem(prdName: string): string;
export declare const stemOf: typeof prdStem;
/** 固定片名（横向层；无纯契约小节时 03 不生成、无 §九 时 05 不生成）。
 *  ⚠️ **这些是「不带前缀」的逻辑名**：内部识别、`_切分表.json` 的 `_片` 键归属都用它；
 *  实际落盘文件名 = `片名前缀()` + 逻辑名（见 `naming()`）。 */
export declare const NAME_INDEX = "01-\u7D22\u5F15.md";
export declare const NAME_SHARED = "02-\u5171\u4EAB\u53E3\u5F84.md";
export declare const NAME_API = "03-\u63A5\u53E3\u4E0E\u5BF9\u63A5.md";
export declare const NAME_LOG = "04-\u53D8\u66F4\u4E0E\u7559\u75D5.md";
export declare const NAME_ACCEPT = "05-\u9A8C\u6536\u6807\u51C6.md";
/** `_切分表.json` 的**逻辑名**（实际文件名 = `<stem>-切分表.json`，见 `naming()`） */
export declare const NAME_MAP = "\u5207\u5206\u8868.json";
/** 片头标记（陈旧片判据：文件头含此串才允许被本工具删除） */
export declare const MARK = "[pm-split]";
export declare function setPrefix(p: string): void;
/** 片名前缀（**默认空**：未设置前缀时「逻辑名 == 文件名」，`buildMapJson` 与测试可假定无前缀） */
export declare function prefixOf(): string;
/** 逻辑名 → 落盘文件名（带前缀；分隔符统一 `-`） */
export declare function withPrefix(name: string): string;
export declare const prefixName: typeof withPrefix;
/** 落盘文件名 → 逻辑名（map 的片名可能是带前缀的，也可能是不带前缀的旧表）。
 *  ⚠️ 必须连**分隔符**一起切掉：`<stem>-02-共享口径.md` → `02-共享口径.md`（只切 stem 会留下前导 `-`，
 *  再经 `withPrefix` 拼回就变成 `<stem>--02-…` → map 往返与默认切分分叉）。 */
export declare function stripPrefix(name: string, prefix?: string): string;
export declare const stripName: typeof stripPrefix;
/** 一次算齐命名（report / 落盘 / 脚本都从这里取，杜绝三处各拼一次）。`stem` = 片名前缀（= PRD 文件名去 `.md`）。
 *  **所有实际文件名都形如 `<stem>-XX-….md` / `<stem>-切分表.json`**（同一目录下多份 PRD 靠 `<stem>-` 区分）。 */
export declare function naming(stem: string, version: string): {
    prefix: string;
    version: string;
    index: string;
    shared: string;
    api: string;
    log: string;
    accept: string;
    map: string;
};
/** token 粗估：字符 × 0.7（只为判断会不会触发压缩，不求精确） */
export declare const est: (n: number) => number;
/** 词数换算常量：≈词数 = Math.round(字符数 × 0.52)（**只用于显示**，判定一律按字符精确算）
 *  依据（2026-10-16 口径，需求方拍板）：需求方看的是编辑器**词数**，本工具阈值全部按**字符**算，
 *  两个单位对不上 → 一律把「≈词数」摆在字符旁边，避免再次认知错位。
 *  标定实测：需求方编辑器对 12248.BS 计 **7,749 词 / 15,623 字符** → 1 词 ≈ 2.016 字符（≈0.496 词/字符）；
 *  按「去空白字符」口径为 1.923 字符/词（≈0.520 词/字符）→ 取两侧折中口径 **0.52**，统一按字符数算。 */
export declare const WORDS_PER_CHAR = 0.52;
/** 显示用「≈词数」；**不进任何判定**（阈值仍按字符：文档级 1.5 万词 ≈ 3 万字符、片级目标 8k–20k 字符 ≈ 4k–10k 词、硬上限 2 万字符 ≈ 1 万词） */
export declare const approxWords: (chars: number) => number;
/** 人类可读字符数 */
export declare const kb: (n: number) => string;
export declare const sha12: (s: string) => string;
/** 按行切分（返回的每一行都不含行尾符） */
export declare function splitLines(md: string): string[];
/** 版本解析：参数 > 「文档信息」表**最后一行** > 「版本：」行 > 全文首个表格版本格 > 文件名（由调用方兜底） */
export declare function parseVersion(md: string, hint?: string): string;
/** 文档信息里的需求编号（禅道） */
export declare function parseReqNo(md: string): string;
export declare function planSplit(md: string, opts?: SplitOptions): SplitResult;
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
export declare const LEGACY_SPLIT_NOTICE = "> \u26A0\uFE0F \u672C\u76EE\u5F55\u4E0B\u5386\u53F2 `split/` \u76EE\u5F55\u5DF2\u5E9F\u5F03\uFF08\u5206\u7247\u6539\u4E3A\u4E0E PRD \u540C\u76EE\u5F55\u5E73\u94FA\uFF09\uFF1B\u786E\u8BA4\u65E0\u7528\u540E\u53EF\u4EBA\u5DE5\u5220\u9664\u3002";
/** 把「同目录平铺」这条形态写进索引顶部（放在 H1 之后 = 「顶部 15 行」可见位置）。
 *  返回：新索引文本 + 实际注入的提示行（未注入 = 空串）。 */
export declare function splitIndexWithLayout(indexMd: string, legacySplitDir: boolean): {
    index: string;
    notice: string;
};
/**
 * 落盘（**唯一实现**）：`res` = `planSplit` 的结果，`prdPath` = 完整 PRD 路径（决定输出目录与前缀）。
 * 副作用只有：写产物文件 / 删陈旧片。**不建任何子目录**（PRD 所在目录必须已存在）。
 */
export declare function applySplit(prdPath: string, res: SplitResult): SplitLayout;
