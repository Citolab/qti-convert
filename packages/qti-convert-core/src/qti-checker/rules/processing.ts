import type { AnyNode, Element } from 'domhandler';
import type { QtiCheckIssue } from '../types';
import { attr, type Declaration, issue, type ParsedDoc, tag } from './common';

// Control flow and variable usage in response, outcome and template processing: rules that can never run or whose
// result is thrown away, variables nobody sets or reads, and feedback whose identifier the outcome never gets.

const children = (el: AnyNode | undefined): Element[] =>
  ((el as Element | undefined)?.children ?? []).filter((c): c is Element => c.type === 'tag');

/** Elements whose children are a list of rules; for *-if / *-else-if the first child is the condition. */
const RULE_LISTS = new Set([
  'qti-response-processing',
  'qti-response-processing-fragment',
  'qti-response-if',
  'qti-response-else-if',
  'qti-response-else',
  'qti-outcome-processing',
  'qti-outcome-processing-fragment',
  'qti-outcome-if',
  'qti-outcome-else-if',
  'qti-outcome-else',
  'qti-template-processing',
  'qti-template-if',
  'qti-template-else-if',
  'qti-template-else'
]);
const CONDITIONAL_BRANCHES = /^qti-(response|outcome|template)-(if|else-if)$/;
const EXITS = new Set(['qti-exit-response', 'qti-exit-test', 'qti-exit-template']);
const ASSIGNMENTS = new Set(['qti-set-outcome-value', 'qti-lookup-outcome-value', 'qti-set-template-value']);

/** Elements that read a variable through their identifier attribute. */
export const READING_ELEMENTS = new Set([
  'qti-variable',
  'qti-correct',
  'qti-default',
  'qti-map-response',
  'qti-map-response-point',
  'qti-printed-variable',
  'qti-outcome-minimum',
  'qti-outcome-maximum'
]);

const reads = (el: Element, identifier: string): boolean => {
  const found = (node: Element): boolean =>
    (READING_ELEMENTS.has(tag(node)) && attr(node, 'identifier') === identifier) || children(node).some(found);
  return found(el);
};

const rulesOf = (list: Element) => (CONDITIONAL_BRANCHES.test(tag(list)) ? children(list).slice(1) : children(list));

/** Unreachable rules, assignments that are overwritten before they're read, constant and empty conditions. */
export const checkControlFlow = (doc: ParsedDoc, root: AnyNode | undefined, issues: QtiCheckIssue[]) => {
  if (!root) return;
  const lists = [
    root as Element,
    ...doc
      .$(root)
      .find([...RULE_LISTS].join(','))
      .toArray()
  ];
  for (const list of lists) {
    const name = tag(list);
    const rules = rulesOf(list);

    const exitIndex = rules.findIndex(rule => EXITS.has(tag(rule)));
    if (exitIndex !== -1 && exitIndex < rules.length - 1) {
      issues.push(
        issue(
          doc,
          rules[exitIndex + 1],
          'warning',
          'unreachable-rule',
          `${rules.length - exitIndex - 1} rule(s) after <${tag(rules[exitIndex])}> in <${name}> can never run.`
        )
      );
    }

    rules.forEach((rule, i) => {
      if (!ASSIGNMENTS.has(tag(rule))) return;
      const identifier = attr(rule, 'identifier') ?? '';
      for (let j = i + 1; j < rules.length; j++) {
        const next = rules[j];
        if (ASSIGNMENTS.has(tag(next)) && attr(next, 'identifier') === identifier) {
          if (!reads(next, identifier)) {
            issues.push(
              issue(
                doc,
                rule,
                'warning',
                'overwritten-assignment',
                `This <${tag(rule)}> sets "${identifier}", but the value is replaced by the next assignment before anything reads it.`,
                identifier
              )
            );
          }
          return;
        }
        if (reads(next, identifier) || EXITS.has(tag(next))) return;
      }
    });

    if (CONDITIONAL_BRANCHES.test(name)) {
      const [condition] = children(list);
      if (condition && tag(condition) === 'qti-base-value' && attr(condition, 'base-type') === 'boolean') {
        const value = doc.$(condition).text().trim();
        issues.push(
          issue(
            doc,
            condition,
            'info',
            'constant-condition',
            value === 'true'
              ? `<${name}> is always true: the condition is redundant${name.endsWith('-if') ? ' and any following else branches never run' : ''}.`
              : `<${name}> is always false: its rules never run.`
          )
        );
      }
    }
    if (name !== tag(root) && rules.length === 0) {
      issues.push(issue(doc, list, 'info', 'empty-branch', `<${name}> has no rules and can be removed.`));
    }
  }
};

export interface UsageContext {
  doc: ParsedDoc;
  declarations: Map<string, Declaration>;
  /** Root elements whose variable references count as reads (processing, body, feedback, ...). */
  scope: AnyNode;
  issues: QtiCheckIssue[];
  /** Identifiers that are set by something outside the markup (a response processing template, external scoring). */
  setElsewhere?: Set<string>;
  /** Identifiers that are read by something outside the document (e.g. tests reading item outcomes). */
  readElsewhere?: Set<string>;
  /** What to call the document in messages: 'item' or 'test'. */
  kind: 'item' | 'test';
}

/** All identifiers a document references, except through the declarations themselves. */
const collectReferences = ({ doc, scope }: UsageContext) => {
  const set = new Set<string>();
  const read = new Set<string>();
  const any = new Set<string>();
  doc
    .$(scope)
    .find('*')
    .each((_, node) => {
      const el = node as Element;
      const name = tag(el);
      if (/-declaration$/.test(name) || doc.$(el).closest('[identifier][cardinality]').length) return;
      for (const [attribute, value] of Object.entries(el.attribs ?? {})) {
        if (attribute === 'identifier') {
          if (ASSIGNMENTS.has(name) || name === 'qti-set-correct-response' || name === 'qti-set-default-value')
            set.add(value);
          else if (READING_ELEMENTS.has(name)) read.add(value);
          continue;
        }
        // response-identifier, outcome-identifier, template-identifier, variable-identifier, and variable
        // references in attributes such as number-repeats or min / max of qti-random-integer
        any.add(value);
      }
    });
  return { set, read, any };
};

/** Variables that are declared but never used, or used but never set. */
export const checkUsage = (ctx: UsageContext) => {
  const { doc, declarations, issues, kind } = ctx;
  const { set, read, any } = collectReferences(ctx);
  for (const declaration of declarations.values()) {
    const { identifier, el } = declaration;
    const isSet = set.has(identifier) || !!ctx.setElsewhere?.has(identifier);
    const isRead = read.has(identifier) || any.has(identifier) || !!ctx.readElsewhere?.has(identifier);
    const hasDefault = doc.$(el).children('qti-default-value').length > 0;
    const external = !!attr(el, 'external-scored');

    if (declaration.kind === 'response') {
      if (!isRead && !isSet) {
        issues.push(
          issue(
            doc,
            el,
            'warning',
            'unused-variable',
            `Response "${identifier}" is not bound to an interaction and not used in response processing.`,
            identifier
          )
        );
      }
      continue;
    }
    if (declaration.kind === 'outcome' && !isSet && !hasDefault && !external) {
      // outcomes start as NULL, numeric ones as 0 (info model: OutcomeDeclaration)
      const numeric = declaration.baseType === 'integer' || declaration.baseType === 'float';
      issues.push(
        isRead
          ? issue(
              doc,
              el,
              'warning',
              'outcome-never-set',
              `Outcome "${identifier}" is used, but nothing sets it and it has no default value, so it is always ${numeric ? '0' : 'NULL'}.`,
              identifier
            )
          : issue(
              doc,
              el,
              'info',
              'unused-variable',
              `Outcome "${identifier}" is never set or read in the ${kind} and has no default value.`,
              identifier
            )
      );
      continue;
    }
    if (declaration.kind === 'template' && !isRead) {
      issues.push(
        issue(doc, el, 'info', 'unused-variable', `Template variable "${identifier}" is never used.`, identifier)
      );
    }
  }
};

/** The values an outcome can get, or null when one of its assignments can't be evaluated statically. */
const possibleValues = (doc: ParsedDoc, root: AnyNode, declaration: Declaration): Set<string> | null => {
  const values = new Set<string>(
    doc
      .$(declaration.el)
      .find('qti-default-value > qti-value')
      .map((_, v) => doc.$(v).text().trim())
      .get()
  );
  let known = true;
  doc
    .$(root)
    .find('qti-set-outcome-value, qti-lookup-outcome-value')
    .filter((_, el) => attr(el, 'identifier') === declaration.identifier)
    .each((_, el) => {
      const [expression] = children(el);
      const literals =
        tag(el) === 'qti-set-outcome-value' && expression
          ? tag(expression) === 'qti-base-value'
            ? [expression]
            : ['qti-multiple', 'qti-ordered'].includes(tag(expression)) &&
                children(expression).every(c => tag(c) === 'qti-base-value')
              ? children(expression)
              : null
          : null;
      if (!literals) known = false;
      else for (const literal of literals) values.add(doc.$(literal).text().trim());
    });
  return known ? values : null;
};

/** Feedback that shows when the outcome has an identifier the outcome never gets. */
export const checkFeedbackReachability = (
  doc: ParsedDoc,
  root: AnyNode,
  declarations: Map<string, Declaration>,
  issues: QtiCheckIssue[],
  setElsewhere: Set<string> = new Set()
) => {
  doc
    .$(root)
    .find('qti-modal-feedback, qti-feedback-block, qti-feedback-inline, qti-test-feedback')
    .each((_, el) => {
      if (attr(el, 'show-hide') !== 'show') return;
      const outcome = attr(el, 'outcome-identifier') ?? '';
      const identifier = attr(el, 'identifier') ?? '';
      const declaration = declarations.get(outcome);
      if (!declaration || declaration.kind !== 'outcome' || setElsewhere.has(outcome)) return;
      if (attr(declaration.el, 'external-scored')) return;
      const values = possibleValues(doc, root, declaration);
      if (!values || values.size === 0 || values.has(identifier)) return;
      issues.push(
        issue(
          doc,
          el,
          'warning',
          'feedback-never-shown',
          `<${tag(el)} identifier="${identifier}"> shows when "${outcome}" is ${identifier}, but "${outcome}" only ever gets ${[
            ...values
          ]
            .map(v => `"${v}"`)
            .join(', ')}.`,
          identifier
        )
      );
    });
};
