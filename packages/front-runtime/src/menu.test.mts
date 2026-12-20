import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMenuTitleByPath, buildRouteMap, buildNav, withoutRetiredMenus } from "./menu.ts";
import type { MenuNode } from "./types.ts";

const node = (over: Partial<MenuNode> & { name: string }): MenuNode => ({
  id: 1,
  type: 2,
  parentId: 0,
  sort: 1,
  status: 1,
  visible: true,
  keepAlive: true,
  ...over,
} as MenuNode);

/**
 * 线上真实形状：一个目录（type=1）下两个入口指向同一份 component，
 * 且菜单 path 与 manifest 路由写法不同（`/system/sms/sms-channel` vs `/system/sms/channel`）。
 */
const MENUS: MenuNode[] = [
  node({
    name: "系统管理",
    type: 1,
    path: "/system",
    children: [
      node({ name: "短信管理", type: 1, path: "sms" }),
      node({ name: "短信渠道", path: "sms/sms-channel", component: "system/sms/channel/index" }),
      node({ name: "消息渠道", path: "message/message-channel", component: "system/sms/channel/index" }),
      node({ name: "已停用", path: "gone", component: "system/gone/index", status: 0 }),
    ],
  }),
];

test("buildMenuTitleByPath keeps each menu entry's own name even when two entries share a component", () => {
  const titles = buildMenuTitleByPath(MENUS);
  assert.equal(titles["/system/sms/sms-channel"], "短信渠道");
  assert.equal(titles["/system/message/message-channel"], "消息渠道",
    "按 component 反查会让后一条盖掉前一条，两个入口就只剩一个页签名");
  assert.equal(titles["/system/sms/gone"], undefined, "status≠1 的菜单不参与命名");
});

test("buildMenuTitleByPath names directory nodes so a real path never shows a bare site name", () => {
  const titles = buildMenuTitleByPath(MENUS);
  assert.equal(titles["/system"], "系统管理");
  assert.equal(titles["/system/sms"], "短信管理");
  assert.deepEqual(Object.keys(buildRouteMap(MENUS)), ["/system/sms/sms-channel", "/system/message/message-channel"],
    "routeMap 仍只收 type=2 且有 component 的菜单（别名解析靠它，不能混进目录）");
});

test("retired component keys disappear from navigation and routes, including aliases", () => {
  const menus = [node({ type: 1, name: "Group", path: "group", children: [
    node({ name: "Alias", path: "alias", component: "old/index" }),
    node({ name: "Active", path: "keep", component: "other/index" }),
    node({ name: "Empty", type: 1, children: [node({ name: "Old", component: "old/index" })] }),
  ] })];
  assert.equal(withoutRetiredMenus(menus, new Set()), menus);
  const filtered = withoutRetiredMenus(menus, new Set(["old/index"]));
  assert.deepEqual(buildRouteMap(filtered), { "/group/keep": "other/index" });
  assert.deepEqual(buildNav(filtered)[0]?.children?.map((item) => item.name), ["Active"]);
  assert.equal(menus[0]?.children?.length, 3);
});
