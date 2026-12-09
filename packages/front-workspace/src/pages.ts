import { matchPath } from "./route";
import type { WorkspacePage } from "./types";

/**
 * manifest 的最小形状。
 *
 * 刻意不 import 任何一条产品线的 contract 包：admin 线是 front-contract，C 端线是
 * client-contract，两者结构一致但是不同的包。工作区只需要这几个字段，用结构化类型
 * 两边都能传进来，运行时因此对产品线保持中立。
 */
export interface WorkspaceModuleManifest {
  pages: Array<{
    key: string;
    path: string;
    entry: string;
    standalone?: boolean;
    identity?: string[];
    title?: string;
  }>;
}

export type PageLoaderRegistry = Record<string, () => Promise<{ default: React.ComponentType }>>;

/**
 * manifest + 构建期 loader 注册表 → 工作区页面表。
 *
 * 标题优先级：manifest 显式 `title` > 后端菜单名 > 路径末段。
 * 后端菜单名对列表/配置这类页面最准确（运营改菜单名，页签跟着变），
 * manifest 的 title 留给菜单里没有的 standalone 详情页。
 *
 * [routeMap]（后端菜单的 { 路径: component }）用来补**菜单路径 ≠ manifest 路由**的那类错位：
 * 运营把同一份页面复制成两个入口（消息中心 / 短信管理下的同一页），或两边 path 写法不同
 * （`/system/sms/sms-channel` vs manifest 的 `/system/sms/channel`）。只按 manifest path 匹配的话，
 * `store.open()` 直接返回 null —— 点导航没反应，首帧也只剩裸站点名。这里按 component（就是页面 key）
 * 补一条同 loader 的别名页，标题取该菜单自己的名字。
 */
export function buildWorkspacePages(
  modules: WorkspaceModuleManifest[],
  registry: PageLoaderRegistry,
  menuTitleByPath: Record<string, string> = {},
  routeMap: Record<string, string> = {},
): WorkspacePage[] {
  const pages: WorkspacePage[] = [];
  for (const module of modules) {
    for (const page of module.pages) {
      const load = registry[page.key];
      if (!load) continue;
      pages.push({
        key: page.key,
        path: page.path,
        identity: page.identity ?? [],
        title: resolvePageTitle(page, menuTitleByPath),
        standalone: Boolean(page.standalone),
        load,
      });
    }
  }
  const byKey = new Map(pages.map((page) => [page.key, page]));
  for (const [menuPath, componentKey] of Object.entries(routeMap)) {
    if (menuPath.includes(":")) continue; // 菜单里不该出现参数段，出现就不猜
    const source = byKey.get(componentKey);
    if (!source) continue; // 模块没装：由导航/权限那边交代，不在这里凭空造页
    if (pages.some((page) => matchPath(page.path, menuPath))) continue; // 已有页面命中，别抢
    pages.push({ ...source, key: `${componentKey}@${menuPath}`, path: menuPath, title: menuTitleByPath[menuPath] ?? source.title });
  }
  // 静态段优先于 `:param` 段：`/pay/app` 必须先于 `/privchat/user/:id` 之类的
  // 同长度模式被尝试，否则字面量路径可能被参数模式抢先匹配。
  pages.sort((a, b) => paramCount(a.path) - paramCount(b.path));
  return pages;
}

function paramCount(path: string): number {
  return path.split("/").filter((s) => s.startsWith(":")).length;
}

/** 单页标题：优先级同 [buildWorkspacePages]（manifest `title` > 后端菜单名 > 路径末段）。 */
export function resolvePageTitle(
  page: { path: string; title?: string },
  menuTitleByPath: Record<string, string> = {},
): string {
  return page.title ?? menuTitleByPath[page.path] ?? fallbackTitle(page.path);
}

/** 单个菜单名的词条覆盖：`menu.<页面 key>` > `menu.<路径>` > 后端原文。 */
export function localizeMenuTitle(
  path: string,
  name: string,
  routeMap: Record<string, string>,
  lookup: (key: string) => string | undefined,
): string {
  const key = routeMap[path];
  return (key && lookup(`menu.${key}`)) || lookup(`menu.${path}`) || name;
}

/**
 * 菜单名按语言换词条（规则见 [localizeMenuTitle]）。
 *
 * 默认语言整条跳过（调用方判 `useIsDefaultLocale` / `isDefaultLocale`）：那一档页名就该是
 * 后台菜单原文，运营改的名照旧生效。服务端首帧与客户端页签共用这一份映射，
 * 否则两边各写一遍树形回退，水合前后就不是同一个值。
 */
export function localizeMenuTitleByPath(
  menuTitleByPath: Record<string, string>,
  routeMap: Record<string, string>,
  lookup: (key: string) => string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [path, name] of Object.entries(menuTitleByPath)) {
    out[path] = localizeMenuTitle(path, name, routeMap, lookup);
  }
  return out;
}

/** manifest 显式标题按语言换词条（`title.<页面 key>`，没有词条保留原文）。规则同上。 */
export function localizeModuleTitles(
  modules: WorkspaceModuleManifest[],
  lookup: (key: string) => string | undefined,
): WorkspaceModuleManifest[] {
  return modules.map((module) => ({
    ...module,
    pages: module.pages.map((page) => (page.title ? { ...page, title: lookup(`title.${page.key}`) ?? page.title } : page)),
  }));
}

/**
 * 路径 → 页面标题，服务端首帧用（无 JS 时标签页就得靠它）。
 *
 * 与 [buildWorkspacePages] 同源：静态段先于 `:param` 段匹配（同一个排序口径），标题里的 `:name`
 * 占位换成实际参数（客户端 `defaultTitleOf` 同款替换，否则 standalone 详情页首帧会露出「账号详情 · :id」）。
 *
 * 差别只有一处，而且是故意的：这里**不用路径末段兜底**。
 * 末段是 slug，写进标签页就是 `list - DeviceAdmin` 这种假页名；首帧宁可退回站点名，
 * 等客户端拿到菜单名再补上（水合后 `resolvePageTitle` 那条才是页签标题的完整优先级）。
 *
 * [routeMap] 与 [buildWorkspacePages] 同一份补位：菜单路径和 manifest 路由不一致时，
 * 按 component（页面 key）找回页面，标题用该菜单自己的名字；目录节点没有页面本体，
 * 但它在 `menuTitleByPath` 里有名字，也不能只留裸站点名。
 */
export function titleForWorkspacePath(
  pathname: string,
  modules: WorkspaceModuleManifest[],
  menuTitleByPath: Record<string, string> = {},
  routeMap: Record<string, string> = {},
): string | undefined {
  const path = pathname.replace(/\/+$/, "") || "/";
  const pages = modules.flatMap((module) => module.pages).sort((a, b) => paramCount(a.path) - paramCount(b.path));
  for (const page of pages) {
    const params = matchPath(page.path, path);
    if (!params) continue;
    const title = page.title ?? menuTitleByPath[page.path];
    return title?.replace(/:([A-Za-z0-9_]+)/g, (_, name: string) => params[name] ?? "");
  }
  const aliasKey = routeMap[path];
  const alias = aliasKey ? pages.find((page) => page.key === aliasKey) : undefined;
  const menuName = menuTitleByPath[path];
  const fallbackTitleOfAlias = alias ? menuName ?? alias.title : menuName;
  return fallbackTitleOfAlias?.replace(/:([A-Za-z0-9_]+)/g, "") || undefined;
}

function fallbackTitle(path: string): string {
  const segments = path.split("/").filter(Boolean).filter((s) => !s.startsWith(":"));
  return segments[segments.length - 1] ?? "页面";
}
