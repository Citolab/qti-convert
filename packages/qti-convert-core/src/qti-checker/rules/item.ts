import type { AnyNode, Element } from 'domhandler';
import type { QtiCheckIssue } from '../types';
import { attr, bool, BUILT_IN_ITEM_VARIABLES, type Declaration, int, issue, type ParsedDoc, tag } from './common';
import { checkExpressions, isValidLiteral, type ValueType } from './expressions';
import { checkControlFlow, checkFeedbackReachability, checkUsage } from './processing';
import { checkRedundancy } from './redundancy';

export interface InteractionRule {
  baseTypes: string[];
  cardinalities: string[];
  /** Attribute that limits the number of selections, and its default (QTI 3 info model). */
  maxAttribute?: string;
  maxDefault?: number;
  minAttribute?: string;
  /** False when the max attribute only applies to multiple/ordered responses (max-strings). Default true. */
  maxLimitsSingle?: boolean;
  /** False for interactions that are scored by a person (no response processing needed). Default true. */
  autoScored?: boolean;
  /** Elements whose identifiers are the valid values of the response. */
  choices?: string[];
}

export const INTERACTIONS: Record<string, InteractionRule> = {
  'qti-choice-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-choices',
    maxDefault: 1,
    minAttribute: 'min-choices',
    choices: ['qti-simple-choice']
  },
  'qti-order-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['ordered'],
    maxAttribute: 'max-choices',
    maxDefault: 0,
    minAttribute: 'min-choices',
    choices: ['qti-simple-choice']
  },
  'qti-associate-interaction': {
    baseTypes: ['pair'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-associations',
    maxDefault: 1,
    minAttribute: 'min-associations',
    choices: ['qti-simple-associable-choice']
  },
  'qti-match-interaction': {
    baseTypes: ['directedPair'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-associations',
    maxDefault: 1,
    minAttribute: 'min-associations',
    choices: ['qti-simple-associable-choice']
  },
  'qti-gap-match-interaction': {
    baseTypes: ['directedPair'],
    cardinalities: ['single', 'multiple'],
    choices: ['qti-gap-text', 'qti-gap-img', 'qti-gap']
  },
  'qti-inline-choice-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['single'],
    choices: ['qti-inline-choice']
  },
  'qti-text-entry-interaction': { baseTypes: ['string', 'integer', 'float'], cardinalities: ['single', 'record'] },
  'qti-extended-text-interaction': {
    baseTypes: ['string', 'integer', 'float'],
    cardinalities: ['single', 'multiple', 'ordered', 'record'],
    maxAttribute: 'max-strings',
    maxDefault: 0,
    minAttribute: 'min-strings',
    maxLimitsSingle: false,
    autoScored: false
  },
  'qti-hottext-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-choices',
    maxDefault: 1,
    minAttribute: 'min-choices',
    choices: ['qti-hottext']
  },
  'qti-hotspot-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-choices',
    maxDefault: 1,
    minAttribute: 'min-choices',
    choices: ['qti-hotspot-choice']
  },
  'qti-select-point-interaction': {
    baseTypes: ['point'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-choices',
    maxDefault: 1,
    minAttribute: 'min-choices'
  },
  'qti-graphic-order-interaction': {
    baseTypes: ['identifier'],
    cardinalities: ['ordered'],
    maxAttribute: 'max-choices',
    maxDefault: 0,
    minAttribute: 'min-choices',
    choices: ['qti-hotspot-choice']
  },
  'qti-graphic-associate-interaction': {
    baseTypes: ['pair'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-associations',
    maxDefault: 1,
    minAttribute: 'min-associations',
    choices: ['qti-associable-hotspot']
  },
  'qti-graphic-gap-match-interaction': {
    baseTypes: ['directedPair'],
    cardinalities: ['single', 'multiple'],
    choices: ['qti-gap-img', 'qti-gap-text', 'qti-associable-hotspot']
  },
  'qti-position-object-interaction': {
    baseTypes: ['point'],
    cardinalities: ['single', 'multiple'],
    maxAttribute: 'max-choices',
    maxDefault: 1,
    minAttribute: 'min-choices'
  },
  'qti-slider-interaction': { baseTypes: ['integer', 'float'], cardinalities: ['single'] },
  'qti-media-interaction': { baseTypes: ['integer'], cardinalities: ['single'], autoScored: false },
  'qti-upload-interaction': { baseTypes: ['file'], cardinalities: ['single'], autoScored: false },
  'qti-drawing-interaction': { baseTypes: ['file'], cardinalities: ['single'], autoScored: false },
  'qti-end-attempt-interaction': { baseTypes: ['boolean'], cardinalities: ['single'], autoScored: false }
};

/** Variable references in processing, feedback and templates, with the declaration kinds they may refer to. */
const VARIABLE_REFERENCES: { selector: string; attribute: string; kinds: Declaration['kind'][] }[] = [
  { selector: 'qti-variable', attribute: 'identifier', kinds: ['response', 'outcome', 'template', 'context'] },
  { selector: 'qti-correct', attribute: 'identifier', kinds: ['response'] },
  { selector: 'qti-default', attribute: 'identifier', kinds: ['response', 'outcome', 'template'] },
  { selector: 'qti-map-response', attribute: 'identifier', kinds: ['response'] },
  { selector: 'qti-map-response-point', attribute: 'identifier', kinds: ['response'] },
  { selector: 'qti-set-outcome-value', attribute: 'identifier', kinds: ['outcome'] },
  { selector: 'qti-lookup-outcome-value', attribute: 'identifier', kinds: ['outcome'] },
  { selector: 'qti-set-template-value', attribute: 'identifier', kinds: ['template'] },
  { selector: 'qti-set-correct-response', attribute: 'identifier', kinds: ['response'] },
  { selector: 'qti-set-default-value', attribute: 'identifier', kinds: ['response', 'outcome'] },
  { selector: 'qti-modal-feedback', attribute: 'outcome-identifier', kinds: ['outcome'] },
  { selector: 'qti-feedback-block', attribute: 'outcome-identifier', kinds: ['outcome'] },
  { selector: 'qti-feedback-inline', attribute: 'outcome-identifier', kinds: ['outcome'] },
  { selector: 'qti-template-block', attribute: 'template-identifier', kinds: ['template'] },
  { selector: 'qti-template-inline', attribute: 'template-identifier', kinds: ['template'] },
  { selector: 'qti-printed-variable', attribute: 'identifier', kinds: ['outcome', 'template'] }
];

/** Every interaction element, including portable custom and custom interactions. */
export const INTERACTION_SELECTOR = Object.keys(INTERACTIONS)
  .concat(['qti-portable-custom-interaction', 'qti-custom-interaction'])
  .join(',');

const TEMPLATE_NAME = /(?:^|\/)(match_correct|map_response|map_response_point)(?:\.xml)?$/i;

/** What a test needs to know about an item. */
export interface ItemSummary {
  path: string;
  identifier: string;
  adaptive: boolean;
  hasFeedback: boolean;
  /** Declared variables, for outcome processing in tests. */
  variables: Map<string, ValueType & { kind: Declaration['kind']; hasNormalMaximum: boolean }>;
}

const BUILT_IN_TYPES: Record<string, ValueType> = {
  completionStatus: { baseType: 'identifier', cardinality: 'single' },
  numAttempts: { baseType: 'integer', cardinality: 'single' },
  duration: { baseType: 'duration', cardinality: 'single' }
};

export const checkItem = (doc: ParsedDoc): { issues: QtiCheckIssue[]; summary?: ItemSummary } => {
  const { $ } = doc;
  const issues: QtiCheckIssue[] = [];
  const root = $('qti-assessment-item').get(0);
  if (!root) return { issues };
  const itemIdentifier = attr(root, 'identifier') ?? '';
  const adaptive = bool(root, 'adaptive');

  // declarations ------------------------------------------------------------------------------------------------
  const declarations = new Map<string, Declaration>();
  const kinds: [string, Declaration['kind']][] = [
    ['qti-response-declaration', 'response'],
    ['qti-outcome-declaration', 'outcome'],
    ['qti-template-declaration', 'template'],
    ['qti-context-declaration', 'context']
  ];
  for (const [selector, kind] of kinds) {
    $(selector).each((_, el) => {
      const identifier = attr(el, 'identifier');
      if (!identifier) return;
      if (declarations.has(identifier) || BUILT_IN_ITEM_VARIABLES.has(identifier)) {
        issues.push(
          issue(
            doc,
            el,
            'error',
            'duplicate-identifier',
            `Variable "${identifier}" is declared more than once (or redeclares a built-in variable). Variable identifiers must be unique within an item.`,
            identifier
          )
        );
        return;
      }
      declarations.set(identifier, {
        kind,
        identifier,
        cardinality: attr(el, 'cardinality'),
        baseType: attr(el, 'base-type'),
        el
      });
    });
  }
  const responseDecl = (identifier: string) => {
    const declaration = declarations.get(identifier);
    return declaration?.kind === 'response' ? declaration : undefined;
  };
  const correctValues = (declaration: Declaration) =>
    $(declaration.el)
      .find('qti-correct-response > qti-value')
      .map((_, v) => $(v).text().trim())
      .get();

  // interactions -----------------------------------------------------------------------------------------------
  const boundResponses = new Map<string, AnyNode>();
  const choicesByResponse = new Map<string, Set<string>>();
  const interactionSelector = INTERACTION_SELECTOR;
  $(interactionSelector).each((_, el) => {
    const name = tag(el);
    const responseIdentifier = attr(el, 'response-identifier');
    if (!responseIdentifier) return;
    const declaration = responseDecl(responseIdentifier);
    if (!declaration) {
      issues.push(
        issue(
          doc,
          el,
          'error',
          'undeclared-response',
          `${name} is bound to response "${responseIdentifier}", but the item has no qti-response-declaration with that identifier.`,
          responseIdentifier
        )
      );
      return;
    }
    if (boundResponses.has(responseIdentifier)) {
      issues.push(
        issue(
          doc,
          el,
          'warning',
          'shared-response-identifier',
          `Response "${responseIdentifier}" is bound to more than one interaction; each interaction should have its own response variable.`,
          responseIdentifier
        )
      );
    }
    boundResponses.set(responseIdentifier, el);

    const rule = INTERACTIONS[name];
    if (!rule) return;
    const { cardinality, baseType } = declaration;
    if (baseType && !rule.baseTypes.includes(baseType)) {
      issues.push(
        issue(
          doc,
          declaration.el,
          'error',
          'base-type-mismatch',
          `${name} needs a response with base-type ${rule.baseTypes.join(' or ')}, but "${responseIdentifier}" has base-type "${baseType}".`,
          responseIdentifier
        )
      );
    }
    if (cardinality && !rule.cardinalities.includes(cardinality)) {
      issues.push(
        issue(
          doc,
          declaration.el,
          'error',
          'cardinality-mismatch',
          `${name} needs a response with cardinality ${rule.cardinalities.join(' or ')}, but "${responseIdentifier}" has cardinality "${cardinality}".`,
          responseIdentifier
        )
      );
    }

    if (rule.maxAttribute) {
      const max = int(el, rule.maxAttribute, rule.maxDefault ?? 0);
      const min = rule.minAttribute ? int(el, rule.minAttribute, 0) : 0;
      if (max !== 0 && min > max) {
        issues.push(
          issue(
            doc,
            el,
            'error',
            'min-greater-than-max',
            `${name} has ${rule.minAttribute}="${min}" greater than ${rule.maxAttribute}="${max}": no response can be valid.`,
            responseIdentifier
          )
        );
      }
      if (
        cardinality === 'single' &&
        max !== 1 &&
        rule.maxLimitsSingle !== false &&
        rule.cardinalities.includes('multiple')
      ) {
        issues.push(
          issue(
            doc,
            el,
            'error',
            'max-choices-cardinality',
            `${name} allows ${max === 0 ? 'unlimited' : max} selections (${rule.maxAttribute}="${attr(el, rule.maxAttribute) ?? rule.maxDefault}"), but response "${responseIdentifier}" has cardinality single and can hold only one value.`,
            responseIdentifier
          )
        );
      }
      const correctCount = new Set(correctValues(declaration)).size;
      if (correctCount > 0 && (cardinality === 'multiple' || cardinality === 'ordered')) {
        if (max !== 0 && correctCount > max) {
          issues.push(
            issue(
              doc,
              declaration.el,
              'error',
              'correct-response-exceeds-max',
              `The correct response of "${responseIdentifier}" has ${correctCount} values, but ${name} allows at most ${max} (${rule.maxAttribute}), so it can never be answered correctly.`,
              responseIdentifier
            )
          );
        }
        if (correctCount < min) {
          issues.push(
            issue(
              doc,
              declaration.el,
              'error',
              'correct-response-below-min',
              `The correct response of "${responseIdentifier}" has ${correctCount} values, but ${name} requires at least ${min} (${rule.minAttribute}), so the correct answer is not a valid response.`,
              responseIdentifier
            )
          );
        }
      }
    }

    if (rule.choices) {
      const choiceIds = new Set<string>();
      $(el)
        .find(rule.choices.join(','))
        .each((__, choice) => {
          const id = attr(choice, 'identifier');
          if (!id) return;
          if (choiceIds.has(id)) {
            issues.push(
              issue(
                doc,
                choice,
                'error',
                'duplicate-choice-identifier',
                `Choice identifier "${id}" occurs more than once in ${name}.`,
                id
              )
            );
          }
          choiceIds.add(id);
        });
      if (choiceIds.size > 0) {
        choicesByResponse.set(responseIdentifier, choiceIds);
        const isPair = baseType === 'pair' || baseType === 'directedPair';
        const unknown = (value: string) =>
          (isPair ? value.split(/\s+/) : [value]).filter(part => part && !choiceIds.has(part));
        for (const value of correctValues(declaration)) {
          const missing = unknown(value);
          if (missing.length) {
            issues.push(
              issue(
                doc,
                declaration.el,
                'error',
                'correct-response-unknown-choice',
                `The correct response of "${responseIdentifier}" contains "${missing.join('", "')}", which is not a choice of its ${name}.`,
                responseIdentifier
              )
            );
          }
        }
        $(declaration.el)
          .find('qti-mapping > qti-map-entry')
          .each((__, entry) => {
            const missing = unknown(attr(entry, 'map-key') ?? '');
            if (missing.length) {
              issues.push(
                issue(
                  doc,
                  entry,
                  'warning',
                  'mapping-unknown-choice',
                  `The mapping of "${responseIdentifier}" has a key "${missing.join('", "')}" that is not a choice of its ${name}.`,
                  responseIdentifier
                )
              );
            }
          });
      }
    }
  });

  // correct response vs cardinality ------------------------------------------------------------------------------
  for (const declaration of declarations.values()) {
    if (declaration.kind !== 'response' || declaration.cardinality !== 'single') continue;
    if (correctValues(declaration).length > 1) {
      issues.push(
        issue(
          doc,
          declaration.el,
          'error',
          'correct-response-cardinality',
          `Response "${declaration.identifier}" has cardinality single but its correct response has more than one value.`,
          declaration.identifier
        )
      );
    }
  }

  // declared values and mappings -----------------------------------------------------------------------------------
  for (const declaration of declarations.values()) {
    $(declaration.el)
      .find('qti-default-value > qti-value, qti-correct-response > qti-value')
      .each((_, valueEl) => {
        const baseType = attr(valueEl, 'base-type') ?? declaration.baseType;
        const value = $(valueEl).text();
        if (!isValidLiteral(baseType, value)) {
          issues.push(
            issue(
              doc,
              valueEl,
              'error',
              'invalid-literal',
              `"${value.trim()}" in "${declaration.identifier}" is not a valid ${baseType} value.`,
              declaration.identifier
            )
          );
        }
      });
    const mapping = $(declaration.el).children('qti-mapping, qti-area-mapping').get(0);
    if (!mapping) continue;
    const lower = parseFloat(attr(mapping, 'lower-bound') ?? '');
    const upper = parseFloat(attr(mapping, 'upper-bound') ?? '');
    if (!isNaN(lower) && !isNaN(upper) && lower > upper) {
      issues.push(
        issue(
          doc,
          mapping,
          'error',
          'mapping-bounds',
          `The mapping of "${declaration.identifier}" has lower-bound ${lower} above upper-bound ${upper}.`,
          declaration.identifier
        )
      );
    }
    // case-sensitive on qti-map-entry defaults to false (info model: MapEntry)
    const keys = new Set<string>();
    $(mapping)
      .children('qti-map-entry')
      .each((_, entry) => {
        const raw = attr(entry, 'map-key') ?? '';
        const key = attr(entry, 'case-sensitive')?.trim() === 'true' ? raw : raw.toLowerCase();
        if (keys.has(key)) {
          issues.push(
            issue(
              doc,
              entry,
              'error',
              'duplicate-map-key',
              `The mapping of "${declaration.identifier}" has key "${raw}" more than once.`,
              declaration.identifier
            )
          );
        }
        keys.add(key);
      });
  }

  // response processing -------------------------------------------------------------------------------------------
  const responseProcessing = $('qti-response-processing').get(0);
  const template = responseProcessing
    ? (attr(responseProcessing, 'template') ?? attr(responseProcessing, 'template-location'))
    : undefined;
  const templateName = template ? TEMPLATE_NAME.exec(template.trim())?.[1]?.toLowerCase() : undefined;
  const hasRules = responseProcessing ? $(responseProcessing).children().length > 0 : false;

  if (templateName && !hasRules) {
    const response = responseDecl('RESPONSE');
    const score = declarations.get('SCORE');
    if (!response) {
      issues.push(
        issue(
          doc,
          responseProcessing,
          'error',
          'template-missing-response',
          `Response processing template ${templateName} scores the response "RESPONSE", but the item does not declare it.`
        )
      );
    }
    if (!score || score.kind !== 'outcome') {
      issues.push(
        issue(
          doc,
          responseProcessing,
          'error',
          'template-missing-score',
          `Response processing template ${templateName} sets the outcome "SCORE", but the item does not declare it.`
        )
      );
    }
    if (response) {
      if (templateName === 'match_correct' && !$(response.el).find('qti-correct-response').length) {
        issues.push(
          issue(
            doc,
            response.el,
            'error',
            'missing-correct-response',
            'Template match_correct compares RESPONSE with its correct response, but RESPONSE has no qti-correct-response.',
            'RESPONSE'
          )
        );
      }
      if (templateName === 'map_response' && !$(response.el).find('qti-mapping').length) {
        issues.push(
          issue(
            doc,
            response.el,
            'error',
            'missing-mapping',
            'Template map_response maps RESPONSE, but RESPONSE has no qti-mapping.',
            'RESPONSE'
          )
        );
      }
      if (templateName === 'map_response_point' && !$(response.el).find('qti-area-mapping').length) {
        issues.push(
          issue(
            doc,
            response.el,
            'error',
            'missing-area-mapping',
            'Template map_response_point maps RESPONSE, but RESPONSE has no qti-area-mapping.',
            'RESPONSE'
          )
        );
      }
    }
  }

  const checkProcessingNeeds = (selector: string, needs: string, code: string, what: string) => {
    $(selector).each((_, el) => {
      const identifier = attr(el, 'identifier');
      const response = identifier ? responseDecl(identifier) : undefined;
      if (response && !$(response.el).find(needs).length) {
        issues.push(
          issue(
            doc,
            el,
            'error',
            code,
            `<${selector} identifier="${identifier}"> needs ${what}, but response "${identifier}" has no <${needs}>.`,
            identifier
          )
        );
      }
    });
  };
  checkProcessingNeeds('qti-correct', 'qti-correct-response', 'missing-correct-response', 'a correct response');
  checkProcessingNeeds('qti-map-response', 'qti-mapping', 'missing-mapping', 'a mapping');
  checkProcessingNeeds('qti-map-response-point', 'qti-area-mapping', 'missing-area-mapping', 'an area mapping');

  // variable references -------------------------------------------------------------------------------------------
  for (const reference of VARIABLE_REFERENCES) {
    $(reference.selector).each((_, el) => {
      const identifier = attr(el, reference.attribute)?.trim();
      if (!identifier || BUILT_IN_ITEM_VARIABLES.has(identifier)) return;
      const declaration = declarations.get(identifier);
      if (declaration && reference.kinds.includes(declaration.kind)) return;
      issues.push(
        issue(
          doc,
          el,
          'error',
          'undeclared-variable',
          declaration
            ? `<${reference.selector} ${reference.attribute}="${identifier}"> refers to a ${declaration.kind} variable, but needs a ${reference.kinds.join(' or ')} variable.`
            : `<${reference.selector} ${reference.attribute}="${identifier}"> refers to a variable that is not declared in the item.`,
          identifier
        )
      );
    });
  }

  // scoring ---------------------------------------------------------------------------------------------------------
  // Only for interactions a machine can score: extended text, upload, drawing and media are usually scored by a person.
  const scoredInteractions = $(interactionSelector).filter(
    (_, el) => INTERACTIONS[tag(el)]?.autoScored !== false && !!attr(el, 'response-identifier')
  );
  const externallyScored = $('qti-outcome-declaration[external-scored]').length > 0;
  if (scoredInteractions.length > 0 && !responseProcessing && !externallyScored) {
    issues.push(
      issue(
        doc,
        root,
        'info',
        'no-response-processing',
        'The item has interactions but no qti-response-processing and no externally scored outcome, so responses are not scored.',
        itemIdentifier
      )
    );
  }

  // processing: types, control flow, usage ------------------------------------------------------------------------
  const lookup = (identifier: string): ValueType | undefined => {
    if (BUILT_IN_TYPES[identifier]) return BUILT_IN_TYPES[identifier];
    const declaration = declarations.get(identifier);
    return declaration ? { baseType: declaration.baseType, cardinality: declaration.cardinality } : undefined;
  };
  for (const processing of $('qti-response-processing, qti-template-processing').toArray()) {
    checkExpressions(processing, { doc, lookup, choicesOf: id => choicesByResponse.get(id), issues });
    checkControlFlow(doc, processing, issues);
  }
  $('qti-template-constraint, qti-template-default').each((_, el) =>
    checkExpressions(el, { doc, lookup, choicesOf: id => choicesByResponse.get(id), issues })
  );

  // a response processing template sets and reads variables the markup doesn't show
  const templateOnly = !!template && !hasRules;
  const ofKind = (kind: Declaration['kind']) =>
    new Set([...declarations.values()].filter(d => d.kind === kind).map(d => d.identifier));
  const setByTemplate = templateOnly ? (templateName ? new Set(['SCORE']) : ofKind('outcome')) : undefined;
  const readByTemplate = templateOnly ? (templateName ? new Set(['RESPONSE']) : ofKind('response')) : undefined;
  checkUsage({
    doc,
    declarations,
    scope: root,
    issues,
    kind: 'item',
    setElsewhere: setByTemplate,
    readElsewhere: readByTemplate
  });
  checkFeedbackReachability(doc, root, declarations, issues, setByTemplate);

  if (responseProcessing && hasRules) {
    const referenced = (identifier: string) =>
      $(responseProcessing)
        .find('*')
        .toArray()
        .some(el => Object.values((el as Element).attribs ?? {}).includes(identifier));
    for (const [identifier, interaction] of boundResponses) {
      if (INTERACTIONS[tag(interaction)]?.autoScored === false || referenced(identifier)) continue;
      issues.push(
        issue(
          doc,
          interaction,
          'warning',
          'response-not-scored',
          `Response "${identifier}" of ${tag(interaction)} is never used in response processing, so it does not count towards the score.`,
          identifier
        )
      );
    }
  }

  checkRedundancy(doc, issues);

  // adaptive ----------------------------------------------------------------------------------------------------------
  // Info model 2.2.1 / ItemSessionControl: an adaptive item ends when response processing sets completionStatus to
  // "completed"; max-attempts is ignored for it. Without that the item never completes.
  if (adaptive) {
    const setsCompletion = $('qti-response-processing qti-set-outcome-value[identifier="completionStatus"]').length > 0;
    if (!setsCompletion) {
      issues.push(
        issue(
          doc,
          root,
          'warning',
          'adaptive-without-completion-status',
          'The item is adaptive but its response processing never sets completionStatus, so the item session never completes (the standard templates do not set it either).',
          itemIdentifier
        )
      );
    }
  }

  const hasFeedback = $('qti-modal-feedback, qti-feedback-block, qti-feedback-inline').length > 0;
  return {
    issues,
    summary: {
      path: doc.path,
      identifier: itemIdentifier,
      adaptive,
      hasFeedback,
      variables: new Map(
        [...declarations.values()].map(d => [
          d.identifier,
          {
            kind: d.kind,
            baseType: d.baseType,
            cardinality: d.cardinality,
            hasNormalMaximum: attr(d.el, 'normal-maximum') != null
          }
        ])
      )
    }
  };
};
