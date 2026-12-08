import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CSS_PATH = fileURLToPath(new URL("../apps/shell/src/app/globals.css", import.meta.url));

// 这些重置一旦落在分层之外，就会静默压过 Tailwind 的 utilities 层：
// border-color 吃掉所有 border-* 工具类，font: inherit 吃掉按钮上的 text-xs/text-[11px]。
const RESET_PROPS = ["box-sizing", "border-color", "font", "-webkit-tap-highlight-color"];

type Rule = { selector: string; layer: string | null; props: string[] };

type Frame = { kind: "rule" | "block"; selector: string; layer: string | null; rule?: Rule };

/** 去掉注释后按大括号深度扫规则，记录每条规则所处的 @layer 名字。 */
function collectRules(css: string): Rule[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const stack: Frame[] = [];
  let buffer = "";
  for (const ch of stripped) {
    if (ch === "{") {
      const selector = buffer.trim();
      const parent = stack[stack.length - 1];
      const parentLayer = parent?.layer ?? null;
      if (selector.startsWith("@layer")) {
        stack.push({ kind: "block", selector, layer: selector.slice("@layer".length).trim().split(/\s+/)[0] });
      } else if (selector.startsWith("@")) {
        stack.push({ kind: "block", selector, layer: parentLayer });
      } else {
        const rule = { selector, layer: parentLayer, props: [] as string[] };
        rules.push(rule);
        stack.push({ kind: "rule", selector, layer: parentLayer, rule });
      }
      buffer = "";
    } else if (ch === "}") {
      stack.pop();
      buffer = "";
    } else if (ch === ";") {
      const frame = stack[stack.length - 1];
      const name = buffer.split(":")[0].trim();
      if (frame?.kind === "rule" && frame.rule && /^[a-z-]+$/.test(name)) frame.rule.props.push(name);
      buffer = "";
    } else {
      buffer += ch;
    }
  }
  return rules;
}

test("element resets live in @layer base so Tailwind utilities still win", () => {
  const css = readFileSync(CSS_PATH, "utf8");
  assert.ok(css.includes('@import "tailwindcss"'), "globals.css must import tailwindcss, otherwise @layer base has no declared order");
  const offenders = collectRules(css)
    .filter((rule) => rule.layer === null)
    .flatMap((rule) => rule.props.filter((prop) => RESET_PROPS.includes(prop)).map((prop) => `${rule.selector} { ${prop}: … }`));
  assert.deepEqual(offenders, [], `Unlayered reset declarations override every Tailwind utility: ${offenders.join(", ")}`);
});

test("the layered reset block keeps the declarations it must own", () => {
  const css = readFileSync(CSS_PATH, "utf8");
  const layered = collectRules(css).filter((rule) => rule.layer === "base");
  const declared = new Set(layered.flatMap((rule) => rule.props));
  for (const prop of RESET_PROPS) {
    assert.ok(declared.has(prop), `@layer base must still declare ${prop} — deleting it silently changes global rendering`);
  }
});
