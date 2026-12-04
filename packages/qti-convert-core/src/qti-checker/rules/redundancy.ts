import type { AnyNode, Element } from 'domhandler';
import type { QtiCheckIssue } from '../types';
import { attr, issue, type ParsedDoc, tag } from './common';

// Markup that does nothing: attributes that repeat the default (or the inherited value), empty elements, duplicate
// stylesheets and values, map entries equal to the default, and a response processing template next to inline
// rules. Everything here is info (or a warning when it hints at a mistake); none of it changes behaviour.

/** Spec defaults (QTI 3 info model) for attributes commonly written out. */
const DEFAULTS: Record<string, Record<string, string>> = {
  'qti-choice-interaction': { shuffle: 'false', 'min-choices': '0', 'max-choices': '1', orientation: 'vertical' },
  'qti-order-interaction': { shuffle: 'false', orientation: 'vertical' },
  'qti-associate-interaction': { shuffle: 'false', 'min-associations': '0' },
  'qti-match-interaction': { shuffle: 'false', 'min-associations': '0' },
  'qti-gap-match-interaction': { shuffle: 'false' },
  'qti-inline-choice-interaction': { shuffle: 'false' },
  'qti-hottext-interaction': { 'min-choices': '0' },
  'qti-hotspot-interaction': { 'min-choices': '0' },
  'qti-extended-text-interaction': { 'min-strings': '0' },
  'qti-simple-choice': { fixed: 'false' },
  'qti-mapping': { 'default-value': '0' },
  'qti-map-entry': { 'case-sensitive': 'false' }
};

/** item-session-control defaults; a value equal to the inherited one (or this default) is redundant. */
const SESSION_CONTROL_DEFAULTS: Record<string, string> = {
  'allow-review': 'true',
  'show-feedback': 'false',
  'show-solution': 'false',
  'allow-comment': 'false',
  'allow-skipping': 'true',
  'validate-responses': 'false'
};

/** Elements that are pointless when empty. */
const EMPTY_INFO = [
  'qti-prompt',
  'qti-rubric-block',
  'qti-modal-feedback',
  'qti-feedback-block',
  'qti-feedback-inline',
  'qti-test-feedback',
  'qti-content-body',
  'qti-item-session-control',
  'qti-time-limits'
];

const isEmpty = (doc: ParsedDoc, el: AnyNode) => {
  const $el = doc.$(el);
  if ($el.text().trim()) return false;
  // media and other void content count as content
  return $el.find('*').filter((_, c) => !/^qti-content-body$/.test(tag(c))).length === 0;
};

const numericEqual = (a: string, b: string) => a.trim() === b.trim() || (!isNaN(+a) && !isNaN(+b) && +a === +b);

export const checkRedundancy = (doc: ParsedDoc, issues: QtiCheckIssue[]) => {
  const { $ } = doc;

  // attributes repeating their default: one issue per document, the list says where
  // (QTI 2.x required several of these attributes, so upgraded documents are left out)
  const defaults = new Map<string, { count: number; first: AnyNode }>();
  $(doc.hasSourcePositions ? Object.keys(DEFAULTS).join(',') : '__none__').each((_, el) => {
    for (const [attribute, value] of Object.entries(DEFAULTS[tag(el)] ?? {})) {
      const actual = attr(el, attribute);
      if (actual != null && numericEqual(actual, value)) {
        const key = `${attribute}="${actual}"`;
        const entry = defaults.get(key) ?? { count: 0, first: el };
        entry.count++;
        defaults.set(key, entry);
      }
    }
  });
  if (defaults.size) {
    const list = [...defaults.entries()].map(([key, { count }]) => (count > 1 ? `${key} (${count}×)` : key));
    issues.push(
      issue(
        doc,
        [...defaults.values()][0].first,
        'info',
        'redundant-default-attribute',
        `${list.join(', ')}: these attributes repeat the spec default and can be left out.`
      )
    );
  }

  // item-session-control repeating what it inherits
  $('qti-item-session-control').each((_, control) => {
    const owner = control.parent as Element | null;
    const redundant: string[] = [];
    for (const [attribute, value] of Object.entries((control as Element).attribs ?? {})) {
      if (!(attribute in SESSION_CONTROL_DEFAULTS) && attribute !== 'max-attempts') continue;
      let inherited: string | undefined;
      for (
        let ancestor = owner?.parent as Element | null;
        ancestor && tag(ancestor) !== 'qti-assessment-test';
        ancestor = ancestor.parent as Element | null
      ) {
        const parentControl = $(ancestor).children('qti-item-session-control').get(0);
        inherited = parentControl ? attr(parentControl, attribute) : undefined;
        if (inherited != null) break;
      }
      inherited ??= SESSION_CONTROL_DEFAULTS[attribute];
      if (inherited != null && inherited.trim() === value.trim()) redundant.push(`${attribute}="${value}"`);
    }
    if (redundant.length) {
      issues.push(
        issue(
          doc,
          control,
          'info',
          'redundant-session-control',
          `${redundant.join(', ')} on "${attr(owner, 'identifier')}" already applies (inherited or default).`,
          attr(owner, 'identifier')
        )
      );
    }
  });

  // empty elements
  $(EMPTY_INFO.join(',')).each((_, el) => {
    if (tag(el) === 'qti-content-body' && EMPTY_INFO.includes(tag(el.parent as Element))) return; // reported on the parent
    if (tag(el) === 'qti-item-session-control' || tag(el) === 'qti-time-limits') {
      if (Object.keys((el as Element).attribs ?? {}).length) return;
    } else if (!isEmpty(doc, el)) return;
    issues.push(
      issue(doc, el, 'info', 'empty-element', `<${tag(el)}> is empty and can be removed.`, attr(el, 'identifier'))
    );
  });
  $('qti-assessment-section, qti-test-part').each((_, el) => {
    if ($(el).find('qti-assessment-item-ref, qti-assessment-section-ref').length === 0) {
      issues.push(
        issue(
          doc,
          el,
          'warning',
          'empty-element',
          `<${tag(el)} identifier="${attr(el, 'identifier')}"> contains no items.`,
          attr(el, 'identifier')
        )
      );
    }
  });

  // duplicate stylesheets
  const stylesheets = new Set<string>();
  $('qti-stylesheet').each((_, el) => {
    const href = attr(el, 'href')?.trim();
    if (!href) return;
    if (stylesheets.has(href)) {
      issues.push(issue(doc, el, 'info', 'duplicate-stylesheet', `Stylesheet "${href}" is included more than once.`));
    }
    stylesheets.add(href);
  });

  // response processing: template next to inline rules, or nothing at all
  $('qti-response-processing').each((_, el) => {
    const hasRules = $(el).children().length > 0;
    const template = attr(el, 'template') ?? attr(el, 'template-location');
    if (template && hasRules) {
      issues.push(
        issue(
          doc,
          el,
          'info',
          'redundant-template',
          `The template "${template}" is not used: when qti-response-processing also has rules, the inline rules are preferred.`
        )
      );
    } else if (!template && !hasRules) {
      issues.push(issue(doc, el, 'info', 'empty-element', '<qti-response-processing> is empty and can be removed.'));
    }
  });
  $('qti-outcome-processing, qti-template-processing').each((_, el) => {
    if ($(el).children().length === 0) {
      issues.push(issue(doc, el, 'info', 'empty-element', `<${tag(el)}> is empty and can be removed.`));
    }
  });

  // values
  $('qti-response-declaration[cardinality="multiple"], qti-outcome-declaration[cardinality="multiple"]').each(
    (_, decl) => {
      for (const container of ['qti-correct-response', 'qti-default-value']) {
        const values = $(decl)
          .find(`${container} > qti-value`)
          .map((__, v) => $(v).text().trim())
          .get();
        const duplicates = [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];
        if (duplicates.length) {
          issues.push(
            issue(
              doc,
              $(decl).find(container).get(0),
              'warning',
              'duplicate-value',
              `<${container}> of "${attr(decl, 'identifier')}" has "${duplicates.join('", "')}" more than once. A multiple container can hold a value twice, so the candidate would have to give it twice too (qti-map-response counts it once).`,
              attr(decl, 'identifier')
            )
          );
        }
      }
    }
  );
  $('qti-mapping, qti-area-mapping').each((_, mapping) => {
    const fallback = attr(mapping, 'default-value') ?? '0';
    $(mapping)
      .children('qti-map-entry, qti-area-map-entry')
      .each((__, entry) => {
        const value = attr(entry, 'mapped-value');
        if (value != null && numericEqual(value, fallback)) {
          issues.push(
            issue(
              doc,
              entry,
              'info',
              'redundant-map-entry',
              `The entry for "${attr(entry, 'map-key') ?? attr(entry, 'coords')}" maps to ${value}, the same as the mapping's default-value.`
            )
          );
        }
      });
  });
};
