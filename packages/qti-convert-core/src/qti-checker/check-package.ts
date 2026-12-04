import JSZip from 'jszip';
import { fixPackageReferences, PackageReferenceResolver } from '../qti-references/fix-package-references';
import { upgradeQti2toQti3 } from '../qti-upgrader/convert-qti2-to-qti3';
import { QTI_CHECKS } from './catalog';
import { checkItem, checkTest, type ItemSummary, parseDoc, type ParsedDoc, sourceSnippet } from './rules/index';
import { addDocument, assignChecks, attributeIssues, createTargetIndex } from './targets';
import {
  createReport,
  isAtLevel,
  type QtiCheckIssue,
  type QtiCheckReport,
  type QtiCheckSeverity,
  type QtiCheckTargetKind
} from './types';
import {
  createXsdValidator,
  QTI3_NAMESPACE,
  type XsdExtension,
  type XsdValidator,
  type XsdValidatorOptions
} from './xsd';

export interface QtiCheckOptions {
  /**
   * XSD validation: true (default) validates with xmllint-wasm against the official schemas, false skips it,
   * or pass validator options / your own validator.
   */
  xsd?: boolean | XsdValidatorOptions | XsdValidator;
  /** QTI rules the XSD can't express (identifier linkage, conflicting test settings, ...). Default true. */
  rules?: boolean;
  /** Report file references that don't resolve. Default true. */
  references?: boolean;
  /**
   * Lowest severity to report, like a log level: 'error' reports only errors, 'warning' errors and warnings,
   * 'info' (default) everything.
   */
  level?: QtiCheckSeverity;
  /**
   * Severity per issue code, overriding the built-in one; 'off' leaves the code out. Applied before `level`, so
   * `{ 'numeric-type-mismatch': 'error' }` makes integer-into-float an error and `{ xsd: 'warning' }` makes XSD issues
   * no longer fail the check.
   */
  severity?: Record<string, QtiCheckSeverity | 'off'>;
  /** Issue codes to leave out of the report (same as severity 'off'). */
  ignore?: string[];
}

type PackageFiles = Map<string, string | Uint8Array> | Record<string, string | Uint8Array>;
type DocKind = Extract<QtiCheckTargetKind, 'item' | 'test' | 'stimulus' | 'manifest' | 'file'>;

const QTI2_NAMESPACE = /^http:\/\/www\.imsglobal\.org\/xsd\/imsqti_v2p[0-2]$/;
const KINDS: Record<string, DocKind> = {
  'qti-assessment-item': 'item',
  assessmentItem: 'item',
  'qti-assessment-test': 'test',
  assessmentTest: 'test',
  'qti-assessment-stimulus': 'stimulus',
  assessmentStimulus: 'stimulus',
  manifest: 'manifest'
};

const isMacJunk = (path: string) => path.includes('__MACOSX/') || path.endsWith('.DS_Store');

const decode = (content: string | Uint8Array): string | null => {
  if (typeof content === 'string') return content.replace(/^﻿/, '');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(content).replace(/^﻿/, '');
  } catch {
    return null;
  }
};

/** Local name and namespace of the root element, read from its start tag. */
export const rootInfo = (xml: string): { name: string; namespace: string } => {
  const body = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '');
  const tag = /<([A-Za-z_][\w.:-]*)([^>]*)>/.exec(body);
  if (!tag) return { name: '', namespace: '' };
  const [prefix, name] = tag[1].includes(':') ? tag[1].split(':') : ['', tag[1]];
  const ns = new RegExp(`xmlns${prefix ? `:${prefix}` : ''}\\s*=\\s*["']([^"']*)["']`).exec(tag[2]);
  return { name, namespace: ns?.[1] ?? '' };
};

const wellFormedError = (xml: string): string | null => {
  if (typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const error = doc.getElementsByTagName('parsererror')[0];
  return error ? (error.textContent ?? 'parse error').trim().replace(/\s+/g, ' ') : null;
};

/**
 * Extension schemas in the package that the document's root points to with xsi:schemaLocation (for elements of other
 * namespaces, which QTI allows in places such as qti-companion-materials-info). Schemas outside the package are not
 * fetched.
 */
const extensionSchemas = (
  doc: { path: string; xml: string; namespace: string },
  resolver: PackageReferenceResolver,
  files: Map<string, string | Uint8Array>
): XsdExtension[] => {
  const body = doc.xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>/g, '');
  const root = /<[A-Za-z_][\w.:-]*([^>]*)>/.exec(body)?.[1] ?? '';
  const locations = /[\w-]+:schemaLocation\s*=\s*["']([^"']*)["']/.exec(root)?.[1].trim().split(/\s+/) ?? [];
  const extensions: XsdExtension[] = [];
  for (let i = 0; i + 1 < locations.length; i += 2) {
    const [namespace, location] = [locations[i], locations[i + 1]];
    if (namespace === doc.namespace || /^[a-z]+:/i.test(location)) continue;
    const target = resolver.resolve(doc.path, location, 'href')?.target;
    const xsd = target ? decode(files.get(target)!) : null;
    if (xsd) extensions.push({ namespace, xsd });
  }
  return extensions;
};

const resolveValidator = (option: QtiCheckOptions['xsd']): XsdValidator | null => {
  if (option === false) return null;
  if (typeof option === 'function') return option;
  return createXsdValidator(option === true || option == null ? {} : option);
};

/** Applies `severity` overrides, `ignore` and `level` to a list of issues. */
export const applyLevel = (
  issues: QtiCheckIssue[],
  { level = 'info', severity = {}, ignore = [] }: Pick<QtiCheckOptions, 'level' | 'severity' | 'ignore'>
): QtiCheckIssue[] => {
  const ignored = new Set(ignore);
  return issues.flatMap(issue => {
    const override = severity[issue.code];
    if (override === 'off' || ignored.has(issue.code)) return [];
    const adjusted = override ? { ...issue, severity: override } : issue;
    return isAtLevel(adjusted.severity, level) ? [adjusted] : [];
  });
};

const lineSort = (a: QtiCheckIssue, b: QtiCheckIssue) =>
  (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0);

/**
 * Applies `severity` overrides, `ignore` and `level` to a report: to its issues, and to the checks listed on its
 * targets (a check below the level, or turned off, is no longer listed). Use it to change the level of a report
 * without checking again.
 */
export const filterReport = (
  report: QtiCheckReport,
  options: Pick<QtiCheckOptions, 'level' | 'severity' | 'ignore'>
): QtiCheckReport => {
  const { level = 'info', severity = {}, ignore = [] } = options;
  const ignored = new Set(ignore);
  const listed = (code: string) => {
    const override = severity[code];
    if (override === 'off' || ignored.has(code)) return false;
    return isAtLevel(override ?? QTI_CHECKS[code]?.severity ?? 'info', level);
  };
  return createReport(
    applyLevel(report.issues, options),
    report.targets.map(target => ({ ...target, checks: target.checks.filter(listed) })),
    report.skipped
  );
};

/**
 * Checks the files of a QTI package (QTI 2.x or 3): XML well-formedness (where DOMParser exists), XSD validation,
 * file references, and QTI rules the schema can't express, such as an adaptive item in a test part with
 * submission-mode simultaneous. Works in Node and the browser.
 * @param files package path → file content (text or bytes); non-XML files only need to be present for the reference check
 */
export async function checkQtiPackageFiles(
  files: PackageFiles,
  options: QtiCheckOptions = {}
): Promise<QtiCheckReport> {
  const all = new Map(files instanceof Map ? files : Object.entries(files));
  for (const path of [...all.keys()]) if (path.endsWith('/') || isMacJunk(path)) all.delete(path);

  const issues: QtiCheckIssue[] = [];
  const docs: { path: string; xml: string; kind: DocKind; namespace: string }[] = [];
  const index = createTargetIndex();
  const kindOf = (xml: string): DocKind => KINDS[rootInfo(xml).name] ?? 'file';

  for (const [path, content] of [...all].sort(([a], [b]) => a.localeCompare(b))) {
    if (!path.toLowerCase().endsWith('.xml')) continue;
    const xml = decode(content);
    if (xml == null) {
      addDocument(index, path, 'file');
      issues.push({
        code: 'xml-encoding',
        severity: 'error',
        source: 'xml',
        file: path,
        message: 'The file is not valid UTF-8.'
      });
      continue;
    }
    const parseError = wellFormedError(xml);
    if (parseError) {
      addDocument(index, path, kindOf(xml));
      issues.push({ code: 'xml-malformed', severity: 'error', source: 'xml', file: path, message: parseError });
      continue;
    }
    const { namespace } = rootInfo(xml);
    docs.push({ path, xml, kind: kindOf(xml), namespace });
  }

  const qtiDocs = docs.filter(doc => doc.kind === 'item' || doc.kind === 'test' || doc.kind === 'stimulus');

  // parse QTI documents (QTI 2.x upgraded in memory) -----------------------------------------------------------------
  const parsed = new Map<string, ParsedDoc>();
  for (const doc of qtiDocs) {
    if (doc.namespace === QTI3_NAMESPACE) {
      parsed.set(doc.path, parseDoc(doc.path, doc.xml, true));
    } else if (QTI2_NAMESPACE.test(doc.namespace)) {
      try {
        parsed.set(doc.path, parseDoc(doc.path, upgradeQti2toQti3(doc.xml), false));
      } catch (error) {
        issues.push({
          code: 'qti2-upgrade-failed',
          severity: 'warning',
          source: 'rule',
          file: doc.path,
          message: `Could not upgrade the QTI 2.x document to check its rules: ${error instanceof Error ? error.message : String(error)}`
        });
      }
    } else {
      issues.push({
        code: 'unknown-namespace',
        severity: 'warning',
        source: 'rule',
        file: doc.path,
        message: `Root element has namespace "${doc.namespace}", which is not a QTI 2.x or 3 namespace.`
      });
    }
  }
  for (const doc of docs)
    addDocument(index, doc.path, doc.kind, { doc: parsed.get(doc.path), namespace: doc.namespace });

  // structure: package level -----------------------------------------------------------------------------------
  if (!docs.some(doc => doc.kind === 'manifest')) {
    issues.push({
      code: 'missing-manifest',
      severity: 'warning',
      source: 'rule',
      message: 'The package has no imsmanifest.xml; QTI content packages need one to list their resources.'
    });
  }

  // XSD ------------------------------------------------------------------------------------------------------------
  const skipped: string[] = [];
  const resolver = new PackageReferenceResolver(all.keys());
  const validator = resolveValidator(options.xsd);
  if (validator) {
    const xsdIssues = await validator(
      qtiDocs.map(doc => ({
        path: doc.path,
        xml: doc.xml,
        namespace: doc.namespace,
        extensions: extensionSchemas(doc, resolver, all)
      }))
    );
    const sources = new Map(qtiDocs.map(doc => [doc.path, doc.xml]));
    for (const xsdIssue of xsdIssues) {
      const source = xsdIssue.file ? sources.get(xsdIssue.file) : undefined;
      if (source && xsdIssue.line) {
        xsdIssue.snippet = sourceSnippet(source, xsdIssue.line - 2, xsdIssue.line + 2, xsdIssue.line);
      }
    }
    issues.push(...xsdIssues);
    if (xsdIssues.some(i => i.code === 'xsd-unavailable')) skipped.push('xsd');
  } else {
    skipped.push('xsd');
  }

  // rules ----------------------------------------------------------------------------------------------------------
  if (options.rules !== false) {
    const summaries = new Map<string, ItemSummary>();
    const itemPathsById = new Map<string, string>();
    for (const doc of qtiDocs.filter(d => d.kind === 'item')) {
      const p = parsed.get(doc.path);
      if (!p) continue;
      const { issues: itemIssues, summary } = checkItem(p);
      issues.push(...itemIssues);
      if (!summary) continue;
      summaries.set(doc.path, summary);
      const other = itemPathsById.get(summary.identifier);
      if (other) {
        issues.push({
          code: 'duplicate-item-identifier',
          severity: 'error',
          source: 'rule',
          file: doc.path,
          identifier: summary.identifier,
          message: `Item identifier "${summary.identifier}" is also used by ${other}; item identifiers must be unique in a package.`
        });
      } else {
        itemPathsById.set(summary.identifier, doc.path);
      }
    }

    const referenced = new Set<string>();
    let unresolvedRefs = 0;
    const tests = qtiDocs.filter(d => d.kind === 'test');
    for (const doc of tests) {
      const p = parsed.get(doc.path);
      if (!p) continue;
      issues.push(
        ...checkTest(p, {
          resolveItem: href => {
            const target = resolver.resolve(doc.path, href, 'href')?.target;
            if (target) referenced.add(target);
            else unresolvedRefs++;
            return target ? summaries.get(target) : undefined;
          }
        })
      );
    }
    // with broken item refs every item looks unreferenced: missing-file already reports those
    if (tests.length > 0 && unresolvedRefs === 0) {
      for (const path of summaries.keys()) {
        if (!referenced.has(path)) {
          issues.push({
            code: 'unreferenced-item',
            severity: 'info',
            source: 'rule',
            file: path,
            identifier: summaries.get(path)?.identifier,
            message: 'The item is not referenced by any assessment test in the package.'
          });
        }
      }
    }
  }

  if (options.rules === false) {
    skipped.push(
      ...Object.values(QTI_CHECKS)
        .filter(check => check.source === 'rule')
        .map(check => check.code)
    );
    for (let i = issues.length - 1; i >= 0; i--) if (issues[i].source === 'rule') issues.splice(i, 1);
  }

  // references -------------------------------------------------------------------------------------------------
  if (options.references === false) skipped.push('missing-file', 'broken-reference');
  if (options.references !== false) {
    const { fixed, unresolved } = fixPackageReferences(all);
    for (const ref of unresolved) {
      issues.push({
        code: 'missing-file',
        severity: 'error',
        source: 'reference',
        file: ref.file,
        message: `<${ref.element} ${ref.attribute}="${ref.value}"> points to a file that is not in the package${
          ref.candidates.length ? ` (candidates: ${ref.candidates.join(', ')})` : ''
        }.`
      });
    }
    for (const ref of fixed) {
      issues.push({
        code: 'broken-reference',
        severity: 'error',
        source: 'reference',
        file: ref.file,
        message: `<${ref.element} ${ref.attribute}="${ref.value}"> does not resolve as written; the file is at "${ref.newValue}" (${
          ref.method === 'case' ? 'case differs' : `found by ${ref.method}`
        }). fixPackageReferences can repair this.`
      });
    }
  }

  assignChecks(index);
  attributeIssues(index, issues);
  return filterReport(createReport(issues.sort(lineSort), index.targets, skipped), options);
}

/** Checks a zipped QTI package. See `checkQtiPackageFiles`. */
export async function checkQtiPackage(
  zip: Blob | ArrayBuffer | Uint8Array,
  options: QtiCheckOptions = {}
): Promise<QtiCheckReport> {
  const archive = await JSZip.loadAsync(zip);
  const files = new Map<string, string | Uint8Array>();
  for (const [path, entry] of Object.entries(archive.files)) {
    if (entry.dir || isMacJunk(path)) continue;
    files.set(path, /\.(xml|xsd)$/i.test(path) ? await entry.async('uint8array') : new Uint8Array());
  }
  return checkQtiPackageFiles(files, options);
}

/** Checks a single item, test or stimulus. Package-level checks (manifest, references) are left out. */
export async function checkQtiXml(
  xml: string,
  options: QtiCheckOptions & { path?: string } = {}
): Promise<QtiCheckReport> {
  const path = options.path ?? 'document.xml';
  const report = await checkQtiPackageFiles(new Map([[path, xml]]), { ...options, references: false });
  const packageOnly = new Set(['missing-manifest', 'missing-file', 'broken-reference', 'duplicate-item-identifier']);
  return createReport(
    report.issues.filter(i => !packageOnly.has(i.code)),
    report.targets
      .filter(target => target.kind !== 'package')
      .map(target => ({
        ...target,
        parent: target.parent === 'package' ? undefined : target.parent,
        checks: target.checks.filter(code => !packageOnly.has(code))
      })),
    report.skipped.filter(code => !packageOnly.has(code))
  );
}
