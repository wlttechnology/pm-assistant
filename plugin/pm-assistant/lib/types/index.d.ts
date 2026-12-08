import type { Context } from '@deepseek-ai/cordis';
import '@deepseek-ai/dsh-system-prompt';
import z from '@deepseek-ai/schemastery';
export declare const name = "@dsh-external/pm-assistant";
export declare const inject: string[];
export interface Config {
    glossaryPath: string;
    svnExe: string;
    svnIndexGlob: string;
    svnExclude: string;
    prdRoot: string;
    codeRoot: string;
}
export declare const Config: z<Schemastery.ObjectS<{
    /** 术语表文件路径；留空则用 ~/.dsh/pm-assistant/glossary.md */
    glossaryPath: z<string, string>;
    /** svn 命令行路径；留空自动探测（PATH → TortoiseSVN / SlikSvn 常见安装位置） */
    svnExe: z<string, string>;
    /** 索引表文件名关键词（默认「PRD文档索引」）——只把工作副本内**已修改**的索引表一并提交 */
    svnIndexGlob: z<string, string>;
    /** 额外排除的内部件目录/文件名（逗号分隔，按路径段子串匹配） */
    svnExclude: z<string, string>;
    /** 本机 PRD 工作副本根（默认 F:\PRD_SVN）；仅用于守则提示语里的索引表路径，换机器时改这里 */
    prdRoot: z<string, string>;
    /** 本机代码库根（默认空 = 未配置，源码相关能力停用）；仅用于插件自带技能里的路径占位符替换 */
    codeRoot: z<string, string>;
}>, Schemastery.ObjectT<{
    /** 术语表文件路径；留空则用 ~/.dsh/pm-assistant/glossary.md */
    glossaryPath: z<string, string>;
    /** svn 命令行路径；留空自动探测（PATH → TortoiseSVN / SlikSvn 常见安装位置） */
    svnExe: z<string, string>;
    /** 索引表文件名关键词（默认「PRD文档索引」）——只把工作副本内**已修改**的索引表一并提交 */
    svnIndexGlob: z<string, string>;
    /** 额外排除的内部件目录/文件名（逗号分隔，按路径段子串匹配） */
    svnExclude: z<string, string>;
    /** 本机 PRD 工作副本根（默认 F:\PRD_SVN）；仅用于守则提示语里的索引表路径，换机器时改这里 */
    prdRoot: z<string, string>;
    /** 本机代码库根（默认空 = 未配置，源码相关能力停用）；仅用于插件自带技能里的路径占位符替换 */
    codeRoot: z<string, string>;
}>>;
export declare function apply(ctx: Context, config: Config): void;
