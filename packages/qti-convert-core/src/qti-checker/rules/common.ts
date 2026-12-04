import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { QtiCheckIssue, QtiCheckSeverity, QtiCheckSnippet } from '../types';

// QTI 3 rules the XSD cannot express: identifier linkage, interaction / declaration consistency, and combinations
// of test settings that contradict each other or are ignored by the spec. Every rule cites the QTI 3 information
// model (https://www.imsglobal.org/spec/qti/v3p0/info) so the reason for a finding can be looked up.
// The rules work on QTI 3 markup; QTI 2.x documents are upgraded in memory before they are checked.

export type Doc = cheerio.CheerioAPI;

export interface ParsedDoc {
  path: string;
  $: Doc;
  /** False when the document was upgraded from QTI 2.x: positions then don't match the source file. */
  hasSourcePositions: boolean;
  source: string;
}

export const parseDoc = (path: string, xml: string, hasSourcePositions: boolean): ParsedDoc => ({
  path,
  $: cheerio.load(xml, { xml: { xmlMode: true, withStartIndices: true, withEndIndices: true } }),
  hasSourcePositions,
  source: xml
});

export const lineAt = (source: string, index: number): number => {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
};

export const lineOf = (doc: ParsedDoc, el: AnyNode | undefined): number | undefined =>
  !doc.hasSourcePositions || !el || el.startIndex == null ? undefined : lineAt(doc.source, el.startIndex);

/** Lines `from`..`to` (1-based, inclusive) of `source`, with the line to highlight. */
export const sourceSnippet = (source: string, from: number, to: number, highlight?: number): QtiCheckSnippet => {
  const lines = source.split(/\r?\n/);
  const start = Math.max(1, from);
  const end = Math.min(lines.length, Math.max(start, to));
  return { line: start, code: lines.slice(start - 1, end).join('\n'), highlight };
};

const SNIPPET_LINES = 10;
const MAX_LINE = 240;
const MAX_ELEMENT = 800;

/** The markup of `el`: its source lines when positions are known, else the (upgraded) element itself. */
export const snippetOf = (doc: ParsedDoc, el: AnyNode | undefined): QtiCheckSnippet | undefined => {
  if (!el) return undefined;
  if (doc.hasSourcePositions && el.startIndex != null) {
    const line = lineAt(doc.source, el.startIndex);
    const endLine = el.endIndex != null ? lineAt(doc.source, el.endIndex) : line;
    const snippet = sourceSnippet(doc.source, line, Math.min(endLine, line + SNIPPET_LINES - 1), line);
    if (snippet.code.split('\n').every(text => text.length <= MAX_LINE)) return snippet;
    // minified or long lines: only the element's own markup
    const end = el.endIndex != null ? el.endIndex + 1 : el.startIndex + MAX_ELEMENT;
    const markup = doc.source.slice(el.startIndex, Math.min(end, el.startIndex + MAX_ELEMENT));
    return { line, code: markup + (end > el.startIndex + MAX_ELEMENT ? '…' : ''), highlight: line };
  }
  const markup = doc.$.xml(el as Element).split('\n');
  const code = markup.slice(0, SNIPPET_LINES).join('\n') + (markup.length > SNIPPET_LINES ? '\n…' : '');
  return { code };
};

/** The element each rule issue was raised on, to attribute it to an interaction, item, test part, ... */
export const issueNodes = new WeakMap<QtiCheckIssue, AnyNode>();

export const issue = (
  doc: ParsedDoc,
  el: AnyNode | undefined,
  severity: QtiCheckSeverity,
  code: string,
  message: string,
  identifier?: string
): QtiCheckIssue => {
  const result: QtiCheckIssue = {
    code,
    severity,
    source: 'rule',
    message,
    file: doc.path,
    line: lineOf(doc, el),
    identifier,
    snippet: snippetOf(doc, el)
  };
  if (el) issueNodes.set(result, el);
  return result;
};

export const attr = (el: AnyNode | null | undefined, name: string): string | undefined =>
  (el as Element | undefined)?.attribs?.[name];
export const tag = (el: AnyNode): string => (el as Element).tagName ?? '';
export const parentId = (el: AnyNode) => attr(el.parent, 'identifier');
export const bool = (el: AnyNode, name: string) => attr(el, name)?.trim() === 'true';
export const int = (el: AnyNode, name: string, fallback: number) => {
  const value = attr(el, name);
  const parsed = value == null ? NaN : parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

/** Built-in item variables (QTI 3 info model 2.2.2 / 2.2.3). */
export const BUILT_IN_ITEM_VARIABLES = new Set(['completionStatus', 'numAttempts', 'duration']);

export interface Declaration {
  kind: 'response' | 'outcome' | 'template' | 'context';
  identifier: string;
  cardinality?: string;
  baseType?: string;
  el: AnyNode;
}
