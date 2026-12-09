/**
 * 词条模板渲染（无 React 依赖）。
 *
 * 单独成文件的理由和 C 端一样：`i18n.tsx` 是 `"use client"` 模块，服务端（RSC /
 * `generateMetadata`）import 它拿到的是客户端引用、调用即报错，而首帧标题需要同一个插值口径。
 */

/** 渲染一条模板。导出给测试与非 React 场景（如 manifest 标题）使用。 */
export function formatMessage(template: string, params: Record<string, unknown> | undefined, locale: string): string {
  if (!params) return template;
  return template.replace(
    /\{(\w+)(?:,\s*plural,\s*((?:[^{}]|\{[^{}]*\})*))?\}/g,
    (whole, name: string, plural: string | undefined) => {
      const value = params[name];
      if (plural === undefined) return value === undefined || value === null ? whole : String(value);
      const n = Number(value);
      const options = parsePluralOptions(plural);
      const exact = options[`=${n}`];
      const category = new Intl.PluralRules(locale).select(n);
      const chosen = exact ?? options[category] ?? options.other ?? "";
      return chosen.replace(/#/g, new Intl.NumberFormat(locale).format(n));
    },
  );
}

export function parsePluralOptions(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(=?\w+)\s*\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) out[m[1]] = m[2];
  return out;
}
