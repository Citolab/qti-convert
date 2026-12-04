import type { AnyNode } from 'domhandler';
import { QTI_CHECK_NOTICES, QTI_CHECKS } from './catalog';
import { attr, issueNodes, lineAt, type ParsedDoc, tag } from './rules/common';
import { INTERACTION_SELECTOR, INTERACTIONS, type InteractionRule } from './rules/item';
import {
  type QtiCheckIssue,
  type QtiCheckReport,
  type QtiCheckSeverity,
  type QtiCheckTarget,
  type QtiCheckTargetKind,
  worstSeverity
} from './types';

// Targets are what the checks run on: the package, each document, and inside documents the interactions, response
// and outcome processing and test parts. Every check in the catalog is listed on the targets it applies to, and every
// issue is attributed to one target, so a report can say per interaction which checks passed and which failed.

export const PACKAGE_TARGET = 'package';

interface TargetContext {
  doc?: ParsedDoc;
  el?: AnyNode;
  /** For an interaction: its response declaration. */
  declaration?: AnyNode;
  rule?: InteractionRule;
  namespace?: string;
  /** Line range of the target in the source, for issues that only have a line (XSD). */
  range?: [number, number];
}

export interface TargetIndex {
  targets: QtiCheckTarget[];
  context: Map<QtiCheckTarget, TargetContext>;
  byNode: Map<AnyNode, QtiCheckTarget>;
  /** Response declaration → the interaction bound to it. */
  ownerOf: Map<AnyNode, QtiCheckTarget>;
  /** file → response identifier → interaction. */
  byResponse: Map<string, Map<string, QtiCheckTarget>>;
  documents: Map<string, QtiCheckTarget>;
  hasTests: boolean;
}

export const createTargetIndex = (): TargetIndex => {
  const index: TargetIndex = {
    targets: [],
    context: new Map(),
    byNode: new Map(),
    ownerOf: new Map(),
    byResponse: new Map(),
    documents: new Map(),
    hasTests: false
  };
  add(index, { id: PACKAGE_TARGET, kind: 'package', label: 'Package', checks: [] }, {});
  return index;
};

const add = (index: TargetIndex, target: QtiCheckTarget, context: TargetContext) => {
  let id = target.id;
  for (let n = 2; index.targets.some(t => t.id === id); n++) id = `${target.id}:${n}`;
  const unique = { ...target, id };
  index.targets.push(unique);
  index.context.set(unique, context);
  if (context.el) index.byNode.set(context.el, unique);
  return unique;
};

const rangeOf = (doc: ParsedDoc, el: AnyNode): [number, number] | undefined =>
  doc.hasSourcePositions && el.startIndex != null && el.endIndex != null
    ? [lineAt(doc.source, el.startIndex), lineAt(doc.source, el.endIndex)]
    : undefined;

const positioned = (doc: ParsedDoc, el: AnyNode) => {
  const range = rangeOf(doc, el);
  return range ? { line: range[0], endLine: range[1] } : {};
};

/** Adds a document and, when it is parsed, its interactions, processing and test parts. */
export const addDocument = (
  index: TargetIndex,
  path: string,
  kind: QtiCheckTargetKind,
  { doc, namespace }: { doc?: ParsedDoc; namespace?: string } = {}
): QtiCheckTarget => {
  const root = doc?.$.root().children().get(0);
  const label = (root && (attr(root, 'title') || attr(root, 'identifier'))) || path;
  const document = add(
    index,
    {
      id: path,
      kind,
      label,
      parent: PACKAGE_TARGET,
      file: path,
      identifier: root ? attr(root, 'identifier') : undefined,
      element: root ? tag(root) : undefined,
      checks: []
    },
    { doc, el: root, namespace, range: [1, Number.MAX_SAFE_INTEGER] }
  );
  index.documents.set(path, document);
  if (kind === 'test') index.hasTests = true;
  if (!doc || !root) return document;
  const { $ } = doc;
  const child = (el: AnyNode, kind: QtiCheckTargetKind, label: string, identifier?: string, description?: string) =>
    add(
      index,
      {
        id: `${path}#${kind}${identifier ? `:${identifier}` : ''}`,
        kind,
        label,
        parent: document.id,
        file: path,
        identifier,
        element: tag(el),
        description,
        ...positioned(doc, el),
        checks: []
      },
      { doc, el, namespace, range: rangeOf(doc, el) }
    );

  if (kind === 'item') {
    const responses = new Map<string, QtiCheckTarget>();
    index.byResponse.set(path, responses);
    $(INTERACTION_SELECTOR).each((_, el) => {
      const responseIdentifier = attr(el, 'response-identifier');
      const declaration = responseIdentifier
        ? $('qti-response-declaration')
            .filter((__, d) => attr(d, 'identifier') === responseIdentifier)
            .get(0)
        : undefined;
      const target = child(
        el,
        'interaction',
        `${tag(el).replace(/^qti-/, '')}${responseIdentifier ? ` · ${responseIdentifier}` : ''}`,
        responseIdentifier,
        declaration
          ? `${attr(declaration, 'cardinality') ?? '?'} ${attr(declaration, 'base-type') ?? ''}`.trim()
          : undefined
      );
      const context = index.context.get(target)!;
      context.declaration = declaration;
      context.rule = INTERACTIONS[tag(el)];
      if (declaration && !index.ownerOf.has(declaration)) index.ownerOf.set(declaration, target);
      if (responseIdentifier && !responses.has(responseIdentifier)) responses.set(responseIdentifier, target);
    });
    $('qti-response-processing').each((_, el) => {
      const template = attr(el, 'template') ?? attr(el, 'template-location');
      child(
        el,
        'response-processing',
        'Response processing',
        undefined,
        template
          ? `template ${template
              .split('/')
              .pop()
              ?.replace(/\.xml$/, '')}`
          : undefined
      );
    });
  }
  if (kind === 'test') {
    $('qti-test-part').each((_, el) => {
      child(
        el,
        'test-part',
        `Test part ${attr(el, 'identifier') ?? ''}`.trim(),
        attr(el, 'identifier'),
        `${attr(el, 'navigation-mode') ?? 'linear'} · ${attr(el, 'submission-mode') ?? 'individual'}`
      );
    });
    $(root)
      .children('qti-outcome-processing')
      .each((_, el) => {
        child(el, 'outcome-processing', 'Outcome processing');
      });
  }
  return document;
};

// applicability ----------------------------------------------------------------------------------------------------

type Applies = (target: QtiCheckTarget, context: TargetContext, index: TargetIndex) => boolean;

const has = (context: TargetContext, selector: string, from: AnyNode | undefined = context.el) =>
  !!context.doc && !!from && context.doc.$(from).find(selector).length > 0;
const hasRules = (context: TargetContext) =>
  !!context.doc && !!context.el && context.doc.$(context.el).children().length > 0;
const scored = (context: TargetContext) => context.rule?.autoScored !== false;
const itemHasRules = (context: TargetContext) =>
  !!context.doc &&
  context.doc
    .$('qti-response-processing')
    .toArray()
    .some(el => context.doc!.$(el).children().length > 0);
const multipleValues = (context: TargetContext) =>
  ['multiple', 'ordered'].includes(attr(context.declaration, 'cardinality') ?? '');
const QTI2 = /^http:\/\/www\.imsglobal\.org\/xsd\/imsqti_v2p[0-2]$/;

/** When a check applies to a target of a kind it is listed on; checks without an entry apply to all of them. */
const APPLIES: Record<string, Applies> = {
  'qti2-upgrade-failed': (_, c) => QTI2.test(c.namespace ?? ''),
  xsd: (t, c) => !!c.doc && (t.kind === 'item' || t.kind === 'test' || t.kind === 'stimulus' || !!c.range),
  'unreferenced-item': (_, __, index) => index.hasTests,
  'base-type-mismatch': (_, c) => !!c.rule && !!c.declaration,
  'cardinality-mismatch': (_, c) => !!c.rule && !!c.declaration,
  'min-greater-than-max': (_, c) => !!c.rule?.maxAttribute && !!c.rule.minAttribute,
  'max-choices-cardinality': (_, c) =>
    !!c.rule?.maxAttribute && c.rule.maxLimitsSingle !== false && c.rule.cardinalities.includes('multiple'),
  'correct-response-exceeds-max': (_, c) =>
    !!c.rule?.maxAttribute && multipleValues(c) && has(c, 'qti-correct-response', c.declaration),
  'correct-response-below-min': (_, c) =>
    !!c.rule?.minAttribute && multipleValues(c) && has(c, 'qti-correct-response', c.declaration),
  'duplicate-choice-identifier': (_, c) => !!c.rule?.choices,
  'correct-response-unknown-choice': (_, c) => !!c.rule?.choices && has(c, 'qti-correct-response', c.declaration),
  'mapping-unknown-choice': (_, c) => !!c.rule?.choices && has(c, 'qti-mapping', c.declaration),
  'correct-response-cardinality': (_, c) =>
    attr(c.declaration, 'cardinality') === 'single' && has(c, 'qti-correct-response', c.declaration),
  'invalid-literal': (_, c) => has(c, 'qti-value', c.declaration),
  'mapping-bounds': (_, c) => has(c, 'qti-mapping, qti-area-mapping', c.declaration),
  'duplicate-map-key': (_, c) => has(c, 'qti-mapping', c.declaration),
  'redundant-map-entry': (_, c) => has(c, 'qti-mapping, qti-area-mapping', c.declaration),
  'duplicate-value': (_, c) => multipleValues(c) && has(c, 'qti-value', c.declaration),
  'missing-correct-response': (_, c) => scored(c) && !!c.declaration,
  'missing-mapping': (_, c) => scored(c) && !!c.declaration,
  'missing-area-mapping': (_, c) => !!c.rule?.baseTypes.includes('point') && !!c.declaration,
  'response-not-scored': (_, c) => scored(c) && itemHasRules(c),
  'unknown-choice-in-expression': (_, c) => !!c.rule?.choices && itemHasRules(c),
  'no-response-processing': (_, c) => has(c, INTERACTION_SELECTOR),
  'adaptive-without-completion-status': (_, c) => attr(c.el, 'adaptive') === 'true',
  'feedback-never-shown': (_, c) =>
    has(c, 'qti-modal-feedback, qti-feedback-block, qti-feedback-inline, qti-test-feedback'),
  'template-missing-response': (_, c) => !!(attr(c.el, 'template') ?? attr(c.el, 'template-location')) && !hasRules(c),
  'template-missing-score': (_, c) => !!(attr(c.el, 'template') ?? attr(c.el, 'template-location')) && !hasRules(c),
  'redundant-template': (_, c) => !!(attr(c.el, 'template') ?? attr(c.el, 'template-location')),
  'test-variable-not-in-items': (_, c) => has(c, 'qti-test-variables, qti-outcome-maximum, qti-outcome-minimum'),
  'missing-normal-maximum': (_, c) => has(c, 'qti-outcome-maximum'),
  'unknown-weight': (_, c) => has(c, 'qti-test-variables[weight-identifier]'),
  'unknown-item-ref': (_, c) => hasRules(c),
  'selection-exceeds-children': (_, c) => has(c, 'qti-selection'),
  'redundant-session-control': (_, c) => has(c, 'qti-item-session-control'),
  'adaptive-max-attempts': (_, c) =>
    attr(c.el, 'submission-mode') !== 'simultaneous' && has(c, 'qti-assessment-item-ref > qti-item-session-control'),
  'nonlinear-pre-condition': (_, c) => attr(c.el, 'navigation-mode') === 'nonlinear',
  'nonlinear-branch-rule': (_, c) => attr(c.el, 'navigation-mode') === 'nonlinear',
  'branch-rule-unknown-target': (_, c) =>
    attr(c.el, 'navigation-mode') !== 'nonlinear' &&
    has(c, 'qti-assessment-section > qti-branch-rule, qti-assessment-item-ref > qti-branch-rule'),
  'branch-rule-backward': (_, c) =>
    attr(c.el, 'navigation-mode') !== 'nonlinear' &&
    has(c, 'qti-assessment-section > qti-branch-rule, qti-assessment-item-ref > qti-branch-rule')
};
for (const code of ['simultaneous-adaptive-item', 'simultaneous-item-feedback', 'simultaneous-max-attempts']) {
  APPLIES[code] = (_, c) => attr(c.el, 'submission-mode') === 'simultaneous';
}
APPLIES['simultaneous-allow-skipping'] = APPLIES['simultaneous-max-attempts'];
APPLIES['simultaneous-validate-responses'] = APPLIES['simultaneous-max-attempts'];
// expression and control flow checks need rules to look at
for (const code of [
  'undeclared-variable',
  'operand-type',
  'float-equality',
  'numeric-type-mismatch',
  'assignment-type-mismatch',
  'unreachable-rule',
  'overwritten-assignment',
  'constant-condition',
  'empty-branch'
]) {
  APPLIES[code] = (_, c) => hasRules(c);
}

/** Rule checks that are about a document that could not be parsed or upgraded. */
const WITHOUT_DOCUMENT = new Set(['unknown-namespace', 'qti2-upgrade-failed']);

/** Lists every catalog check on the targets it applies to. */
export const assignChecks = (index: TargetIndex) => {
  for (const check of Object.values(QTI_CHECKS)) {
    for (const target of index.targets) {
      if (!check.on.includes(target.kind)) continue;
      const context = index.context.get(target)!;
      // rule checks need a parsed document (documents that failed to parse only get the XML and reference checks)
      if (check.source === 'rule' && target.kind !== 'package' && !context.doc && !WITHOUT_DOCUMENT.has(check.code)) {
        continue;
      }
      if (APPLIES[check.code] && !APPLIES[check.code](target, context, index)) continue;
      target.checks.push(check.code);
    }
  }
};

// attribution ------------------------------------------------------------------------------------------------------

const ancestors = function* (node: AnyNode | null | undefined) {
  for (let el = node; el; el = el.parent) yield el;
};

/** Sets `issue.target` to the target the issue belongs to, and lists the check there if it wasn't. */
export const attributeIssues = (index: TargetIndex, issues: QtiCheckIssue[]) => {
  const pkg = index.targets[0];
  for (const issue of issues) {
    if (QTI_CHECK_NOTICES.has(issue.code)) continue;
    const on = QTI_CHECKS[issue.code]?.on ?? [];
    const node = issueNodes.get(issue);
    let target: QtiCheckTarget | undefined;
    if (node) {
      if (on.includes('interaction')) {
        for (const el of ancestors(node)) {
          const found = index.ownerOf.get(el) ?? index.byNode.get(el);
          if (found?.kind === 'interaction') {
            target = found;
            break;
          }
        }
        if (!target && issue.identifier && issue.file) {
          target = index.byResponse.get(issue.file)?.get(issue.identifier);
        }
      }
      for (const el of target ? [] : ancestors(node)) {
        const found = index.byNode.get(el);
        if (found && on.includes(found.kind)) {
          target = found;
          break;
        }
      }
      for (const el of target ? [] : ancestors(node)) {
        target = index.byNode.get(el);
        if (target) break;
      }
    } else if (issue.file && issue.line != null) {
      // the innermost target that contains the line (XSD issues)
      let size = Infinity;
      for (const candidate of index.targets) {
        const range = index.context.get(candidate)?.range;
        if (candidate.file !== issue.file || !range || !on.includes(candidate.kind)) continue;
        if (issue.line >= range[0] && issue.line <= range[1] && range[1] - range[0] < size) {
          target = candidate;
          size = range[1] - range[0];
        }
      }
    }
    target ??= (issue.file ? index.documents.get(issue.file) : undefined) ?? pkg;
    issue.target = target.id;
    if (!target.checks.includes(issue.code)) target.checks.push(issue.code);
  }
};

// results ----------------------------------------------------------------------------------------------------------

export type QtiCheckStatus = 'pass' | 'fail' | 'skipped';

export interface QtiCheckResult {
  check: string;
  target: string;
  status: QtiCheckStatus;
  /** The most severe issue, for a fail. */
  severity?: QtiCheckSeverity;
  /** Issues of this check on the target and everything inside it. */
  issues: QtiCheckIssue[];
}

/**
 * Pass, fail or skipped for every check on every target of the report. A check fails on a target when it has an
 * issue there or anywhere inside it (an XSD error in an interaction also fails the item).
 */
export const checkResults = (report: Pick<QtiCheckReport, 'targets' | 'issues' | 'skipped'>): QtiCheckResult[] => {
  const parents = new Map(report.targets.map(t => [t.id, t.parent]));
  const within = (id: string | undefined, ancestor: string) => {
    for (let current = id; current; current = parents.get(current)) if (current === ancestor) return true;
    return false;
  };
  const skipped = new Set(report.skipped);
  return report.targets.flatMap(target =>
    target.checks.map(check => {
      const issues = report.issues.filter(issue => issue.code === check && within(issue.target, target.id));
      return {
        check,
        target: target.id,
        status: issues.length ? 'fail' : skipped.has(check) ? 'skipped' : 'pass',
        severity: worstSeverity(issues.map(issue => issue.severity)),
        issues
      } satisfies QtiCheckResult;
    })
  );
};

export interface QtiCheckSummary {
  check: string;
  /** fail when it failed anywhere, skipped when it did not run, else pass. */
  status: QtiCheckStatus;
  /** The most severe issue, for a fail. */
  severity?: QtiCheckSeverity;
  /** Where it failed: one result per target the issues belong to (not repeated for the item around an interaction). */
  failed: QtiCheckResult[];
  /** Ids of the targets it passed on. */
  passed: string[];
}

const RANK: Record<QtiCheckStatus | QtiCheckSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  skipped: 3,
  pass: 4,
  fail: 0
};

/**
 * Per check: did it pass everywhere, and where did it fail. Failed checks come first (errors, then warnings, then
 * info), then checks that did not run, then passed checks, each in catalog order.
 */
export const summarizeChecks = (report: Pick<QtiCheckReport, 'targets' | 'issues' | 'skipped'>): QtiCheckSummary[] => {
  const byCheck = new Map<string, QtiCheckSummary>();
  for (const result of checkResults(report)) {
    const summary = byCheck.get(result.check) ?? { check: result.check, status: 'pass', failed: [], passed: [] };
    byCheck.set(result.check, summary);
    if (result.status === 'pass') summary.passed.push(result.target);
    else if (result.status === 'skipped' && summary.status === 'pass') summary.status = 'skipped';
    // a target that only fails because something inside it fails is reported there
    const own = result.issues.filter(issue => issue.target === result.target);
    if (result.status === 'fail' && own.length) {
      summary.status = 'fail';
      summary.failed.push({ ...result, issues: own, severity: worstSeverity(own.map(issue => issue.severity)) });
    }
  }
  const order = Object.keys(QTI_CHECKS);
  const position = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length);
  return [...byCheck.values()]
    .map(summary => ({ ...summary, severity: worstSeverity(summary.failed.map(result => result.severity!)) }))
    .sort(
      (a, b) =>
        RANK[a.status === 'fail' ? a.severity! : a.status] - RANK[b.status === 'fail' ? b.severity! : b.status] ||
        position(a.check) - position(b.check)
    );
};
