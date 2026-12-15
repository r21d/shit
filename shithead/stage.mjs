// Stage a shithead without a browser. Settings are key=value: mcp, route, tool, args, wire.
//   node shithead/stage.mjs mcp=https://my.example/mcp route=/shit          prints a #fragment to put after the page URL
//   node shithead/stage.mjs out=head.html mcp=/mcp route=/shit              writes a copy with those defaults baked in
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import { readFileSync, writeFileSync } from "node:fs";

const KEYS = ["mcp", "route", "tool", "args", "wire"];
const MARK = 'var preset = "";';

const settings = new URLSearchParams();
let out = "";
for (const argument of process.argv.slice(2)) {
  const eq = argument.indexOf("=");
  const key = argument.slice(0, eq);
  if (eq < 1 || (key !== "out" && !KEYS.includes(key))) {
    console.error(`expected key=value with key one of out ${KEYS.join(" ")}, got: ${argument}`);
    process.exit(2);
  }
  if (key === "out") {
    out = argument.slice(eq + 1);
  } else {
    settings.set(key, argument.slice(eq + 1));
  }
}

if (!out) {
  console.log(`#${settings}`);
} else {
  const page = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  if (!page.includes(MARK)) {
    console.error("index.html has no preset line to fill in");
    process.exit(1);
  }
  // Escaping < keeps a value from closing the script element.
  const literal = JSON.stringify(settings.toString()).replaceAll("<", "\\u003c");
  writeFileSync(out, page.replace(MARK, () => `var preset = ${literal};`), "utf8");
  console.log(out);
}
