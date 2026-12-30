# CampusConnect

Flask serves event and registration data from an existing Supabase project.
All routes are public and allow every browser origin. There is no authentication. Anyone can switch users, see emails, or act as an organizer, including deleting events. Use only in a trusted demonstration environment.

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

## Database setup

The app uses the existing public.users, public.events and public.registrations tables.
The publishable key must be able to read all three tables. Apply
[backend/campus.sql](backend/campus.sql) in the Supabase SQL editor as the
table owner before enabling writes. It runs in one transaction. If duplicate
(event_id, user_id) pairs exist, index creation will fail without deleting data.
Review duplicates with the project owner before retrying.

The script gives the anonymous API role access to three narrowly scoped
security-definer functions. They validate the supplied IDs but cannot prove
identity. Do not expose this project to untrusted users. No private keys belong
in Vite. A signup locks the event row before counting registrations. The same
row lock serializes event management with signups. Available seats are computed
from capacity minus registrations. Null capacity means unlimited. Deleting an
event also deletes its registrations in the same transaction.

## React frontend

Start Flask as above. In a second PowerShell window from the repository root,
use Node 22.12 or newer and run

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

Open the URL printed by Vite. Development uses http://127.0.0.1:5000.
Production builds use https://campusconnect-mce9.onrender.com. Redeploy
the updated backend to Render before serving frontend/dist. Override either
with VITE_API_URL in frontend/.env.local (no trailing slash). Build with
`npm.cmd run build`. The frontend polls every 12 seconds and refreshes on
focus and after writes. Use Profile > Switch User to select an email.
Students map to attendee or student roles. Photos are decorative Stitch assets.
The schema does not store event images, dates, venues, categories or user names.

## Routes

| Method | Path | Body or result |
| --- | --- | --- |
| GET | /api/users | IDs, emails and roles |
| GET | /api/events | Events with applicants and available seats |
| GET | /api/events/{id} | Event with counts |
| POST | /api/events | organizer_id, title, capacity |
| PATCH | /api/events/{id} | organizer_id plus title, capacity or status |
| DELETE | /api/events/{id} | organizer_id |
| GET | /api/events/{id}/registrations?organizer_id={id} | Owner's list with email, user ID and signup time |
| GET | /api/me/registrations?user_id={id} | Registrations with event details |
| POST | /api/registrations | user_id and event_id, returns 201 or 409 |
| DELETE | /api/registrations/{id}?user_id={id} | Cancel a registration |

## Verification

From frontend run `npm.cmd test` for isolated PostgreSQL checks and
`npm.cmd run test:browser` for Edge tests with an in-memory database and
intercepted API requests. Set BROWSER_CHANNEL=chrome to use Chrome.
The in-memory engine processes requests sequentially. For a live concurrent
test after migration, run `python check_workflows.py` from backend with
the virtual environment active. This creates a temporary event, uses
existing user IDs for signups, and attempts cleanup in a finally block.
It requires two organizers and two students.

## Vercel deployment

Import sandys8752-ops/campusconnect from GitHub with production branch
`main`. Set Root Directory to `frontend` and select Vite. The frontend
vercel.json uses `npm ci`, `npm run build`, output `dist`, and an SPA fallback.
Use Node 22.x. Set the following build variable for Production and Preview.

```dotenv
VITE_API_URL=https://campusconnect-mce9.onrender.com
```

Redeploy after changing build variables. Keep Supabase credentials on Render.
Preview and production share live data with this setting. This app has no
authentication, so anyone with access can act as any organizer or student.
Restrict access to trusted testers.
