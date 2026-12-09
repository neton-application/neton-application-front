/**
 * 语种解析（纯函数，服务端与客户端共用）。
 *
 * 🔴 这里不能出现 React，也不能被 `i18n.tsx`（`"use client"`）之外的服务端代码反过来经 `i18n.tsx` 取用：
 * 客户端模块的导出在 RSC 里是引用代理，服务端一调就报错。`generateMetadata` 要用 [i18nConfigFromEnv] 与
 * [resolveRequestLocale]，一律走 `@neton/application-front-runtime/locale-resolution` 这条子路径。
 */
export interface I18nConfig {
  locales: string[];
  defaultLocale: string;
  /** 展示时区；缺省用浏览器时区。服务端一律以 UTC 时间戳传输。 */
  timeZone?: string;
}

/** 构建期配置：NEXT_PUBLIC_NETON_LOCALES（逗号分隔）、NEXT_PUBLIC_NETON_DEFAULT_LOCALE、NEXT_PUBLIC_NETON_TIME_ZONE。 */
export function i18nConfigFromEnv(): I18nConfig {
  const locales = (process.env.NEXT_PUBLIC_NETON_LOCALES ?? "zh-CN,en-US").split(",").map((s) => s.trim()).filter(Boolean);
  const defaultLocale = process.env.NEXT_PUBLIC_NETON_DEFAULT_LOCALE?.trim() || locales[0] || "zh-CN";
  return { locales, defaultLocale, timeZone: process.env.NEXT_PUBLIC_NETON_TIME_ZONE?.trim() || undefined };
}


// A single tag, never an Accept-Language header/list. Candidate order is not a language policy.
export function matchLocale(preference: string | undefined, locales: string[]): string | undefined {
  if (!preference) return undefined;
  let tag: Intl.Locale;
  try { tag = new Intl.Locale(preference.replaceAll("_", "-")); } catch { return undefined; }
  const candidates = locales.flatMap((value) => {
    try { return [{ value, tag: new Intl.Locale(value) }]; } catch { return []; }
  });
  const exact = candidates.find((c) => c.tag.toString() === tag.toString());
  if (exact) return exact.value;
  if (tag.language === "zh") {
    const script = tag.script ?? (["TW", "HK", "MO"].includes(tag.region ?? "") ? "Hant" : "Hans");
    return candidates.filter((c) => c.tag.language === "zh" && c.tag.maximize().script === script)
      .sort((a, b) => a.value.localeCompare(b.value))[0]?.value;
  }
  return candidates.filter((c) => c.tag.language === tag.language && (!tag.script || c.tag.maximize().script === tag.script))
    .sort((a, b) => Number(b.tag.toString() === tag.language) - Number(a.tag.toString() === tag.language) || a.value.localeCompare(b.value))[0]?.value;
}

/** 国际默认语言：浏览器与个人偏好都没表态、或浏览器语言不受支持时落这里（客户端的兜底末端）。 */
export const INTERNATIONAL_LOCALE = "en-US";

/** 本地手选语言的持久化键：localStorage 给水合后用，同名 Cookie 让服务端首帧也看得见。 */
export const LOCALE_STORAGE_KEY = "neton.locale";

/**
 * 服务端首帧只看得见 Cookie，看不见 localStorage。这台浏览器的手选还在本地、Cookie 却没了
 * （隐私清理、换子域首访、Cookie 被拒）时，服务端只能按 `Accept-Language` 出帧，水合后再被
 * 本地手选拽回去 —— 就是「先英文后中文」闪一次。挂载时把手选补写回去，下一帧起两边一致。
 *
 * 已有同名 Cookie 就不动：另一处写入代表更新的意图，覆盖它会把别的标签页的选择抹掉。
 */
export function ensureLocaleCookie(locale: string, maxAgeSeconds: number): void {
  if (!locale || typeof document === "undefined") return;
  const prefix = `${LOCALE_STORAGE_KEY}=`;
  for (const pair of document.cookie.split(";")) if (pair.trim().startsWith(prefix)) return;
  document.cookie = `${prefix}${encodeURIComponent(locale)};path=/;max-age=${maxAgeSeconds};samesite=lax`;
}

export interface RequestLocaleInput {
  config: I18nConfig;
  /** 请求头的原文 `Accept-Language`（服务端唯一能拿到的浏览器语言信号）。 */
  acceptLanguage?: string | null;
  /** 上一回合写下的 `neton.locale` Cookie：匿名手选，作用域是这台浏览器。 */
  savedLocale?: string | null;
  /**
   * 登录账号的服务端偏好。三态同 [resolveInitialLocale]：`undefined` = 匿名，
   * `null` / 空串 = 已登录但没设置（此时不得沿用上一个账号的本地选择）。
   */
  userLocale?: string | null;
}

/**
 * 服务端首帧的语种：账号偏好 > 本机手选 > 浏览器 `Accept-Language` > **英语兜底**。
 *
 * 客户端那份读 `navigator.languages` 与 localStorage，服务端读不到，只能靠请求头与 Cookie；
 * 两边顺序必须一致，否则英文浏览器就是「首帧中文 → 水合后英文」的闪一次。
 *
 * 🔴 后台「站点语言」**不参与**这条链：它是系统侧默认（系统生成内容、默认语种配置），不是给访问者
 * 兜底的语言。浏览器语言不受支持时落 [INTERNATIONAL_LOCALE]，而不是落站点语言 —— 否则一个把站点
 * 语言配成中文的商家，会让日语/法语浏览器访客整站中文且无处可退。末端若连英语都不在支持列表里
 * （没有英文包可渲染），才退到 `config.defaultLocale`。
 */
export function resolveRequestLocale(input: RequestLocaleInput): string {
  const { config, acceptLanguage, savedLocale, userLocale } = input;
  const fallback = matchLocale(INTERNATIONAL_LOCALE, config.locales) ?? config.defaultLocale;
  if (userLocale !== undefined) {
    const mine = matchLocale(userLocale || undefined, config.locales);
    if (mine) return mine;
    // 已登录未设置 ≠ 没有偏好这一说：它只作废这台浏览器的**手选**（那可能是上一个账号留下的），
    // 浏览器的 Accept-Language 照样算数。
    return matchAcceptLanguage(acceptLanguage, config.locales) ?? fallback;
  }
  const saved = matchLocale(savedLocale ?? undefined, config.locales);
  if (saved) return saved;
  return matchAcceptLanguage(acceptLanguage, config.locales) ?? fallback;
}

/**
 * `Accept-Language` → 受支持语言（RFC 7231 口径：q 值降序，缺省 q=1，q=0 视为排除）。
 * 通配 `*` 表示「任何都行」，不构成语言偏好，交给国际默认英语兜底。
 */
export function matchAcceptLanguage(header: string | null | undefined, locales: string[]): string | undefined {
  for (const tag of parseAcceptLanguage(header)) {
    if (tag === "*") continue;
    const matched = matchLocale(tag, locales);
    if (matched) return matched;
  }
  return undefined;
}

/** 解析请求头为语言标签数组（按 q 降序、同 q 保持原序）。畸形片段丢弃，不抛。 */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  const seen = new Set<string>();
  const items = header.split(",").map((raw, index) => {
    const [tag, ...params] = raw.trim().split(";");
    let q = 1;
    for (const param of params) {
      const [name, value] = param.split("=");
      if (name?.trim().toLowerCase() !== "q") continue;
      const parsed = Number(value?.trim());
      q = Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 0;
    }
    return { tag: tag?.trim().replaceAll("_", "-"), q, index };
  }).filter((item): item is { tag: string; q: number; index: number } => Boolean(item.tag) && item.q > 0 && !seen.has(item.tag) && (seen.add(item.tag), true));
  return items.sort((a, b) => b.q - a.q || a.index - b.index).map((item) => item.tag);
}

/**
 * 客户端水合后的语种：与 [resolveRequestLocale] 同一优先级、同一兜底末端（英语，不是站点语言）。
 *
 * 两份代码任何一条规则不一致，用户看到的就是「首帧一种语言、水合后另一种」的闪一次。
 */
export function resolveInitialLocale(config: I18nConfig, userLocale?: string | null): string {
  const fallback = matchLocale(INTERNATIONAL_LOCALE, config.locales) ?? config.defaultLocale;
  // Authenticated subjects never inherit another subject's local cache.
  if (userLocale !== undefined) {
    const mine = matchLocale(userLocale || undefined, config.locales);
    if (mine) return mine;
    if (typeof window === "undefined") return fallback;
    return browserLocale(config) ?? fallback;
  }
  if (typeof window === "undefined") return fallback;
  const saved = matchLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY) ?? undefined, config.locales);
  if (saved) return saved;
  return browserLocale(config) ?? fallback;
}

/** 浏览器自报的语言顺序（`navigator.languages`），第一个受支持的算数。 */
function browserLocale(config: I18nConfig): string | undefined {
  for (const preference of window.navigator.languages ?? [window.navigator.language]) {
    const matched = matchLocale(preference, config.locales);
    if (matched) return matched;
  }
  return undefined;
}
