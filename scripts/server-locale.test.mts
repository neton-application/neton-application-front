/**
 * 服务端账号偏好取数的口径（12-09 用户截图实测的那次闪动）。
 *
 * 症状：账号里存了 `zh-CN`、请求头是 `en-US` 时，页签标题按账号出中文，`<html lang>` 与正文却按
 * 浏览器出英文 —— 同一次首帧两种语言，水合后再整页翻回中文。根因是「账号偏好」只在页名那条腿上取，
 * 根布局那条腿取不到。这里钉住这套机制本身的四条契约，宿主接根布局时才不会各写一份：
 *  1. 三态语义：字符串 = 已设置，`null` = 已登录未设置，`undefined` = 匿名 / 取不到；
 *  2. `undefined` 与 `null` 都不得被写成站点语言 —— 那会凭空压掉浏览器信号；
 *  3. 同一次请求内只打一次后端（`cache()`），菜单与根布局共用同一份；
 *  4. 构建期（hermetic build）与没配内网地址时不联网，页面不能因后端不可达而 500。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getWorkspaceTitlesServer, getUserLocaleServer } from "../packages/front-runtime/src/server.ts";

const readSrc = () => readFileSync(new URL("../packages/front-runtime/src/server.ts", import.meta.url), "utf8");

const BASE_ENV = "NETON_BACKEND_INTERNAL_URL";
const MENUS = [{ id: 1, name: "设备管理", type: 2, path: "/device", component: "device.list", status: 1, visible: true, children: [] }];

/** 每个用例一个独立 Cookie 值：`cache()` 的键是参数本身，复用会读到上一个用例的结果。 */
/** 桩必须是工厂：`Response` 的 body 只能读一次，复用同一实例会让第二次请求"看起来失败"。 */
type Responder = () => Promise<Response>;

function stubBackend(profile: Responder, opts: { menus?: Responder } = {}) {
  const hits: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    hits.push(url);
    if (url.endsWith("/admin/system/user/profile/get")) return profile();
    if (url.endsWith("/admin/system/auth/get-permission-info")) {
      return opts.menus ? opts.menus() : Response.json({ code: 0, data: { menus: MENUS } });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { hits, restore: () => { globalThis.fetch = real; } };
}

test("账号偏好三态：已设置 / 已登录未设置 / 取不到，各自对应不同后续", async () => {
  process.env[BASE_ENV] = "http://127.0.0.1:8099";
  try {
    let s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "en-US" } }));
    assert.equal(await getUserLocaleServer("sid=set"), "en-US", "已设置 → 直接用账号值");
    assert.match(s.hits[0]!, /\/admin\/system\/user\/profile\/get$/, "取数走 profile 接口，与客户端 loadUserLocale 同一个");
    s.restore();

    s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "   " } }));
    assert.equal(await getUserLocaleServer("sid=blank"), null,
      "已登录未设置 = null：作废这台浏览器的旧手选，但不冒充「已设置」");
    s.restore();

    s = stubBackend(async () => Response.json({ code: 0, data: { id: 7 } }));
    assert.equal(await getUserLocaleServer("sid=absent"), null, "字段整个缺失同样是 null");
    s.restore();

    s = stubBackend(async () => new Response("{}", { status: 401 }));
    assert.equal(await getUserLocaleServer("sid=expired"), undefined,
      "401 = 匿名（undefined）：不得凭空造一个「未设置」把浏览器语言压掉");
    s.restore();

    s = stubBackend(async () => Response.json({ code: 401, message: "unauthorized" }));
    assert.equal(await getUserLocaleServer("sid=code401"), undefined, "HTTP 200 但业务码非 0 也算取不到");
    s.restore();

    s = stubBackend(async () => { throw new Error("ECONNREFUSED"); });
    assert.equal(await getUserLocaleServer("sid=refused"), undefined, "后端不可达不能让页面 500");
    s.restore();
  } finally {
    delete process.env[BASE_ENV];
  }
});

test("不联网的三种情形：没 Cookie / 没配内网地址 / 构建期", async () => {
  process.env[BASE_ENV] = "http://127.0.0.1:8099";
  try {
    let s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "en-US" } }));
    assert.equal(await getUserLocaleServer(null), undefined, "匿名请求没有 Cookie");
    assert.equal(await getUserLocaleServer(""), undefined);
    assert.deepEqual(s.hits, [], "没有凭据就不该联网");

    process.env.NEXT_PHASE = "phase-production-build";
    assert.equal(await getUserLocaleServer("sid=build"), undefined, "构建期零后端请求（hermetic build 门禁）");
    delete process.env.NEXT_PHASE;
    assert.deepEqual(s.hits, [], `短路失效，仍打了 ${s.hits.length} 次`);
    s.restore();

    delete process.env[BASE_ENV];
    delete process.env.NETON_BACKEND_URL;
    delete process.env.NEXT_PUBLIC_NETON_BACKEND_URL;
    s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "en-US" } }));
    assert.equal(await getUserLocaleServer("sid=nobackend"), undefined, "地址留空 = 不联网");
    assert.deepEqual(s.hits, [], "地址留空时同源反代会把请求打到 Next 自己头上，必须短路");
    s.restore();
  } finally {
    delete process.env[BASE_ENV];
  }
});

test("会话凭据原样转发，且带超时：不能为了标题把请求挂住", async () => {
  process.env[BASE_ENV] = "http://127.0.0.1:8099";
  const seen: Array<{ cookie: string | null; hasSignal: boolean }> = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    seen.push({
      cookie: new Headers(init?.headers).get("cookie"),
      hasSignal: init?.signal instanceof AbortSignal && !init.signal.aborted,
    });
    return Response.json({ code: 0, data: { id: 7, locale: "zh-CN" } });
  }) as typeof fetch;
  try {
    assert.equal(await getUserLocaleServer("sid=a; other=1"), "zh-CN");
    assert.deepEqual(seen, [{ cookie: "sid=a; other=1", hasSignal: true }],
      "HttpOnly Cookie 要整条转发，且带可中止信号（后端重启中不能挂住首帧；秒数见下面的源码针）");
    assert.match(readSrc(), /const FETCH_TIMEOUT_MS = 2_000;/,
      "超时值收在 2 s：为标题挂住整个请求比慢一点更糟");
    assert.equal(readSrc().split("signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)").length - 1, 2,
      "品牌与取数两条腿都挂信号，不是只在 profile 挂");
  } finally {
    globalThis.fetch = real;
    delete process.env[BASE_ENV];
  }
});

test("一次会话一份取数：菜单与偏好各打一次，TTL 内第二次读不再联网", async () => {
  process.env[BASE_ENV] = "http://127.0.0.1:8099";
  const s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "en-US" } }));
  try {
    const first = await getWorkspaceTitlesServer("sid=shared");
    assert.equal(first.userLocale, "en-US", "菜单结果里要带上同一份偏好，宿主一次取回两条");
    assert.deepEqual(first.menuTitleByPath, { "/device": "设备管理" });
    assert.equal(s.hits.filter((u) => u.endsWith("/admin/system/user/profile/get")).length, 1,
      "一次会话打两次 profile：根布局与页名就会各自拿到不同时刻的偏好");
    assert.equal(s.hits.filter((u) => u.endsWith("/get-permission-info")).length, 1);
    const hitsAfterFirst = s.hits.length;
    assert.deepEqual(await getWorkspaceTitlesServer("sid=shared"), first, "TTL 内同一会话命中缓存");
    assert.equal(s.hits.length, hitsAfterFirst, `第二次读多打了 ${s.hits.length - hitsAfterFirst} 次`);
    // 请求内去重（两个宿主调用点共用一份）靠 React 的 cache()：本地没有请求作用域，只能钉源码写法。
    assert.match(readSrc(), /export const getUserLocaleServer = cache\(async \(/,
      "偏好取数必须包在 cache() 里：根布局与 [...slug] 各取一次同一条会话");
    assert.match(readSrc(), /getUserLocaleServer\(cookie\),\n\s*\]\)/,
      "getWorkspaceTitlesServer 里的偏好走 getUserLocaleServer，不内联第二份取数");
    assert.equal(readSrc().split("admin/system/user/profile/get").length - 1, 1,
      "kit 里 profile 接口只出现一处：两处各写一份迟早漂成两种首帧语种");
  } finally {
    s.restore();
    delete process.env[BASE_ENV];
  }
});

test("菜单取不到时仍返回空表 + 偏好三态，页面不能 500", async () => {
  process.env[BASE_ENV] = "http://127.0.0.1:8099";
  try {
    let s = stubBackend(async () => Response.json({ code: 0, data: { id: 7, locale: "zh-CN" } }),
      { menus: async () => new Response("{}", { status: 500 }) });
    const got = await getWorkspaceTitlesServer("sid=menu500");
    assert.deepEqual(got, { menuTitleByPath: {}, routeMap: {}, userLocale: "zh-CN" },
      "菜单挂了就退回无页名，但偏好仍要照常出：`<html lang>` 与正文不依赖菜单");
    s.restore();

    s = stubBackend(async () => { throw new Error("timeout"); });
    const half = await getWorkspaceTitlesServer("sid=profilefail");
    assert.equal(half.userLocale, undefined, "只有偏好取不到时 = 匿名，按浏览器协商");
    assert.deepEqual(half.menuTitleByPath, { "/device": "设备管理" },
      "两条腿互不阻塞：偏好挂了不能把页名一起带走");
    s.restore();
  } finally {
    delete process.env[BASE_ENV];
  }
});
