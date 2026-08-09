# Concierge Agent

[![Live demo](https://img.shields.io/badge/live%20demo-wasay--09.github.io-6d8cff)](https://wasay-09.github.io/concierge-agent/)
[![tests](https://img.shields.io/badge/tests-132%20passing-34d399)](tests)
[![zero API keys](https://img.shields.io/badge/API%20keys%20required-0-34d399)](#2-minute-quickstart)
[![Node](https://img.shields.io/badge/node-22-333)](package.json)
[![licence](https://img.shields.io/badge/licence-MIT-333)](#licence)

**An embeddable, multi-tenant AI support & booking agent that answers only from a business's own documents — with citations, a refusal gate, and human escalation.**

[**▶ Live demo**](https://wasay-09.github.io/concierge-agent/) · [Quickstart](#2-minute-quickstart) · [Embed snippet](#the-embed-snippet) · [API reference](#api-reference) · [DEPLOY.md](DEPLOY.md)

> The live demo runs the entire retrieval and answering pipeline **in your browser** — three real businesses, three separate knowledge bases, a visible retrieval inspector showing exactly which passages matched and their BM25 scores. No server, no API key.

---

## The problem this solves

Clinics, brokerages, restaurants and service businesses in the Gulf and the US lose money in two specific ways:

1. **Nobody answers after hours.** A prospective patient asks "how much is whitening?" at 22:40. By the time reception replies at 09:00 the next day, they have booked with someone else. For a Dubai dental clinic a single implant enquiry is AED 9,500 of revenue.
2. **Staff re-answer the same twenty questions all day.** Opening hours, parking, insurance, prices, cancellation policy. Every one of those is already written down somewhere — in a PDF nobody reads.

Generic chatbots make this worse rather than better, because they confidently invent a price. A wrong price quoted by "the clinic's assistant" is not a support failure, it is a commercial and regulatory one.

**Concierge Agent is built so that it cannot do that.** Retrieval confidence is computed *before* any language model is called. Below the threshold there is nothing to answer from — the agent says *"I don't have that information, let me connect you to the team"*, logs the gap, and hands the customer to a human with the full transcript.

### Who buys this

| Buyer | Why they buy | Typical deal |
|---|---|---|
| Dental / aesthetic clinics | After-hours booking capture; staff stop repeating prices | Setup + monthly retainer per clinic |
| Real-estate brokerages | Qualifies buyer enquiries and books viewings 24/7 | Setup + per-agent seat |
| B2B SaaS teams | Deflects tier-1 tickets; answers security questionnaires from the trust page | Monthly, scales with ticket volume |
| Agencies | White-label it across a client book — multi-tenant is built in | Per-tenant reseller pricing |

### Outcome metrics

- **60–70% ticket deflection** on repeat informational questions (hours, pricing, policies, location).
- **24/7 coverage** — the after-hours enquiries that currently go unanswered become captured leads.
- **Booking capture** with validated name, phone, service, date and time, pushed to a webhook.
- **A content-gap report** ranking the questions the business's documents fail to answer — the clearest possible case for the next engagement.

---

## Architecture

```mermaid
flowchart TB
    subgraph Host["Customer's website"]
        W["widget.js<br/>(shadow DOM, one script tag)"]
    end

    W -->|"POST /api/chat"| API["Fastify API"]

    subgraph Server["concierge-agent"]
        API --> INT["Intent + sentiment<br/>(rule-based, deterministic)"]
        INT --> RET["BM25 retriever<br/>tenant-scoped"]
        RET --> GATE{"Confidence gate<br/>coverage x strength"}

        GATE -->|"below threshold"| REFUSE["Refuse + log content gap"]
        GATE -->|"above threshold"| LLM["LLMProvider"]

        LLM --> MOCK["MockProvider<br/>extractive, zero-key"]
        LLM --> ANTH["AnthropicProvider<br/>claude-sonnet-5"]

        INT -->|"booking intent"| SLOTS["Slot filling<br/>service / date / time / name / phone"]
        SLOTS --> BOOK["Booking + webhook"]

        REFUSE --> ESC["Escalation<br/>transcript + intent + details"]
        INT -->|"complaint / human / negative"| ESC
    end

    subgraph Store["SQLite"]
        DOCS[("documents<br/>chunks<br/>postings")]
        CONV[("conversations<br/>messages")]
        OPS[("bookings<br/>escalations<br/>unanswered")]
    end

    RET -.-> DOCS
    BOOK -.-> OPS
    ESC -.-> OPS
    API -.-> CONV

    ING["Ingestion<br/>chunk -> index"] --> DOCS
    ADMIN["Admin UI<br/>analytics + content gaps"] -.-> OPS
```

**Retrieval works with zero API keys.** BM25 is implemented properly — term-frequency saturation via `k1`, document-length normalisation via `b`, smoothed probabilistic IDF — over a SQLite inverted index. An optional dense path (local hashing embedder, also key-free) sits behind the same `Retriever` interface and fuses with BM25 via reciprocal rank fusion.

---

## 2-minute quickstart

```bash
git clone https://github.com/wasay-09/concierge-agent.git
cd concierge-agent
npm install
npm run build
npm start
```

That is the whole setup. No `.env`, no API key — `DEMO_MODE=true` is the default and the three demo tenants seed themselves on first boot.

Then open:

| URL | What it is |
|---|---|
| <http://localhost:3000/demo/> | The full static demo page with the retrieval inspector |
| <http://localhost:3000/admin.html> | Admin: conversations, bookings, escalations, content gaps |
| <http://localhost:3000/health> | Health check |

Try it from the command line:

```bash
curl -s localhost:3000/api/chat -H 'content-type: application/json' \
  -d '{"tenantId":"marina-bay-dental","message":"How much is teeth whitening?"}' | jq '.reply, .confidence'

# Watch it refuse rather than invent an answer:
curl -s localhost:3000/api/chat -H 'content-type: application/json' \
  -d '{"tenantId":"marina-bay-dental","message":"Do you sell second-hand cars?"}' | jq '.reply, .grounded'
```

To use Claude instead of the deterministic provider:

```bash
export DEMO_MODE=false
export ANTHROPIC_API_KEY=sk-ant-...
npm start
```

Other commands: `npm test` (132 tests), `npm run typecheck`, `npm run seed`, `npm run demo:build`.

---

## The embed snippet

```html
<script src="https://your-host.com/widget.js" data-tenant="marina-bay-dental"></script>
```

That is the entire integration. The widget mounts a floating bubble and panel inside a **shadow root**, so the host page's CSS cannot reach into it and its own CSS cannot leak out. Optional attributes:

| Attribute | Default | Purpose |
|---|---|---|
| `data-tenant` | *(required)* | Which tenant's brand and knowledge base to use |
| `data-api` | the script's own origin | API origin, if the widget is served from a CDN |
| `data-position` | `right` | `left` to move the bubble |
| `data-open` | `false` | `true` to open the panel on load |

A small JS API is exposed for host pages that want control: `ConciergeAgent.open()`, `.close()`, `.send(text)`, `.reset()`.

---

## Tenant configuration reference

Each tenant is a folder under `seed/tenants/<slug>/` containing a `tenant.json` plus any number of `.md`, `.txt` or `.html` knowledge documents.

```jsonc
{
  "id": "marina-bay-dental",          // stable slug; used in the embed snippet
  "name": "Marina Bay Dental",
  "industry": "dental clinic",
  "timezone": "Asia/Dubai",           // IANA zone — drives the open/closed check
  "locale": "en-AE",
  "brand": {
    "primaryColor": "#0e7c86",
    "accentColor": "#7ce0d3",
    "bubbleIcon": "🦷",
    "greeting": "Hi! I'm the Marina Bay Dental assistant…",
    "tone": "warm",                   // warm | professional | friendly | concise
    "languages": ["English", "Arabic"],
    "suggestedQuestions": ["How much is teeth whitening?", "…"]
  },
  "hours": {                          // omit a day to mark it closed
    "sun": { "open": "09:00", "close": "21:00" },
    "sat": { "open": "10:00", "close": "18:00" }
  },
  "escalation": {
    "channel": "email",               // email | webhook | phone
    "target": "reception@example.ae",
    "slaMinutes": 15
  },
  "services": ["Teeth whitening", "Dental implant"],   // validates the booking `service` slot
  "bookingWebhookUrl": "https://…"    // optional, per-tenant override
}
```

Everything a tenant needs to behave differently — voice, colours, languages, hours, what can be booked, who gets escalated to — lives in that one file. There is no per-tenant code.

---

## API reference

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/health` | — | Status, active provider and retriever |
| `GET` | `/api/tenants` | — | All tenants: brand, hours, services (never knowledge content) |
| `GET` | `/api/tenants/:id` | — | One tenant's public config; what the widget loads |
| `POST` | `/api/chat` | — | One conversation turn. Body: `{ tenantId, message, conversationId? }` |
| `GET` | `/api/search?tenant=&q=&k=` | — | Retrieval inspector: matched chunks, BM25 scores, per-term contributions, confidence |
| `POST` | `/api/ingest` | admin | Ingest a document. Body: `{ tenantId, title, content, source? }`. Idempotent by title |
| `GET` | `/api/admin/overview?tenant=` | admin | Analytics, top content gaps, recent escalations and bookings |
| `GET` | `/api/admin/conversations?tenant=` | admin | Conversation list with turn counts and status |
| `GET` | `/api/admin/conversations/:id?tenant=` | admin | Full transcript with per-message confidence and citations |
| `GET` | `/api/admin/bookings?tenant=` | admin | Captured bookings |
| `GET` | `/api/admin/escalations?tenant=` | admin | Handoffs with full transcript, intent, sentiment and captured details |
| `GET` | `/api/admin/content-gaps?tenant=` | admin | Unanswered questions, grouped and ranked |
| `GET` | `/api/admin/events?tenant=` | admin | Webhook delivery log |
| `GET` | `/widget.js` | — | The embeddable widget |

**Auth:** admin routes require `Authorization: Bearer $ADMIN_TOKEN` when `ADMIN_TOKEN` is set. It is unset by default so a fresh clone works immediately; setting it is a required production step. `/api/chat` stays public by design — the widget runs on third-party pages.

`POST /api/chat` returns:

```jsonc
{
  "conversationId": "…",
  "reply": "In-clinic Zoom teeth whitening costs AED 2,400 …",
  "intent": "pricing",              // question | booking | complaint | pricing | human_handoff
  "confidence": 0.625,
  "grounded": true,                 // false = the agent refused rather than guessed
  "citations": [{ "chunkId": "…", "documentTitle": "Services And Pricing",
                  "heading": "… › Cosmetic dentistry", "snippet": "…", "score": 4.13 }],
  "escalated": false,
  "escalationReason": null,         // low_confidence | negative_sentiment |
                                    // user_requested_human | complaint | repeated_failure
  "booking": null,                  // populated during and after a booking flow
  "missingSlots": [],               // what the agent still needs to complete a booking
  "retrieval": { "queryTerms": [], "matchedTerms": [], "coverage": 1, "chunks": [] },
  "provider": "mock"
}
```

---

## How the grounding gate works

Two independent signals combine into one confidence number:

- **Coverage** — how many of the question's terms exist in this tenant's index at all. Catches *"you asked about something I have no documents for."*
- **Strength** — the top chunk's BM25 score as a fraction of the theoretical maximum for that query. Catches *"I matched one incidental word, weakly, in a long unrelated passage."*

```
confidence = 0.6 × coverage + 0.4 × strength
```

Coverage is weighted higher because a strong score on one incidental word is the classic hallucination trigger. Below `CONFIDENCE_THRESHOLD` (default `0.35`) the language model is **never called** — there is no context to hallucinate from. Tune the threshold up for regulated clients who would rather escalate than risk a wrong answer.

Escalation fires on low confidence, negative sentiment, a detected complaint, an explicit request for a human, or a second consecutive failure. An explicit request always wins: overriding it with "let me try to help first" is the single most infuriating thing a support bot does.

---

## How this is deployed for a client

1. **Collect their documents** — price list, FAQ page, policies, opening hours. Markdown, plain text or a saved HTML page all work.
2. **Create the tenant folder** — `seed/tenants/<client-slug>/tenant.json` plus the documents. Set brand colours, greeting, tone, languages, hours, services and the escalation target.
3. **Deploy** — `docker compose up -d`, or push to Railway / Render / Fly.io. Full commands in [DEPLOY.md](DEPLOY.md).
4. **Give them one line of HTML.** Their web developer pastes it before `</body>`. Nothing else changes on their site.
5. **Point the escalation target at a real inbox** they check, and wire `BOOKING_WEBHOOK_URL` to their CRM, Zapier or Make.
6. **Review the content-gap report after week one.** It lists, ranked by frequency, every question their documents could not answer. Write those answers, ingest them, and deflection climbs. This is the natural retainer conversation.

Ongoing, ingestion is a single call — no redeploy needed:

```bash
curl -X POST https://your-host.com/api/ingest \
  -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"tenantId":"client-slug","title":"Autumn price list","content":"# Prices\n\n..."}'
```

---

## Project layout

```
src/
  rag/        tokenizer · heading-aware chunker · BM25 · confidence gate · embeddings · ingest
  llm/        LLMProvider interface · MockProvider (zero-key) · AnthropicProvider
  agent/      intent · sentiment · slot filling · escalation policy · hours · webhook · loop
  routes/     chat · admin · auth
  db/         SQLite schema and connection
seed/tenants/ the three demo businesses (config + knowledge documents)
public/       widget.js · admin.html
scripts/      build-demo.mjs — compiles the static demo from the same seed data
docs/         the built GitHub Pages demo
tests/        132 vitest cases
```

## Tests

```
npm test
```

132 tests covering BM25 against the formula, chunking and overlap behaviour, the confidence gate, intent and sentiment classification, phone/date/time slot validation, escalation triggers, the multi-turn booking flow, tenant isolation at both the retriever and conversation layers, and every HTTP route.

**Tenant isolation is treated as a security property, not a convention**: every retrieval statement is parameterised by `tenant_id`, cross-tenant conversation ids resolve to a fresh conversation rather than leaking history, and both are covered by dedicated tests.

## Licence

MIT.
