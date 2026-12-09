/**
 * 服务端（RSC / `generateMetadata`）用的词条查询。
 *
 * 与客户端 `i18n.tsx` 同一回退链：请求语言 → 默认语言 → key 本身；差别是这里在 Node 里
 * `await` 构建期注册表的动态 import（模块语言包不静态打入壳）。首帧要按**请求语言**出页名，
 * 否则英文浏览器会先看到中文页名、水合后又被改回英文。
 *
 * 只读词条，不建 React 上下文：服务端拿不到 `useT`。
 */
import { formatMessage } from "./format-message";
import type { I18nConfig, LocaleRegistry, Messages, StaticCatalogs } from "./i18n";

export interface ServerTranslate {
  (key: string, params?: Record<string, unknown>): string;
  has(key: string): boolean;
  readonly locale: string;
  readonly namespace: string;
}

export interface ServerI18n {
  /** 单命名空间翻译（壳词条：登录页、MFA、控制窗标题）。 */
  getServerT(namespace: string, locale: string): Promise<ServerTranslate>;
  /**
   * 跨命名空间取原文（菜单名 / manifest 标题：词条分散在各模块包里）。
   * 命中不到返回 `undefined`，调用方保留后端原文 —— 页名宁可露出运营写的中文名，也不能变成 key。
   */
  lookupAcross(namespaces: readonly string[], locale: string): Promise<(key: string) => string | undefined>;
  /** 默认语言判定与 `useIsDefaultLocale` 同口径：默认语言下必须直接用后端菜单名（运营改的名照旧生效）。 */
  isDefaultLocale(locale: string): boolean;
}

export function createServerI18n(options: { config: I18nConfig; registry: LocaleRegistry; catalogs: StaticCatalogs }): ServerI18n {
  const { config } = options;
  const cache = new Map<string, Promise<Messages | undefined>>();

  function load(namespace: string, locale: string): Promise<Messages | undefined> {
    const id = `${namespace}:${locale}`;
    let pending = cache.get(id);
    if (!pending) {
      const fromStatic = options.catalogs[namespace]?.[locale];
      const loader = options.registry[namespace]?.[locale];
      pending = fromStatic
        ? Promise.resolve(fromStatic)
        : loader ? loader().then((mod) => mod.default).catch(() => undefined) : Promise.resolve(undefined);
      cache.set(id, pending);
    }
    return pending;
  }

  /** 请求语言在前、默认语言在后兜底；默认语言自身不重复取一遍。 */
  async function chain(namespace: string, locale: string): Promise<Messages[]> {
    const langs = locale === config.defaultLocale ? [locale] : [locale, config.defaultLocale];
    const loaded = await Promise.all(langs.map((lang) => load(namespace, lang)));
    return loaded.filter((messages): messages is Messages => messages !== undefined);
  }

  return {
    async getServerT(namespace, locale) {
      const messages = await chain(namespace, locale);
      const lookup = (key: string) => {
        for (const map of messages) if (map[key] !== undefined) return map[key];
        return undefined;
      };
      const t = ((key: string, params?: Record<string, unknown>) => {
        const template = lookup(key);
        if (template === undefined) {
          if (process.env.NODE_ENV !== "production") console.warn(`[i18n] missing message ${namespace}.${key} (${locale})`);
          return key;
        }
        return formatMessage(template, params, locale);
      }) as ServerTranslate;
      t.has = (key) => lookup(key) !== undefined;
      Object.defineProperty(t, "locale", { value: locale });
      Object.defineProperty(t, "namespace", { value: namespace });
      return t;
    },
    async lookupAcross(namespaces, locale) {
      const lists = await Promise.all(namespaces.map((namespace) => chain(namespace, locale)));
      const ordered = lists.flat();
      return (key: string) => {
        for (const messages of ordered) if (messages[key] !== undefined) return messages[key];
        return undefined;
      };
    },
    isDefaultLocale: (locale) => locale === config.defaultLocale,
  };
}
