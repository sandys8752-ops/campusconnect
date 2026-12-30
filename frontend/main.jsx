import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  GraduationCap,
  LayoutDashboard,
  Compass,
  Ticket,
  User,
  ArrowLeftRight,
  Calendar,
  CalendarCheck,
  Users,
  Target,
  X,
  Plus,
  Search,
  UserCheck,
} from "lucide-react";
import "@fontsource-variable/instrument-sans/index.css";
import "@fontsource/alata/index.css";
import "./style.css";

const base = (
  import.meta.env.VITE_API_URL?.trim() ||
  (import.meta.env.DEV && "http://127.0.0.1:5000") ||
  "https://campusconnect-mce9.onrender.com"
).replace(/\/+(?:api\/*)?$/, "");
async function api(path, method = "GET", body) {
  const res = await fetch(base + "/api/" + path, {
    method,
    signal: AbortSignal.timeout(90000),
    ...(body
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw Error(
      data?.error ||
        (path === "users" && res.status === 404
          ? "The server needs the updated CampusConnect API."
          : "Server error (" + res.status + "). Try again."),
    );
  return data;
}
function useRefresh(key, load) {
  const [result, set] = useState({});
  useEffect(() => {
    let active = true,
      timer,
      running = false;
    async function refresh() {
      if (running) return;
      running = true;
      clearTimeout(timer);
      try {
        const data = await load();
        if (active) set({ key, data });
      } catch (e) {
        if (active)
          set((old) => ({
            key,
            data: old.key === key ? old.data : null,
            error: e.message,
          }));
      } finally {
        running = false;
        if (active) timer = setTimeout(refresh, 12000);
      }
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [key]);
  return result.key === key ? result : {};
}
function Modal({ children, close, busy }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <button
        className="exit light"
        aria-label="Close dialog"
        disabled={busy}
        onClick={close}
      >
        <X />
      </button>
      {children}
    </dialog>
  );
}
function Attendees({ event, owner }) {
  const { data, error } = useRefresh(event.id, () =>
    api("events/" + event.id + "/registrations?organizer_id=" + owner),
  );
  return (
    <>
      <h2>Applicants ({data?.length ?? event.applicants})</h2>
      <p>{event.title}</p>
      {error && <p role="alert">{error}</p>}
      {!data && !error && "Loading applicants…"}
      {data?.length === 0 && "No registrations yet."}
      {data?.map((r) => (
        <section key={r.id}>
          <strong>{r.users?.email || "Email unavailable"}</strong>
          <p>Student ID · {r.user_id}</p>
          <small>Registered {new Date(r.created_at).toLocaleString()}</small>
        </section>
      ))}
    </>
  );
}
const open = (e) => e.status === "open" && e.available !== 0;
const status = (e) =>
  e.status !== "open" ? "Closed" : e.available === 0 ? "Full" : "Open";
const seats = (e) =>
  e.available == null
    ? "Unlimited seats"
    : e.available + " seat" + (e.available === 1 ? "" : "s") + " available";
function App() {
  const [role, setRole] = useState(
    localStorage.role === "Organizer" ? "Organizer" : "Student",
  );
  const [chosen, choose] = useState(localStorage[role]);
  const [page, go] = useState(0),
    [query, search] = useState(""),
    [filter, setFilter] = useState("All");
  const [modal, show] = useState(null),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [notice, tell] = useState("");
  const [revision, bump] = useState(0);
  const org = role === "Organizer";
  const users = useRefresh("users" + revision, () => api("users"));
  const accounts =
    users.data?.filter((u) =>
      org ? u.role === "organizer" : ["attendee", "student"].includes(u.role),
    ) || [];
  const me = accounts.find((u) => u.id === chosen) || accounts[0];
  const uid = me?.id;
  const snapshot = useRefresh([uid, revision, role].join(), async () => {
    if (!uid) return null;
    const [events, mine] = await Promise.all([
      api("events"),
      org ? [] : api("me/registrations?user_id=" + uid),
    ]);
    return {
      events: org ? events.filter((e) => e.organizer_id === uid) : events,
      mine,
    };
  });
  const { events = [], mine = [] } = snapshot.data || {};
  const registration = (e) => mine.find((r) => r.event_id === e.id);
  const owner = (e) =>
    users.data?.find((u) => u.id === e.organizer_id)?.email ||
    "Organizer unavailable";
  const pages = [
    "Dashboard",
    org ? "My Events" : "Explore Events",
    org ? "Applicants" : "My Registrations",
    "Profile",
  ];
  const name = me?.email.split("@")[0].replace(/[._-]/g, " ") || role;
  const avatar = name
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("")
    .toUpperCase();
  function navigate(p) {
    go(p);
    search("");
    setFilter("All");
    fail("");
    tell("");
    show(null);
    window.scrollTo(0, 0);
  }
  function switchRole(r) {
    localStorage.role = r;
    setRole(r);
    choose(localStorage[r]);
    navigate(0);
  }
  function account(id) {
    localStorage[role] = id;
    choose(id);
    navigate(0);
  }
  function popup(type, e) {
    fail("");
    tell("");
    show({ type, id: e?.id });
  }
  const current = events.find((e) => e.id === modal?.id);
  async function save(path, method, body, message) {
    if (busy) return;
    setBusy(true);
    fail("");
    tell("");
    try {
      await api(path, method, body);
      show(null);
      tell(message);
      bump((v) => v + 1);
    } catch (e) {
      fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => tell(""), 4500);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const total = events.reduce((n, e) => n + e.applicants, 0);
  const stats = [
    [
      "Total Events",
      events.length,
      org ? "Organized by you" : "Published across campus",
      Calendar,
    ],
    [
      "Available Events",
      events.filter(open).length,
      "Open for registration",
      CalendarCheck,
    ],
    [
      org ? "Total Applicants" : "My Registrations",
      org ? total : mine.length,
      org ? "Across your events" : "Your campus passes",
      Ticket,
    ],
    [
      "Full Events",
      events.filter((e) => status(e) === "Full").length,
      "All seats taken",
      Target,
    ],
  ];
  const list = events.filter(
    (e) =>
      (org || page !== 2 || registration(e)) &&
      (filter === "All" || status(e) === filter) &&
      e.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const visible =
    page === 0
      ? [...list].sort((a, b) => Number(open(b)) - Number(open(a))).slice(0, 3)
      : list;
  const action = (e) =>
    registration(e) ? (
      <button
        className="light danger"
        disabled={busy}
        onClick={() => popup("Deregister", e)}
      >
        Deregister
      </button>
    ) : (
      <button
        disabled={busy || !open(e)}
        onClick={() =>
          save(
            "registrations",
            "POST",
            { user_id: uid, event_id: e.id },
            "Registered for " + e.title,
          )
        }
      >
        {open(e) ? "Register for Event" : status(e)}
      </button>
    );
  const info = (e) => (
    <>
      <div className="row">
        <span className="tag">
          {registration(e) ? "Registered" : "Campus Event"}
        </span>
        <span className="badge">{status(e)}</span>
      </div>
      <h3>{e.title}</h3>
      <p>
        <User />
        {owner(e)}
      </p>
      <p>
        <Users />
        {seats(e)}
      </p>
      <b className="count">
        <UserCheck />
        {e.applicants} / {e.capacity ?? "∞"} registered
      </b>
    </>
  );
  const problem = users.error || snapshot.error;
  const type = modal?.type;
  const edit = type === "Edit Event";
  function submit(ev) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    save(
      edit ? "events/" + current.id : "events",
      edit ? "PATCH" : "POST",
      {
        organizer_id: uid,
        title: f.get("title").trim(),
        capacity: f.get("capacity") ? Number(f.get("capacity")) : null,
      },
      edit ? "Event updated" : "Event created",
    );
  }
  return (
    <>
      <aside>
        <div className="brand">
          <i>
            <GraduationCap />
          </i>
          <div>
            CampusConnect<small>University Events</small>
          </div>
        </div>
        <div className="workspace">
          <GraduationCap />
          <div>
            <small>Active Workspace</small>
            {role} Portal
          </div>
        </div>
        <nav>
          {[LayoutDashboard, Compass, org ? Users : Ticket, User].map(
            (Icon, i) => (
              <button
                disabled={busy}
                className={page === i ? "" : "plain"}
                key={i}
                onClick={() => navigate(i)}
              >
                <Icon />
                {pages[i]}
              </button>
            ),
          )}
        </nav>
        {me && (
          <button
            className="account"
            disabled={busy}
            onClick={() => popup("Switch User")}
          >
            <i>{avatar}</i>
            <div>
              {name}
              <small>{me.email}</small>
            </div>
          </button>
        )}
      </aside>
      <main>
        <header>
          <h3>
            {role} — {pages[page]}
          </h3>
          <label>
            <ArrowLeftRight /> Switch Role{" "}
            <select
              aria-label="Switch role"
              disabled={busy}
              value={role}
              onChange={(e) => switchRole(e.target.value)}
            >
              <option>Student</option>
              <option>Organizer</option>
            </select>
          </label>
        </header>
        <article>
          {problem && (
            <div role="alert">
              {problem}{" "}
              <button onClick={() => bump((v) => v + 1)}>Retry</button>
            </div>
          )}
          {error && !modal && <div role="alert">{error}</div>}
          {notice && <div role="status">{notice}</div>}
          {!users.data || !snapshot.data ? (
            !problem && (
              <p>
                {users.data && !me
                  ? "No users found for this role."
                  : "Loading campus data…"}
              </p>
            )
          ) : (
            <>
              <div className="row intro">
                <div>
                  <h1>
                    {page
                      ? pages[page]
                      : "Welcome back, " +
                        name[0].toUpperCase() +
                        name.slice(1)}
                  </h1>
                  <p>
                    {page
                      ? me.email
                      : org
                        ? "Manage your events and track student registrations."
                        : "Discover campus workshops, hackathons, and student life events."}
                  </p>
                </div>
                {page === 3 ? (
                  <button onClick={() => popup("Switch User")}>
                    Switch User
                  </button>
                ) : org ? (
                  <button onClick={() => popup("Create Event")}>
                    <Plus />
                    Create Event
                  </button>
                ) : (
                  page !== 1 && (
                    <button onClick={() => navigate(1)}>
                      <Compass />
                      Explore All Events
                    </button>
                  )
                )}
              </div>
              {page === 3 ? (
                <section>
                  <h2>{role} profile</h2>
                  <p>{me.email}</p>
                  <p>User ID · {uid}</p>
                </section>
              ) : (
                <>
                  {!page ? (
                    <>
                      <div className="stats">
                        {stats.map(([title, value, caption, Icon]) => (
                          <section key={title}>
                            <div className="row">
                              {title}
                              <i>
                                <Icon />
                              </i>
                            </div>
                            <strong>{value}</strong>
                            <small>{caption}</small>
                          </section>
                        ))}
                      </div>
                      <div className="row heading">
                        <h2>{org ? "My Events" : "Campus Events"}</h2>
                        <button className="link" onClick={() => navigate(1)}>
                          View all
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="filters">
                      <label>
                        <Search />
                        <input
                          placeholder="Search events"
                          aria-label="Search events"
                          value={query}
                          onChange={(e) => search(e.target.value)}
                        />
                      </label>
                      <select
                        aria-label="Event status"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      >
                        {["All", "Open", "Full", "Closed"].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="grid">
                    {visible.map((e, i) => (
                      <section className="card" key={e.id}>
                        <div className="photo">
                          <img
                            alt=""
                            src="/stitch.png"
                            style={{
                              left: (-100 * (294 + 328 * (i % 3))) / 292 + "%",
                            }}
                          />
                        </div>
                        <div className="body">{info(e)}</div>
                        <footer>
                          {org ? (
                            <>
                              <button
                                className="light"
                                onClick={() => popup("Manage Event", e)}
                              >
                                Manage
                              </button>
                              <button onClick={() => popup("Applicants", e)}>
                                Applicants ({e.applicants})
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                className="light"
                                onClick={() => popup("Event Details", e)}
                              >
                                View Details
                              </button>
                              {action(e)}
                            </>
                          )}
                        </footer>
                      </section>
                    ))}
                  </div>
                  {!visible.length && (
                    <section>
                      {page === 2 && !org && !mine.length
                        ? "You haven’t registered for any events yet."
                        : "No events found."}
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </article>
      </main>
      {modal && (
        <Modal close={() => show(null)} busy={busy}>
          {type !== "Applicants" && <h2>{type}</h2>}
          {error && <p role="alert">{error}</p>}
          {type === "Switch User" ? (
            <label>
              Choose a {role.toLowerCase()}
              <select value={uid} onChange={(e) => account(e.target.value)}>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.email}
                  </option>
                ))}
              </select>
            </label>
          ) : modal.id && !current ? (
            <p>This event is no longer available.</p>
          ) : type === "Applicants" ? (
            <Attendees event={current} owner={uid} />
          ) : edit || type === "Create Event" ? (
            <form onSubmit={submit}>
              <label>
                Event title
                <input
                  name="title"
                  required
                  pattern=".*\S.*"
                  defaultValue={current?.title}
                />
              </label>
              <label>
                Seat capacity
                <input
                  type="number"
                  min={Math.max(1, current?.applicants || 1)}
                  max="2147483647"
                  placeholder="Leave blank for unlimited"
                  name="capacity"
                  defaultValue={current?.capacity}
                />
              </label>
              <button disabled={busy}>
                {busy ? "Saving…" : edit ? "Save Changes" : type}
              </button>
            </form>
          ) : type === "Deregister" ? (
            <>
              <p>Release your seat for {current.title}?</p>
              <button
                disabled={busy || !registration(current)}
                onClick={() =>
                  save(
                    "registrations/" +
                      registration(current).id +
                      "?user_id=" +
                      uid,
                    "DELETE",
                    null,
                    "Registration cancelled",
                  )
                }
              >
                Confirm Deregistration
              </button>
            </>
          ) : type === "Delete Event" ? (
            <>
              <p>
                Delete {current.title} and all {current.applicants}{" "}
                registrations permanently?
              </p>
              <button
                disabled={busy}
                className="danger light"
                onClick={() =>
                  save(
                    "events/" + current.id,
                    "DELETE",
                    { organizer_id: uid },
                    "Event deleted",
                  )
                }
              >
                Confirm Delete
              </button>
            </>
          ) : (
            <>
              {info(current)}
              <footer>
                {org ? (
                  <>
                    <button
                      onClick={() => popup("Edit Event", current)}
                      disabled={busy}
                    >
                      Edit
                    </button>
                    {current.status === "open" && (
                      <button
                        disabled={busy}
                        className="light"
                        onClick={() =>
                          save(
                            "events/" + current.id,
                            "PATCH",
                            { organizer_id: uid, status: "closed" },
                            "Registration closed",
                          )
                        }
                      >
                        Close Event
                      </button>
                    )}
                    <button
                      className="light danger"
                      disabled={busy}
                      onClick={() => popup("Delete Event", current)}
                    >
                      Delete
                    </button>
                  </>
                ) : (
                  action(current)
                )}
              </footer>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
