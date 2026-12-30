import os
from uuid import UUID

from flask import Flask, request
from httpx import RequestError
from supabase import create_client, Client
from postgrest import APIError
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)

for key in ("SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"):
    if not os.getenv(key):
        raise RuntimeError(f"Missing environment variable {key}")

supabase: Client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_PUBLISHABLE_KEY"])

EVENT_FIELDS = "id,organizer_id,title,capacity,status"
REGISTRATION_FIELDS = "id,user_id,event_id,created_at"


@app.after_request
def allow_cross_origin(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, PATCH, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


@app.errorhandler(APIError)
@app.errorhandler(RequestError)
def database_error(error):
    if getattr(error, "code", None) in ("PT400", "PT403", "PT404", "PT409"):
        return {"error": error.message}, int(error.code[2:])
    if getattr(error, "code", None) in ("42501", "PGRST202"):
        return {"error": "Database operation unavailable. Check campus.sql setup and permissions."}, 503
    app.logger.warning("Database request failed: %s", getattr(error, "code", type(error).__name__))
    return {"error": "Database request failed"}, 502


def parse_id(value):
    try:
        return str(UUID(str(value)))
    except ValueError:
        return None


def find_by_id(table, fields, record_id):
    rows = supabase.table(table).select(fields).eq("id", record_id).limit(1).execute().data
    return rows[0] if rows else None


@app.get("/api/users")
def users():
    return supabase.table("users").select("id,email,role").order("email").execute().data


def event_query():
    return supabase.table("events").select(f"{EVENT_FIELDS},registrations(count)")


def summarize(row):
    count = row.pop("registrations")[0]["count"]
    row["applicants"] = count
    row["available"] = None if row["capacity"] is None else max(0, row["capacity"] - count)
    return row


@app.get("/api/events")
def events():
    return [summarize(row) for row in event_query().order("title").execute().data]


@app.get("/api/events/<event_id>")
def event_details(event_id):
    event_id = parse_id(event_id)
    if not event_id:
        return {"error": "Invalid event UUID"}, 400
    rows = event_query().eq("id", event_id).execute().data
    return summarize(rows[0]) if rows else ({"error": "Event not found"}, 404)


def has_role(user_id, *roles):
    user = user_id and find_by_id("users", "role", user_id)
    return user and user["role"] in roles


@app.post("/api/events")
@app.route("/api/events/<event_id>", methods=["PATCH", "DELETE"])
def manage(event_id=None):
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or (event_id and not parse_id(event_id)):
        return {"error": "Invalid request"}, 400
    owner = parse_id(body.get("organizer_id"))
    if not owner:
        return {"error": "Invalid organizer ID"}, 400
    fields = {key: body[key] for key in ("title", "status", "capacity") if key in body}
    capacity = fields.get("capacity")
    if capacity is not None and (type(capacity) is not int or not 1 <= capacity <= 2147483647):
        return {"error": "Capacity must be a positive integer"}, 400
    if "title" in fields and not isinstance(fields["title"], str):
        return {"error": "Invalid title"}, 400
    result = supabase.rpc("campus_event", dict(action=request.method, owner_id=owner,
                                              target=event_id, fields=fields)).execute()
    return result.data, 201 if request.method == "POST" else 200


@app.delete("/api/registrations/<registration_id>")
def deregister(registration_id):
    user_id = parse_id(request.args.get("user_id"))
    if not user_id or not parse_id(registration_id):
        return {"error": "Invalid IDs"}, 400
    return supabase.rpc("campus_cancel", dict(student=user_id, target=registration_id)).execute().data


@app.post("/api/registrations")
def register():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return {"error": "Expected a JSON object"}, 400
    user_id = parse_id(body.get("user_id"))
    event_id = parse_id(body.get("event_id"))
    if not user_id or not event_id:
        return {"error": "user_id and event_id must be UUIDs"}, 400
    # The database trigger locks the event across all API workers.
    return supabase.rpc("campus_signup", dict(student=user_id, target=event_id)).execute().data, 201


@app.get("/api/me/registrations")
def user_registrations():
    user_id = parse_id(request.args.get("user_id"))
    if not user_id:
        return {"error": "Provide a valid user_id UUID"}, 400
    return (supabase.table("registrations")
            .select(f"{REGISTRATION_FIELDS},events({EVENT_FIELDS})")
            .eq("user_id", user_id).order("created_at", desc=True).execute().data)


@app.get("/api/events/<event_id>/registrations")
def attendees(event_id):
    event_id = parse_id(event_id)
    if not event_id:
        return {"error": "Invalid event UUID"}, 400
    event = find_by_id("events", "organizer_id", event_id)
    if not event:
        return {"error": "Event not found"}, 404
    owner = parse_id(request.args.get("organizer_id"))
    if not owner or owner != event["organizer_id"] or not has_role(owner, "organizer"):
        return {"error": "Select the owning organizer"}, 403
    return (supabase.table("registrations")
            .select(f"{REGISTRATION_FIELDS},users(email)")
            .eq("event_id", event_id).order("created_at").execute().data)


@app.get("/")
def index():
    return {"service": "CampusConnect API", "events": "/api/events"}


@app.get("/health")
def health():
    return {"status": "ok"}


if __name__ == '__main__':
    app.run()
