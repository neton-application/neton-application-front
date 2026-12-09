import type { MenuNode } from "./types";

export interface NavItem {
  name: string;
  path: string;
  icon?: string | null;
  children?: NavItem[];
}

function joinPath(parent: string, own?: string | null): string {
  if (!own) return parent;
  if (own.startsWith("/")) return own;
  return `${parent.replace(/\/$/, "")}/${own}`;
}

/** 菜单树 → { 完整路由路径: 页面 component key }（只收 type=2 的可用菜单）。 */
export function buildRouteMap(menus: MenuNode[]): Record<string, string> {
  const map: Record<string, string> = {};
  const walk = (nodes: MenuNode[], base: string) => {
    for (const n of nodes) {
      if (n.status !== 1) continue;
      const full = joinPath(base, n.path);
      if (n.type === 2 && n.component) map[full] = n.component;
      if (n.children?.length) walk(n.children, full);
    }
  };
  walk(menus, "");
  return map;
}

/**
 * 菜单树 → { 完整路由路径: 菜单名 }。
 *
 * 默认语言下这就是页签标题的权威来源（运营在后台改菜单名，页签与首帧都跟着变）。
 * 客户端工作区与服务端 `generateMetadata` 都调它，避免两处各写一遍树遍历而漂移。
 * 名称这里**不做 i18n 覆盖**：非默认语言的词条要等客户端拿到词条集，服务端首帧按默认语言出。
 */
export function buildMenuTitleByPath(menus: MenuNode[]): Record<string, string> {
  const nameByKey = new Map<string, string>();
  const walk = (nodes: MenuNode[]) => {
    for (const node of nodes) {
      if (node.component) nameByKey.set(node.component, node.name);
      if (node.children?.length) walk(node.children);
    }
  };
  walk(menus);
  const titles: Record<string, string> = {};
  for (const [path, key] of Object.entries(buildRouteMap(menus))) {
    const name = nameByKey.get(key);
    if (name) titles[path] = name;
  }
  return titles;
}

/** 精确匹配 manifest 路径；`:segment` 只匹配一个非空 URL segment。 */
export function matchManifestPath(pattern: string, pathname: string): boolean {
  const expected = pattern.split("/").filter(Boolean);
  const actual = pathname.split("/").filter(Boolean);
  return expected.length === actual.length && expected.every((part, index) => part.startsWith(":") || part === actual[index]);
}

/** 菜单树 → 侧栏导航（目录+菜单，尊重 visible/status/sort）。 */
export function buildNav(menus: MenuNode[]): NavItem[] {
  const walk = (nodes: MenuNode[], base: string): NavItem[] =>
    nodes
      .filter((n) => n.status === 1 && n.visible && (n.type === 1 || n.type === 2))
      .sort((a, b) => a.sort - b.sort)
      .map((n) => {
        const full = joinPath(base, n.path);
        const children = n.children?.length ? walk(n.children, full) : undefined;
        return {
          name: n.name,
          path: full,
          icon: n.icon,
          children: children?.length ? children : undefined,
        };
      });
  return walk(menus, "");
}
