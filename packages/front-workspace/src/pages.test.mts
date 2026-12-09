import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePageTitle, titleForWorkspacePath } from "./pages.ts";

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
