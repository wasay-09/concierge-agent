/**
 * Every row that can belong to a business carries `tenant_id`, and every
 * read path filters on it. Tenant isolation is enforced at the query layer
 * and covered by dedicated tests.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  config      TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  source      TEXT NOT NULL,
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id);

CREATE TABLE IF NOT EXISTS chunks (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ordinal      INTEGER NOT NULL,
  heading      TEXT NOT NULL,
  text         TEXT NOT NULL,
  length       INTEGER NOT NULL,
  embedding    TEXT
);
CREATE INDEX IF NOT EXISTS idx_chunks_tenant ON chunks(tenant_id);
CREATE INDEX IF NOT EXISTS idx_chunks_document ON chunks(document_id);

-- Inverted index. One row per (chunk, term) with the raw term frequency.
CREATE TABLE IF NOT EXISTS postings (
  tenant_id  TEXT NOT NULL,
  term       TEXT NOT NULL,
  chunk_id   TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  tf         INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, term, chunk_id)
);
CREATE INDEX IF NOT EXISTS idx_postings_lookup ON postings(tenant_id, term);
CREATE INDEX IF NOT EXISTS idx_postings_chunk ON postings(chunk_id);

CREATE TABLE IF NOT EXISTS conversations (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  started_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  resolved    INTEGER NOT NULL DEFAULT 0,
  escalated   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_conversations_tenant ON conversations(tenant_id);

CREATE TABLE IF NOT EXISTS messages (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('user','agent')),
  content          TEXT NOT NULL,
  intent           TEXT,
  confidence       REAL,
  grounded         INTEGER,
  citations        TEXT,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_messages_tenant ON messages(tenant_id);

CREATE TABLE IF NOT EXISTS bookings (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id  TEXT NOT NULL,
  name             TEXT,
  phone            TEXT,
  service          TEXT,
  preferred_date   TEXT,
  preferred_time   TEXT,
  status           TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bookings_tenant ON bookings(tenant_id);

CREATE TABLE IF NOT EXISTS escalations (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id  TEXT NOT NULL,
  reason           TEXT NOT NULL,
  intent           TEXT NOT NULL,
  sentiment        REAL NOT NULL,
  last_question    TEXT NOT NULL,
  transcript       TEXT NOT NULL,
  details          TEXT NOT NULL,
  target           TEXT NOT NULL,
  created_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_escalations_tenant ON escalations(tenant_id);

-- Questions the retriever could not answer confidently: the content-gap report.
CREATE TABLE IF NOT EXISTS unanswered (
  id           TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  question     TEXT NOT NULL,
  normalized   TEXT NOT NULL,
  confidence   REAL NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unanswered_tenant ON unanswered(tenant_id, normalized);

-- Outbound webhook log. In demo mode deliveries are recorded, not sent.
CREATE TABLE IF NOT EXISTS events (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  type        TEXT NOT NULL,
  payload     TEXT NOT NULL,
  delivery    TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_tenant ON events(tenant_id, type);
`;
