/**
 * Heading-aware markdown/HTML/text chunker with token overlap.
 *
 * Rules:
 *  - Markdown headings start a new section; the heading path travels with
 *    every chunk produced from that section so citations read sensibly.
 *  - Paragraphs are packed into chunks up to `maxTokens` words.
 *  - Consecutive chunks from the same section share `overlapTokens` trailing
 *    words, so a fact that straddles a boundary is still retrievable.
 */

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
}

export interface TextChunk {
  heading: string;
  text: string;
  ordinal: number;
  length: number;
}

const DEFAULTS = { maxTokens: 180, overlapTokens: 40 };

/** Convert HTML to plain text well enough for ingestion. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
      return `\n\n${'#'.repeat(Number(level))} ${inner.replace(/<[^>]+>/g, '').trim()}\n\n`;
    })
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|ul|ol|tr|table)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface Section {
  heading: string;
  blocks: string[];
}

function splitIntoSections(markdown: string): Section[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: Section[] = [];
  // Heading path per level, so "## Pricing" under "# Clinic" reads
  // "Clinic › Pricing".
  const path: string[] = [];
  let current: Section = { heading: '', blocks: [] };
  let buffer: string[] = [];

  const flushBlock = () => {
    const text = buffer.join(' ').replace(/\s+/g, ' ').trim();
    if (text) current.blocks.push(text);
    buffer = [];
  };

  const flushSection = () => {
    flushBlock();
    if (current.blocks.length > 0) sections.push(current);
  };

  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (headingMatch) {
      flushSection();
      const level = headingMatch[1]!.length;
      const title = headingMatch[2]!.trim();
      path.length = Math.min(path.length, level - 1);
      path[level - 1] = title;
      const heading = path.filter(Boolean).join(' › ');
      current = { heading, blocks: [] };
      continue;
    }
    if (line.trim() === '') {
      flushBlock();
      continue;
    }
    buffer.push(line.trim());
  }
  flushSection();

  return sections;
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

export function chunkText(input: string, options: ChunkOptions = {}): TextChunk[] {
  const maxTokens = Math.max(20, options.maxTokens ?? DEFAULTS.maxTokens);
  const overlapTokens = Math.max(
    0,
    Math.min(options.overlapTokens ?? DEFAULTS.overlapTokens, maxTokens - 10),
  );

  const source = /<\/?[a-z][\s\S]*>/i.test(input) ? htmlToText(input) : input;
  const sections = splitIntoSections(source);
  const chunks: TextChunk[] = [];
  let ordinal = 0;

  for (const section of sections) {
    let current: string[] = [];
    // Tracks whether `current` holds only words carried over as overlap. A
    // trailing chunk made purely of overlap duplicates its predecessor.
    let overlapOnly = false;

    const emit = () => {
      if (current.length === 0) return;
      const text = current.join(' ').trim();
      chunks.push({
        heading: section.heading,
        text,
        ordinal: ordinal++,
        length: current.length,
      });
      // Carry the tail forward as overlap for the next chunk in this section.
      current = overlapTokens > 0 ? current.slice(-overlapTokens) : [];
      overlapOnly = current.length > 0;
    };

    for (const block of section.blocks) {
      const blockWords = words(block);
      if (blockWords.length === 0) continue;

      // A single oversized block is split on the token budget directly.
      if (blockWords.length > maxTokens) {
        if (current.length > 0) emit();
        let i = 0;
        while (i < blockWords.length) {
          const slice = blockWords.slice(i, i + maxTokens);
          chunks.push({
            heading: section.heading,
            text: slice.join(' '),
            ordinal: ordinal++,
            length: slice.length,
          });
          if (i + maxTokens >= blockWords.length) break;
          i += maxTokens - overlapTokens;
        }
        current = [];
        overlapOnly = false;
        continue;
      }

      if (current.length + blockWords.length > maxTokens) emit();
      current.push(...blockWords);
      overlapOnly = false;
    }

    // Emit the tail, unless it is nothing but overlap already covered above.
    if (current.length > 0 && !overlapOnly) {
      chunks.push({
        heading: section.heading,
        text: current.join(' ').trim(),
        ordinal: ordinal++,
        length: current.length,
      });
    }
  }

  return chunks;
}
