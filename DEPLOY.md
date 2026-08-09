# DEPLOY.md — deployment runbook

**Audience: an AI coding agent (or an engineer) executing this end to end.** Every command is copy-pasteable. Run them from the repository root unless stated otherwise. Each section ends with a verification step — do not proceed past a failed verification.

Assumptions: Node 22+, Docker (for section A), and a shell with `curl` and `jq`.

---

## 0. Preflight — always run this first

```bash
node --version          # must print v22.x or later
npm ci
npm run typecheck       # must exit 0, no output
npm test                # must report all tests passed
npm run build           # produces dist/
```

**Verify:**

```bash
test -f dist/index.js && echo "BUILD OK" || echo "BUILD FAILED"
```

---

## A. Local Docker

### A1. Build and start

```bash
docker compose build
docker compose up -d
```

### A2. Verify

```bash
# Wait for the container to report healthy (up to ~40s on first boot).
for i in $(seq 1 20); do
  status=$(docker inspect --format='{{.State.Health.Status}}' concierge-agent 2>/dev/null)
  echo "health: $status"
  [ "$status" = "healthy" ] && break
  sleep 3
done

curl -sf http://localhost:3000/health | jq .
curl -sf http://localhost:3000/api/tenants | jq '.tenants[].id'
```

Expected: `{"status":"ok","demoMode":true,"provider":"mock","retriever":"bm25"}` and three tenant ids.

### A3. Enable the live Claude path (optional)

```bash
cat > .env <<'EOF'
DEMO_MODE=false
ANTHROPIC_API_KEY=sk-ant-your-key-here
ANTHROPIC_MODEL=claude-sonnet-5
ADMIN_TOKEN=generate-a-long-random-string
EOF

docker compose up -d --force-recreate
curl -sf http://localhost:3000/health | jq -r .provider   # expect: anthropic
```

`docker compose` reads `.env` automatically. `.env` is gitignored — never commit it.

### A4. Logs and teardown

```bash
docker compose logs -f --tail=100 concierge
docker compose down                # stop, keep the database volume
docker compose down -v             # stop and DELETE the database volume
```

---

## B. Hosted platforms

Pick one. All three need a **persistent disk** mounted where `DATABASE_PATH` points — SQLite on an ephemeral filesystem loses every conversation, booking and escalation on each deploy.

### B1. Railway

```bash
npm i -g @railway/cli
railway login
railway init                     # or: railway link  (existing project)

railway variables --set DEMO_MODE=true \
                  --set DATABASE_PATH=/data/concierge.db \
                  --set SEED_ON_BOOT=true \
                  --set ADMIN_TOKEN="$(openssl rand -hex 24)"

railway up
railway domain                   # prints the public URL
```

In the Railway dashboard: **Settings → Volumes → New Volume**, mount path `/data`. Redeploy after adding it.

**Verify:**

```bash
APP="https://your-app.up.railway.app"
curl -sf "$APP/health" | jq .
```

### B2. Render

Commit this `render.yaml`, then create the service from the dashboard ("New → Blueprint"):

```yaml
services:
  - type: web
    name: concierge-agent
    runtime: docker
    plan: starter                 # a paid plan is required for a persistent disk
    healthCheckPath: /health
    envVars:
      - key: DEMO_MODE
        value: "true"
      - key: DATABASE_PATH
        value: /data/concierge.db
      - key: SEED_ON_BOOT
        value: "true"
      - key: ADMIN_TOKEN
        generateValue: true
      - key: ANTHROPIC_API_KEY
        sync: false               # set manually in the dashboard
    disk:
      name: concierge-data
      mountPath: /data
      sizeGB: 1
```

**Verify:**

```bash
curl -sf https://concierge-agent.onrender.com/health | jq .
```

> Free Render instances sleep when idle; the first request after a sleep takes ~30s. Use a paid plan for a client-facing widget.

### B3. Fly.io

```bash
curl -L https://fly.io/install.sh | sh
fly auth login
fly launch --no-deploy --name concierge-agent --region fra   # dxb/fra for the Gulf, iad for US

fly volumes create concierge_data --size 1 --region fra
```

Ensure `fly.toml` contains:

```toml
app = "concierge-agent"

[build]
  dockerfile = "Dockerfile"

[env]
  PORT = "3000"
  DEMO_MODE = "true"
  DATABASE_PATH = "/data/concierge.db"
  SEED_ON_BOOT = "true"

[[mounts]]
  source = "concierge_data"
  destination = "/data"

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = false      # keep it warm: this is a customer-facing widget
  min_machines_running = 1

[[http_service.checks]]
  path = "/health"
  interval = "30s"
  timeout = "5s"
```

```bash
fly secrets set ADMIN_TOKEN="$(openssl rand -hex 24)"
# Only when running the live Claude path:
# fly secrets set ANTHROPIC_API_KEY=sk-ant-... DEMO_MODE=false
fly deploy
```

**Verify:**

```bash
curl -sf https://concierge-agent.fly.dev/health | jq .
fly logs
```

---

## C. Environment variable reference

| Variable | Default | Required | Purpose |
|---|---|---|---|
| `DEMO_MODE` | `true` | no | `true` uses the deterministic MockProvider — no API key, fully functional. `false` routes answering through Claude. |
| `ANTHROPIC_API_KEY` | — | only if `DEMO_MODE=false` | Anthropic API key. |
| `ANTHROPIC_MODEL` | `claude-sonnet-5` | no | Model used by AnthropicProvider. |
| `PORT` | `3000` | no | HTTP port. Most platforms inject this. |
| `HOST` | `0.0.0.0` | no | Bind address. Must stay `0.0.0.0` in containers. |
| `DATABASE_PATH` | `./data/concierge.db` | **yes in production** | SQLite file. Point it at a mounted persistent disk. |
| `SEED_ON_BOOT` | `true` | no | Seed demo tenants when the database is empty. Set `false` once real tenants exist. |
| `RETRIEVER` | `bm25` | no | `bm25` or `hybrid` (BM25 + local embeddings via reciprocal rank fusion). |
| `RETRIEVAL_TOP_K` | `4` | no | Chunks passed to the answering step. |
| `BM25_K1` / `BM25_B` | `1.2` / `0.75` | no | BM25 saturation and length-normalisation parameters. |
| `CHUNK_MAX_TOKENS` | `180` | no | Chunk size for API ingestion. |
| `CHUNK_OVERLAP_TOKENS` | `40` | no | Overlap between consecutive chunks. |
| `CONFIDENCE_THRESHOLD` | `0.35` | no | Below this the agent refuses and escalates. Raise it for regulated clients. |
| `NEGATIVE_SENTIMENT_THRESHOLD` | `-2` | no | Sentiment score at or below which the agent escalates. |
| `BOOKING_WEBHOOK_URL` | — | no | POST target for confirmed bookings. In demo mode payloads are logged, not sent. |
| `ADMIN_TOKEN` | — | **set in production** | Bearer token for admin and ingest routes. Unset = those routes are open. |
| `CORS_ORIGIN` | `*` | no | Allowed origin for the widget. Restrict to the client's domain once live. |

Generate a token: `openssl rand -hex 24`.

---

## D. Onboarding a new tenant

### D1. Create the tenant folder

```bash
SLUG="acme-dental"
mkdir -p "seed/tenants/$SLUG"

cat > "seed/tenants/$SLUG/tenant.json" <<'EOF'
{
  "id": "acme-dental",
  "name": "Acme Dental",
  "industry": "dental clinic",
  "timezone": "Asia/Dubai",
  "locale": "en-AE",
  "brand": {
    "primaryColor": "#0e7c86",
    "accentColor": "#7ce0d3",
    "bubbleIcon": "🦷",
    "greeting": "Hi! Ask me about treatments, prices or hours — or I can book you in.",
    "tone": "warm",
    "languages": ["English", "Arabic"],
    "suggestedQuestions": [
      "How much is a check-up?",
      "What are your opening hours?",
      "Do you accept my insurance?"
    ]
  },
  "hours": {
    "sun": { "open": "09:00", "close": "21:00" },
    "mon": { "open": "09:00", "close": "21:00" },
    "tue": { "open": "09:00", "close": "21:00" },
    "wed": { "open": "09:00", "close": "21:00" },
    "thu": { "open": "09:00", "close": "21:00" },
    "sat": { "open": "10:00", "close": "18:00" }
  },
  "escalation": {
    "channel": "email",
    "target": "reception@acmedental.example",
    "slaMinutes": 15
  },
  "services": ["Consultation", "Hygienist", "Teeth whitening", "Dental implant"]
}
EOF
```

Rules that matter:

- `id` must match the folder name and the `data-tenant` attribute in the embed snippet.
- Omit a weekday from `hours` to mark it closed (Friday is omitted above).
- `services` validates the booking `service` slot — the agent will not accept a service that is not listed.
- `timezone` must be a valid IANA zone; it drives the open/closed check and the out-of-hours wording.

### D2. Add knowledge documents

Drop `.md`, `.txt` or `.html` files into the same folder. Use headings — they become the citation labels the customer sees.

```bash
cat > "seed/tenants/$SLUG/01-pricing.md" <<'EOF'
# Acme Dental — Prices

## Consultations

A new patient consultation costs AED 350 and lasts 30 minutes.

## Hygiene

A scale and polish costs AED 450.
EOF
```

Guidance for good retrieval: one topic per heading, state facts in full sentences ("A consultation costs AED 350", not "AED 350"), and keep paragraphs short. The agent quotes these sentences verbatim.

### D3. Ingest

**Option 1 — from files (redeploy):**

```bash
npm run seed                       # re-reads seed/tenants and replaces documents by title
```

**Option 2 — over the API (no redeploy, works against production):**

```bash
APP="https://your-host.com"
curl -sf -X POST "$APP/api/ingest" \
  -H "authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  -d "$(jq -n --arg t "$SLUG" --arg c "$(cat seed/tenants/$SLUG/01-pricing.md)" \
        '{tenantId:$t, title:"Pricing", source:"api", content:$c}')" | jq .
```

Ingestion is idempotent per `(tenantId, title)` — re-uploading a title replaces that document and reindexes it.

### D4. Verify the tenant

```bash
APP="http://localhost:3000"
curl -sf "$APP/api/tenants/$SLUG" | jq '.name, .services'

# Retrieval sanity check — expect grounded: true
curl -sf --get "$APP/api/search" --data-urlencode "tenant=$SLUG" \
     --data-urlencode "q=how much is a consultation" | jq '.confidence, .grounded'

# A question the documents cannot answer — expect grounded: false
curl -sf --get "$APP/api/search" --data-urlencode "tenant=$SLUG" \
     --data-urlencode "q=do you sell cars" | jq '.confidence, .grounded'
```

### D5. Hand the client their snippet

```html
<script src="https://your-host.com/widget.js" data-tenant="acme-dental"></script>
```

---

## E. Post-deploy smoke tests

Run all of these against the deployed URL. Every one must pass before handing over.

```bash
APP="https://your-host.com"
TENANT="marina-bay-dental"
ADMIN_TOKEN="the-token-you-set"

# 1. Health
curl -sf "$APP/health" | jq -e '.status == "ok"' && echo "1 OK"

# 2. Tenants are loaded
curl -sf "$APP/api/tenants" | jq -e '.tenants | length > 0' && echo "2 OK"

# 3. A grounded answer with citations
curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"$TENANT\",\"message\":\"How much is teeth whitening?\"}" \
  | jq -e '.grounded == true and (.citations | length > 0)' && echo "3 OK"

# 4. The refusal gate holds — no invented answer
curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"$TENANT\",\"message\":\"Do you sell second-hand cars?\"}" \
  | jq -e '.grounded == false and (.reply | test("don.t have that information"))' && echo "4 OK"

# 5. Explicit human request escalates
curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"$TENANT\",\"message\":\"I want to speak to a human\"}" \
  | jq -e '.escalated == true and .escalationReason == "user_requested_human"' && echo "5 OK"

# 6. Booking slot filling persists across turns
CONV=$(curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"$TENANT\",\"message\":\"I want to book teeth whitening\"}" | jq -r .conversationId)
curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"$TENANT\",\"conversationId\":\"$CONV\",\"message\":\"tomorrow at 3pm\"}" \
  | jq -e '.booking.preferredTime == "15:00"' && echo "6 OK"

# 7. Tenant isolation — another tenant's conversation id must not be resumed
OTHER=$(curl -sf -X POST "$APP/api/chat" -H 'content-type: application/json' \
  -d "{\"tenantId\":\"northstar-analytics\",\"conversationId\":\"$CONV\",\"message\":\"hello\"}" | jq -r .conversationId)
[ "$OTHER" != "$CONV" ] && echo "7 OK"

# 8. Admin routes are protected
code=$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/admin/overview?tenant=$TENANT")
[ "$code" = "401" ] && echo "8 OK (admin protected)" || echo "8 WARNING: ADMIN_TOKEN is not set"

# 9. Analytics respond with the token
curl -sf -H "authorization: Bearer $ADMIN_TOKEN" "$APP/api/admin/overview?tenant=$TENANT" \
  | jq -e '.analytics.conversations >= 0' && echo "9 OK"

# 10. The widget is served and is cross-origin embeddable
curl -sfI "$APP/widget.js" | grep -qi 'access-control-allow-origin' && echo "10 OK"
```

If test 8 prints the warning, set `ADMIN_TOKEN` and redeploy before going live.

---

## F. Rollback

### F1. Docker Compose

```bash
docker image ls concierge-agent                     # find the previous tag
docker compose down
docker tag concierge-agent:<previous> concierge-agent:latest
docker compose up -d
curl -sf http://localhost:3000/health | jq .
```

Tag every release so there is always something to roll back to:

```bash
docker build -t concierge-agent:$(git rev-parse --short HEAD) .
```

### F2. Railway

```bash
railway status                     # list recent deployments
railway rollback                   # interactive: pick the previous deployment
```

### F3. Render

Dashboard → the service → **Events** → find the last good deploy → **Rollback to this deploy**. Or `git revert` and push, which triggers a fresh deploy.

### F4. Fly.io

```bash
fly releases                       # note the previous version number
fly deploy --image registry.fly.io/concierge-agent:deployment-<previous-id>
# or:
fly releases rollback <version>
```

### F5. Rolling back code

```bash
git revert --no-edit <bad-commit-sha>
git push origin main
```

### F6. Data

The SQLite file on the mounted volume is unaffected by an application rollback. Back it up before any schema-affecting change:

```bash
# Docker
docker compose exec concierge sh -c 'cp /app/data/concierge.db /app/data/backup-$(date +%F).db'
docker compose cp concierge:/app/data/backup-$(date +%F).db ./

# Fly.io
fly ssh console -C "cp /data/concierge.db /data/backup-$(date +%F).db"
```

Restore by stopping the app, copying the backup over `concierge.db`, and starting again. Schema changes are additive (`CREATE TABLE IF NOT EXISTS`), so an older binary reads a newer database without failing.

---

## G. Production checklist

- [ ] `ADMIN_TOKEN` set to a random 24-byte value.
- [ ] `DATABASE_PATH` points at a mounted persistent disk.
- [ ] `SEED_ON_BOOT=false` once real tenants exist (stops demo tenants reappearing on an empty database).
- [ ] `CORS_ORIGIN` restricted to the client's domain.
- [ ] Demo tenants removed from `seed/tenants/` for a single-client deployment.
- [ ] `escalation.target` points at an inbox someone actually monitors.
- [ ] `BOOKING_WEBHOOK_URL` wired to the client's CRM, and a test booking confirmed end to end.
- [ ] HTTPS enforced (all three platforms above do this by default).
- [ ] Section E smoke tests all pass against the production URL.
- [ ] Database backup scheduled.
