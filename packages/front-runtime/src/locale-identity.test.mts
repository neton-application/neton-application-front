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
    assert.equal(resolveInitialLocale(config, null), "en-US",
      "unset preference is not a preference: the cached choice of the previous account is void, the browser decides");
    assert.equal(resolveInitialLocale(config, "en-US"), "en-US");
    assert.equal(resolveInitialLocale(config, "zh-CN"), "zh-CN",
      "an explicit account preference still outranks the browser");
    assert.equal(resolveInitialLocale(config, undefined), "zh-CN",
      "anonymous: the local cache is the visitor's own choice and stays in force");
  });
  // Browser silent (unsupported) → the documented tail: international default. The site language
  // (config.defaultLocale here) is a system-side setting and must NOT be the visitor's fallback.
  withWindow("zh-CN", ["fr-FR"], () => {
    assert.equal(resolveInitialLocale(config, null), "en-US", "unsupported browser language falls to English, not the site language (cache still void)");
    assert.equal(resolveInitialLocale(config, undefined), "zh-CN", "anonymous keeps this browser's own cached choice");
  });
  // Positive control that the tail is not a constant: with no English bundle the bottom is defaultLocale.
  {
    const noEnglish = { locales: ["zh-CN", "zh-TW"], defaultLocale: "zh-CN" };
    withWindow(null, ["fr-FR"], () => {
      assert.equal(resolveInitialLocale(noEnglish, null), "zh-CN", "no English bundle to render → the configured default");
      assert.equal(resolveInitialLocale(noEnglish, undefined), "zh-CN", "anonymous with an empty cache: same bottom");
    });
  }
});
