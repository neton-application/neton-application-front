import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRoute } from "./route.ts";
import {
  buildWorkspacePages,
  localizeMenuTitle,
  localizeMenuTitleByPath,
  localizeModuleTitles,
  resolvePageTitle,
  titleForWorkspacePath,
} from "./pages.ts";

const MODULES = [{
  pages: [
    { key: "a.list", path: "/a/list", entry: "x" },
    { key: "a.any", path: "/a/:seg", entry: "v", title: "Wildcard" },
    { key: "a.detail", path: "/a/detail/:id", entry: "y", standalone: true },
    { key: "c.user", path: "/c/user/:id", entry: "w", title: "Account · :id", standalone: true },
    { key: "b.app", path: "/b/app", entry: "z", title: "Pay apps" },
  ],
}];

test("resolvePageTitle prefers the manifest title, then the menu name, then the last static segment", () => {
  const menu = { "/a/list": "Device list" };
  assert.equal(resolvePageTitle({ path: "/a/list" }, menu), "Device list");
  assert.equal(resolvePageTitle({ path: "/a/list", title: "Explicit" }, menu), "Explicit");
  assert.equal(resolvePageTitle({ path: "/unknown/page" }, menu), "page");
  assert.equal(resolvePageTitle({ path: "/unknown/:id" }, menu), "unknown");
});

test("titleForWorkspacePath matches static segments before :param ones regardless of input order", () => {
  assert.equal(titleForWorkspacePath("/a/list", MODULES, { "/a/list": "Device list" }), "Device list");
  const reversed = [{ pages: [...MODULES[0]!.pages].reverse() }];
  assert.equal(titleForWorkspacePath("/a/list", reversed, { "/a/list": "Device list" }), "Device list");
  assert.equal(titleForWorkspacePath("/a/other", MODULES, {}), "Wildcard");
});

test("titleForWorkspacePath substitutes :placeholders with the actual route param", () => {
  assert.equal(titleForWorkspacePath("/c/user/u-9", MODULES, {}), "Account · u-9");
  assert.equal(titleForWorkspacePath("/a/list/", MODULES, { "/a/list": "Device list" }), "Device list",
    "a trailing slash must not lose the title");
});

test("titleForWorkspacePath never turns a path slug into a page title", () => {
  // The first frame is what a no-JS visitor sees; `list - Site` reads as a fake page name,
  // so a matched page without a manifest title or menu name returns undefined instead.
  assert.equal(titleForWorkspacePath("/a/detail/42", MODULES, {}), undefined);
  assert.equal(titleForWorkspacePath("/nothing/here", MODULES, {}), undefined);
  assert.equal(titleForWorkspacePath("/", MODULES, {}), undefined);
  // The tab title (client side) still needs a value, and resolvePageTitle keeps the fallback.
  assert.equal(resolvePageTitle({ path: "/a/detail/:id" }, {}), "detail");
});

test("localizeMenuTitle prefers the component-key entry, then the path entry, then the raw name", () => {
  const routeMap = { "/a/list": "a.list" };
  const table = { menu: { "menu.a.list": "Devices", "menu./a/list": "By path" } as Record<string, string> };
  const lookup = (key: string) => table.menu[key];
  assert.equal(localizeMenuTitle("/a/list", "Operator name", routeMap, lookup), "Devices");
  assert.equal(localizeMenuTitle("/a/list", "Operator name", {}, lookup), "By path");
  assert.equal(localizeMenuTitle("/z/none", "Operator name", {}, () => undefined), "Operator name",
    "no entry keeps the operator's own wording; a title must never degrade to a key");
  table.menu["menu.a.list"] = "";
  assert.equal(localizeMenuTitle("/a/list", "Operator name", routeMap, lookup), "By path",
    "an empty translation must not win over the path entry");
});

test("localizeMenuTitleByPath maps every entry through the same single-path rule", () => {
  const out = localizeMenuTitleByPath(
    { "/a/list": "设备列表", "/z/none": "Custom" },
    { "/a/list": "a.list" },
    (key) => (key === "menu.a.list" ? "Devices" : undefined),
  );
  assert.deepEqual(out, { "/a/list": "Devices", "/z/none": "Custom" });
});

test("localizeModuleTitles only rewrites pages that already carry a manifest title", () => {
  const modules = localizeModuleTitles(MODULES, (key) => (key === "title.b.app" ? "Payment apps" : undefined));
  assert.equal(modules[0]!.pages.find((p) => p.key === "b.app")!.title, "Payment apps");
  assert.equal(modules[0]!.pages.find((p) => p.key === "a.any")!.title, "Wildcard",
    "no entry keeps the manifest title instead of dropping it");
  assert.equal(modules[0]!.pages.find((p) => p.key === "a.list")!.title, undefined,
    "an untitled page must not gain a title from the translation table");
  assert.notEqual(modules[0], MODULES[0], "the manifest array is replaced, not written in place");
  assert.equal(MODULES[0]!.pages.find((pg) => pg.key === "b.app")!.title, "Pay apps", "input stays untouched");
});

test("a localized manifest title still resolves through titleForWorkspacePath", () => {
  const modules = localizeModuleTitles(MODULES, (key) => (key === "title.c.user" ? "Account detail · :id" : undefined));
  assert.equal(titleForWorkspacePath("/c/user/u-9", modules, {}), "Account detail · u-9",
    "placeholder substitution must survive the translation step, otherwise the first frame shows `:id`");
});

/** 后端菜单里同一个 component 挂在两个路径下（复制入口），或 path 写法与 manifest 不一致。 */
const MENU_ROUTE_MAP = { "/x/deep": "a.list", "/b/copied": "b.app", "/a/list": "a.list" };
const loadStub = () => async () => ({ default: () => null });

test("titleForWorkspacePath falls back to the menu route map when the menu path is not a manifest route", () => {
  assert.equal(titleForWorkspacePath("/x/deep", MODULES, { "/x/deep": "Duplicated list" }, MENU_ROUTE_MAP), "Duplicated list");
  assert.equal(titleForWorkspacePath("/b/copied", MODULES, {}, MENU_ROUTE_MAP), "Pay apps",
    "no menu name for that entry: the page's own manifest title still names it");
  assert.equal(titleForWorkspacePath("/x/deep", MODULES, {}, MENU_ROUTE_MAP), undefined,
    "an alias with neither a menu name nor a manifest title stays bare — it must not degrade to a slug");
  assert.equal(titleForWorkspacePath("/x/deep", MODULES, {}, {}), undefined,
    "without the route map and without a menu entry nothing is invented — the negative control");
  assert.equal(titleForWorkspacePath("/a/list", MODULES, { "/a/list": "Device list" }, MENU_ROUTE_MAP), "Device list",
    "a path a manifest page already matches keeps the page's own title (no alias interference)");
  assert.equal(titleForWorkspacePath("/a/other", MODULES, { "/a/other": "Anything" }, MENU_ROUTE_MAP), "Wildcard",
    "a real param page outranks a menu name for the same URL");
});

test("titleForWorkspacePath names a menu directory from the menu table instead of leaving a bare site name", () => {
  assert.equal(titleForWorkspacePath("/system", MODULES, { "/system": "System" }, {}), "System");
  assert.equal(titleForWorkspacePath("/nothing/here", MODULES, { "/system": "System" }, MENU_ROUTE_MAP), undefined,
    "a path that is neither a page nor a menu entry stays unnamed — no slug, no invented title");
});

test("buildWorkspacePages adds an alias page per menu path that points at an installed page", () => {
  const registry = { "a.list": loadStub(), "b.app": loadStub() };
  const pages = buildWorkspacePages(MODULES, registry, { "/x/deep": "Duplicated list" }, MENU_ROUTE_MAP);
  const alias = pages.find((page) => page.path === "/x/deep");
  assert.ok(alias, "the copy entry must become openable");
  assert.equal(alias!.key, "a.list@/x/deep", "the alias keeps its own tab identity");
  assert.equal(alias!.title, "Duplicated list");
  assert.equal(alias!.load, registry["a.list"], "same loader as the real route, not a second instance of it");
  assert.equal(pages.filter((page) => page.path === "/a/list").length, 1, "a path a page already matches must not be aliased twice");
  assert.ok(resolveRoute(pages, "/x/deep"), "the workspace store can now resolve the menu path");
});

test("buildWorkspacePages leaves uninstalled components and parameterised menu paths alone", () => {
  const pages = buildWorkspacePages(MODULES, { "a.list": loadStub() }, {}, {
    "/x/deep": "a.list", "/ghost/page": "missing.page", "/y/:id": "a.list",
  });
  // 只有 registry 里有 loader 的 manifest 页面会进表，别名同理：没装的模块不能凭空出现。
  assert.deepEqual(pages.map((page) => page.path).sort(), ["/a/list", "/x/deep"]);
  assert.equal(resolveRoute(pages, "/ghost/page"), null, "a menu entry whose module is not installed stays unopenable");
  assert.equal(resolveRoute(pages, "/y/1"), null, "a menu path with a `:param` is not aliased");
});
