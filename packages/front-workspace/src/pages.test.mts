import assert from "node:assert/strict";
import { test } from "node:test";
import { localizeMenuTitle, localizeMenuTitleByPath, localizeModuleTitles, resolvePageTitle, titleForWorkspacePath } from "./pages.ts";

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
