import os
from datetime import datetime, timezone
from threading import Lock
from uuid import UUID, uuid4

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
registration_lock = Lock()


@app.after_request
def allow_cross_origin(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return response


@app.errorhandler(APIError)
@app.errorhandler(RequestError)
def database_error(error):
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


@app.get("/api/events")
def events():
    return supabase.table("events").select(EVENT_FIELDS).order("title").execute().data


@app.get("/api/events/<event_id>")
def event_details(event_id):
    event_id = parse_id(event_id)
    if not event_id:
        return {"error": "Invalid event UUID"}, 400
    return find_by_id("events", EVENT_FIELDS, event_id) or ({"error": "Event not found"}, 404)


@app.post("/api/registrations")
def register():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return {"error": "Expected a JSON object"}, 400
    user_id = parse_id(body.get("user_id"))
    event_id = parse_id(body.get("event_id"))
    if not user_id or not event_id:
        return {"error": "user_id and event_id must be UUIDs"}, 400
    if not find_by_id("users", "id", user_id):
        return {"error": "User not found"}, 404

    # Serialize checks and inserts within this Flask process.
    with registration_lock:
        event = find_by_id("events", EVENT_FIELDS, event_id)
        if not event:
            return {"error": "Event not found"}, 404
        if event["status"] != "open":
            return {"error": "Event is not open"}, 409
        registrations = supabase.table("registrations")
        existing = (registrations.select("id").eq("event_id", event_id)
                    .eq("user_id", user_id).limit(1).execute())
        if existing.data:
            return {"error": "Already registered"}, 409
        if event["capacity"] is not None:
            count = (registrations.select("id", count="exact", head=True)
                     .eq("event_id", event_id).execute().count)
            if count >= event["capacity"]:
                return {"error": "Event is full"}, 409
        row = dict(id=str(uuid4()), user_id=user_id, event_id=event_id,
                   created_at=datetime.now(timezone.utc).isoformat())
        try:
            return registrations.insert(row).execute().data[0], 201
        except APIError as error:
            if error.code == "23505":
                return {"error": "Already registered"}, 409
            raise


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
    if not find_by_id("events", "id", event_id):
        return {"error": "Event not found"}, 404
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
