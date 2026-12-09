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
import { buildMenuTitleByPath } from "./menu";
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

const menuCache = new Map<string, { at: number; titles: Record<string, string> }>();

/** 会话 Cookie 的指纹做缓存键：菜单名按人不同，键里绝不能出现凭据本身。 */
function cookieKey(cookie: string): string {
  return createHash("sha256").update(cookie).digest("hex").slice(0, 16);
}

/**
 * 当前会话可见页面的 { 路由路径: 菜单名 }（默认语言原文）。
 *
 * 无 Cookie / 后端 401 / 超时都返回 `{}` —— 首帧宁可退回站点名，也不能把页面打挂。
 */
export async function getMenuTitlesServer(cookie: string | null | undefined): Promise<Record<string, string>> {
  const base = serverBackendUrl();
  if (!base || !cookie || skipBackendAtThisPhase()) return {};
  const key = cookieKey(cookie);
  const hit = menuCache.get(key);
  if (hit && Date.now() - hit.at < MENU_TTL_MS) return hit.titles;
  let titles: Record<string, string> = {};
  try {
    const res = await fetch(`${base}/admin/system/auth/get-permission-info`, {
      cache: "no-store",
      headers: { cookie },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const body = (await res.json()) as { code?: number; data?: PermissionInfo };
    if (res.ok && body.code === 0 && body.data?.menus) titles = buildMenuTitleByPath(body.data.menus);
  } catch {
    return {}; // 同上：拿不到菜单就不写页面名
  }
  if (menuCache.size >= MENU_CACHE_MAX) {
    const oldest = menuCache.keys().next().value;
    if (oldest !== undefined) menuCache.delete(oldest);
  }
  menuCache.set(key, { at: Date.now(), titles });
  return titles;
}
