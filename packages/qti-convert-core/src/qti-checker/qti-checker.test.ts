import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, test } from 'vitest';
import {
  checkQtiPackage,
  checkQtiPackageFiles,
  checkQtiXml,
  checkResults,
  filterReport,
  type QtiCheckOptions,
  type QtiCheckReport,
  QTI_CHECK_NOTICES,
  QTI_CHECKS,
  summarizeChecks
} from './index';

const NS = 'xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0"';
const NO_XSD: QtiCheckOptions = { xsd: false };

const choiceItem = (
  identifier: string,
  { adaptive = false, completion = false, feedback = false } = {}
) => `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item ${NS} identifier="${identifier}" title="${identifier}"${adaptive ? ' adaptive="true"' : ''} time-dependent="false">
  <qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
    <qti-correct-response><qti-value>A</qti-value></qti-correct-response>
  </qti-response-declaration>
  <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
${feedback ? '  <qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>\n' : ''}  <qti-item-body>
    <qti-choice-interaction response-identifier="RESPONSE">
      <qti-simple-choice identifier="A">A</qti-simple-choice>
      <qti-simple-choice identifier="B">B</qti-simple-choice>
    </qti-choice-interaction>
  </qti-item-body>
  <qti-response-processing>
    <qti-response-condition>
      <qti-response-if>
        <qti-match><qti-variable identifier="RESPONSE"/><qti-correct identifier="RESPONSE"/></qti-match>
        <qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">1</qti-base-value></qti-set-outcome-value>${
          feedback
            ? `
        <qti-set-outcome-value identifier="FEEDBACK"><qti-base-value base-type="identifier">FB</qti-base-value></qti-set-outcome-value>`
            : ''
        }
      </qti-response-if>
    </qti-response-condition>${
      completion
        ? `
    <qti-set-outcome-value identifier="completionStatus"><qti-base-value base-type="identifier">completed</qti-base-value></qti-set-outcome-value>`
        : ''
    }
  </qti-response-processing>${
    feedback
      ? `
  <qti-modal-feedback outcome-identifier="FEEDBACK" identifier="FB" show-hide="show"><qti-content-body>Well done</qti-content-body></qti-modal-feedback>`
      : ''
  }
</qti-assessment-item>`;

const test3 = (
  partAttributes: string,
  sectionContent: string,
  partContent = ''
) => `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-test ${NS} identifier="TEST" title="Test">
  <qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
  <qti-test-part identifier="P1" ${partAttributes}>${partContent}
    <qti-assessment-section identifier="S1" title="S1" visible="true">
      ${sectionContent}
    </qti-assessment-section>
  </qti-test-part>
  <qti-outcome-processing>
    <qti-set-outcome-value identifier="SCORE"><qti-sum><qti-test-variables variable-identifier="SCORE"/></qti-sum></qti-set-outcome-value>
  </qti-outcome-processing>
</qti-assessment-test>`;

const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?><manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p1" identifier="M"/>`;

const packageOf = (files: Record<string, string>) =>
  checkQtiPackageFiles({ 'imsmanifest.xml': MANIFEST, ...files }, NO_XSD);
const codes = (report: { issues: { code: string }[] }) => report.issues.map(i => i.code);

describe('test settings that contradict each other', () => {
  test('an adaptive item in a simultaneous test part is an error', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM', { adaptive: true, completion: true }),
      'test.xml': test3(
        'navigation-mode="nonlinear" submission-mode="simultaneous"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"/>'
      )
    });
    expect(report.valid).toBe(false);
    const issue = report.issues.find(i => i.code === 'simultaneous-adaptive-item');
    expect(issue).toMatchObject({ severity: 'error', file: 'test.xml', identifier: 'REF1', line: 6 });
  });

  test('the same adaptive item in an individual test part is fine', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM', { adaptive: true, completion: true }),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"/>'
      )
    });
    expect(report.issues).toEqual([]);
  });

  test('session control settings that only apply to individual submission are flagged in simultaneous mode', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM'),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="simultaneous"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"/>',
        '<qti-item-session-control max-attempts="3" allow-skipping="false" validate-responses="true"/>'
      )
    });
    expect(codes(report)).toEqual([
      'simultaneous-max-attempts',
      'simultaneous-allow-skipping',
      'simultaneous-validate-responses'
    ]);
    expect(report.valid).toBe(true);
  });

  test('feedback in a simultaneous part is reported as info', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM', { feedback: true }),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="simultaneous"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"/>'
      )
    });
    expect(report.issues).toMatchObject([{ code: 'simultaneous-item-feedback', severity: 'info' }]);
  });

  test('pre-conditions and branch rules on item refs are ignored in nonlinear mode', async () => {
    const report = await packageOf({
      'a.xml': choiceItem('A'),
      'b.xml': choiceItem('B'),
      'test.xml': test3(
        'navigation-mode="nonlinear" submission-mode="individual"',
        `<qti-assessment-item-ref identifier="REF1" href="a.xml">
          <qti-branch-rule target="REF2"><qti-base-value base-type="boolean">true</qti-base-value></qti-branch-rule>
        </qti-assessment-item-ref>
        <qti-assessment-item-ref identifier="REF2" href="b.xml">
          <qti-pre-condition><qti-base-value base-type="boolean">true</qti-base-value></qti-pre-condition>
        </qti-assessment-item-ref>`,
        // test-part level branch rules apply in any mode
        '<qti-branch-rule target="EXIT_TEST"><qti-base-value base-type="boolean">false</qti-base-value></qti-branch-rule>'
      )
    });
    expect(codes(report)).toEqual(['nonlinear-branch-rule', 'nonlinear-pre-condition']);
  });

  test('branch rules in linear mode must jump forward to an existing target', async () => {
    const report = await packageOf({
      'a.xml': choiceItem('A'),
      'b.xml': choiceItem('B'),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        `<qti-assessment-item-ref identifier="REF1" href="a.xml">
          <qti-branch-rule target="NOPE"><qti-base-value base-type="boolean">true</qti-base-value></qti-branch-rule>
        </qti-assessment-item-ref>
        <qti-assessment-item-ref identifier="REF2" href="b.xml">
          <qti-branch-rule target="REF1"><qti-base-value base-type="boolean">true</qti-base-value></qti-branch-rule>
        </qti-assessment-item-ref>`
      )
    });
    expect(codes(report)).toEqual(['branch-rule-unknown-target', 'branch-rule-backward']);
  });

  test('max-attempts on an adaptive item ref is reported as ignored', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM', { adaptive: true, completion: true }),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"><qti-item-session-control max-attempts="2"/></qti-assessment-item-ref>'
      )
    });
    expect(report.issues).toMatchObject([{ code: 'adaptive-max-attempts', severity: 'info' }]);
  });

  test('a selection that picks more children than the section has, without replacement', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM'),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        '<qti-selection select="3"/><qti-assessment-item-ref identifier="REF1" href="item.xml"/>'
      )
    });
    expect(codes(report)).toEqual(['selection-exceeds-children']);
  });

  test('a QTI 2.1 package is upgraded in memory and checked with the same rules', async () => {
    const item = `<?xml version="1.0" encoding="UTF-8"?>
<assessmentItem xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="ITEM" title="Item" adaptive="true" timeDependent="false">
  <responseDeclaration identifier="RESPONSE" cardinality="single" baseType="identifier"><mapping defaultValue="0"><mapEntry mapKey="A" mappedValue="1"/></mapping></responseDeclaration>
  <outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float"/>
  <itemBody><choiceInteraction responseIdentifier="RESPONSE" maxChoices="1"><simpleChoice identifier="A">A</simpleChoice></choiceInteraction></itemBody>
  <responseProcessing><setOutcomeValue identifier="SCORE"><mapResponse identifier="RESPONSE"/></setOutcomeValue><setOutcomeValue identifier="completionStatus"><baseValue baseType="identifier">completed</baseValue></setOutcomeValue></responseProcessing>
</assessmentItem>`;
    const assessment = `<?xml version="1.0" encoding="UTF-8"?>
<assessmentTest xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="TEST" title="Test">
  <testPart identifier="P1" navigationMode="linear" submissionMode="simultaneous">
    <assessmentSection identifier="S1" title="S1" visible="true">
      <assessmentItemRef identifier="REF1" href="item.xml"/>
    </assessmentSection>
  </testPart>
</assessmentTest>`;
    const report = await packageOf({ 'item.xml': item, 'test.xml': assessment });
    expect(report.issues).toMatchObject([{ code: 'simultaneous-adaptive-item', severity: 'error', line: undefined }]);
  });
});

describe('item rules', () => {
  const check = async (xml: string) => codes(await checkQtiXml(xml, NO_XSD));

  test('a valid item has no issues', async () => {
    expect(await check(choiceItem('ITEM'))).toEqual([]);
  });

  test('adaptive item that never sets completionStatus', async () => {
    expect(await check(choiceItem('ITEM', { adaptive: true }))).toEqual(['adaptive-without-completion-status']);
  });

  test('interaction bound to an undeclared response', async () => {
    expect(
      await check(choiceItem('ITEM').replace('response-identifier="RESPONSE"', 'response-identifier="R9"'))
    ).toEqual(['undeclared-response']);
  });

  test('base-type and cardinality must fit the interaction', async () => {
    const xml = choiceItem('ITEM')
      .replace('base-type="identifier">', 'base-type="string">')
      .replace('<qti-choice-interaction', '<qti-order-interaction')
      .replace('</qti-choice-interaction>', '</qti-order-interaction>');
    expect(await check(xml)).toEqual(['base-type-mismatch', 'cardinality-mismatch']);
  });

  test('more selections than a single cardinality response can hold, and min above max', async () => {
    const xml = choiceItem('ITEM').replace(
      'response-identifier="RESPONSE">',
      'response-identifier="RESPONSE" max-choices="2" min-choices="3">'
    );
    expect(await check(xml)).toEqual(['min-greater-than-max', 'max-choices-cardinality']);
  });

  test('correct response with a value that is not a choice', async () => {
    expect(await check(choiceItem('ITEM').replace('<qti-value>A</qti-value>', '<qti-value>C</qti-value>'))).toEqual([
      'correct-response-unknown-choice'
    ]);
  });

  test('scoring that needs a correct response or mapping that is not there', async () => {
    const xml = choiceItem('ITEM').replace('<qti-correct-response><qti-value>A</qti-value></qti-correct-response>', '');
    expect(await check(xml)).toEqual(['missing-correct-response']);

    const template = xml.replace(
      /<qti-response-processing>[\s\S]*<\/qti-response-processing>/,
      '<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response.xml"/>'
    );
    expect(await check(template)).toEqual(['missing-mapping']);
  });

  test('feedback and processing that refer to undeclared variables', async () => {
    const xml = choiceItem('ITEM', { feedback: true })
      .replace('outcome-identifier="FEEDBACK"', 'outcome-identifier="FB_OUT"')
      .replace('<qti-set-outcome-value identifier="SCORE">', '<qti-set-outcome-value identifier="TOTAL">');
    // SCORE is now never set: also reported
    expect(await check(xml)).toEqual(['unused-variable', 'undeclared-variable', 'undeclared-variable']);
  });
});

describe('package rules', () => {
  test('missing manifest, duplicate item identifiers and broken references', async () => {
    const report = await checkQtiPackageFiles(
      {
        'items/a.xml': choiceItem('SAME').replace(
          '</qti-item-body>',
          '<img src="img/missing.png" alt=""/></qti-item-body>'
        ),
        'items/b.xml': choiceItem('SAME').replace('</qti-item-body>', '<img src="Pic.PNG" alt=""/></qti-item-body>'),
        'items/pic.png': new Uint8Array([1])
      },
      NO_XSD
    );
    expect(codes(report).sort()).toEqual([
      'broken-reference',
      'duplicate-item-identifier',
      'missing-file',
      'missing-manifest'
    ]);
  });

  test('checks a zipped package with a top-level folder', async () => {
    const zip = new JSZip();
    zip.file('pkg/imsmanifest.xml', MANIFEST);
    zip.file('pkg/item.xml', choiceItem('ITEM', { adaptive: true, completion: true }));
    zip.file(
      'pkg/test.xml',
      test3(
        'navigation-mode="linear" submission-mode="simultaneous"',
        '<qti-assessment-item-ref identifier="R" href="item.xml"/>'
      )
    );
    const report = await checkQtiPackage(await zip.generateAsync({ type: 'uint8array' }), NO_XSD);
    expect(report.issues).toMatchObject([{ code: 'simultaneous-adaptive-item', file: 'pkg/test.xml' }]);
  });

  test('ignore leaves codes out of the report', async () => {
    const report = await checkQtiPackageFiles(
      { 'item.xml': choiceItem('ITEM') },
      { ...NO_XSD, ignore: ['missing-manifest'] }
    );
    expect(report.issues).toEqual([]);
  });
});

describe('XSD validation', () => {
  const schema = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" elementFormDefault="qualified">
  <xs:annotation><xs:documentation>stripped before compiling</xs:documentation></xs:annotation>
  <xs:element name="qti-assessment-item"><xs:complexType><xs:attribute name="identifier" type="xs:string" use="required"/></xs:complexType></xs:element>
</xs:schema>`;
  const schemas = { 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0': schema };

  test('reports schema errors with file and line', async () => {
    const report = await checkQtiPackageFiles(
      {
        'imsmanifest.xml': MANIFEST,
        'items/ok.xml': `<qti-assessment-item ${NS} identifier="A"/>`,
        'items/bad.xml': `<?xml version="1.0"?>\n<qti-assessment-item ${NS} title="no identifier"/>`
      },
      { xsd: { schemas }, rules: false }
    );
    expect(report.issues).toHaveLength(2);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'xsd',
          source: 'xsd',
          file: 'items/bad.xml',
          line: 2,
          message: expect.stringContaining("'identifier' is required")
        }),
        expect.objectContaining({ file: 'items/bad.xml', message: expect.stringContaining("'title' is not allowed") })
      ])
    );
  });

  test('extension schemas in the package, referenced with xsi:schemaLocation, are used for other namespaces', async () => {
    const withWildcard = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" elementFormDefault="qualified">
  <xs:element name="qti-assessment-item"><xs:complexType><xs:sequence><xs:any namespace="##other" processContents="strict" minOccurs="0"/></xs:sequence><xs:attribute name="identifier" type="xs:string" use="required"/><xs:anyAttribute namespace="##other" processContents="lax"/></xs:complexType></xs:element>
</xs:schema>`;
    const extension = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:ext" elementFormDefault="qualified">
  <xs:import namespace="http://www.w3.org/XML/1998/namespace" schemaLocation="http://www.w3.org/2001/xml.xsd"/>
  <xs:element name="marker"><xs:complexType/></xs:element>
</xs:schema>`;
    const xml = (child: string) => `<?xml version="1.0"?>
<qti-assessment-item ${NS} xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ext="urn:ext" xsi:schemaLocation="http://www.imsglobal.org/xsd/imsqtiasi_v3p0 https://example.org/qti.xsd urn:ext ../ext.xsd" identifier="A">${child}</qti-assessment-item>`;
    const run = (files: Record<string, string>) =>
      checkQtiPackageFiles(
        { 'imsmanifest.xml': MANIFEST, ...files },
        { xsd: { schemas: { 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0': withWildcard } }, rules: false }
      );
    expect((await run({ 'items/a.xml': xml('<ext:marker/>'), 'ext.xsd': extension })).issues).toEqual([]);
    expect((await run({ 'items/a.xml': xml('<ext:unknown/>'), 'ext.xsd': extension })).issues).toMatchObject([
      { code: 'xsd', message: expect.stringContaining('unknown') }
    ]);
    // without the extension schema the strict wildcard has nothing to validate against
    expect((await run({ 'items/a.xml': xml('<ext:marker/>') })).issues).toMatchObject([{ code: 'xsd' }]);
  });

  test('an unavailable schema is reported as info, not as an error', async () => {
    const report = await checkQtiXml(choiceItem('ITEM'), {
      xsd: { fetch: async () => ({ ok: false, status: 404, text: async () => '' }) }
    });
    expect(report.valid).toBe(true);
    expect(report.issues).toMatchObject([{ code: 'xsd-unavailable', severity: 'info' }]);
  });

  test('a valid item passes the official QTI 3 XSD (skipped offline)', async () => {
    const report = await checkQtiXml(choiceItem('ITEM', { feedback: true }));
    if (report.issues.some(i => i.code === 'xsd-unavailable')) return;
    expect(report.issues).toEqual([]);
    const invalid = await checkQtiXml(
      choiceItem('ITEM').replace('<qti-response-declaration', '<qti-bogus/><qti-response-declaration')
    );
    expect(invalid.issues).toMatchObject([{ code: 'xsd', line: 3, message: expect.stringContaining("'qti-bogus'") }]);
  }, 30000);
});

/** An item from parts: declarations, body and response processing rules. */
const item = (declarations: string, body: string, rules: string, extra = '') => `<?xml version="1.0" encoding="UTF-8"?>
<qti-assessment-item ${NS} identifier="ITEM" title="Item" time-dependent="false">
  ${declarations}
  <qti-item-body>${body}</qti-item-body>
  <qti-response-processing>${rules}</qti-response-processing>${extra}
</qti-assessment-item>`;
const RESPONSE = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
    <qti-correct-response><qti-value>A</qti-value></qti-correct-response>
  </qti-response-declaration>`;
const SCORE = (baseType = 'float') =>
  `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="${baseType}"/>`;
const CHOICE = `<qti-choice-interaction response-identifier="RESPONSE"><qti-simple-choice identifier="A">A</qti-simple-choice><qti-simple-choice identifier="B">B</qti-simple-choice></qti-choice-interaction>`;
const setScore = (expression: string) =>
  `<qti-set-outcome-value identifier="SCORE">${expression}</qti-set-outcome-value>`;
const whenCorrect = (rules: string) =>
  `<qti-response-condition><qti-response-if><qti-match><qti-variable identifier="RESPONSE"/><qti-correct identifier="RESPONSE"/></qti-match>${rules}</qti-response-if></qti-response-condition>`;
const FLOAT_1 = '<qti-base-value base-type="float">1</qti-base-value>';
const itemCodes = async (xml: string) => codes(await checkQtiXml(xml, NO_XSD));

describe('response processing that does not make sense', () => {
  test('the building blocks are clean', async () => {
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, whenCorrect(setScore(FLOAT_1))))).toEqual([]);
  });

  test('operands with the wrong base-type or cardinality', async () => {
    const rules = `<qti-response-condition><qti-response-if>
      <qti-gt><qti-variable identifier="RESPONSE"/><qti-base-value base-type="integer">1</qti-base-value></qti-gt>
      ${setScore(FLOAT_1)}</qti-response-if></qti-response-condition>`;
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, rules))).toEqual(['operand-type']);
  });

  test('match compares values of different base-types', async () => {
    const rules = `<qti-response-condition><qti-response-if>
      <qti-match><qti-variable identifier="RESPONSE"/><qti-base-value base-type="string">A</qti-base-value></qti-match>
      ${setScore(FLOAT_1)}</qti-response-if></qti-response-condition>`;
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, rules))).toEqual(['operand-type']);
  });

  test('a literal compared with a response that is not one of its choices never matches', async () => {
    const rules = `<qti-response-condition><qti-response-if>
      <qti-match><qti-variable identifier="RESPONSE"/><qti-base-value base-type="identifier">C</qti-base-value></qti-match>
      ${setScore(FLOAT_1)}</qti-response-if></qti-response-condition>`;
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, rules))).toEqual(['unknown-choice-in-expression']);
  });

  test('numbers are not converted implicitly: float into integer is an error, integer into float a warning', async () => {
    const intoInteger = await checkQtiXml(
      item(RESPONSE + SCORE('integer'), CHOICE, whenCorrect(setScore(FLOAT_1))),
      NO_XSD
    );
    expect(intoInteger.issues).toMatchObject([{ code: 'numeric-type-mismatch', severity: 'error' }]);
    const intoFloat = await checkQtiXml(
      item(RESPONSE + SCORE(), CHOICE, whenCorrect(setScore('<qti-base-value base-type="integer">1</qti-base-value>'))),
      NO_XSD
    );
    expect(intoFloat.issues).toMatchObject([{ code: 'numeric-type-mismatch', severity: 'warning' }]);
  });

  test('assigning a value of another base-type or cardinality', async () => {
    expect(
      await itemCodes(item(RESPONSE + SCORE(), CHOICE, whenCorrect(setScore('<qti-variable identifier="RESPONSE"/>'))))
    ).toEqual(['assignment-type-mismatch']);
  });

  test('literals that are not valid for their base-type', async () => {
    const declarations =
      RESPONSE +
      SCORE('integer') +
      '<qti-outcome-declaration identifier="FLAG" cardinality="single" base-type="boolean"><qti-default-value><qti-value>yes</qti-value></qti-default-value></qti-outcome-declaration>';
    const rules = whenCorrect(setScore('<qti-base-value base-type="integer">1.5</qti-base-value>'));
    expect(await itemCodes(item(declarations, CHOICE, rules))).toEqual(['invalid-literal', 'invalid-literal']);
  });

  test('a value that is overwritten before anything reads it', async () => {
    const rules =
      setScore('<qti-base-value base-type="float">0</qti-base-value>') +
      whenCorrect(setScore(FLOAT_1)) +
      setScore(FLOAT_1);
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, rules))).toEqual(['overwritten-assignment']);
    // reading SCORE in between keeps the first assignment alive
    const accumulates =
      setScore(FLOAT_1) + setScore(`<qti-sum><qti-variable identifier="SCORE"/>${FLOAT_1}</qti-sum>`) + whenCorrect('');
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, accumulates))).toEqual(['empty-branch']);
  });

  test('rules after exit-response, constant conditions and empty branches', async () => {
    const rules = `${whenCorrect(setScore(FLOAT_1))}<qti-exit-response/>${setScore(FLOAT_1)}
      <qti-response-condition><qti-response-if><qti-base-value base-type="boolean">true</qti-base-value></qti-response-if></qti-response-condition>`;
    expect(await itemCodes(item(RESPONSE + SCORE(), CHOICE, rules))).toEqual([
      'unreachable-rule',
      'constant-condition',
      'empty-branch'
    ]);
  });

  test('a response that response processing ignores, and one that no interaction uses', async () => {
    const declarations = `${RESPONSE}${SCORE()}
      <qti-response-declaration identifier="R2" cardinality="single" base-type="identifier"/>
      <qti-response-declaration identifier="R3" cardinality="single" base-type="identifier"/>`;
    const body = CHOICE + CHOICE.replace('"RESPONSE"', '"R2"');
    expect(await itemCodes(item(declarations, body, whenCorrect(setScore(FLOAT_1))))).toEqual([
      'unused-variable',
      'response-not-scored'
    ]);
  });

  test('feedback on an outcome that is never set, or never gets the feedback identifier', async () => {
    const declarations = `${RESPONSE}${SCORE()}<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>`;
    const feedback = (id: string) =>
      `<qti-modal-feedback outcome-identifier="FEEDBACK" identifier="${id}" show-hide="show"><qti-content-body>x</qti-content-body></qti-modal-feedback>`;
    expect(await itemCodes(item(declarations, CHOICE, whenCorrect(setScore(FLOAT_1)), feedback('GOOD')))).toEqual([
      'outcome-never-set'
    ]);
    const setsGood = whenCorrect(
      setScore(FLOAT_1) +
        '<qti-set-outcome-value identifier="FEEDBACK"><qti-base-value base-type="identifier">GOOD</qti-base-value></qti-set-outcome-value>'
    );
    expect(await itemCodes(item(declarations, CHOICE, setsGood, feedback('GOOD')))).toEqual([]);
    expect(await itemCodes(item(declarations, CHOICE, setsGood, feedback('CORRECT')))).toEqual([
      'feedback-never-shown'
    ]);
  });

  test('a correct response with more values than the interaction allows', async () => {
    const declarations = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier">
      <qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value><qti-value>C</qti-value></qti-correct-response>
    </qti-response-declaration>${SCORE()}`;
    const body = `<qti-choice-interaction response-identifier="RESPONSE" max-choices="2"><qti-simple-choice identifier="A">A</qti-simple-choice><qti-simple-choice identifier="B">B</qti-simple-choice><qti-simple-choice identifier="C">C</qti-simple-choice></qti-choice-interaction>`;
    expect(await itemCodes(item(declarations, body, whenCorrect(setScore(FLOAT_1))))).toEqual([
      'correct-response-exceeds-max'
    ]);
  });

  test('mapping bounds that exclude each other and duplicate keys', async () => {
    const declarations = `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
      <qti-mapping lower-bound="2" upper-bound="1"><qti-map-entry map-key="A" mapped-value="1"/><qti-map-entry map-key="A" mapped-value="2"/></qti-mapping>
    </qti-response-declaration>${SCORE()}`;
    expect(await itemCodes(item(declarations, CHOICE, setScore('<qti-map-response identifier="RESPONSE"/>')))).toEqual([
      'mapping-bounds',
      'duplicate-map-key'
    ]);
  });
});

describe('QTI 3 defaults the review pointed out', () => {
  test('map keys that differ only in case are duplicates: case-sensitive defaults to false', async () => {
    const mapping = (
      entries: string
    ) => `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="string">
      <qti-mapping>${entries}</qti-mapping></qti-response-declaration>${SCORE()}`;
    const body = '<qti-text-entry-interaction response-identifier="RESPONSE"/>';
    const rules = setScore('<qti-map-response identifier="RESPONSE"/>');
    const codesFor = (entries: string) => itemCodes(item(mapping(entries), body, rules));
    expect(
      await codesFor(
        '<qti-map-entry map-key="paris" mapped-value="1"/><qti-map-entry map-key="Paris" mapped-value="1"/>'
      )
    ).toEqual(['duplicate-map-key']);
    expect(
      await codesFor(
        '<qti-map-entry map-key="paris" mapped-value="1" case-sensitive="true"/><qti-map-entry map-key="Paris" mapped-value="1" case-sensitive="true"/>'
      )
    ).toEqual([]);
  });

  test('a text entry may be bound to a record response', async () => {
    const declarations = `<qti-response-declaration identifier="RESPONSE" cardinality="record"/>${SCORE()}`;
    const body = '<qti-text-entry-interaction response-identifier="RESPONSE"/>';
    expect(await itemCodes(item(declarations, body, setScore(FLOAT_1)))).not.toContain('cardinality-mismatch');
  });

  test('a numeric outcome that is never set is 0, not NULL', async () => {
    const declarations = `${RESPONSE}${SCORE()}<qti-outcome-declaration identifier="BONUS" cardinality="single" base-type="float"/>`;
    const rules = whenCorrect(setScore('<qti-variable identifier="BONUS"/>'));
    const report = await checkQtiXml(item(declarations, CHOICE, rules), NO_XSD);
    expect(report.issues).toMatchObject([{ code: 'outcome-never-set', message: expect.stringContaining('always 0') }]);
  });
});

describe('outcome processing that does not make sense', () => {
  const run = (outcomeRules: string, items: Record<string, string> = { 'item.xml': choiceItem('ITEM') }) =>
    packageOf({
      ...items,
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        '<qti-assessment-item-ref identifier="REF1" href="item.xml"/>'
      ).replace(
        /<qti-outcome-processing>[\s\S]*<\/qti-outcome-processing>/,
        `<qti-outcome-processing>${outcomeRules}</qti-outcome-processing>`
      )
    });

  test('item variables must point to an item ref in the test and a variable that item declares', async () => {
    const report = await run(
      setScore(
        '<qti-sum><qti-variable identifier="REF9.SCORE"/><qti-variable identifier="REF1.POINTS"/><qti-variable identifier="REF1.SCORE"/></qti-sum>'
      )
    );
    expect(codes(report)).toEqual(['unknown-item-ref', 'undeclared-variable']);
  });

  test('test-variables and outcome-maximum look up variables the items must declare', async () => {
    expect(codes(await run(setScore('<qti-sum><qti-test-variables variable-identifier="POINTS"/></qti-sum>')))).toEqual(
      ['test-variable-not-in-items']
    );
    expect(codes(await run(setScore('<qti-sum><qti-outcome-maximum outcome-identifier="SCORE"/></qti-sum>')))).toEqual([
      'missing-normal-maximum'
    ]);
  });

  test('test outcomes are type checked like item outcomes', async () => {
    expect(codes(await run(setScore('<qti-base-value base-type="identifier">A</qti-base-value>')))).toEqual([
      'assignment-type-mismatch'
    ]);
  });
});

describe('redundant markup', () => {
  test('attributes that repeat their default are reported once per file', async () => {
    const body = `<qti-choice-interaction response-identifier="RESPONSE" shuffle="false" min-choices="0"><qti-simple-choice identifier="A">A</qti-simple-choice></qti-choice-interaction>
      <qti-choice-interaction response-identifier="R2" shuffle="false"><qti-simple-choice identifier="A">A</qti-simple-choice></qti-choice-interaction>`;
    const declarations =
      RESPONSE + SCORE() + '<qti-response-declaration identifier="R2" cardinality="single" base-type="identifier"/>';
    const rules = `<qti-response-condition><qti-response-if><qti-and><qti-match><qti-variable identifier="RESPONSE"/><qti-correct identifier="RESPONSE"/></qti-match><qti-is-null><qti-variable identifier="R2"/></qti-is-null></qti-and>${setScore(FLOAT_1)}</qti-response-if></qti-response-condition>`;
    const report = await checkQtiXml(item(declarations, body, rules), NO_XSD);
    expect(report.issues).toMatchObject([
      {
        code: 'redundant-default-attribute',
        severity: 'info',
        message: expect.stringContaining('shuffle="false" (2×), min-choices="0"')
      }
    ]);
  });

  test('session control that repeats what it inherits, empty elements and sections', async () => {
    const report = await packageOf({
      'item.xml': choiceItem('ITEM'),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="individual"',
        `<qti-item-session-control max-attempts="2"/>
        <qti-assessment-item-ref identifier="REF1" href="item.xml"><qti-item-session-control max-attempts="2" allow-review="true"/></qti-assessment-item-ref>
        <qti-assessment-section identifier="EMPTY" title="Empty" visible="true"/>
        <qti-rubric-block view="candidate" use="instructions"><qti-content-body> </qti-content-body></qti-rubric-block>`
      )
    });
    expect(codes(report)).toEqual(['redundant-session-control', 'empty-element', 'empty-element']);
  });

  test('template next to inline rules, duplicate stylesheets, values and default map entries', async () => {
    const declarations = `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier">
      <qti-correct-response><qti-value>A</qti-value><qti-value>A</qti-value></qti-correct-response>
      <qti-mapping default-value="0"><qti-map-entry map-key="A" mapped-value="1"/><qti-map-entry map-key="B" mapped-value="0"/></qti-mapping>
    </qti-response-declaration>${SCORE()}`;
    const xml = item(
      declarations,
      CHOICE.replace('response-identifier="RESPONSE"', 'response-identifier="RESPONSE" max-choices="2"'),
      setScore('<qti-map-response identifier="RESPONSE"/>')
    )
      .replace(
        '<qti-response-processing>',
        '<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response.xml">'
      )
      .replace(
        '<qti-item-body>',
        '<qti-stylesheet href="a.css" type="text/css"/><qti-stylesheet href="a.css" type="text/css"/><qti-item-body>'
      );
    expect((await itemCodes(xml)).sort()).toEqual([
      'duplicate-stylesheet',
      'duplicate-value',
      'redundant-default-attribute', // default-value="0" on the mapping
      'redundant-map-entry',
      'redundant-template'
    ]);
  });
});

describe('log level and severity overrides', () => {
  // an error (simultaneous-adaptive-item), a warning (simultaneous-max-attempts) and info (simultaneous-item-feedback)
  const files = {
    'adaptive.xml': choiceItem('ADAPTIVE', { adaptive: true, completion: true }),
    'feedback.xml': choiceItem('FEEDBACK', { feedback: true }),
    'test.xml': test3(
      'navigation-mode="linear" submission-mode="simultaneous"',
      `<qti-assessment-item-ref identifier="R1" href="adaptive.xml"/>
       <qti-assessment-item-ref identifier="R2" href="feedback.xml"/>`,
      '<qti-item-session-control max-attempts="2"/>'
    )
  };
  const run = (options: QtiCheckOptions) =>
    checkQtiPackageFiles({ 'imsmanifest.xml': MANIFEST, ...files }, { ...NO_XSD, ...options });

  test('level info (default) reports everything', async () => {
    expect((await run({})).counts).toEqual({ error: 1, warning: 1, info: 1 });
  });

  test('level warning leaves out info, level error leaves out warnings too', async () => {
    expect(codes(await run({ level: 'warning' }))).toEqual(['simultaneous-max-attempts', 'simultaneous-adaptive-item']);
    expect(codes(await run({ level: 'error' }))).toEqual(['simultaneous-adaptive-item']);
  });

  test('severity overrides apply before the level, and decide validity', async () => {
    const report = await run({
      level: 'warning',
      severity: {
        'simultaneous-adaptive-item': 'warning',
        'simultaneous-max-attempts': 'off',
        'simultaneous-item-feedback': 'error'
      }
    });
    expect(report.valid).toBe(false);
    expect(report.issues.map(i => [i.code, i.severity])).toEqual([
      ['simultaneous-adaptive-item', 'warning'],
      ['simultaneous-item-feedback', 'error']
    ]);
    const downgraded = await run({ severity: { 'simultaneous-adaptive-item': 'info' } });
    expect(downgraded.valid).toBe(true);
  });

  test('checkQtiXml uses the same level', async () => {
    const xml = choiceItem('ITEM').replace(
      'response-identifier="RESPONSE">',
      'response-identifier="RESPONSE" shuffle="false">'
    );
    expect(codes(await checkQtiXml(xml, NO_XSD))).toEqual(['redundant-default-attribute']);
    expect(codes(await checkQtiXml(xml, { ...NO_XSD, level: 'warning' }))).toEqual([]);
  });
});

describe('check catalog and results per target', () => {
  /** status per check on the target with this id */
  const statuses = (report: QtiCheckReport, target: string) =>
    Object.fromEntries(
      checkResults(report)
        .filter(r => r.target === target)
        .map(r => [r.check, r.status])
    );

  test('every code the checker reports is in the catalog, with a title, description and targets', () => {
    const dir = __dirname;
    const sources = [
      ...readdirSync(dir).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')),
      ...readdirSync(join(dir, 'rules')).map(f => join('rules', f))
    ].map(f => readFileSync(join(dir, f), 'utf8'));
    const emitted = new Set<string>();
    for (const source of sources) {
      for (const [, code] of source.matchAll(/(?:code: |'(?:error|warning|info)',\s*)'([a-z][a-z0-9-]+)'/g))
        emitted.add(code);
    }
    expect(emitted.size).toBeGreaterThan(50);
    const missing = [...emitted].filter(code => !QTI_CHECKS[code] && !QTI_CHECK_NOTICES.has(code));
    expect(missing).toEqual([]);
    for (const check of Object.values(QTI_CHECKS)) {
      expect(check.title, check.code).toBeTruthy();
      expect(check.description, check.code).toBeTruthy();
      expect(check.on.length, check.code).toBeGreaterThan(0);
      if (check.example?.invalid) expect(check.example.invalid, check.code).not.toEqual(check.example.valid);
    }
  });

  const twoInteractions = item(
    `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
    <qti-correct-response><qti-value>C</qti-value></qti-correct-response>
  </qti-response-declaration>
  <qti-response-declaration identifier="TEXT" cardinality="single" base-type="string"/>
  ${SCORE()}`,
    `<qti-choice-interaction response-identifier="RESPONSE" max-choices="0"><qti-simple-choice identifier="A">A</qti-simple-choice><qti-simple-choice identifier="B">B</qti-simple-choice></qti-choice-interaction>
    <qti-text-entry-interaction response-identifier="TEXT"/>`,
    whenCorrect(setScore(FLOAT_1)) +
      '<qti-response-condition><qti-response-if><qti-match><qti-variable identifier="TEXT"/><qti-correct identifier="TEXT"/></qti-match>' +
      setScore(FLOAT_1) +
      '</qti-response-if></qti-response-condition>'
  );

  test('lists every interaction with the checks that apply to it, passed and failed', async () => {
    const report = await checkQtiXml(twoInteractions, NO_XSD);
    expect(report.targets.map(t => [t.kind, t.label])).toEqual([
      ['item', 'Item'],
      ['interaction', 'choice-interaction · RESPONSE'],
      ['interaction', 'text-entry-interaction · TEXT'],
      ['response-processing', 'Response processing']
    ]);
    const choice = statuses(report, 'document.xml#interaction:RESPONSE');
    expect(choice).toMatchObject({
      'max-choices-cardinality': 'fail',
      'correct-response-unknown-choice': 'fail',
      'base-type-mismatch': 'pass',
      'duplicate-choice-identifier': 'pass',
      xsd: 'skipped'
    });
    const text = statuses(report, 'document.xml#interaction:TEXT');
    // choices and selection limits don't apply to a text entry
    expect(text).not.toHaveProperty('duplicate-choice-identifier');
    expect(text).not.toHaveProperty('max-choices-cardinality');
    // scoring compares TEXT with its correct response, which it doesn't have: raised in response processing,
    // reported on the interaction
    expect(text['missing-correct-response']).toBe('fail');
    const issue = report.issues.find(i => i.code === 'missing-correct-response');
    expect(issue).toMatchObject({ target: 'document.xml#interaction:TEXT', snippet: { highlight: issue?.line } });
    expect(issue?.snippet?.code).toContain('<qti-correct identifier="TEXT"/>');
  });

  test('issues of an interaction also fail the item; checks off or below the level are not listed', async () => {
    const report = await checkQtiXml(
      twoInteractions.replace(
        '<qti-text-entry-interaction response-identifier="TEXT"/>',
        '<qti-text-entry-interaction response-identifier="TEXT"><qti-prompt/></qti-text-entry-interaction>'
      ),
      NO_XSD
    );
    expect(statuses(report, 'document.xml#interaction:TEXT')['empty-element']).toBe('fail');
    expect(statuses(report, 'document.xml')['empty-element']).toBe('fail');
    const errorsOnly = filterReport(report, { level: 'error', severity: { 'max-choices-cardinality': 'off' } });
    const choice = statuses(errorsOnly, 'document.xml#interaction:RESPONSE');
    expect(choice).not.toHaveProperty('empty-element');
    expect(choice).not.toHaveProperty('max-choices-cardinality');
    expect(choice['correct-response-unknown-choice']).toBe('fail');
  });

  test('per check: where it failed (on the interaction, not again on the item) and where it passed', async () => {
    const report = await checkQtiXml(
      twoInteractions.replace(
        '<qti-text-entry-interaction response-identifier="TEXT"/>',
        '<qti-text-entry-interaction response-identifier="TEXT"><qti-prompt/></qti-text-entry-interaction>'
      ),
      NO_XSD
    );
    const summaries = summarizeChecks(report);
    const byCode = Object.fromEntries(summaries.map(s => [s.check, s]));
    expect(byCode['empty-element']).toMatchObject({ status: 'fail', severity: 'info' });
    expect(byCode['empty-element'].failed.map(r => r.target)).toEqual(['document.xml#interaction:TEXT']);
    expect(byCode['empty-element'].passed).toEqual(['document.xml#interaction:RESPONSE']);
    expect(byCode['undeclared-response']).toMatchObject({ status: 'pass', failed: [] });
    expect(byCode.xsd.status).toBe('skipped');
    // errors first, then warnings and info, then not run, then passed
    const ranks = summaries.map(s =>
      s.status === 'fail' ? { error: 0, warning: 1, info: 2 }[s.severity!] : s.status === 'skipped' ? 3 : 4
    );
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  test('on minified XML the snippet is the element, not the whole line', async () => {
    const minified = item(
      `${RESPONSE}${SCORE()}`,
      CHOICE,
      whenCorrect(setScore('<qti-base-value base-type="float">1.0.0</qti-base-value>'))
    ).replace(/\n\s*/g, '');
    const [issue] = (await checkQtiXml(minified, NO_XSD)).issues;
    expect(issue).toMatchObject({ code: 'invalid-literal', line: 1 });
    expect(issue.snippet?.code).toBe('<qti-base-value base-type="float">1.0.0</qti-base-value>');
  });

  test('test parts list the checks for their navigation and submission mode', async () => {
    const report = await packageOf({
      'adaptive.xml': choiceItem('ADAPTIVE', { adaptive: true, completion: true }),
      'test.xml': test3(
        'navigation-mode="linear" submission-mode="simultaneous"',
        '<qti-assessment-item-ref identifier="R1" href="adaptive.xml"/>'
      )
    });
    const part = statuses(report, 'test.xml#test-part:P1');
    expect(part).toMatchObject({ 'simultaneous-adaptive-item': 'fail', 'simultaneous-max-attempts': 'pass' });
    expect(part).not.toHaveProperty('nonlinear-branch-rule');
    expect(statuses(report, 'package')).toEqual({ 'missing-manifest': 'pass' });
    expect(report.targets.find(t => t.id === 'test.xml#test-part:P1')?.description).toBe('linear · simultaneous');
  });
});
