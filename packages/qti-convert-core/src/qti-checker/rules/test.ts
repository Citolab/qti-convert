import type { Element } from 'domhandler';
import type { QtiCheckIssue } from '../types';
import { attr, bool, type Declaration, int, issue, parentId, type ParsedDoc, tag } from './common';
import { checkExpressions, type ValueType } from './expressions';
import type { ItemSummary } from './item';
import { checkControlFlow, checkFeedbackReachability, checkUsage } from './processing';
import { checkRedundancy } from './redundancy';

const EXIT_TARGETS = new Set(['EXIT_TEST', 'EXIT_TESTPART', 'EXIT_SECTION']);

export interface TestContext {
  /** Resolves an item-ref href (relative to the test) to the summary of the item, if it is in the package. */
  resolveItem: (href: string) => ItemSummary | undefined;
}

export const checkTest = (doc: ParsedDoc, context: TestContext): QtiCheckIssue[] => {
  const { $ } = doc;
  const issues: QtiCheckIssue[] = [];
  const root = $('qti-assessment-test').get(0);
  if (!root) return issues;

  // identifiers -------------------------------------------------------------------------------------------------
  const seen = new Set<string>();
  $('qti-test-part, qti-assessment-section, qti-assessment-item-ref').each((_, el) => {
    const identifier = attr(el, 'identifier');
    if (!identifier) return;
    if (seen.has(identifier)) {
      issues.push(
        issue(
          doc,
          el,
          'error',
          'duplicate-identifier',
          `Identifier "${identifier}" is used by more than one test part, section or item ref; they must be unique within the test.`,
          identifier
        )
      );
    }
    seen.add(identifier);
  });

  // outcome declarations and processing ---------------------------------------------------------------------------
  const testOutcomes = new Set(
    $(root)
      .children('qti-outcome-declaration')
      .map((_, el) => attr(el, 'identifier'))
      .get()
  );
  $('qti-outcome-processing qti-set-outcome-value, qti-outcome-processing qti-lookup-outcome-value').each((_, el) => {
    const identifier = attr(el, 'identifier');
    if (identifier && !testOutcomes.has(identifier)) {
      issues.push(
        issue(
          doc,
          el,
          'error',
          'undeclared-variable',
          `<${tag(el)} identifier="${identifier}"> sets an outcome the test does not declare.`,
          identifier
        )
      );
    }
  });
  $('qti-test-feedback, qti-feedback-block, qti-feedback-inline')
    .filter((_, el) => !!attr(el, 'outcome-identifier'))
    .each((_, el) => {
      const identifier = attr(el, 'outcome-identifier')!;
      if (!testOutcomes.has(identifier)) {
        issues.push(
          issue(
            doc,
            el,
            'error',
            'undeclared-variable',
            `<${tag(el)} outcome-identifier="${identifier}"> refers to an outcome the test does not declare.`,
            identifier
          )
        );
      }
    });

  // outcome processing: item variables, types, control flow, usage ----------------------------------------------
  const testDeclarations = new Map<string, Declaration>(
    $(root)
      .children('qti-outcome-declaration')
      .toArray()
      .map(el => [
        attr(el, 'identifier') ?? '',
        {
          kind: 'outcome' as const,
          identifier: attr(el, 'identifier') ?? '',
          baseType: attr(el, 'base-type'),
          cardinality: attr(el, 'cardinality'),
          el
        }
      ])
  );
  const itemsByRef = new Map<string, ItemSummary | undefined>();
  $('qti-assessment-item-ref').each((_, ref) => {
    const href = attr(ref, 'href');
    itemsByRef.set(attr(ref, 'identifier') ?? '', href ? context.resolveItem(href) : undefined);
  });
  const resolvedItems = [...itemsByRef.values()].filter((item): item is ItemSummary => !!item);
  const allItemsResolved = resolvedItems.length === itemsByRef.size;
  /** REF.VAR or REF.n.VAR (Data_Variable) */
  const splitItemVariable = (identifier: string) => {
    const parts = identifier.split('.');
    return parts.length < 2 ? undefined : { ref: parts[0], variable: parts[parts.length - 1] };
  };
  const BUILT_IN: Record<string, ValueType> = {
    completionStatus: { baseType: 'identifier', cardinality: 'single' },
    numAttempts: { baseType: 'integer', cardinality: 'single' },
    duration: { baseType: 'duration', cardinality: 'single' }
  };
  const lookup = (identifier: string): ValueType | undefined => {
    const itemVariable = splitItemVariable(identifier);
    if (!itemVariable) {
      const declaration = testDeclarations.get(identifier);
      return declaration
        ? { baseType: declaration.baseType, cardinality: declaration.cardinality }
        : BUILT_IN[identifier];
    }
    return BUILT_IN[itemVariable.variable] ?? itemsByRef.get(itemVariable.ref)?.variables.get(itemVariable.variable);
  };

  const outcomeProcessing = $(root).children('qti-outcome-processing').get(0);
  if (outcomeProcessing) {
    $(outcomeProcessing)
      .find('qti-variable, qti-correct, qti-default')
      .each((_, el) => {
        const identifier = attr(el, 'identifier') ?? '';
        const itemVariable = splitItemVariable(identifier);
        if (!itemVariable) {
          if (!testDeclarations.has(identifier) && !BUILT_IN[identifier]) {
            issues.push(
              issue(
                doc,
                el,
                'error',
                'undeclared-variable',
                `<${tag(el)} identifier="${identifier}"> refers to an outcome the test does not declare.`,
                identifier
              )
            );
          }
          return;
        }
        if (!itemsByRef.has(itemVariable.ref)) {
          issues.push(
            issue(
              doc,
              el,
              'error',
              'unknown-item-ref',
              `<${tag(el)} identifier="${identifier}"> refers to item ref "${itemVariable.ref}", which is not in the test.`,
              identifier
            )
          );
          return;
        }
        const item = itemsByRef.get(itemVariable.ref);
        if (item && !item.variables.has(itemVariable.variable) && !BUILT_IN[itemVariable.variable]) {
          issues.push(
            issue(
              doc,
              el,
              'error',
              'undeclared-variable',
              `<${tag(el)} identifier="${identifier}">: item "${item.identifier}" (${item.path}) does not declare "${itemVariable.variable}".`,
              identifier
            )
          );
        }
      });

    // operators that look a variable up in every item (Data_TestVariables, Data_OutcomeMinMax)
    if (allItemsResolved && resolvedItems.length) {
      $(outcomeProcessing)
        .find('qti-test-variables, qti-outcome-maximum, qti-outcome-minimum')
        .each((_, el) => {
          const variable =
            attr(el, tag(el) === 'qti-test-variables' ? 'variable-identifier' : 'outcome-identifier') ?? '';
          const declaring = resolvedItems.filter(item => item.variables.has(variable));
          if (declaring.length === 0) {
            issues.push(
              issue(
                doc,
                el,
                'warning',
                'test-variable-not-in-items',
                `<${tag(el)}> looks up "${variable}", but no item in the test declares it, so the result is empty.`,
                variable
              )
            );
            return;
          }
          if (tag(el) === 'qti-outcome-maximum') {
            const missing = declaring.filter(item => !item.variables.get(variable)?.hasNormalMaximum);
            if (missing.length) {
              issues.push(
                issue(
                  doc,
                  el,
                  'warning',
                  'missing-normal-maximum',
                  `<qti-outcome-maximum outcome-identifier="${variable}"> is NULL because ${missing.length} item(s) declare "${variable}" without normal-maximum: ${missing
                    .slice(0, 5)
                    .map(item => item.identifier)
                    .join(', ')}${missing.length > 5 ? ', ...' : ''}.`,
                  variable
                )
              );
            }
          }
        });
    }

    checkExpressions(outcomeProcessing, { doc, lookup: identifier => lookup(identifier), issues });
    checkControlFlow(doc, outcomeProcessing, issues);
  }
  checkUsage({ doc, declarations: testDeclarations, scope: root, issues, kind: 'test' });
  checkFeedbackReachability(doc, root, testDeclarations, issues);
  checkRedundancy(doc, issues);

  const weights = new Set(
    $('qti-assessment-item-ref > qti-weight')
      .map((_, el) => attr(el, 'identifier'))
      .get()
  );
  $('qti-test-variables[weight-identifier]').each((_, el) => {
    const weight = attr(el, 'weight-identifier')!;
    if (!weights.has(weight)) {
      issues.push(
        issue(
          doc,
          el,
          'warning',
          'unknown-weight',
          `qti-test-variables uses weight "${weight}", but no item ref defines a qti-weight with that identifier, so every item gets weight 1.`,
          weight
        )
      );
    }
  });

  // selection --------------------------------------------------------------------------------------------------------
  $('qti-assessment-section > qti-selection').each((_, el) => {
    const select = int(el, 'select', 0);
    const children = $(el)
      .parent()
      .children('qti-assessment-item-ref, qti-assessment-section, qti-assessment-section-ref').length;
    if (!bool(el, 'with-replacement') && select > children) {
      issues.push(
        issue(
          doc,
          el,
          'error',
          'selection-exceeds-children',
          `qti-selection selects ${select} children without replacement, but the section has only ${children}.`,
          parentId(el)
        )
      );
    }
  });

  // per test part ---------------------------------------------------------------------------------------------------
  $('qti-test-part').each((_, part) => {
    const partId = attr(part, 'identifier');
    const navigation = attr(part, 'navigation-mode') ?? 'linear';
    const submission = attr(part, 'submission-mode') ?? 'individual';
    const simultaneous = submission === 'simultaneous';
    const nonlinear = navigation === 'nonlinear';

    // Info model 2.8.2: in simultaneous mode there is one attempt per item, no feedback during the test, and
    // allow-skipping / validate-responses only apply to individual submission (ItemSessionControl).
    if (simultaneous) {
      $(part)
        .find('qti-item-session-control')
        .each((__, control) => {
          const maxAttempts = attr(control, 'max-attempts');
          if (maxAttempts != null && maxAttempts.trim() !== '1') {
            issues.push(
              issue(
                doc,
                control,
                'warning',
                'simultaneous-max-attempts',
                `max-attempts="${maxAttempts}" in test part "${partId}" has no effect: with submission-mode simultaneous the candidate gets exactly one attempt per item.`,
                partId
              )
            );
          }
          if (attr(control, 'allow-skipping')?.trim() === 'false') {
            issues.push(
              issue(
                doc,
                control,
                'warning',
                'simultaneous-allow-skipping',
                `allow-skipping="false" in test part "${partId}" has no effect: it only applies to submission-mode individual.`,
                partId
              )
            );
          }
          if (attr(control, 'validate-responses')?.trim() === 'true') {
            issues.push(
              issue(
                doc,
                control,
                'warning',
                'simultaneous-validate-responses',
                `validate-responses="true" in test part "${partId}" has no effect: it only applies to submission-mode individual.`,
                partId
              )
            );
          }
        });
    }

    // Info model 2.8.3: pre-conditions and branch rules on sections and item refs are ignored in nonlinear mode.
    if (nonlinear) {
      $(part)
        .find('qti-assessment-section > qti-pre-condition, qti-assessment-item-ref > qti-pre-condition')
        .each((__, el) => {
          issues.push(
            issue(
              doc,
              el,
              'warning',
              'nonlinear-pre-condition',
              `qti-pre-condition on "${parentId(el)}" is ignored: test part "${partId}" uses navigation-mode nonlinear.`,
              parentId(el)
            )
          );
        });
      $(part)
        .find('qti-assessment-section > qti-branch-rule, qti-assessment-item-ref > qti-branch-rule')
        .each((__, el) => {
          issues.push(
            issue(
              doc,
              el,
              'warning',
              'nonlinear-branch-rule',
              `qti-branch-rule on "${parentId(el)}" is ignored: test part "${partId}" uses navigation-mode nonlinear.`,
              parentId(el)
            )
          );
        });
    } else {
      // Info model 2.8.3.2: a branch target is an item or section of the same part that has not been presented yet.
      const order = $(part)
        .find('qti-assessment-section, qti-assessment-item-ref')
        .map((__, el) => attr(el, 'identifier'))
        .get();
      $(part)
        .find('qti-assessment-section > qti-branch-rule, qti-assessment-item-ref > qti-branch-rule')
        .each((__, el) => {
          const target = attr(el, 'target');
          const owner = parentId(el);
          if (!target || EXIT_TARGETS.has(target)) return;
          const targetIndex = order.indexOf(target);
          if (targetIndex === -1) {
            issues.push(
              issue(
                doc,
                el,
                'error',
                'branch-rule-unknown-target',
                `qti-branch-rule on "${owner}" jumps to "${target}", which is not an item or section in test part "${partId}".`,
                owner
              )
            );
          } else if (targetIndex <= order.indexOf(owner ?? '')) {
            issues.push(
              issue(
                doc,
                el,
                'error',
                'branch-rule-backward',
                `qti-branch-rule on "${owner}" jumps back to "${target}"; branch targets must come later in the test part (cycles are not allowed).`,
                owner
              )
            );
          }
        });
    }

    // items -------------------------------------------------------------------------------------------------------
    $(part)
      .find('qti-assessment-item-ref')
      .each((__, ref) => {
        const refId = attr(ref, 'identifier');
        const href = attr(ref, 'href');
        const item = href ? context.resolveItem(href) : undefined;
        if (!item) return;

        if (simultaneous && item.adaptive) {
          issues.push(
            issue(
              doc,
              ref,
              'error',
              'simultaneous-adaptive-item',
              `Item "${refId}" is adaptive, but test part "${partId}" uses submission-mode simultaneous: responses are only processed at the end of the part, so the item gets one attempt and no feedback, and cannot adapt. Use submission-mode individual for this part or a non-adaptive item.`,
              refId
            )
          );
        } else if (simultaneous && item.hasFeedback) {
          issues.push(
            issue(
              doc,
              ref,
              'info',
              'simultaneous-item-feedback',
              `Item "${refId}" has feedback, but test part "${partId}" uses submission-mode simultaneous: feedback cannot be seen during the test.`,
              refId
            )
          );
        }

        if (item.adaptive) {
          const ownControl = $(ref).children('qti-item-session-control').get(0);
          const maxAttempts = ownControl ? attr(ownControl, 'max-attempts') : undefined;
          if (ownControl && maxAttempts != null && !simultaneous) {
            issues.push(
              issue(
                doc,
                ownControl,
                'info',
                'adaptive-max-attempts',
                `max-attempts="${maxAttempts}" on item ref "${refId}" is ignored: the item is adaptive, so completionStatus decides when it ends.`,
                refId
              )
            );
          }
        }
      });
  });

  return issues;
};
