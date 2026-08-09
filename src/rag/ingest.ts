import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';
import { chunkText } from './chunk.js';
import { HashingEmbedder, type EmbeddingModel } from './embeddings.js';
import { termFrequencies } from './tokenize.js';

export interface IngestInput {
  tenantId: string;
  title: string;
  source: string;
  content: string;
  /** Chunking overrides; falls back to app config defaults. */
  maxTokens?: number;
  overlapTokens?: number;
}

export interface IngestResult {
  documentId: string;
  chunks: number;
  postings: number;
}

const defaultEmbedder = new HashingEmbedder();

/**
 * Ingest one document: chunk → embed → build the inverted index.
 * Re-ingesting a document with the same tenant + title replaces it, so
 * `POST /api/ingest` is idempotent for a client re-uploading their handbook.
 */
export function ingestDocument(
  db: DB,
  input: IngestInput,
  embedder: EmbeddingModel = defaultEmbedder,
): IngestResult {
  const now = new Date().toISOString();
  const documentId = randomUUID();

  const chunks = chunkText(input.content, {
    maxTokens: input.maxTokens ?? 180,
    overlapTokens: input.overlapTokens ?? 40,
  });

  const insertDocument = db.prepare(
    `INSERT INTO documents (id, tenant_id, title, source, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const deleteExisting = db.prepare(
    'DELETE FROM documents WHERE tenant_id = ? AND title = ?',
  );
  const insertChunk = db.prepare(
    `INSERT INTO chunks (id, tenant_id, document_id, ordinal, heading, text, length, embedding)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertPosting = db.prepare(
    'INSERT OR REPLACE INTO postings (tenant_id, term, chunk_id, tf) VALUES (?, ?, ?, ?)',
  );

  let postingCount = 0;

  const run = db.transaction(() => {
    // Cascade removes old chunks and postings.
    deleteExisting.run(input.tenantId, input.title);
    insertDocument.run(
      documentId,
      input.tenantId,
      input.title,
      input.source,
      input.content,
      now,
    );

    for (const chunk of chunks) {
      const chunkId = randomUUID();
      const tf = termFrequencies(chunk.text);
      // Index length is the count of *indexable* tokens, which is what BM25's
      // length normalisation should be measuring.
      const indexLength = [...tf.values()].reduce((sum, n) => sum + n, 0);
      const embedding = embedder.embedSync
        ? JSON.stringify(embedder.embedSync(`${chunk.heading} ${chunk.text}`))
        : null;

      insertChunk.run(
        chunkId,
        input.tenantId,
        documentId,
        chunk.ordinal,
        chunk.heading,
        chunk.text,
        indexLength,
        embedding,
      );

      // The heading is indexed alongside the body: "Pricing › Implants" is
      // often the only place the query's keyword appears.
      const headingTf = termFrequencies(chunk.heading);
      for (const [term, count] of headingTf) {
        tf.set(term, (tf.get(term) ?? 0) + count);
      }

      for (const [term, count] of tf) {
        insertPosting.run(input.tenantId, term, chunkId, count);
        postingCount++;
      }
    }
  });

  run();

  return { documentId, chunks: chunks.length, postings: postingCount };
}
