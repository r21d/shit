// node --test examples/shitstorm/test.ts
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse_stream } from "../../codecs/ts/shitCodec.ts";
import { startServer } from "./server.ts";

let running: Awaited<ReturnType<typeof startServer>>;
before(async () => { running = await startServer({ port: 0 }); });
after(async () => { await running.stop(); });

const url = (): string => `http://127.0.0.1:${running.port}/shit`;

/** Posts rows and parses the reply strictly. */
async function send(wire: string): Promise<string[][]> {
  const response = await fetch(url(), { method: "POST", body: wire });
  assert.equal(response.status, 200);
  return parse_stream(await response.text(), true).rows.map(row => row.cells.map(cell => cell.value));
}

/** An opaque record cell back into field to values. */
function record(cell: string): Record<string, string[]> {
  return Object.fromEntries(parse_stream(cell, true).rows.map(row => [row.cells[0].value, row.cells.slice(1).map(c => c.value)]));
}

const status = (headers: Record<string, string>): Promise<number> => new Promise((resolve, reject) => {
  const post = request(url(), { method: "POST", headers }, response => {
    response.resume();
    resolve(response.statusCode ?? 0);
  });
  post.on("error", reject);
  post.end("ping#1¤");
});

describe("protocol", () => {
  test("hello lists every tool and ping pongs", async () => {
    const rows = await send("hello#test#6.9¤ping#n1¤");
    assert.deepStrictEqual(rows.map(row => row[0] === "cap" ? row[3] : row.join(" ")),
      ["hello shit-ledger 6.9 tool", "wo_create", "wo_list", "wo_claim", "wo_update", "wo_graph", "pong n1"]);
  });

  test("bad requests are answered in SHIT", async () => {
    const rows = await send("call#a#nope¤call#b#wo_claim#actor=x¤call#c#wo_list#bogus=1¤dance#1¤sub#s1#t¤");
    assert.deepStrictEqual(rows.map(row => row.slice(0, 3)),
      [["err", "a", "404"], ["err", "b", "400"], ["err", "c", "400"], ["err", "0", "400"], ["err", "s1", "501"]]);
    assert.deepStrictEqual((await send("call#a#wo_list")).map(row => row.slice(0, 3)), [["err", "0", "400"]]);
  });

  test("published storm vectors are accepted", async () => {
    const vectors = JSON.parse(readFileSync(new URL("../../conformance/storm_vectors.json", import.meta.url), "utf8")).vectors as Array<{ wire: string }>;
    for (const vector of vectors) {
      parse_stream((await (await fetch(url(), { method: "POST", body: vector.wire })).text()), true);
    }
  });

  test("every sigil survives a round trip", async () => {
    const title = "a#b¤c$d!e%f·g h=i@5!j\nk";
    const escaped = "a%23b%A4c%24d%21e%25f%B7g·h=i@5%21j%0Ak";
    const [ok] = await send(`call#r#wo_create#actor=t#title=${escaped}¤`);
    assert.deepStrictEqual(record(ok[2]).title, [title]);
  });
});

describe("ledger", () => {
  const create = async (title: string, extra = ""): Promise<string> =>
    record((await send(`call#r#wo_create#actor=a#project=p#title=${title}${extra}¤`))[0][2]).id[0];

  test("claiming is exclusive", async () => {
    const id = await create("claim");
    const rows = await send(`call#1#wo_claim#actor=a#id=${id}¤call#2#wo_claim#actor=b#id=${id}¤call#3#wo_update#actor=b#id=${id}#status=DONE#evidence=x¤`);
    assert.deepStrictEqual(rows.map(row => row.slice(0, 2)), [["ok", "1"], ["err", "2"], ["err", "3"]]);
  });

  test("blockers hold until DONE, and DONE needs evidence", async () => {
    const first = await create("first");
    const second = await create("second", `#blocked_by=${first}`);
    const claimSecond = `call#c#wo_claim#actor=a#id=${second}¤`;
    assert.equal((await send(claimSecond))[0][2], "409");

    const [, review] = await send(`call#1#wo_claim#actor=a#id=${first}¤call#2#wo_update#actor=a#id=${first}#status=DONE¤`);
    assert.deepStrictEqual(record(review[2]).status, ["REVIEW"]);
    assert.equal((await send(claimSecond))[0][2], "409");

    await send(`call#3#wo_update#actor=a#id=${first}#status=DONE#evidence=ran·it¤`);
    assert.equal((await send(claimSecond))[0][0], "ok");
  });

  test("release hands an order back", async () => {
    const id = await create("release");
    const rows = await send(`call#1#wo_claim#actor=a#id=${id}¤call#2#wo_update#actor=a#id=${id}#release=1¤call#3#wo_claim#actor=b#id=${id}¤`);
    assert.deepStrictEqual(record(rows[2][2]).assignee, ["B"]);
  });
});

describe("transport", () => {
  test("foreign origins and foreign hosts are refused", async () => {
    assert.deepStrictEqual(await Promise.all([
      status({}),
      status({ origin: `http://127.0.0.1:${running.port}` }),
      status({ origin: "https://example.com" }),
      status({ origin: "null" }),
      status({ host: `rebound.example.com:${running.port}` }),
    ]), [200, 200, 403, 403, 403]);
  });

  test("serves the console page and nothing else from disk", async () => {
    const base = `http://127.0.0.1:${running.port}`;
    const page = await fetch(`${base}/`);
    assert.match(await page.text(), /SHITHEAD/);
    assert.deepStrictEqual([page.status, (await fetch(`${base}/mcp`)).status, (await fetch(`${base}/ledger.db`)).status], [200, 405, 404]);
  });

  test("MCP clients reach the same tools and get SHIT back", async () => {
    const mcp = async (method: string, params?: object, id: number | undefined = 1): Promise<any> => {
      const response = await fetch(`http://127.0.0.1:${running.port}/mcp`, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
      const text = await response.text();
      return text ? JSON.parse(text) : response.status;
    };
    assert.equal((await mcp("initialize", { protocolVersion: "2025-03-26" })).result.protocolVersion, "2025-03-26");
    const note = await fetch(`http://127.0.0.1:${running.port}/mcp`, { method: "POST", body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' });
    assert.equal(note.status, 202);
    assert.deepStrictEqual((await mcp("tools/list")).result.tools.map((t: { name: string }) => t.name), ["wo_create", "wo_list", "wo_claim", "wo_update", "wo_graph"]);

    const made = (await mcp("tools/call", { name: "wo_create", arguments: { actor: "a", title: "via·mcp#x", blocked_by: [] } })).result;
    assert.equal(made.isError, false);
    assert.equal(parse_stream(made.content[0].text, true).rows[0].cells[0].value, "ok");
    const bad = (await mcp("tools/call", { name: "wo_claim", arguments: { actor: "a", id: "wo_nope" } })).result;
    assert.equal(bad.isError, true);
    assert.equal((await mcp("tools/call", { name: "wo_list", arguments: { status: {} } })).result.isError, true);
    assert.equal((await mcp("nope")).error.code, -32601);
  });

  test("websocket answers the same rows", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${running.port}/shit`);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const answer = (wire: string): Promise<string> => new Promise(resolve => {
      socket.onmessage = event => resolve(String(event.data));
      socket.send(wire);
    });
    assert.deepStrictEqual(parse_stream(await answer("ping#w1¤"), true).rows[0].cells.map(c => c.value), ["pong", "w1"]);
    // Longer than 125 bytes, so the extended length forms are used in both directions.
    assert.equal(parse_stream(await answer(`ping#${"x".repeat(300)}¤`), true).rows[0].cells[1].value.length, 300);
    socket.close();
  });
});

test("a head can be staged from the command line", () => {
  const script = fileURLToPath(new URL("../../shithead/stage.mjs", import.meta.url));
  const printed = execFileSync(process.execPath, [script, "mcp=https://my.example/mcp", "wire=call#r1#wo_list¤"], { encoding: "utf8" }).trim();
  const settings = new URLSearchParams(printed.slice(1));
  assert.deepStrictEqual([settings.get("mcp"), settings.get("wire")], ["https://my.example/mcp", "call#r1#wo_list¤"]);
  assert.throws(() => execFileSync(process.execPath, [script, "bogus=1"], { stdio: "pipe" }));
});
