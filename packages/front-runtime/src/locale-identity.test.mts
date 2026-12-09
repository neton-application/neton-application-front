import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveInitialLocale } from "./locale-resolution.ts";

const config = { locales: ["zh-CN", "en-US"], defaultLocale: "zh-CN" };

/** Swap the whole `window` for the duration of `run` (the resolver reads localStorage + navigator). */
function withWindow<T>(saved: string | null, languages: string[], run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { getItem: () => saved }, navigator: { languages },
  } });
  try {
    return run();
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

test("unconfigured identity must not inherit previous account's local cache", () => {
  // Cache and browser deliberately disagree here: only then does the fixture prove that an unset
  // account preference voids the cached choice while the browser signal still decides.
  withWindow("zh-CN", ["en-US"], () => {
    assert.equal(resolveInitialLocale(config, "zh-CN", null), "en-US",
      "unset preference is not a preference: the cached choice of the previous account is void, the browser decides");
    assert.equal(resolveInitialLocale(config, "zh-CN", "en-US"), "en-US");
    assert.equal(resolveInitialLocale(config, "zh-CN", "zh-CN"), "zh-CN",
      "an explicit account preference still outranks the browser");
    assert.equal(resolveInitialLocale(config, "en-US", undefined), "zh-CN",
      "anonymous: the local cache is the visitor's own choice and stays in force");
  });
  // Browser silent (unsupported) → the documented tail: site language, then international default.
  withWindow("zh-CN", ["fr-FR"], () => {
    assert.equal(resolveInitialLocale(config, "zh-CN", null), "zh-CN", "unsupported browser language falls to the site language (cache still void)");
    assert.equal(resolveInitialLocale(config, undefined, null), "en-US", "no site language either → international default");
    assert.equal(resolveInitialLocale(config, undefined, undefined), "zh-CN", "anonymous keeps this browser's own cached choice");
  });
});
