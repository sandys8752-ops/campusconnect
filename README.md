# CampusConnect API

Flask serves event and registration data from an existing Supabase project.
All routes are public and allow every browser origin. Anyone can read attendee
emails or register for another user. Use demo data for a public deployment.

## Local development on Windows

From the repository root, run these commands in PowerShell.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Fill in both values in backend/.env, then run
` .\.venv\Scripts\python.exe app.py ` and visit http://127.0.0.1:5000/api/events.
Keep .env local. Use the Supabase project URL and publishable key.

## GitHub and Render

1. Push the whole repository to GitHub. Keep render.yaml at the top level.
   If uploading manually, use the extracted contents of the prepared ZIP.
2. In Render choose New → Blueprint and connect the GitHub repository.
3. Enter SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY when prompted.
   Apply the Blueprint to create one free Python web service.
4. Check /health for HTTP 200 and /api/events for a JSON array.
   The health check only tests the web process. If events fail, check the
   environment values, database availability and Supabase permissions.

For manual Web Service setup use backend as the root directory, Python 3.14.10,
build with `python -m pip install -r requirements.txt` and start with
`waitress-serve --listen=0.0.0.0:$PORT app:app`. Set the same two variables.

## Database and routes

The existing database needs users(id, email, role), events(id, organizer_id,
title, capacity, status) and registrations(id, user_id, event_id, created_at).
The registration foreign keys must reference users.id and events.id.
The publishable key needs access to read the required rows and insert registrations.
Deployment does not change database permissions or create tables.

| Method | Path | Result |
| --- | --- | --- |
| GET | /api/events | All visible events |
| GET | /api/events/{id} | One event |
| GET | /api/events/{id}/registrations | Attendees with email |
| GET | /api/me/registrations?user_id={id} | Registrations with event details |
| POST | /api/registrations | 201 on success, 409 for duplicate, full or closed events |

Send JSON with `user_id` and `event_id` set to existing UUID strings.
Only events with status `open` accept registrations. Keep a single instance
because the registration lock only coordinates requests within one process.
For multiple writers, enforce uniqueness and capacity in a database transaction.
