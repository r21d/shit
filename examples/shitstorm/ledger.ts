// Work order ledger: a shared list of what was asked and whether it got done, for people and agents.
// Copyright 2026 r21d. Apache-2.0, see LICENSE and NOTICE.
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { ToolError, type Args, type Fields, type Tool } from "./storm.ts";

const STATUSES = ["OPEN", "CLAIMED", "REVIEW", "DONE", "CANCELLED"];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, project TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, ask TEXT NOT NULL DEFAULT '',
  acceptance TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'OPEN', assignee TEXT NOT NULL DEFAULT '',
  evidence TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blockers (id TEXT NOT NULL, blocker TEXT NOT NULL, PRIMARY KEY (id, blocker));
`;

/** An order is blocked while any order it waits on is not DONE. */
const UNMET = "SELECT 1 FROM blockers b JOIN orders o ON o.id = b.blocker WHERE b.id = orders.id AND o.status <> 'DONE'";

type Row = Record<string, string>;

const text = (value: string | string[] | undefined, max: number): string => String(value ?? "").trim().slice(0, max);

/** Actor names are self-declared labels, not identities: the ledger does not authenticate anyone. */
function actorName(value: string | string[] | undefined): string {
  const name = String(value ?? "").toUpperCase().replace(/[^A-Z0-9_.-]/g, "").slice(0, 32);
  if (!name) {
    throw new ToolError(400, "actor needs letters or digits");
  }
  return name;
}

export class Ledger {
  private readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  private row(id: string): Row {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Row | undefined;
    if (!row) {
      throw new ToolError(404, "unknown work order");
    }
    return row;
  }

  private blockersOf(id: string): string[] {
    return (this.db.prepare("SELECT blocker FROM blockers WHERE id = ? ORDER BY blocker").all(id) as Row[]).map(row => row.blocker);
  }

  private fields(row: Row): Fields {
    const fields: Fields = Object.entries(row).filter(([, value]) => value !== "");
    const blockedBy = this.blockersOf(row.id);
    if (blockedBy.length) {
      fields.push(["blocked_by", blockedBy]);
    }
    const blocked = this.db.prepare(`SELECT EXISTS (${UNMET}) AS n FROM orders WHERE id = ?`).get(row.id) as { n: number };
    fields.push(["blocked", String(blocked.n)]);
    return fields;
  }

  private get(id: string): Fields[] {
    return [this.fields(this.row(id))];
  }

  create(args: Args): Fields[] {
    const title = text(args.title, 200);
    if (!title) {
      throw new ToolError(400, "title is required");
    }
    const actor = actorName(args.actor);
    const blockedBy = [...new Set((args.blocked_by as string[] | undefined) ?? [])].slice(0, 20);
    blockedBy.forEach(id => this.row(id));
    const id = `wo_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.db.prepare("INSERT INTO orders (id, project, title, ask, acceptance, note, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, text(args.project, 64), title, text(args.ask, 4000), text(args.acceptance, 1000), `created by ${actor}`, now, now);
    for (const blocker of blockedBy) {
      this.db.prepare("INSERT INTO blockers (id, blocker) VALUES (?, ?)").run(id, blocker);
    }
    return this.get(id);
  }

  list(args: Args): Fields[] {
    if (args.id) {
      return this.get(String(args.id));
    }
    const where: string[] = [];
    const values: SQLInputValue[] = [];
    if (args.status) {
      if (!STATUSES.includes(String(args.status))) {
        throw new ToolError(400, `status is one of ${STATUSES.join(" ")}`);
      }
      where.push("status = ?");
      values.push(String(args.status));
    }
    if (args.project) {
      where.push("project = ?");
      values.push(String(args.project));
    }
    if (args.assignee) {
      where.push("assignee = ?");
      values.push(actorName(args.assignee));
    }
    if (args.claimable === "1") {
      where.push(`status = 'OPEN' AND NOT EXISTS (${UNMET})`);
    }
    const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY rowid LIMIT 200`;
    return (this.db.prepare(sql).all(...values) as Row[]).map(row => this.fields(row));
  }

  /** Atomic OPEN to CLAIMED: fails if a blocker is unfinished or someone else got there first. */
  claim(args: Args): Fields[] {
    const id = String(args.id);
    const actor = actorName(args.actor);
    const before = this.row(id);
    const result = this.db.prepare(`UPDATE orders SET status = 'CLAIMED', assignee = ?, updated = ? WHERE id = ? AND status = 'OPEN' AND NOT EXISTS (${UNMET})`)
      .run(actor, new Date().toISOString(), id);
    if (Number(result.changes) !== 1) {
      throw new ToolError(409, before.status === "OPEN" ? "blocked by unfinished work orders" : `not open, status is ${before.status}`);
    }
    return this.get(id);
  }

  /** Finish, hand back or cancel. DONE without evidence is held as REVIEW, which still blocks dependents. */
  update(args: Args): Fields[] {
    const id = String(args.id);
    const actor = actorName(args.actor);
    const row = this.row(id);
    const wanted = args.status ? String(args.status) : "";
    const release = args.release === "1";
    if (wanted && !["REVIEW", "DONE", "CANCELLED"].includes(wanted)) {
      throw new ToolError(400, "status is one of REVIEW DONE CANCELLED; use wo_claim or release=1 otherwise");
    }
    if (row.status === "DONE" || row.status === "CANCELLED") {
      throw new ToolError(409, `already ${row.status}`);
    }
    if (row.status === "CLAIMED" && row.assignee !== actor) {
      throw new ToolError(409, `held by ${row.assignee}`);
    }
    if (row.status === "OPEN" && wanted && wanted !== "CANCELLED") {
      throw new ToolError(409, "claim it first");
    }
    const evidence = text(args.evidence, 4000) || row.evidence;
    let note = text(args.note, 500) || row.note;
    let status = release ? "OPEN" : wanted || row.status;
    if (status === "DONE" && !evidence) {
      status = "REVIEW";
      note = "DONE asked without evidence, held for review";
    }
    this.db.prepare("UPDATE orders SET status = ?, assignee = ?, evidence = ?, note = ?, updated = ? WHERE id = ?")
      .run(status, release ? "" : row.assignee, evidence, note, new Date().toISOString(), id);
    return this.get(id);
  }

  /** One record per order: id, status and the ids it waits on. */
  graph(): Fields[] {
    return (this.db.prepare("SELECT id, status FROM orders ORDER BY rowid LIMIT 200").all() as Row[]).map(row => {
      const blockedBy = this.blockersOf(row.id);
      const fields: Fields = [["id", row.id], ["status", row.status]];
      if (blockedBy.length) {
        fields.push(["blocked_by", blockedBy]);
      }
      return fields;
    });
  }

  tools(): Tool[] {
    return [
      {
        name: "wo_create", required: ["actor", "title"],
        params: { actor: "text", title: "text", ask: "text", acceptance: "text", project: "text", blocked_by: "list" },
        run: args => this.create(args),
      },
      {
        name: "wo_list", required: [],
        params: { id: "text", status: "text", project: "text", assignee: "text", claimable: "flag" },
        run: args => this.list(args),
      },
      { name: "wo_claim", required: ["actor", "id"], params: { actor: "text", id: "text" }, run: args => this.claim(args) },
      {
        name: "wo_update", required: ["actor", "id"],
        params: { actor: "text", id: "text", status: "text", evidence: "text", note: "text", release: "flag" },
        run: args => this.update(args),
      },
      { name: "wo_graph", required: [], params: {}, run: () => this.graph() },
    ];
  }
}
