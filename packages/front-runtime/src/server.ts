/**
 * 服务端（RSC / `generateMetadata`）用的只读后端访问。
 *
 * 会话凭据是后端下发的 **HttpOnly Cookie**：浏览器侧靠 `credentials: "include"` 自动带
 * （见 client.ts），服务端没有这层，必须把当前请求的 `Cookie` 头原样转过去才拿得到菜单名。
 * 这里只读两条：匿名站点品牌、带身份的权限信息（菜单名）。
 *
 * 🔴 地址必须用部署配置的内网后端地址（`NETON_BACKEND_INTERNAL_URL` / `NETON_BACKEND_URL`，
 * systemd unit 里已给）。留空即**不联网**：本地开发没配这两个变量时，首帧退回构建期品牌名，
 * 而不是把请求打到 Next 自己的 origin 上（同源反代只存在于浏览器侧）。
 */
import { createHash } from "node:crypto";
import { cache } from "react";
import { buildMenuTitleByPath, buildRouteMap } from "./menu";
import type { PermissionInfo } from "./types";

const FETCH_TIMEOUT_MS = 2_000;
const BRAND_TTL_MS = 30_000;
const MENU_TTL_MS = 60_000;
/** 每个管理员会话一份菜单名；后台只几个人用，超出上限按插入序淘汰，防长跑进程攒无界缓存。 */
const MENU_CACHE_MAX = 64;

export interface ServerSiteBrand {
  name: string;
  locale: string;
}

/** 构建期兜底品牌（后台不可达、构建期预渲染时用），与 brand.ts 的运行期兜底同口径。 */
export function fallbackSiteBrand(): ServerSiteBrand {
  return {
    name: process.env.NEXT_PUBLIC_NETON_BRAND_NAME?.trim() || "DeviceAdmin",
    locale: process.env.NEXT_PUBLIC_NETON_DEFAULT_LOCALE?.trim() || "zh-CN",
  };
}

export function serverBackendUrl(): string {
  return (process.env.NETON_BACKEND_INTERNAL_URL || process.env.NETON_BACKEND_URL
    || process.env.NEXT_PUBLIC_NETON_BACKEND_URL || "").replace(/\/+$/, "");
}

/** 构建期不连后端（与 console 的 hermetic build 同一约定）。 */
function skipBackendAtThisPhase(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

let brandSlot: { at: number; value: ServerSiteBrand } | null = null;

/**
 * 运行期站点品牌：后台「配置管理」里的 `system.site.name` 是权威值，构建期常量只是兜底。
 * 首帧要写「页面名 - 站点名」，站点名取这里，否则运营改名后标签页还印着打包时那个名字。
 */
export async function getSiteBrandServer(): Promise<ServerSiteBrand> {
  const fallback = fallbackSiteBrand();
  const base = serverBackendUrl();
  if (!base || skipBackendAtThisPhase()) return fallback;
  if (brandSlot && Date.now() - brandSlot.at < BRAND_TTL_MS) return brandSlot.value;
  try {
    const res = await fetch(`${base}/admin/system/site/public`, {
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const body = (await res.json()) as { code?: number; data?: { name?: string; locale?: string } };
    const name = typeof body.data?.name === "string" ? body.data.name.trim() : "";
    if (body.code !== 0 || !name) return fallback;
    const value: ServerSiteBrand = { name, locale: body.data?.locale?.trim() || fallback.locale };
    brandSlot = { at: Date.now(), value };
    return value;
  } catch {
    return fallback; // 后端重启中/超时不能让页面 500，标题退回构建期值
  }
}

const menuCache = new Map<string, { at: number; value: WorkspaceTitles }>();

/** 首帧页名要的两份菜单派生表 + 账号本人语言（有会话时）。 */
export interface WorkspaceTitles {
  /** { 路由路径: 菜单名 }（后端原文，未做 i18n 覆盖）。 */
  menuTitleByPath: Record<string, string>;
  /** { 路由路径: 页面 component key }：`menu.<key>` 词条的索引，缺了它只能按路径命中。 */
  routeMap: Record<string, string>;
  /**
   * `system_users.locale`。三态：`undefined` = 匿名 / 拿不到（不得覆盖本地手选），
   * `null` / 空串 = 已登录但未设置（此时也不沿用上一个账号的本地选择）。
   */
  userLocale?: string | null;
}

/** 空表也要带上 `userLocale` 这个键：有键没值 = 匿名，两处返回形状不同，调用方就没法按同一套三态判断。 */
const EMPTY_TITLES: WorkspaceTitles = { menuTitleByPath: {}, routeMap: {}, userLocale: undefined };

/** 会话 Cookie 的指纹做缓存键：菜单名按人不同，键里绝不能出现凭据本身。 */
function cookieKey(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex").slice(0, 16);
}

/**
 * 本人语言偏好的三态，服务端一份、按请求去重：
 * `字符串` = 账号里存了偏好；`null` = 已登录但没填（作废这台浏览器的本机手选）；
 * `undefined` = 匿名 / 取不到（不得凭空造一个「未设置」把浏览器信号压掉）。
 *
 * 为什么要在根布局也用：`<html lang>`、正文词条与页签标题必须同一个语种，否则英文浏览器 + 中文账号
 * 会拿到「lang=en-US、正文英文、标题中文」这种首帧，水合后整页翻成中文 —— 正是用户报的闪动本身。
 * 取数接口与客户端 `loadUserLocale` 同一个（`get-permission-info` 的 user 里没有 locale）。
 */
export const getUserLocaleServer = cache(async (
  cookie: string | null | undefined,
): Promise<string | null | undefined> => {
  const base = serverBackendUrl();
  if (!base || !cookie || skipBackendAtThisPhase()) return undefined;
  const profile = await fetchJson<{ code?: number; data?: { id?: string | number; locale?: string } }>(
    `${base}/admin/system/user/profile/get`, cookie);
  // 有资料即已登录：偏好没填是 `null`；401 / 失败留 `undefined` = 匿名。
  return profile?.code === 0 && profile.data ? profile.data.locale?.trim() || null : undefined;
});

/**
 * 当前会话可见页面的 { 路由路径: 菜单名 } 与 { 路径: 页面 key }（默认语言原文）+ 本人语言偏好。
 *
 * 无 Cookie / 后端 401 / 超时都返回空表 —— 首帧宁可退回站点名，也不能把页面打挂。
 * 语言偏好在匿名时是 `undefined`：匿名只能靠浏览器与本地手选，不能凭空造一个「未设置」。
 */
export async function getWorkspaceTitlesServer(cookie: string | null | undefined): Promise<WorkspaceTitles> {
  const base = serverBackendUrl();
  if (!base || !cookie || skipBackendAtThisPhase()) return EMPTY_TITLES;
  const key = cookieKey(cookie);
  const hit = menuCache.get(key);
  if (hit && Date.now() - hit.at < MENU_TTL_MS) return hit.value;
  let value: WorkspaceTitles = EMPTY_TITLES;
  try {
    // 两条并发：菜单（页名原文 + `menu.<key>` 索引）与本人语言偏好。偏好走 `getUserLocaleServer`，
    // 与根布局那份是同一个请求内缓存 —— 首帧的 lang、正文和页名才不会各说一种语言。
    const [info, userLocale] = await Promise.all([
      fetchJson<{ code?: number; data?: PermissionInfo }>(`${base}/admin/system/auth/get-permission-info`, cookie),
      getUserLocaleServer(cookie),
    ]);
    if (info?.code === 0 && info.data?.menus) {
      value = {
        menuTitleByPath: buildMenuTitleByPath(info.data.menus),
        routeMap: buildRouteMap(info.data.menus),
      };
    }
    value = { ...value, userLocale };
  } catch {
    return EMPTY_TITLES; // 同上：拿不到菜单就不写页面名
  }
  if (menuCache.size >= MENU_CACHE_MAX) {
    const oldest = menuCache.keys().next().value;
    if (oldest !== undefined) menuCache.delete(oldest);
  }
  menuCache.set(key, { at: Date.now(), value });
  return value;
}

/** 只读 JSON 取数：非 2xx / 解析失败 / 超时一律 `null`，页面标题宁可退回站点名也不能 500。 */
async function fetchJson<T>(url: string, cookie: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { cookie },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}
