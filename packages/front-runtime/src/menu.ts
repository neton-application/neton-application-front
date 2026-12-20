import type { MenuNode } from "./types";

/** 只移除明确下线的页面，保留未识别的扩展菜单和独立目录。 */
export function withoutRetiredMenus(menus: MenuNode[], retired: ReadonlySet<string>): MenuNode[] {
  if (!retired.size) return menus;
  return menus.flatMap((node) => {
    if (node.type === 2 && node.component && retired.has(node.component)) return [];
    if (!node.children?.length) return [node];
    const children = withoutRetiredMenus(node.children, retired);
    return node.type === 1 && !children.length ? [] : [{ ...node, children }];
  });
}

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
 *
 * 按**节点自己的名字**记账，而不是按 component 反查：同一个页面常被复制成两个入口
 * （`/system/sms/sms-channel` 与 `/system/message/message-channel` 都是 `system/sms/channel/index`），
 * 按 component 取名的话后一条会把前一条覆盖掉，两个页签就只剩一个名字。
 * 目录节点（type=1）也留一份：它没有页面本体，但首帧与面包屑需要它的名字，
 * 否则访问一个真实存在的目录路径只剩裸站点名。
 */
export function buildMenuTitleByPath(menus: MenuNode[]): Record<string, string> {
  const titles: Record<string, string> = {};
  const walk = (nodes: MenuNode[], base: string) => {
    for (const node of nodes) {
      if (node.status !== 1) continue;
      const full = joinPath(base, node.path);
      if ((node.type === 2 && node.component) || node.type === 1) titles[full] = node.name;
      if (node.children?.length) walk(node.children, full);
    }
  };
  walk(menus, "");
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
