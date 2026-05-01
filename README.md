# Seedance 2.0 Studio

Seedance 2.0 Studio is a FastAPI and static frontend application for running video-generation workflows with ByteDance Volcano Ark Seedance models. It includes a creator UI, a customer portal, API-key management, a reseller-style credit system, and optional Alipay and email-code integrations.

## Features

- Create Seedance generation tasks from text, images, video, and audio inputs.
- Upload local assets to Volcengine TOS and pass signed URLs to Ark.
- Poll generation tasks and store output videos locally.
- Customer portal with registration, login, credits, wallet, API keys, and task history.
- Admin portal for customer status, top-ups, ledger review, and API-key operations.
- OpenAI-style `/api/v3/contents/generations/tasks` endpoint for client integrations.
- Example Nginx and systemd deployment templates.

## Project Structure

```text
backend/              FastAPI app and service layer
backend/storage/      Runtime JSON databases, uploads, and outputs
frontend/             Static web pages for landing, creator, portal, admin, and docs
scripts/              Local static frontend helper
deploy/               Example deployment templates
seedance_cli.py       CLI client for creating and checking generation tasks
官方帮助文档.txt        Upstream API reference notes
```

Runtime data is intentionally not included in Git. The repository ships empty `backend/storage/uploads` and `backend/storage/outputs` directories so the app can create files there during development.

## Requirements

- Python 3.11 or newer
- Volcengine Ark API key with Seedance access
- Volcengine TOS bucket and credentials for asset upload
- SMTP account if email-code login/register is enabled
- Alipay credentials only if payment collection is enabled

## Setup

Create the backend environment:

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env`:

- `ARK_API_KEY` and `ARK_BASE_URL` configure Ark API access.
- `TOS_ACCESS_KEY`, `TOS_SECRET_KEY`, `TOS_ENDPOINT`, `TOS_REGION`, and `TOS_BUCKET` configure asset uploads.
- `ADMIN_TOKEN` protects the admin portal.
- `SITE_URL` and `FRONTEND_ORIGIN` should match your local or production frontend URL.
- `SMTP_*` enables email verification.
- `ALIPAY_*` enables payment links and callbacks.

## Run Locally

Start the backend:

```bash
cd backend
source .venv/bin/activate
python run.py
```

Start the frontend helper from the project root:

```bash
python scripts/start_frontend.py
```

Open `http://127.0.0.1:5622`.

Common pages:

- `http://127.0.0.1:5622/create.html`
- `http://127.0.0.1:5622/console.html`
- `http://127.0.0.1:5622/wallet.html`
- `http://127.0.0.1:5622/admin.html`

## API

Customer API:

- `GET /api/reseller/v1/me`
- `POST /api/reseller/v1/start`
- `GET /api/reseller/v1/tasks`
- `GET /api/reseller/v1/tasks/{task_id}`

OpenAI-style generation API:

- `POST /api/v3/contents/generations/tasks`
- `GET /api/v3/contents/generations/tasks/{task_id}`
- `GET /api/v3/contents/generations/tasks`
- `DELETE /api/v3/contents/generations/tasks/{task_id}`

Admin API:

- `POST /api/reseller/admin/clients`
- `GET /api/reseller/admin/clients`
- `POST /api/reseller/admin/clients/{client_id}/topup`
- `GET /api/reseller/admin/ledger`

Admin endpoints accept `Authorization: Bearer <ADMIN_TOKEN>` or `X-Admin-Token: <ADMIN_TOKEN>`.

## CLI

```bash
python seedance_cli.py --help
```

Configure the CLI with the same backend URL and API key values used by your deployment.

## Deployment

`deploy/nginx.example.conf`, `deploy/nginx.local.conf`, and `deploy/seedance-backend.service` are templates. Replace `seedance.example.com`, `/opt/seedance2-studio`, `/var/www/seedance-studio`, Linux user/group, certificate paths, and ports to match your server.

The production pattern is:

1. Copy the repository to a server path such as `/opt/seedance2-studio`.
2. Install backend dependencies in `backend/.venv`.
3. Create and secure `backend/.env`.
4. Sync `frontend/` to your web root.
5. Run the backend with systemd.
6. Put Nginx in front of the static frontend and `/api/`.
7. Enable HTTPS before accepting real user traffic.

## Security Notes

- Do not commit `.env`, generated API keys, customer records, task JSON, uploads, outputs, payment callbacks, or logs.
- Rotate any credential that was ever committed to a public repository.
- Use a strong `ADMIN_TOKEN` and restrict access to `admin.html` in production.
- Treat generated videos and uploaded assets as user data.
