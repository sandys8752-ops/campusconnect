import { chromium } from "playwright-core";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";

// Disposable test database. Browser requests never reach production.
const db = new PGlite();
await db.exec(`
create role anon;
create table users(id uuid primary key,email text unique,role text);
create table events(id uuid primary key, organizer_id uuid references users,title text not null,capacity integer,status text);
create table registrations(id uuid primary key,user_id uuid references users,event_id uuid references events,created_at timestamptz);
insert into users values(gen_random_uuid(),'owner@example.test','organizer'),(gen_random_uuid(),'student@example.test','attendee'),(gen_random_uuid(),'second@example.test','attendee');
`);
await db.exec(
  await readFile(new URL("../backend/campus.sql", import.meta.url), "utf8"),
);
const server = await createServer({
  server: { host: "127.0.0.1", port: 5182, strictPort: true },
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => console.error(e));
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname.slice(5),
      method = req.method(),
      body = req.postDataJSON() || {};
    const rows = async (q, params = []) => (await db.query(q, params)).rows;
    let json;
    if (path === "users") json = await rows("select * from users");
    else if (path === "events" && method === "GET")
      json = await rows(
        "select e.*,count(r.id)::int applicants, capacity-count(r.id)::int available from events e left join registrations r on r.event_id=e.id group by e.id",
      );
    else if (path === "me/registrations")
      json = await rows("select * from registrations where user_id=$1", [
        url.searchParams.get("user_id"),
      ]);
    else if (path.endsWith("/registrations"))
      json = await rows(
        "select r.*,to_jsonb(u) as users from registrations r join users u on u.id=r.user_id where event_id=$1",
        [path.split("/")[1]],
      );
    else if (path.startsWith("events"))
      json = await rows("select campus_event($1,$2,$3,$4)", [
        method,
        body.organizer_id,
        path.split("/")[1] || null,
        JSON.stringify(body),
      ]);
    else if (method === "POST")
      json = await rows("select campus_signup($1,$2)", [
        body.user_id,
        body.event_id,
      ]);
    else
      json = await rows("select campus_cancel($1,$2)", [
        url.searchParams.get("user_id"),
        path.split("/")[1],
      ]);
    await route.fulfill({
      json,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5182");
  const role = (r) => page.getByLabel("Switch role").selectOption(r);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const dialog = (name) =>
    page.locator("dialog").getByRole("button", { name, exact: true }).click();
  await role("Organizer");
  await click("Create Event");
  await page.getByLabel("Event title").fill("Workflow");
  await page.getByLabel("Seat capacity").fill("1");
  await dialog("Create Event");
  await click("Manage");
  await dialog("Edit");
  await page.getByLabel("Event title").fill("Updated");
  await dialog("Save Changes");
  await page.getByText("Updated", { exact: true }).waitFor();
  assert.equal(
    await page
      .locator(".card img")
      .first()
      .evaluate(async (image) => {
        await image.decode();
        return image.naturalWidth;
      }),
    1280,
  );
  await role("Student");
  await click("Profile");
  await click("Switch User");
  await page.locator("dialog select").selectOption({ index: 1 });
  await click("Explore Events");
  await click("Register for Event");
  await click("My Registrations");
  await page
    .locator(".card")
    .getByText("Full", { exact: true })
    .first()
    .waitFor();
  await role("Organizer");
  await click("Applicants (1)");
  await page
    .locator("dialog strong")
    .getByText("second@example.test")
    .waitFor();
  await dialog("Close dialog");
  await role("Student");
  await click("Deregister");
  await dialog("Confirm Deregistration");
  await page.getByText("1 seat available").waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await role("Organizer");
  await click("Manage");
  await dialog("Close Event");
  await page.getByText("Closed", { exact: true }).first().waitFor();
  await click("Manage");
  await dialog("Delete");
  await dialog("Confirm Delete");
  await page.getByText("No events found.").waitFor();
  console.log("Browser workflows passed");
} finally {
  await browser?.close();
  await server.close();
  await db.close();
}
