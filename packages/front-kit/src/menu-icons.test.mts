import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveMenuIcon } from "./menu-icons.ts";

test("payment, its groups and pages keep distinct icons with old or missing seeds", () => {
  const paths = ["", "/channel", "/order", "/refund", "/transfer", "/user-balance", "/withdraw",
    "/wallet", "/wallet/balance", "/wallet/transaction", "/wallet/recharge", "/wallet/freeze", "/wallet/recharge-package"];
  const icons = paths.map(path => resolveMenuIcon("/pay" + path));
  assert.equal(new Set(icons).size, paths.length);
  assert.ok(!icons.includes(resolveMenuIcon("/unknown")));
  assert.equal(resolveMenuIcon("/pay/user-balance/").displayName, "Coins");
  assert.equal(resolveMenuIcon("/pay/channel", "ant-design:credit-card-outlined").displayName, "CreditCard");
});

test("shared legacy icons and blank child icons are disambiguated by full path", () => {
  for (const paths of [["/account/user", "/system/user", "/privchat/user"],
    ["/system/message/message-log", "/system/sms/sms-log", "/system/mail/mail-log"],
    ["/game", "/game/kind"]]) {
    assert.equal(new Set(paths.map(path => resolveMenuIcon(path))).size, paths.length);
  }
  assert.equal(resolveMenuIcon("/extra", "lucide:receipt-text").displayName, "ReceiptText");
  assert.equal(resolveMenuIcon("/extra", "ant-design:book-outlined").displayName, "BookOpen");
});
