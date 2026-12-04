import type { QtiCheckSeverity, QtiCheckSource, QtiCheckTargetKind } from './types';

// Every check the checker runs: what it looks for, why, and a QTI example of the problem and the fix.
// Examples are fragments: only the markup that matters, with the rest left out.

/** Shorthand for the kinds that are a whole document. */
export const DOCUMENT_KINDS: QtiCheckTargetKind[] = ['item', 'test', 'stimulus', 'manifest', 'file'];

export interface QtiCheckExample {
  /** Markup that fails the check (absent when the problem is something missing, such as a file). */
  invalid?: string;
  /** The same markup, fixed. */
  valid: string;
}

export interface QtiCheckDefinition {
  code: string;
  title: string;
  /** The most severe level the check reports at (some report less severe issues for milder cases). */
  severity: QtiCheckSeverity;
  source: QtiCheckSource;
  /** The kinds of targets the check is listed on, with a pass or a fail. */
  on: QtiCheckTargetKind[];
  /** Why it matters. */
  description: string;
  /** Where the rule comes from in QTI 3. */
  spec?: string;
  example?: QtiCheckExample;
}

const INFO_MODEL = 'QTI 3 Assessment, Section and Item information model';

const checks: QtiCheckDefinition[] = [
  // package and files -------------------------------------------------------------------------------------------------
  {
    code: 'missing-manifest',
    title: 'Package has a manifest',
    severity: 'warning',
    source: 'rule',
    on: ['package'],
    description:
      'A QTI content package lists its items, tests and other files in imsmanifest.xml at the root of the zip. Without it, platforms cannot tell what to import.',
    spec: 'QTI 3 content packaging (IMS Content Packaging 1.2, namespace imscp_v1p1)',
    example: {
      valid: `<manifest xmlns="http://www.imsglobal.org/xsd/qti/qtiv3p0/imscp_v1p1" identifier="MANIFEST-1">
  <organizations/>
  <resources>
    <resource identifier="ITEM-1" type="imsqti_item_xmlv3p0" href="items/item-1.xml">
      <file href="items/item-1.xml"/>
    </resource>
  </resources>
</manifest>`
    }
  },
  {
    code: 'xml-encoding',
    title: 'File is UTF-8',
    severity: 'error',
    source: 'xml',
    on: DOCUMENT_KINDS,
    description:
      'The checker reads XML files as UTF-8. A file whose bytes are not valid UTF-8 (for example "é" saved as the Latin-1 byte 0xE9) cannot be read. Save files as UTF-8 and declare encoding="UTF-8".',
    example: {
      invalid: `<?xml version="1.0" encoding="ISO-8859-1"?>
<qti-prompt>Café</qti-prompt>   <!-- é saved as the single byte 0xE9 -->`,
      valid: `<?xml version="1.0" encoding="UTF-8"?>
<qti-prompt>Café</qti-prompt>   <!-- é saved as the UTF-8 bytes 0xC3 0xA9 -->`
    }
  },
  {
    code: 'xml-malformed',
    title: 'File is well-formed XML',
    severity: 'error',
    source: 'xml',
    on: DOCUMENT_KINDS,
    description: 'The file cannot be parsed as XML, so nothing else in it can be checked or imported.',
    example: {
      invalid: `<qti-prompt>Pick the <b>right answer</qti-prompt>`,
      valid: `<qti-prompt>Pick the <b>right</b> answer</qti-prompt>`
    }
  },
  {
    code: 'unknown-namespace',
    title: 'Root element is in a QTI namespace',
    severity: 'warning',
    source: 'rule',
    on: ['item', 'test', 'stimulus'],
    description:
      'The rules only run on QTI 2.x and QTI 3 documents. A root element without the QTI namespace is not recognised as QTI by most platforms.',
    example: {
      invalid: `<qti-assessment-item identifier="ITEM-1" title="Item 1" time-dependent="false">`,
      valid: `<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" identifier="ITEM-1" title="Item 1" time-dependent="false">`
    }
  },
  {
    code: 'qti2-upgrade-failed',
    title: 'QTI 2.x document can be upgraded',
    severity: 'warning',
    source: 'rule',
    on: ['item', 'test', 'stimulus'],
    description:
      'QTI 2.x documents are upgraded to QTI 3 in memory before the rules run. When that fails, the QTI rules are skipped for the document.'
  },
  {
    code: 'xsd',
    title: 'Valid against the QTI XSD',
    severity: 'error',
    source: 'xsd',
    on: ['item', 'test', 'stimulus', 'interaction', 'test-part'],
    description:
      'The markup must follow the official QTI schema: the right elements, in the right order, with the attributes they require.',
    spec: 'imsqti_asiv3p0p1_v1p0.xsd',
    example: {
      invalid: `<qti-choice-interaction response-identifier="RESPONSE">
  <qti-simple-choice identifier="A">Paris</qti-simple-choice>
  <qti-prompt>What is the capital of France?</qti-prompt>
</qti-choice-interaction>`,
      valid: `<qti-choice-interaction response-identifier="RESPONSE">
  <qti-prompt>What is the capital of France?</qti-prompt>
  <qti-simple-choice identifier="A">Paris</qti-simple-choice>
</qti-choice-interaction>`
    }
  },
  {
    code: 'missing-file',
    title: 'Referenced files are in the package',
    severity: 'error',
    source: 'reference',
    on: DOCUMENT_KINDS,
    description: 'Images, media, stylesheets, items and stimuli that the markup points to must be in the package.',
    example: {
      invalid: `<img src="images/map.png" alt="Map"/>   <!-- in items/item-1.xml: resolves to items/images/map.png, which is not in the zip -->`,
      valid: `<img src="../images/map.png" alt="Map"/>   <!-- relative to items/item-1.xml: resolves to images/map.png -->`
    }
  },
  {
    code: 'broken-reference',
    title: 'References resolve as written',
    severity: 'error',
    source: 'reference',
    on: DOCUMENT_KINDS,
    description:
      'The file exists, but not at the path as written (for example the case differs). Case-sensitive servers will not find it; fixPackageReferences can repair the path.',
    example: {
      invalid: `<img src="Images/Map.PNG" alt="Map"/>`,
      valid: `<img src="images/map.png" alt="Map"/>`
    }
  },
  {
    code: 'duplicate-item-identifier',
    title: 'Item identifier is unique in the package',
    severity: 'error',
    source: 'rule',
    on: ['item'],
    description: 'Two items with the same identifier overwrite each other when the package is imported.',
    example: {
      invalid: `<!-- items/item-1.xml --><qti-assessment-item identifier="ITEM-1" title="Item 1" time-dependent="false"/>
<!-- items/item-2.xml --><qti-assessment-item identifier="ITEM-1" title="Item 2" time-dependent="false"/>`,
      valid: `<!-- items/item-1.xml --><qti-assessment-item identifier="ITEM-1" title="Item 1" time-dependent="false"/>
<!-- items/item-2.xml --><qti-assessment-item identifier="ITEM-2" title="Item 2" time-dependent="false"/>`
    }
  },
  {
    code: 'unreferenced-item',
    title: 'Item is used in a test',
    severity: 'info',
    source: 'rule',
    on: ['item'],
    description: 'The package has a test, but this item is not in it. It is imported but never shown.',
    example: {
      valid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>`
    }
  },

  // declarations and interactions ----------------------------------------------------------------------------------
  {
    code: 'duplicate-identifier',
    title: 'Identifiers are unique',
    severity: 'error',
    source: 'rule',
    on: ['item', 'test'],
    description:
      'Variable identifiers must be unique within an item, and test part, section and item ref identifiers must be unique within a test.',
    spec: `${INFO_MODEL}: Identifier`,
    example: {
      invalid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="integer"/>`,
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
<qti-outcome-declaration identifier="MAXSCORE" cardinality="single" base-type="float"/>`
    }
  },
  {
    code: 'undeclared-response',
    title: 'Response is declared',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'The interaction stores its answer in the response variable named by response-identifier, which must be declared.',
    spec: `${INFO_MODEL}: Interaction.responseIdentifier`,
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/>
…
<qti-choice-interaction response-identifier="RESPONSE_1">`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/>
…
<qti-choice-interaction response-identifier="RESPONSE">`
    }
  },
  {
    code: 'shared-response-identifier',
    title: 'Interaction has its own response',
    severity: 'warning',
    source: 'rule',
    on: ['interaction'],
    description:
      'Each response variable may be bound to one interaction only; two interactions bound to the same response overwrite each other’s answer.',
    spec: `${INFO_MODEL}: ResponseDeclaration`,
    example: {
      invalid: `<qti-text-entry-interaction response-identifier="RESPONSE"/>
<qti-text-entry-interaction response-identifier="RESPONSE"/>`,
      valid: `<qti-text-entry-interaction response-identifier="RESPONSE_1"/>
<qti-text-entry-interaction response-identifier="RESPONSE_2"/>`
    }
  },
  {
    code: 'base-type-mismatch',
    title: 'Response base-type fits the interaction',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'Each interaction produces values of a given base-type: identifiers for choice, pairs for associate, directed pairs for match and gap match, points for select point, and so on.',
    spec: `${INFO_MODEL}: the interaction's response variable`,
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier"/>
…
<qti-match-interaction response-identifier="RESPONSE" max-associations="4">`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="directedPair"/>
…
<qti-match-interaction response-identifier="RESPONSE" max-associations="4">`
    }
  },
  {
    code: 'cardinality-mismatch',
    title: 'Response cardinality fits the interaction',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'Order interactions need an ordered response, inline choice a single one and text entry single or record; choice, associate and match take single or multiple.',
    spec: `${INFO_MODEL}: the interaction's response variable`,
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier"/>
…
<qti-order-interaction response-identifier="RESPONSE">`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="ordered" base-type="identifier"/>
…
<qti-order-interaction response-identifier="RESPONSE">`
    }
  },
  {
    code: 'min-greater-than-max',
    title: 'Minimum is not above maximum',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'With min-choices above max-choices (or min-associations above max-associations) no response is valid.',
    example: {
      invalid: `<qti-choice-interaction response-identifier="RESPONSE" min-choices="3" max-choices="2">`,
      valid: `<qti-choice-interaction response-identifier="RESPONSE" min-choices="2" max-choices="2">`
    }
  },
  {
    code: 'max-choices-cardinality',
    title: 'Number of selections fits the cardinality',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'A response with cardinality single holds one value, so max-choices must be 1 (the candidate may select at most one). max-choices="0" means unlimited; more than one selection needs a multiple response.',
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/>
…
<qti-choice-interaction response-identifier="RESPONSE" max-choices="0">`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier"/>
…
<qti-choice-interaction response-identifier="RESPONSE" max-choices="0">`
    }
  },
  {
    code: 'duplicate-choice-identifier',
    title: 'Choice identifiers are unique',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description: 'Choices are recorded by identifier; two choices with the same identifier cannot be told apart.',
    example: {
      invalid: `<qti-simple-choice identifier="A">Paris</qti-simple-choice>
<qti-simple-choice identifier="A">Lyon</qti-simple-choice>`,
      valid: `<qti-simple-choice identifier="A">Paris</qti-simple-choice>
<qti-simple-choice identifier="B">Lyon</qti-simple-choice>`
    }
  },
  {
    code: 'correct-response-unknown-choice',
    title: 'Correct response uses existing choices',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description: 'A correct response that names a choice the interaction does not have can never be given.',
    example: {
      invalid: `<qti-correct-response><qti-value>C</qti-value></qti-correct-response>
…
<qti-simple-choice identifier="A">Paris</qti-simple-choice>
<qti-simple-choice identifier="B">Lyon</qti-simple-choice>`,
      valid: `<qti-correct-response><qti-value>A</qti-value></qti-correct-response>
…
<qti-simple-choice identifier="A">Paris</qti-simple-choice>
<qti-simple-choice identifier="B">Lyon</qti-simple-choice>`
    }
  },
  {
    code: 'correct-response-exceeds-max',
    title: 'Correct response fits max-choices',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'If the correct response has more values than the candidate may select, it can never be answered correctly.',
    example: {
      invalid: `<qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value><qti-value>C</qti-value></qti-correct-response>
…
<qti-choice-interaction response-identifier="RESPONSE" max-choices="2">`,
      valid: `<qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value><qti-value>C</qti-value></qti-correct-response>
…
<qti-choice-interaction response-identifier="RESPONSE" max-choices="3">`
    }
  },
  {
    code: 'correct-response-below-min',
    title: 'Correct response fits min-choices',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'If the correct response has fewer values than the candidate must select, the correct answer is not a valid response.',
    example: {
      invalid: `<qti-correct-response><qti-value>A</qti-value></qti-correct-response>
…
<qti-choice-interaction response-identifier="RESPONSE" min-choices="2" max-choices="0">`,
      valid: `<qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value></qti-correct-response>
…
<qti-choice-interaction response-identifier="RESPONSE" min-choices="2" max-choices="0">`
    }
  },
  {
    code: 'correct-response-cardinality',
    title: 'Correct response fits the cardinality',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description: 'A response with cardinality single can only have one correct value.',
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
  <qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value></qti-correct-response>
</qti-response-declaration>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier">
  <qti-correct-response><qti-value>A</qti-value><qti-value>B</qti-value></qti-correct-response>
</qti-response-declaration>`
    }
  },
  {
    code: 'invalid-literal',
    title: 'Values match their base-type',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'Values in correct responses, defaults and base-values must be valid for their base-type: a number for integer and float, two identifiers for pair, "x y" for point, true or false for boolean.',
    spec: `${INFO_MODEL}: BaseType`,
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="integer">
  <qti-correct-response><qti-value>12.5</qti-value></qti-correct-response>
</qti-response-declaration>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="float">
  <qti-correct-response><qti-value>12.5</qti-value></qti-correct-response>
</qti-response-declaration>`
    }
  },
  {
    code: 'mapping-unknown-choice',
    title: 'Mapping keys are existing choices',
    severity: 'warning',
    source: 'rule',
    on: ['interaction'],
    description: 'A map entry for a choice the interaction does not have never applies.',
    example: {
      invalid: `<qti-mapping>
  <qti-map-entry map-key="D" mapped-value="1"/>
</qti-mapping>   <!-- the interaction has choices A, B and C -->`,
      valid: `<qti-mapping>
  <qti-map-entry map-key="A" mapped-value="1"/>
</qti-mapping>`
    }
  },
  {
    code: 'mapping-bounds',
    title: 'Mapping bounds are in order',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description: 'A lower-bound above the upper-bound makes the mapped score meaningless.',
    example: {
      invalid: `<qti-mapping lower-bound="2" upper-bound="0">`,
      valid: `<qti-mapping lower-bound="0" upper-bound="2">`
    }
  },
  {
    code: 'duplicate-map-key',
    title: 'Mapping keys are unique',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'Each key may be mapped once. case-sensitive defaults to false, so keys that differ only in case are the same key unless the entry has case-sensitive="true".',
    spec: `${INFO_MODEL}: MapEntry`,
    example: {
      invalid: `<qti-mapping>
  <qti-map-entry map-key="paris" mapped-value="1"/>
  <qti-map-entry map-key="Paris" mapped-value="2"/>
</qti-mapping>`,
      valid: `<qti-mapping>
  <qti-map-entry map-key="paris" mapped-value="1"/>
</qti-mapping>`
    }
  },

  // response processing -------------------------------------------------------------------------------------------
  {
    code: 'no-response-processing',
    title: 'Responses are scored',
    severity: 'info',
    source: 'rule',
    on: ['item'],
    description:
      'The item has interactions a machine can score, but no response processing and no externally scored outcome, so it never gets a score.',
    example: {
      valid: `<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`
    }
  },
  {
    code: 'template-missing-response',
    title: 'Template finds RESPONSE',
    severity: 'error',
    source: 'rule',
    on: ['response-processing'],
    description: 'The standard response processing templates score the response with identifier RESPONSE.',
    spec: 'QTI 3 response processing templates',
    example: {
      invalid: `<qti-response-declaration identifier="ANSWER" cardinality="single" base-type="identifier">…</qti-response-declaration>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">…</qti-response-declaration>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`
    }
  },
  {
    code: 'template-missing-score',
    title: 'Template finds SCORE',
    severity: 'error',
    source: 'rule',
    on: ['response-processing'],
    description: 'The standard response processing templates set the outcome SCORE, which the item must declare.',
    spec: 'QTI 3 response processing templates',
    example: {
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`
    }
  },
  {
    code: 'missing-correct-response',
    title: 'Correct response is there when scoring needs it',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'match_correct and <qti-correct> compare with the correct response; without one nothing is ever correct.',
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier"/>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="identifier">
  <qti-correct-response><qti-value>A</qti-value></qti-correct-response>
</qti-response-declaration>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml"/>`
    }
  },
  {
    code: 'missing-mapping',
    title: 'Mapping is there when scoring needs it',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'map_response and <qti-map-response> use the response’s qti-mapping, which must be declared; without it the item cannot be scored.',
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier"/>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response.xml"/>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier">
  <qti-mapping>
    <qti-map-entry map-key="A" mapped-value="1"/>
  </qti-mapping>
</qti-response-declaration>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response.xml"/>`
    }
  },
  {
    code: 'missing-area-mapping',
    title: 'Area mapping is there when scoring needs it',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description: 'map_response_point and <qti-map-response-point> use the response’s qti-area-mapping.',
    example: {
      invalid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="point"/>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response_point.xml"/>`,
      valid: `<qti-response-declaration identifier="RESPONSE" cardinality="single" base-type="point">
  <qti-area-mapping>
    <qti-area-map-entry shape="circle" coords="100,100,20" mapped-value="1"/>
  </qti-area-mapping>
</qti-response-declaration>
<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/map_response_point.xml"/>`
    }
  },
  {
    code: 'response-not-scored',
    title: 'Response counts towards the score',
    severity: 'warning',
    source: 'rule',
    on: ['interaction'],
    description: 'The item has its own response processing rules, but they never use this response.',
    example: {
      invalid: `<qti-response-processing>
  <qti-response-condition>
    <qti-response-if>
      <qti-match><qti-variable identifier="RESPONSE_1"/><qti-correct identifier="RESPONSE_1"/></qti-match>
      …
<!-- RESPONSE_2 is never used -->`,
      valid: `<qti-response-processing>
  <qti-response-condition>
    <qti-response-if>
      <qti-and>
        <qti-match><qti-variable identifier="RESPONSE_1"/><qti-correct identifier="RESPONSE_1"/></qti-match>
        <qti-match><qti-variable identifier="RESPONSE_2"/><qti-correct identifier="RESPONSE_2"/></qti-match>
      </qti-and>
      …`
    }
  },
  {
    code: 'undeclared-variable',
    title: 'Variables are declared',
    severity: 'error',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description:
      'Processing, feedback and printed variables may only refer to declared variables of the right kind (a qti-set-outcome-value needs an outcome, qti-correct a response).',
    example: {
      invalid: `<qti-set-outcome-value identifier="SCORE">
  <qti-base-value base-type="float">1</qti-base-value>
</qti-set-outcome-value>   <!-- no qti-outcome-declaration for SCORE -->`,
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
…
<qti-set-outcome-value identifier="SCORE">
  <qti-base-value base-type="float">1</qti-base-value>
</qti-set-outcome-value>`
    }
  },
  {
    code: 'operand-type',
    title: 'Operators get the right types',
    severity: 'error',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description:
      'Operators need operands of a given base-type and cardinality: qti-sum needs numbers, qti-and booleans, qti-match two values of the same base-type and cardinality, qti-member a single value and a container.',
    spec: `${INFO_MODEL}: Expressions`,
    example: {
      invalid: `<qti-match>
  <qti-variable identifier="RESPONSE"/>   <!-- multiple identifier -->
  <qti-base-value base-type="identifier">A</qti-base-value>
</qti-match>`,
      valid: `<qti-member>
  <qti-base-value base-type="identifier">A</qti-base-value>
  <qti-variable identifier="RESPONSE"/>
</qti-member>`
    }
  },
  {
    code: 'float-equality',
    title: 'Numbers are compared with qti-equal',
    severity: 'warning',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description:
      'qti-match should not be used for floats: it compares exactly, so 0.1 + 0.2 does not match 0.3. qti-equal has a tolerance.',
    spec: `${INFO_MODEL}: Match`,
    example: {
      invalid: `<qti-match>
  <qti-variable identifier="RESPONSE"/>
  <qti-base-value base-type="float">3.14</qti-base-value>
</qti-match>`,
      valid: `<qti-equal tolerance-mode="absolute" tolerance="0.01">
  <qti-variable identifier="RESPONSE"/>
  <qti-base-value base-type="float">3.14</qti-base-value>
</qti-equal>`
    }
  },
  {
    code: 'unknown-choice-in-expression',
    title: 'Processing compares with existing choices',
    severity: 'error',
    source: 'rule',
    on: ['interaction'],
    description:
      'Response processing compares the response with a choice identifier the interaction does not have, so it never matches.',
    example: {
      invalid: `<qti-match>
  <qti-variable identifier="RESPONSE"/>
  <qti-base-value base-type="identifier">ChoiceA</qti-base-value>
</qti-match>   <!-- the choices are A, B and C -->`,
      valid: `<qti-match>
  <qti-variable identifier="RESPONSE"/>
  <qti-base-value base-type="identifier">A</qti-base-value>
</qti-match>`
    }
  },
  {
    code: 'numeric-type-mismatch',
    title: 'Numbers are assigned to the right number type',
    severity: 'error',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description:
      'QTI does not convert numbers implicitly: floats cannot be assigned to integer variables and integers not to float variables; qti-round, qti-truncate or qti-integer-to-float must be used. Float into integer is reported as an error, integer into float (which most engines accept) as a warning.',
    spec: `${INFO_MODEL}: SetOutcomeValue`,
    example: {
      invalid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="integer"/>
…
<qti-set-outcome-value identifier="SCORE">
  <qti-base-value base-type="float">0.5</qti-base-value>
</qti-set-outcome-value>`,
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
…
<qti-set-outcome-value identifier="SCORE">
  <qti-base-value base-type="float">0.5</qti-base-value>
</qti-set-outcome-value>`
    }
  },
  {
    code: 'assignment-type-mismatch',
    title: 'Assignments match the variable',
    severity: 'error',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description: 'The value assigned to a variable must have its base-type and cardinality.',
    spec: `${INFO_MODEL}: SetOutcomeValue`,
    example: {
      invalid: `<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>
…
<qti-set-outcome-value identifier="FEEDBACK">
  <qti-base-value base-type="string">correct</qti-base-value>
</qti-set-outcome-value>`,
      valid: `<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>
…
<qti-set-outcome-value identifier="FEEDBACK">
  <qti-base-value base-type="identifier">correct</qti-base-value>
</qti-set-outcome-value>`
    }
  },
  {
    code: 'unreachable-rule',
    title: 'No rules after an exit',
    severity: 'warning',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description: 'Rules after qti-exit-response (or qti-exit-test, qti-exit-template) never run.',
    example: {
      invalid: `<qti-exit-response/>
<qti-set-outcome-value identifier="SCORE">…</qti-set-outcome-value>`,
      valid: `<qti-set-outcome-value identifier="SCORE">…</qti-set-outcome-value>
<qti-exit-response/>`
    }
  },
  {
    code: 'overwritten-assignment',
    title: 'Assignments are used before they are replaced',
    severity: 'warning',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description: 'A value set and then set again before anything reads it has no effect.',
    example: {
      invalid: `<qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">1</qti-base-value></qti-set-outcome-value>
<qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">2</qti-base-value></qti-set-outcome-value>`,
      valid: `<qti-set-outcome-value identifier="SCORE"><qti-base-value base-type="float">2</qti-base-value></qti-set-outcome-value>`
    }
  },
  {
    code: 'constant-condition',
    title: 'Conditions can change',
    severity: 'info',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description: 'A condition that is a fixed true or false makes the branch always or never run.',
    example: {
      invalid: `<qti-response-if>
  <qti-base-value base-type="boolean">true</qti-base-value>
  <qti-set-outcome-value identifier="SCORE">…</qti-set-outcome-value>
</qti-response-if>`,
      valid: `<qti-response-if>
  <qti-match><qti-variable identifier="RESPONSE"/><qti-correct identifier="RESPONSE"/></qti-match>
  <qti-set-outcome-value identifier="SCORE">…</qti-set-outcome-value>
</qti-response-if>`
    }
  },
  {
    code: 'empty-branch',
    title: 'Branches have rules',
    severity: 'info',
    source: 'rule',
    on: ['response-processing', 'outcome-processing'],
    description: 'A branch without rules does nothing and can be removed.',
    example: {
      invalid: `<qti-response-condition>
  <qti-response-if>…</qti-response-if>
  <qti-response-else/>
</qti-response-condition>`,
      valid: `<qti-response-condition>
  <qti-response-if>…</qti-response-if>
</qti-response-condition>`
    }
  },
  {
    code: 'unused-variable',
    title: 'Declared variables are used',
    severity: 'warning',
    source: 'rule',
    on: ['item', 'test'],
    description:
      'A response not bound to an interaction (warning), or an outcome or template variable that nothing sets or reads (info), is left over.',
    example: {
      invalid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>
<qti-outcome-declaration identifier="OLD_SCORE" cardinality="single" base-type="float"/>   <!-- never used -->`,
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>`
    }
  },
  {
    code: 'outcome-never-set',
    title: 'Outcomes that are read get a value',
    severity: 'warning',
    source: 'rule',
    on: ['item', 'test'],
    description:
      'An outcome that is read, but never set and without a default value, keeps its initial value: NULL, or 0 for integer and float outcomes.',
    spec: `${INFO_MODEL}: OutcomeDeclaration`,
    example: {
      invalid: `<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>
…
<qti-modal-feedback outcome-identifier="FEEDBACK" identifier="correct" show-hide="show"><qti-content-body>Well done</qti-content-body></qti-modal-feedback>`,
      valid: `<qti-outcome-declaration identifier="FEEDBACK" cardinality="single" base-type="identifier"/>
…
<qti-set-outcome-value identifier="FEEDBACK">
  <qti-base-value base-type="identifier">correct</qti-base-value>
</qti-set-outcome-value>`
    }
  },
  {
    code: 'feedback-never-shown',
    title: 'Feedback can be shown',
    severity: 'warning',
    source: 'rule',
    on: ['item', 'test'],
    description:
      'Feedback with show-hide="show" appears when its outcome has the feedback’s identifier. If the outcome never gets that value, the feedback never shows.',
    spec: `${INFO_MODEL}: ModalFeedback`,
    example: {
      invalid: `<qti-set-outcome-value identifier="FEEDBACK">
  <qti-base-value base-type="identifier">CORRECT</qti-base-value>
</qti-set-outcome-value>
…
<qti-modal-feedback outcome-identifier="FEEDBACK" identifier="correct" show-hide="show"><qti-content-body>Well done</qti-content-body></qti-modal-feedback>`,
      valid: `<qti-set-outcome-value identifier="FEEDBACK">
  <qti-base-value base-type="identifier">correct</qti-base-value>
</qti-set-outcome-value>
…
<qti-modal-feedback outcome-identifier="FEEDBACK" identifier="correct" show-hide="show"><qti-content-body>Well done</qti-content-body></qti-modal-feedback>`
    }
  },
  {
    code: 'adaptive-without-completion-status',
    title: 'Adaptive item can complete',
    severity: 'warning',
    source: 'rule',
    on: ['item'],
    description:
      'An adaptive item ends when response processing sets completionStatus to completed; max-attempts does not apply. Without it the item never signals completion: the session only ends when the candidate or the delivery engine ends it.',
    spec: `${INFO_MODEL}: AssessmentItem.adaptive`,
    example: {
      valid: `<qti-assessment-item identifier="ITEM-1" title="Item 1" adaptive="true" time-dependent="false">
  …
  <qti-response-processing>
    …
    <qti-set-outcome-value identifier="completionStatus">
      <qti-base-value base-type="identifier">completed</qti-base-value>
    </qti-set-outcome-value>
  </qti-response-processing>
</qti-assessment-item>`
    }
  },

  // redundancy --------------------------------------------------------------------------------------------------------
  {
    code: 'redundant-default-attribute',
    title: 'No attributes that repeat the default',
    severity: 'info',
    source: 'rule',
    on: ['item', 'test'],
    description: 'Attributes set to their default value change nothing and can be left out.',
    example: {
      invalid: `<qti-choice-interaction response-identifier="RESPONSE" shuffle="false" max-choices="1" min-choices="0">`,
      valid: `<qti-choice-interaction response-identifier="RESPONSE">`
    }
  },
  {
    code: 'redundant-session-control',
    title: 'Session control does not repeat what applies',
    severity: 'info',
    source: 'rule',
    on: ['test-part'],
    description:
      'qti-item-session-control is inherited from the test part and section; repeating the inherited or default value changes nothing.',
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  <qti-item-session-control max-attempts="2"/>
  <qti-assessment-section identifier="S1" title="Section 1" visible="true">
    <qti-item-session-control max-attempts="2"/>
    …`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  <qti-item-session-control max-attempts="2"/>
  <qti-assessment-section identifier="S1" title="Section 1" visible="true">
    …`
    }
  },
  {
    code: 'empty-element',
    title: 'No empty elements',
    severity: 'warning',
    source: 'rule',
    on: ['interaction', 'item', 'test'],
    description:
      'Empty prompts, feedback, rubric blocks and processing do nothing (info). A section or test part without items is a mistake (warning).',
    example: {
      invalid: `<qti-choice-interaction response-identifier="RESPONSE">
  <qti-prompt/>
  …`,
      valid: `<qti-choice-interaction response-identifier="RESPONSE">
  …`
    }
  },
  {
    code: 'duplicate-stylesheet',
    title: 'Stylesheets are included once',
    severity: 'info',
    source: 'rule',
    on: ['item', 'test', 'stimulus'],
    description: 'The same stylesheet included twice is loaded twice.',
    example: {
      invalid: `<qti-stylesheet href="style.css" type="text/css"/>
<qti-stylesheet href="style.css" type="text/css"/>`,
      valid: `<qti-stylesheet href="style.css" type="text/css"/>`
    }
  },
  {
    code: 'redundant-template',
    title: 'Template is used',
    severity: 'info',
    source: 'rule',
    on: ['response-processing'],
    description:
      'When qti-response-processing has a template and its own rules, the rules are used and the template is ignored.',
    spec: `${INFO_MODEL}: ResponseProcessing`,
    example: {
      invalid: `<qti-response-processing template="https://purl.imsglobal.org/spec/qti/v3p0/rptemplates/match_correct.xml">
  <qti-response-condition>…</qti-response-condition>
</qti-response-processing>`,
      valid: `<qti-response-processing>
  <qti-response-condition>…</qti-response-condition>
</qti-response-processing>`
    }
  },
  {
    code: 'duplicate-value',
    title: 'Multiple values are unique',
    severity: 'warning',
    source: 'rule',
    on: ['interaction'],
    description:
      'A container with cardinality multiple can hold a value more than once, and qti-match and qti-contains count it. A correct response that lists a value twice cannot be given with an interaction that selects each choice once; qti-map-response counts a repeated value once.',
    spec: `${INFO_MODEL}: Contains, MapResponse`,
    example: {
      invalid: `<qti-correct-response><qti-value>A</qti-value><qti-value>A</qti-value></qti-correct-response>`,
      valid: `<qti-correct-response><qti-value>A</qti-value></qti-correct-response>`
    }
  },
  {
    code: 'redundant-map-entry',
    title: 'Map entries differ from the default',
    severity: 'info',
    source: 'rule',
    on: ['interaction'],
    description: 'A map entry with the same value as the mapping’s default-value changes nothing.',
    example: {
      invalid: `<qti-mapping default-value="-1">
  <qti-map-entry map-key="A" mapped-value="1"/>
  <qti-map-entry map-key="B" mapped-value="-1"/>
</qti-mapping>`,
      valid: `<qti-mapping default-value="-1">
  <qti-map-entry map-key="A" mapped-value="1"/>
</qti-mapping>`
    }
  },

  // tests ---------------------------------------------------------------------------------------------------------------
  {
    code: 'unknown-item-ref',
    title: 'Item variables refer to item refs in the test',
    severity: 'error',
    source: 'rule',
    on: ['outcome-processing'],
    description: 'Outcome processing reads item variables as ITEMREF.VARIABLE; the item ref must exist in the test.',
    example: {
      invalid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
…
<qti-variable identifier="ITEM1.SCORE"/>`,
      valid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
…
<qti-variable identifier="ITEM-1.SCORE"/>`
    }
  },
  {
    code: 'test-variable-not-in-items',
    title: 'Test-wide lookups find the variable',
    severity: 'warning',
    source: 'rule',
    on: ['outcome-processing'],
    description:
      'qti-test-variables, qti-outcome-maximum and qti-outcome-minimum collect a variable from every item; if no item declares it the result is empty.',
    example: {
      invalid: `<qti-sum><qti-test-variables variable-identifier="Score"/></qti-sum>   <!-- items declare SCORE -->`,
      valid: `<qti-sum><qti-test-variables variable-identifier="SCORE"/></qti-sum>`
    }
  },
  {
    code: 'missing-normal-maximum',
    title: 'Items have a normal-maximum for qti-outcome-maximum',
    severity: 'warning',
    source: 'rule',
    on: ['outcome-processing'],
    description: 'qti-outcome-maximum is NULL when any item’s outcome has no normal-maximum.',
    spec: `${INFO_MODEL}: OutcomeMaximum`,
    example: {
      invalid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float"/>`,
      valid: `<qti-outcome-declaration identifier="SCORE" cardinality="single" base-type="float" normal-maximum="1"/>`
    }
  },
  {
    code: 'unknown-weight',
    title: 'Weights exist',
    severity: 'warning',
    source: 'rule',
    on: ['outcome-processing'],
    description: 'qti-test-variables with a weight-identifier that no item ref defines weighs every item 1.',
    example: {
      invalid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
…
<qti-test-variables variable-identifier="SCORE" weight-identifier="W"/>`,
      valid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml">
  <qti-weight identifier="W" value="2"/>
</qti-assessment-item-ref>
…
<qti-test-variables variable-identifier="SCORE" weight-identifier="W"/>`
    }
  },
  {
    code: 'selection-exceeds-children',
    title: 'Selection fits the section',
    severity: 'error',
    source: 'rule',
    on: ['test-part'],
    description: 'Selecting more children than the section has, without replacement, is impossible.',
    spec: `${INFO_MODEL}: Selection`,
    example: {
      invalid: `<qti-assessment-section identifier="S1" title="Section 1" visible="true">
  <qti-selection select="3"/>
  <qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
  <qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml"/>
</qti-assessment-section>`,
      valid: `<qti-assessment-section identifier="S1" title="Section 1" visible="true">
  <qti-selection select="2"/>
  <qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
  <qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml"/>
</qti-assessment-section>`
    }
  },
  {
    code: 'simultaneous-adaptive-item',
    title: 'No adaptive items in simultaneous mode',
    severity: 'error',
    source: 'rule',
    on: ['test-part'],
    description:
      'In submission-mode simultaneous, responses are processed only at the end of the test part: an item gets one attempt and no feedback, so an adaptive item cannot adapt.',
    spec: `${INFO_MODEL}: TestPart.submissionMode`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="simultaneous">
  …
  <qti-assessment-item-ref identifier="ADAPTIVE-1" href="items/adaptive-1.xml"/>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  …
  <qti-assessment-item-ref identifier="ADAPTIVE-1" href="items/adaptive-1.xml"/>`
    }
  },
  {
    code: 'simultaneous-item-feedback',
    title: 'No item feedback in simultaneous mode',
    severity: 'info',
    source: 'rule',
    on: ['test-part'],
    description: 'In submission-mode simultaneous, item feedback cannot be shown during the test.',
    spec: `${INFO_MODEL}: TestPart.submissionMode`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="simultaneous">
  …
  <qti-assessment-item-ref identifier="ITEM-1" href="items/item-with-feedback.xml"/>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  …
  <qti-assessment-item-ref identifier="ITEM-1" href="items/item-with-feedback.xml"/>`
    }
  },
  {
    code: 'simultaneous-max-attempts',
    title: 'No max-attempts in simultaneous mode',
    severity: 'warning',
    source: 'rule',
    on: ['test-part'],
    description:
      'In submission-mode simultaneous the candidate gets exactly one attempt per item; max-attempts has no effect.',
    spec: `${INFO_MODEL}: ItemSessionControl.maxAttempts`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="nonlinear" submission-mode="simultaneous">
  <qti-item-session-control max-attempts="3"/>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="nonlinear" submission-mode="simultaneous">`
    }
  },
  {
    code: 'simultaneous-allow-skipping',
    title: 'No allow-skipping in simultaneous mode',
    severity: 'warning',
    source: 'rule',
    on: ['test-part'],
    description: 'allow-skipping only applies to submission-mode individual.',
    spec: `${INFO_MODEL}: ItemSessionControl.allowSkipping`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="simultaneous">
  <qti-item-session-control allow-skipping="false"/>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  <qti-item-session-control allow-skipping="false"/>`
    }
  },
  {
    code: 'simultaneous-validate-responses',
    title: 'No validate-responses in simultaneous mode',
    severity: 'warning',
    source: 'rule',
    on: ['test-part'],
    description: 'validate-responses only applies to submission-mode individual.',
    spec: `${INFO_MODEL}: ItemSessionControl.validateResponses`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="simultaneous">
  <qti-item-session-control validate-responses="true"/>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  <qti-item-session-control validate-responses="true"/>`
    }
  },
  {
    code: 'nonlinear-pre-condition',
    title: 'No pre-conditions in nonlinear mode',
    severity: 'warning',
    source: 'rule',
    on: ['test-part'],
    description:
      'In navigation-mode nonlinear, pre-conditions on sections and item refs are ignored; only test part pre-conditions apply.',
    spec: `${INFO_MODEL}: PreCondition`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="nonlinear" submission-mode="individual">
  <qti-assessment-section identifier="S1" title="Section 1" visible="true">
    <qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml">
      <qti-pre-condition>…</qti-pre-condition>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  <qti-assessment-section identifier="S1" title="Section 1" visible="true">
    <qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml">
      <qti-pre-condition>…</qti-pre-condition>`
    }
  },
  {
    code: 'nonlinear-branch-rule',
    title: 'No branch rules in nonlinear mode',
    severity: 'warning',
    source: 'rule',
    on: ['test-part'],
    description:
      'In navigation-mode nonlinear, branch rules on sections and item refs are ignored; only test part branch rules apply.',
    spec: `${INFO_MODEL}: BranchRule`,
    example: {
      invalid: `<qti-test-part identifier="P1" navigation-mode="nonlinear" submission-mode="individual">
  …
    <qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml">
      <qti-branch-rule target="ITEM-3">…</qti-branch-rule>`,
      valid: `<qti-test-part identifier="P1" navigation-mode="linear" submission-mode="individual">
  …
    <qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml">
      <qti-branch-rule target="ITEM-3">…</qti-branch-rule>`
    }
  },
  {
    code: 'branch-rule-unknown-target',
    title: 'Branch targets exist',
    severity: 'error',
    source: 'rule',
    on: ['test-part'],
    description:
      'A branch rule on an item ref or section jumps to a later item ref or section of the same test part, or to EXIT_SECTION, EXIT_TESTPART or EXIT_TEST. A branch rule on a test part targets another test part.',
    spec: `${INFO_MODEL}: BranchRule`,
    example: {
      invalid: `<qti-branch-rule target="ITEM-9">…</qti-branch-rule>`,
      valid: `<qti-branch-rule target="EXIT_TESTPART">…</qti-branch-rule>`
    }
  },
  {
    code: 'branch-rule-backward',
    title: 'Branch rules jump forward',
    severity: 'error',
    source: 'rule',
    on: ['test-part'],
    description: 'Branch targets must come later in the test part; jumping back would create a loop.',
    spec: `${INFO_MODEL}: BranchRule`,
    example: {
      invalid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml"/>
<qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml">
  <qti-branch-rule target="ITEM-3">…</qti-branch-rule>
</qti-assessment-item-ref>
<qti-assessment-item-ref identifier="ITEM-3" href="items/item-3.xml"/>`,
      valid: `<qti-assessment-item-ref identifier="ITEM-1" href="items/item-1.xml">
  <qti-branch-rule target="ITEM-3">…</qti-branch-rule>
</qti-assessment-item-ref>
<qti-assessment-item-ref identifier="ITEM-2" href="items/item-2.xml"/>`
    }
  },
  {
    code: 'adaptive-max-attempts',
    title: 'No max-attempts on adaptive items',
    severity: 'info',
    source: 'rule',
    on: ['test-part'],
    description: 'max-attempts is ignored for adaptive items: completionStatus decides when they end.',
    spec: `${INFO_MODEL}: ItemSessionControl.maxAttempts`,
    example: {
      invalid: `<qti-assessment-item-ref identifier="ADAPTIVE-1" href="items/adaptive-1.xml">
  <qti-item-session-control max-attempts="3"/>
</qti-assessment-item-ref>`,
      valid: `<qti-assessment-item-ref identifier="ADAPTIVE-1" href="items/adaptive-1.xml"/>`
    }
  }
];

/** Every check, by code. */
export const QTI_CHECKS: Record<string, QtiCheckDefinition> = Object.fromEntries(checks.map(c => [c.code, c]));

/** Notices that are reported as issues but are not checks themselves. */
export const QTI_CHECK_NOTICES = new Set(['xsd-unavailable']);
