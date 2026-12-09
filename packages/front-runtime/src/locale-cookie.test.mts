import { test } from "node:test";
import assert from "node:assert/strict";
import { ensureLocaleCookie, LOCALE_STORAGE_KEY } from "./locale-resolution.ts";

/** Minimal `document` stand-in: records every cookie write, keeps the readable state. */
function withDocument<T>(initialCookie: string, run: (writes: string[]) => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const writes: string[] = [];
  let cookie = initialCookie;
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    get: () => ({
      get cookie() { return cookie; },
      set cookie(value: string) { writes.push(value); cookie = cookie ? `${cookie}; ${value}` : value; },
    }),
  });
  try {
    return run(writes);
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

test("a local choice with no cookie is written back so the next server frame agrees", () => {
  withDocument("", (writes) => {
    ensureLocaleCookie("zh-CN", 31536000);
    assert.equal(writes.length, 1, "missing cookie must be healed");
    assert.ok(writes[0].startsWith(`${LOCALE_STORAGE_KEY}=zh-CN;`), `cookie payload: ${writes[0]}`);
    // Without path=/ the cookie is scoped to the current directory and the server stops seeing it
    // on sibling routes — the exact failure this heals.
    assert.ok(writes[0].includes("path=/"), "cookie must be path-scoped to the site");
    assert.ok(writes[0].includes(`max-age=${31536000}`), "cookie must carry the expiry");
    assert.ok(writes[0].includes("samesite=lax"), "cookie must stay first-party-only");
  });
});

test("an existing cookie is never overwritten", () => {
  // Another tab (or a fresh switch) wrote it more recently than this mount; clobbering would undo it.
  withDocument(`theme=dark; ${LOCALE_STORAGE_KEY}=en-US`, (writes) => {
    ensureLocaleCookie("zh-CN", 31536000);
    assert.deepEqual(writes, [], "a present cookie means nothing to heal");
  });
  // Positive control: the skip is keyed on *this* cookie name, not on the header being non-empty.
  withDocument("theme=dark", (writes) => {
    ensureLocaleCookie("en-US", 31536000);
    assert.equal(writes.length, 1, "unrelated cookies must not suppress the heal");
  });
  // A longer value that merely shares a prefix must not be mistaken for ours.
  withDocument(`${LOCALE_STORAGE_KEY}-backup=en-US`, (writes) => {
    ensureLocaleCookie("zh-CN", 31536000);
    assert.equal(writes.length, 1, "a suffixed key is not our cookie");
  });
});

test("no locale and no document are both no-ops", () => {
  withDocument("", (writes) => {
    ensureLocaleCookie("", 31536000);
    assert.deepEqual(writes, [], "nothing to heal from an empty choice");
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Reflect.deleteProperty(globalThis, "document");
  try {
    assert.doesNotThrow(() => ensureLocaleCookie("zh-CN", 31536000), "server-side import must not touch document");
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
  }
});
