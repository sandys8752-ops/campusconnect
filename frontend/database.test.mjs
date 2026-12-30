import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const db = new PGlite();
const [owner, a, b] = [randomUUID(), randomUUID(), randomUUID()];
await db.exec(`
create role anon;
create table users(id uuid primary key,email text unique,role text);
create table events(id uuid primary key, organizer_id uuid references users,title text not null,capacity integer,status text);
create table registrations(id uuid primary key,user_id uuid references users,event_id uuid references events,created_at timestamptz);
insert into users(id,role) values ('${owner}','organizer'),('${a}','attendee'),('${b}','attendee');
`);
const sql = await readFile(
  new URL("../backend/campus.sql", import.meta.url),
  "utf8",
);
await db.exec(sql);
await db.exec(sql);
await db.exec("set role anon");
async function rpc(statement, args) {
  return (await db.query("select public." + statement + " as result", args))
    .rows[0].result;
}
const manage = (method, id, fields = {}, user = owner) =>
  rpc("campus_event($1,$2,$3,$4)", [method, user, id, JSON.stringify(fields)]);
const { id } = await manage("POST", null, { title: "Test", capacity: 1 });
const signup = (user) => rpc("campus_signup($1,$2)", [user, id]);
const cancel = (user, r) => rpc("campus_cancel($1,$2)", [user, r]);
await assert.rejects(manage("DELETE", id, {}, a), { code: "PT403" });
await assert.rejects(signup(owner), { code: "PT403" });
const results = await Promise.allSettled([signup(a), signup(b)]);
assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
assert.equal(results.find((r) => r.reason).reason.message, "Event is full");
const first = results.find((r) => r.value).value;
await assert.rejects(cancel(owner, first.id), { code: "PT404" });
await cancel(first.user_id, first.id);
await signup(b);
assert.equal(
  (await manage("PATCH", id, { capacity: 2, title: "Edited" })).title,
  "Edited",
);
await assert.rejects(signup(b), /Already registered/);
await signup(a);
await assert.rejects(manage("PATCH", id, { capacity: 1 }), { code: "PT409" });
await manage("PATCH", id, { status: "closed", capacity: 3 });
await assert.rejects(signup(a), /closed/);
await manage("DELETE", id);
await db.exec("reset role");
for (const table of ["events", "registrations"])
  assert.equal((await db.query("select * from " + table)).rows.length, 0);
await db.close();
console.log("Database workflows passed");
