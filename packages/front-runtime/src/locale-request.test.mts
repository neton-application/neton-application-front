/**
 * 服务端首帧语种协商（`Accept-Language` / Cookie / 账号偏好）的口径。
 *
 * 12-09 用户第 ① 项：默认英语是国际规范。此前服务端只会退回站点语言（zh-CN），
 * 英文浏览器于是「首帧中文 → 水合后英文」。12-10 用户进一步明确：站点语言是**系统侧**默认，
 * 客户端一律「浏览器语言优先 + 英语兜底」，站点语言彻底退出这条链。这里钉住四件事：
 *  1. 优先级与客户端 resolveInitialLocale 逐条对齐（同序才不闪）；
 *  2. 末端兜底是英语，不是 `locales[0]`、也不是站点语言；
 *  3. 账号偏好三态不能混 —— 已登录未设置（null）不得沿用这台浏览器的旧手选；
 *  4. 没有英文词条包时（兜底本身不受支持）才落 `defaultLocale`。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchAcceptLanguage, parseAcceptLanguage, resolveRequestLocale } from "./locale-resolution.ts";

const CONFIG = { locales: ["zh-CN", "en-US"], defaultLocale: "zh-CN" };

test("parseAcceptLanguage：q 值排序、缺省 q=1、q=0 排除、畸形片段丢弃", () => {
  assert.deepEqual(parseAcceptLanguage("en-US,en;q=0.9,zh-CN;q=0.8"), ["en-US", "en", "zh-CN"]);
  assert.deepEqual(parseAcceptLanguage("zh;q=0.5,fr-FR"), ["fr-FR", "zh"], "没写 q 的排在带 q 的前面（缺省 1）");
  assert.deepEqual(parseAcceptLanguage("en;q=0,fr;q=0.2"), ["fr"], "q=0 是显式排除");
  assert.deepEqual(parseAcceptLanguage("EN-us ; Q=0.4, de"), ["de", "EN-us"], "参数名大小写不敏感；标签原样保留（大小写由 Intl.Locale 处理）");
  assert.deepEqual(parseAcceptLanguage("a, a, b"), ["a", "b"], "重复标签只保留第一次（同 q 保持原序）");
  assert.deepEqual(parseAcceptLanguage(",, ,;q=x, en"), ["en"], "空片段与非法 q 不影响后面的有效项");
  assert.deepEqual(parseAcceptLanguage(null), []);
  assert.deepEqual(parseAcceptLanguage("en;q=99"), ["en"], "越界 q 夹到 [0,1]");
});

test("matchAcceptLanguage：按 q 顺序取第一个受支持语言，通配不算偏好", () => {
  assert.equal(matchAcceptLanguage("en-GB,en;q=0.8", CONFIG.locales), "en-US");
  assert.equal(matchAcceptLanguage("zh-TW,zh;q=0.9", CONFIG.locales), "zh-CN",
    "只有简中词条时，繁中浏览器落 zh-CN（zh-TW 的 Hant 无候选，退到裸 zh 的 Hans）");
  assert.equal(matchAcceptLanguage("fr-FR,fr;q=0.9", CONFIG.locales), undefined, "没有的语言不能硬塞");
  assert.equal(matchAcceptLanguage("zh-TW;q=0.2,en-GB;q=0.9", CONFIG.locales), "en-US", "低 q 的中文不能压过高 q 的英文");
  assert.equal(matchAcceptLanguage("*", CONFIG.locales), undefined, "`*` = 任何都行，不构成语言偏好");
  assert.equal(matchAcceptLanguage("*;q=0.5,zh-Hans-CN", CONFIG.locales), "zh-CN");
  assert.equal(matchAcceptLanguage(undefined, CONFIG.locales), undefined);
});

test("resolveRequestLocale：账号偏好 > 本地手选 > 浏览器 > 英语（站点语言不参与）", () => {
  // 浏览器信号（这是本轮的主诉求：英文浏览器首帧就得是英文）
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US,en;q=0.9,zh-CN;q=0.8" }), "en-US");
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "zh-CN,zh;q=0.9" }), "zh-CN");
  // 本地手选（Cookie）压过浏览器：那是一次显式选择
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US", savedLocale: "zh-CN" }), "zh-CN");
  // 账号偏好压过一切浏览器侧信号
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "zh-CN", savedLocale: "zh-CN", userLocale: "en-US" }), "en-US");
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US", savedLocale: "en-US", userLocale: "zh-CN" }), "zh-CN");
  // 已登录**未设置**（null / 空串）不是偏好，只是作废这台浏览器的旧手选：
  // 浏览器信号仍要算数，否则英文浏览器整站中文，直到本人手动去填语言偏好（12-09 本地 54 路由矩阵实测到的就是这个）。
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US", savedLocale: "zh-CN", userLocale: null }), "en-US");
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US", savedLocale: "zh-CN", userLocale: "  " }), "en-US");
  // 正控（证明「不沿用手选」真的在生效）：没有浏览器信号时才落英语兜底，Cookie 里那个 zh 不参与
  assert.equal(resolveRequestLocale({ config: CONFIG, savedLocale: "zh-CN", userLocale: null }), "en-US");
  // 🔴 12-10 口径：浏览器语言不受支持 → 英语兜底，**不再落站点语言**。
  // CONFIG.defaultLocale 就是「站点语言 zh-CN」，此处仍必须出 en-US；若实现退回上一档，这条立刻变红。
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "fr-FR", savedLocale: "zh-CN", userLocale: null }), "en-US",
    "不受支持的浏览器语言落英语，而不是站点语言（登录未设置态）");
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "fr-FR" }), "en-US",
    "同上，匿名无手选时也不能因站点语言是中文就整站中文");
  assert.equal(resolveRequestLocale({ config: CONFIG, acceptLanguage: "en-US", userLocale: undefined }), "en-US",
    "undefined = 匿名：手选与浏览器仍然算数");
  // 末端兜底：没人表态 → 英语（不是 locales[0] / 站点语言）
  assert.equal(resolveRequestLocale({ config: CONFIG }), "en-US");
  // 正控（证明兜底不是恒等于 en-US）：匿名且本机手选存在时，手选仍然赢过英语兜底
  assert.equal(resolveRequestLocale({ config: CONFIG, savedLocale: "zh-CN" }), "zh-CN");
  // 正控：词条表里根本没有英语时，才落配置默认（此时「默认英语」无从谈起）
  const noEnglish = { locales: ["zh-CN", "zh-TW"], defaultLocale: "zh-CN" };
  assert.equal(resolveRequestLocale({ config: noEnglish }), "zh-CN");
  assert.equal(resolveRequestLocale({ config: noEnglish, acceptLanguage: "en-US" }), "zh-CN");
  assert.equal(resolveRequestLocale({ config: noEnglish, acceptLanguage: "fr-FR", savedLocale: "zh-CN", userLocale: null }), "zh-CN",
    "无英文包时，不受支持的浏览器语言落 defaultLocale（兜底末端本身受支持性检查）");
});
