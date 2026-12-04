import type { AnyNode, Element } from 'domhandler';
import type { QtiCheckIssue } from '../types';
import { attr, issue, type ParsedDoc, tag } from './common';

// Type checking of response, outcome and template processing expressions, following the operator definitions of
// the QTI 3 information model (section 5, e.g. Data_LogicPair, Data_SetValue). Types that can't be determined
// (custom operators, qti-null, record fields, ...) are unknown and never reported.

export interface ValueType {
  /** undefined: unknown */
  baseType?: string;
  /** undefined: unknown */
  cardinality?: string;
}

export interface ExpressionContext {
  doc: ParsedDoc;
  /** Type of a variable; undefined when it is not declared (that is reported elsewhere). */
  lookup: (identifier: string, el: Element) => ValueType | undefined;
  /** Choice identifiers of the interaction bound to a response, if it has choices. */
  choicesOf?: (responseIdentifier: string) => Set<string> | undefined;
  issues: QtiCheckIssue[];
}

const UNKNOWN: ValueType = {};
const NUMERIC = new Set(['integer', 'float']);
const CONTAINERS = new Set(['multiple', 'ordered']);

const BOOLEAN_OPERATORS = new Set([
  'qti-and',
  'qti-or',
  'qti-not',
  'qti-any-n',
  'qti-match',
  'qti-string-match',
  'qti-pattern-match',
  'qti-substring',
  'qti-member',
  'qti-contains',
  'qti-gt',
  'qti-lt',
  'qti-gte',
  'qti-lte',
  'qti-equal',
  'qti-equal-rounded',
  'qti-inside',
  'qti-is-null',
  'qti-duration-lt',
  'qti-duration-gte'
]);
const FLOAT_OPERATORS = new Set([
  'qti-divide',
  'qti-power',
  'qti-random-float',
  'qti-math-constant',
  'qti-round-to',
  'qti-stats-operator',
  'qti-integer-to-float',
  'qti-map-response',
  'qti-map-response-point'
]);
const INTEGER_OPERATORS = new Set([
  'qti-round',
  'qti-truncate',
  'qti-integer-divide',
  'qti-integer-modulus',
  'qti-random-integer',
  'qti-container-size',
  'qti-lcm',
  'qti-gcd',
  'qti-number-correct',
  'qti-number-incorrect',
  'qti-number-presented',
  'qti-number-responded',
  'qti-number-selected'
]);
const NUMERIC_RESULT_OPERATORS = new Set(['qti-sum', 'qti-product', 'qti-min', 'qti-max', 'qti-subtract']);

/** Operand requirements: base-type ('numeric' = integer or float) and allowed cardinalities. */
const OPERANDS: Record<string, { base?: string; cardinality?: string[] }> = {
  'qti-and': { base: 'boolean', cardinality: ['single'] },
  'qti-or': { base: 'boolean', cardinality: ['single'] },
  'qti-not': { base: 'boolean', cardinality: ['single'] },
  'qti-any-n': { base: 'boolean', cardinality: ['single'] },
  'qti-gt': { base: 'numeric', cardinality: ['single'] },
  'qti-lt': { base: 'numeric', cardinality: ['single'] },
  'qti-gte': { base: 'numeric', cardinality: ['single'] },
  'qti-lte': { base: 'numeric', cardinality: ['single'] },
  'qti-equal': { base: 'numeric', cardinality: ['single'] },
  'qti-equal-rounded': { base: 'numeric', cardinality: ['single'] },
  'qti-subtract': { base: 'numeric', cardinality: ['single'] },
  'qti-divide': { base: 'numeric', cardinality: ['single'] },
  'qti-power': { base: 'numeric', cardinality: ['single'] },
  'qti-round': { base: 'numeric', cardinality: ['single'] },
  'qti-truncate': { base: 'numeric', cardinality: ['single'] },
  'qti-round-to': { base: 'numeric', cardinality: ['single'] },
  'qti-math-operator': { base: 'numeric', cardinality: ['single'] },
  'qti-integer-to-float': { base: 'integer', cardinality: ['single'] },
  'qti-integer-divide': { base: 'integer', cardinality: ['single'] },
  'qti-integer-modulus': { base: 'integer', cardinality: ['single'] },
  'qti-sum': { base: 'numeric', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-product': { base: 'numeric', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-min': { base: 'numeric', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-max': { base: 'numeric', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-lcm': { base: 'integer', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-gcd': { base: 'integer', cardinality: ['single', 'multiple', 'ordered'] },
  'qti-stats-operator': { base: 'numeric', cardinality: ['multiple', 'ordered'] },
  'qti-string-match': { base: 'string', cardinality: ['single'] },
  'qti-substring': { base: 'string', cardinality: ['single'] },
  'qti-pattern-match': { base: 'string', cardinality: ['single'] },
  'qti-duration-lt': { base: 'duration', cardinality: ['single'] },
  'qti-duration-gte': { base: 'duration', cardinality: ['single'] },
  'qti-inside': { base: 'point' },
  'qti-container-size': { cardinality: ['multiple', 'ordered'] },
  'qti-random': { cardinality: ['multiple', 'ordered'] },
  'qti-index': { cardinality: ['ordered'] }
};

/** Elements that assign a value to a variable, with the expression as their first child. */
export const SET_VALUE_ELEMENTS = new Set([
  'qti-set-outcome-value',
  'qti-set-template-value',
  'qti-set-correct-response',
  'qti-set-default-value'
]);

/** Literal syntax per base-type; base-types without an entry accept anything. */
const LITERALS: Record<string, RegExp> = {
  boolean: /^(true|false)$/,
  integer: /^[+-]?\d+$/,
  float: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
  identifier: /^\S+$/,
  pair: /^\S+\s+\S+$/,
  directedPair: /^\S+\s+\S+$/,
  point: /^[+-]?\d+\s+[+-]?\d+$/
};

export const isValidLiteral = (baseType: string | undefined, value: string) =>
  !baseType || !LITERALS[baseType] || LITERALS[baseType].test(value.trim());

const children = (el: Element): Element[] => (el.children ?? []).filter((c): c is Element => c.type === 'tag');

export const describe = (el: Element): string => {
  const name = tag(el);
  const identifier = attr(el, 'identifier');
  if (identifier) return `<${name} identifier="${identifier}">`;
  if (name === 'qti-base-value') return `<${name} base-type="${attr(el, 'base-type')}">`;
  return `<${name}>`;
};

const show = (type: ValueType) => `${type.cardinality ?? '?'} ${type.baseType ?? '?'}`;

const fitsBase = (required: string, baseType?: string) =>
  !baseType || (required === 'numeric' ? NUMERIC.has(baseType) : required === baseType);

/** The type of an expression. Unknown parts give an unknown base-type or cardinality. */
export const typeOf = (el: Element, ctx: ExpressionContext): ValueType => {
  const name = tag(el);
  if (BOOLEAN_OPERATORS.has(name)) return { baseType: 'boolean', cardinality: 'single' };
  if (FLOAT_OPERATORS.has(name)) return { baseType: 'float', cardinality: 'single' };
  if (INTEGER_OPERATORS.has(name)) return { baseType: 'integer', cardinality: 'single' };
  switch (name) {
    case 'qti-base-value':
      return { baseType: attr(el, 'base-type'), cardinality: 'single' };
    case 'qti-variable':
    case 'qti-correct':
    case 'qti-default': {
      const type = ctx.lookup(attr(el, 'identifier') ?? '', el);
      if (!type) return UNKNOWN;
      // weighted outcomes are promoted to float (Data_Variable)
      if (name === 'qti-variable' && attr(el, 'weight-identifier') && type.baseType === 'integer')
        return { ...type, baseType: 'float' };
      return type;
    }
    case 'qti-math-operator': {
      const operator = attr(el, 'name');
      return {
        baseType: ['signum', 'floor', 'ceil'].includes(operator ?? '') ? 'integer' : 'float',
        cardinality: 'single'
      };
    }
    case 'qti-multiple':
    case 'qti-ordered':
    case 'qti-repeat': {
      const types = children(el).map(c => typeOf(c, ctx));
      const bases = new Set(types.map(t => t.baseType));
      return {
        baseType: bases.size === 1 ? [...bases][0] : undefined,
        cardinality: name === 'qti-multiple' ? 'multiple' : 'ordered'
      };
    }
    case 'qti-random':
    case 'qti-index': {
      const [operand] = children(el);
      return { baseType: operand ? typeOf(operand, ctx).baseType : undefined, cardinality: 'single' };
    }
    case 'qti-delete': {
      const operand = children(el)[1];
      return operand ? typeOf(operand, ctx) : UNKNOWN;
    }
    case 'qti-outcome-minimum':
    case 'qti-outcome-maximum':
      return { baseType: 'float', cardinality: 'multiple' };
    case 'qti-test-variables':
      return { baseType: attr(el, 'base-type'), cardinality: 'multiple' };
  }
  if (NUMERIC_RESULT_OPERATORS.has(name)) {
    const bases = children(el).map(c => typeOf(c, ctx).baseType);
    if (bases.some(b => !b)) return { cardinality: 'single' };
    return { baseType: bases.every(b => b === 'integer') ? 'integer' : 'float', cardinality: 'single' };
  }
  return UNKNOWN;
};

/** Literal choice identifiers in an expression: base-values, also inside qti-multiple / qti-ordered. */
const literalChoices = (el: Element): { value: string; el: Element }[] => {
  const name = tag(el);
  if (name === 'qti-base-value' && ['identifier', 'pair', 'directedPair'].includes(attr(el, 'base-type') ?? ''))
    return [{ value: (el.children ?? []).map(c => ('data' in c ? c.data : '')).join(''), el }];
  if (name === 'qti-multiple' || name === 'qti-ordered') return children(el).flatMap(literalChoices);
  return [];
};

const text = (el: Element) => (el.children ?? []).map(c => ('data' in c ? String(c.data) : '')).join('');

/** Checks every expression and assignment below `root`. */
export const checkExpressions = (root: AnyNode, ctx: ExpressionContext) => {
  const { doc, issues } = ctx;
  const report = (
    el: Element,
    severity: QtiCheckIssue['severity'],
    code: string,
    message: string,
    identifier = attr(el, 'identifier')
  ) => issues.push(issue(doc, el, severity, code, message, identifier));

  const visit = (el: Element) => {
    const name = tag(el);
    const operands = children(el);

    // literal syntax
    if (name === 'qti-base-value' && !isValidLiteral(attr(el, 'base-type'), text(el))) {
      report(el, 'error', 'invalid-literal', `"${text(el).trim()}" is not a valid ${attr(el, 'base-type')} value.`);
    }

    // operand base-type and cardinality
    const rule = OPERANDS[name];
    if (rule) {
      for (const operand of operands) {
        const type = typeOf(operand, ctx);
        const baseOk = !rule.base || fitsBase(rule.base, type.baseType);
        const cardOk = !rule.cardinality || !type.cardinality || rule.cardinality.includes(type.cardinality);
        if (!baseOk || !cardOk) {
          const needs = [rule.cardinality?.join('/'), rule.base === 'numeric' ? 'integer/float' : rule.base]
            .filter(Boolean)
            .join(' ');
          report(
            operand,
            'error',
            'operand-type',
            `<${name}> needs ${needs} operands, but ${describe(operand)} is ${show(type)}.`
          );
        }
      }
    }

    // operators that compare two values of the same base-type
    if (['qti-match', 'qti-member', 'qti-contains', 'qti-delete'].includes(name) && operands.length === 2) {
      const [a, b] = operands.map(o => typeOf(o, ctx));
      if (a.baseType && b.baseType && a.baseType !== b.baseType) {
        report(
          el,
          'error',
          'operand-type',
          `<${name}> compares ${describe(operands[0])} (${a.baseType}) with ${describe(operands[1])} (${b.baseType}); both must have the same base-type.`
        );
      } else if (
        (name === 'qti-match' || name === 'qti-member') &&
        (a.baseType === 'float' || b.baseType === 'float')
      ) {
        report(
          el,
          'warning',
          'float-equality',
          `<${name}> on float values is unreliable; use <qti-equal> or <qti-equal-rounded> to compare numbers.`
        );
      }
      if (name === 'qti-match' && a.cardinality && b.cardinality && a.cardinality !== b.cardinality) {
        report(
          el,
          'error',
          'operand-type',
          `<qti-match> compares a ${a.cardinality} value with a ${b.cardinality} value; both must have the same cardinality.`
        );
      }
      if (
        (name === 'qti-member' || name === 'qti-delete') &&
        (a.cardinality === 'multiple' ||
          a.cardinality === 'ordered' ||
          (b.cardinality && !CONTAINERS.has(b.cardinality)))
      ) {
        report(
          el,
          'error',
          'operand-type',
          `<${name}> needs a single value and a multiple or ordered container, but ${describe(operands[0])} is ${a.cardinality ?? '?'} and ${describe(operands[1])} is ${b.cardinality ?? '?'}.`
        );
      }

      // literal choice identifiers compared with a response must be choices of its interaction
      if (ctx.choicesOf) {
        for (const [variable, other] of [
          [operands[0], operands[1]],
          [operands[1], operands[0]]
        ]) {
          if (!['qti-variable', 'qti-correct'].includes(tag(variable))) continue;
          const choices = ctx.choicesOf(attr(variable, 'identifier') ?? '');
          if (!choices) continue;
          for (const literal of literalChoices(other)) {
            const missing = literal.value
              .trim()
              .split(/\s+/)
              .filter(part => part && !choices.has(part));
            if (missing.length) {
              report(
                literal.el,
                'error',
                'unknown-choice-in-expression',
                `"${literal.value.trim()}" is compared with response "${attr(variable, 'identifier')}", but "${missing.join('", "')}" is not a choice of its interaction, so this never matches.`,
                attr(variable, 'identifier')
              );
            }
          }
        }
      }
    }

    // assignments
    if (SET_VALUE_ELEMENTS.has(name) && operands[0]) {
      const identifier = attr(el, 'identifier') ?? '';
      const target = ctx.lookup(identifier, el);
      const value = typeOf(operands[0], ctx);
      if (target?.baseType && value.baseType && target.baseType !== value.baseType) {
        if (NUMERIC.has(target.baseType) && NUMERIC.has(value.baseType)) {
          report(
            el,
            target.baseType === 'integer' ? 'error' : 'warning',
            'numeric-type-mismatch',
            `${describe(el)} assigns a ${value.baseType} to ${target.baseType} variable "${identifier}". The spec does not convert numbers implicitly; use ${
              target.baseType === 'integer' ? '<qti-round> or <qti-truncate>' : '<qti-integer-to-float>'
            } or a ${target.baseType} base-value.`
          );
        } else {
          report(
            el,
            'error',
            'assignment-type-mismatch',
            `${describe(el)} assigns a ${value.baseType} value to "${identifier}", which has base-type ${target.baseType}.`
          );
        }
      }
      if (target?.cardinality && value.cardinality && target.cardinality !== value.cardinality) {
        report(
          el,
          'error',
          'assignment-type-mismatch',
          `${describe(el)} assigns a ${value.cardinality} value to "${identifier}", which has cardinality ${target.cardinality}.`
        );
      }
    }

    for (const child of operands) visit(child);
  };

  for (const child of children(root as Element)) visit(child);
};
