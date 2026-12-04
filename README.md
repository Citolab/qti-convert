# qti-convert

Monorepo for QTI conversion, transformation, browser import, and TAO PCI support.

Published packages:

- `@citolab/qti-convert`: core conversion and transformation APIs
- `@citolab/qti-convert-cli`: command line tools
- `@citolab/qti-browser-import`: browser-side QTI package import and cache URL rewriting
- `@citolab/qti-convert-local-ai`: browser-side CSV/XLSX to QTI package conversion helpers
- `@citolab/qti-convert-export`: QTI package → Word (`.docx`) / PDF export for paper use
- `@citolab/qti-convert-tao-pci`: TAO PCI conversion helpers

## Install

Install the package you need:

```sh
npm install @citolab/qti-convert
npm install @citolab/qti-convert-cli
npm install @citolab/qti-browser-import
npm install @citolab/qti-convert-local-ai
npm install @citolab/qti-convert-tao-pci
npm install @citolab/qti-convert-export
```

## Export to Word / PDF

```sh
npx --package=@citolab/qti-convert-cli qti-export-docx yourpackage.zip -o toets.docx
npx --package=@citolab/qti-convert-cli qti-export-docx yourpackage.zip --pdf -o toets.pdf
```

See [`packages/qti-convert-export/README.md`](packages/qti-convert-export/README.md) for the library API (browser + Node), including Wikiwijs “Download Word” integration notes.

## CLI

CLI commands are published by `@citolab/qti-convert-cli`.

#### Converting a zip file

```sh
npx --package=@citolab/qti-convert-cli qti-convert-pkg yourpackage.zip
```

#### Converting all zip files in a folder

```sh
npx --package=@citolab/qti-convert-cli qti-convert-pkg /path/to/folder-with-zips
```

#### Converting a folder

```sh
npx --package=@citolab/qti-convert-cli qti-convert-folder yourfolder
```

#### Removing media files

```sh
npx --package=@citolab/qti-convert-cli qti-strip-media-pkg yourpackage.zip
```

With file type and size filters:

```sh
npx --package=@citolab/qti-convert-cli qti-strip-media-pkg yourpackage.zip audio,.css,300kb
```

#### Creating an assessment test

```sh
npx --package=@citolab/qti-convert-cli qti-create-assessment yourfolder
```

#### Creating or updating a manifest

```sh
npx --package=@citolab/qti-convert-cli qti-create-manifest yourfolder
```

#### Checking a package

Checks XSD, file references and QTI rules the schema can't express (for example an adaptive item in a test part
with `submission-mode="simultaneous"`). Exits with 1 when a package has errors.

```sh
npx --package=@citolab/qti-convert-cli qti-check-pkg yourpackage.zip
npx --package=@citolab/qti-convert-cli qti-check-pkg /path/to/folder-with-zips --errors-only
```

Options:

- `--level=error|warning|info`: lowest severity to report, like a log level (default `info`; `--errors-only` is
  `--level=error`)
- `--severity=code:level,...`: change the severity of issue codes, or turn them `off`, e.g.
  `--severity=numeric-type-mismatch:error,redundant-default-attribute:off`
- `--no-xsd`: skip schema validation
- `--json`: print the reports as JSON

## Core API

The `@citolab/qti-convert` package exports these entry points:

- `@citolab/qti-convert/qti-convert`
- `@citolab/qti-convert/qti-convert-node`
- `@citolab/qti-convert/qti-transformer`
- `@citolab/qti-convert/qti-loader`
- `@citolab/qti-convert/qti-helper`
- `@citolab/qti-convert/qti-helper-node`
- `@citolab/qti-convert/qti-checker`

#### Convert a QTI 2.x XML string to QTI 3

```ts
import { convertQti2toQti3 } from '@citolab/qti-convert/qti-convert';

const qti2Xml = '<qti-assessment-item ...>...</qti-assessment-item>';
const qti3Xml = await convertQti2toQti3(qti2Xml);
```

#### Convert a zipped QTI package stream in Node.js

```ts
import { convertPackageStream } from '@citolab/qti-convert/qti-convert-node';
import { createReadStream, writeFileSync } from 'node:fs';
import * as unzipper from 'unzipper';

const inputZipStream = createReadStream('path/to/qti2.zip').pipe(unzipper.Parse({ forceStream: true }));
const outputBuffer = await convertPackageStream(inputZipStream);
writeFileSync('path/to/qti3.zip', outputBuffer);
```

#### Convert a local QTI package file in Node.js

```ts
import { convertPackageFile } from '@citolab/qti-convert/qti-convert-node';

await convertPackageFile('path/to/qti2-package.zip', 'path/to/qti3-package.zip');
```

#### Transform QTI XML

```ts
import { qtiTransform } from '@citolab/qti-convert/qti-transformer';

const transformedXml = qtiTransform('<qti-assessment-item ...>...</qti-assessment-item>')
  .stripStylesheets()
  .objectToImg()
  .customTypes()
  .xml();
```

#### Inline a custom response processing template

QTI lets `qti-response-processing` point at an external template through `template` /
`template-location`. Players such as `@citolab/qti-components` only implement the IMS supplied
templates natively, and fetching a template while scoring would mean a request per item per
candidate. `inlineResponseProcessingTemplate` resolves the reference once — at import or
conversion time — and writes the rules into the item, so the delivered QTI is self-contained.

```ts
import { qtiTransform } from '@citolab/qti-convert/qti-transformer';

// default resolver: fetch() the template url
const transformedXml = (
  await qtiTransform(itemXml).inlineResponseProcessingTemplate({
    baseUrl: 'https://example.com/package/items/'
  })
).xml();

// or resolve from wherever the templates live (zip entry, database, file system, ...)
const fromPackage = (
  await qtiTransform(itemXml).inlineResponseProcessingTemplate(async url => templatesByPath.get(url) ?? null)
).xml();
```

`template-location` is tried first because it is the resolvable url; the `template` identifier is
only a fallback, since a delivery engine is not expected to resolve that URI over the web.
Options:

| Option                     | Default         | Description                                                           |
| -------------------------- | --------------- | --------------------------------------------------------------------- |
| `baseUrl`                  | –               | Base used to resolve relative template references.                    |
| `includeStandardTemplates` | `false`         | Also inline `match_correct`, `map_response` and `map_response_point`. |
| `standardTemplates`        | the three above | Template names treated as natively supported.                         |
| `overwriteExistingRules`   | `false`         | Inline even when the element already contains response rules.         |
| `keepTemplateAttributes`   | `false`         | Keep `template` / `template-location` after inlining.                 |
| `cache`                    | `true`          | Cache resolved templates in `sessionStorage` when available.          |

After inlining, the `template` and `template-location` attributes are removed — otherwise a player
that recognises the attribute would clear the rules again.

#### Check a package before import

```ts
import { checkQtiPackage, checkQtiPackageFiles, checkQtiXml } from '@citolab/qti-convert/qti-checker';

const report = await checkQtiPackage(zipBlobOrBytes);
// { valid, counts: { error, warning, info }, issues: [{ code, severity, source, message, file, line, identifier, target, snippet }],
//   targets: [{ id, kind, label, parent, checks }], skipped: [codes] }
```

Works in Node and the browser. It checks:

- **XSD**: the official QTI 3 (and 2.1 / 2.2) schemas via `xmllint-wasm`. The schema is fetched once and its
  annotations stripped (18.7 MB → 0.6 MB). purl.imsglobal.org allows CORS for the QTI 3 XSD; the QTI 2.x XSDs don't,
  so in a browser pass `xsd: { schemas: { [namespace]: urlOrXsdText } }` to validate those. If a schema can't be
  loaded you get an `xsd-unavailable` info, not an error. `xsd: false` skips this step. Extension schemas that a
  document points to with `xsi:schemaLocation` and that are in the package (such as a vendor `dep_extension.xsd` for
  elements in `qti-companion-materials-info`) are validated along; schemas outside the package are not fetched.
- **References**: files that are missing, or present only under another path or with different upper/lower case.
- **Item rules**: undeclared responses and variables, base-type / cardinality that don't fit the interaction, more
  selections than the response can hold, min above max, correct responses that are not a choice, scoring that needs a
  correct response or mapping that isn't there, an adaptive item that never sets `completionStatus`.
- **Test rules** (QTI 3 info model 2.8.2 / 2.8.3): an adaptive item in a `simultaneous` part (error), and
  `max-attempts`, `allow-skipping="false"` or `validate-responses="true"` there (they have no effect); pre-conditions and
  branch rules on sections and item refs in a `nonlinear` part (they're ignored); branch rules that jump backwards or to
  an unknown target; selections larger than the section; duplicate identifiers.
- **Response, outcome and template processing**: operands of the wrong base-type or cardinality (`qti-gt` on an
  identifier, `qti-match` of an identifier with a string), assignments of the wrong type (float into integer is an
  error and integer into float a warning, because the spec doesn't convert numbers implicitly), literals that aren't
  valid for their base-type, and identifiers compared with a response that are not among its choices (they never match).
  In tests, `REF.VAR` must name an item ref in the test and a variable that item declares; `qti-test-variables` and
  `qti-outcome-maximum` must find the variable in the items (and `normal-maximum` for the latter).
- **Logic and usage**: rules after `qti-exit-response`, assignments overwritten before they're read, constant
  conditions, empty branches; responses not bound or not used in scoring, outcomes that are read but never set (always
  NULL) or never used, and feedback whose identifier the outcome never gets. Also correct responses with more or fewer
  values than the interaction allows, mapping bounds that exclude each other and duplicate map keys.
- **Redundant markup** (info): attributes that repeat the spec default (one line per file), item-session-control that
  repeats what it inherits, empty prompts / rubric blocks / feedback / processing, empty sections (warning), duplicate
  stylesheets and values, map entries equal to the default, and a response processing template next to inline rules
  (the inline rules win, so the template is unused).

QTI 2.x documents are upgraded in memory to run the same rules (those issues have no line number).

Choose how much feedback you get with `level`, like a log level, and adjust single checks with `severity` (applied
first, so it also decides `valid`):

```ts
const report = await checkQtiPackage(zip, {
  level: 'warning', // 'error' | 'warning' | 'info' (default)
  severity: {
    'numeric-type-mismatch': 'error', // stricter than the default
    xsd: 'warning', // schema errors no longer make the package invalid
    'redundant-default-attribute': 'off'
  }
});
```

`ignore: [codes]` is the same as setting those codes to `'off'`. To change the level of a report without checking
again, use `filterReport(report, { level, severity, ignore })`.

**Pass / fail per interaction.** Besides the issues, the report lists what was checked as `targets`: the package, each
document, and inside documents every interaction, the response and outcome processing and every test part. Each target
lists the codes of the checks that apply to it (a choice interaction gets the choice checks, a simultaneous test part
the simultaneous checks), and each issue says which target it belongs to (`issue.target`) and carries the markup where
it goes wrong (`issue.snippet`: the source lines, with the line to highlight). `checkResults` turns that into pass /
fail / skipped per target and check; a failure inside an interaction also fails its item. `QTI_CHECKS` describes every
check: title, explanation, where the rule comes from, and a QTI example of the problem and the fix.

```ts
import { checkResults, QTI_CHECKS } from '@citolab/qti-convert/qti-checker';

for (const result of checkResults(report)) {
  // { target: 'items/item-1.xml#interaction:RESPONSE', check: 'max-choices-cardinality', status: 'fail', issues: [...] }
  const { title, example } = QTI_CHECKS[result.check];
}
```

`@citolab/qti-browser-import` runs the checker when you pass `check: true` to `importQtiPackage` /
`prepareQtiPackage`, and returns the report as `checkReport`.

#### Generate an assessment and manifest in Node.js

```ts
import { createOrCompleteManifest, createAssessmentTest } from '@citolab/qti-convert/qti-helper-node';

const manifest = await createOrCompleteManifest('path/to/qti-folder');
const assessmentTest = await createAssessmentTest('path/to/qti-folder');
```

#### Get all resources in Node.js

```ts
import { getAllResourcesRecursively, QtiResource } from '@citolab/qti-convert/qti-helper-node';

const allResources: QtiResource[] = [];
getAllResourcesRecursively(allResources, 'path/to/qti-folder');
```

## Browser Import

`@citolab/qti-browser-import` provides browser-side package import helpers, package cache utilities, PCI path normalization, and QTI upgrader stylesheet helpers.

## Browser Spreadsheet Import

`@citolab/qti-convert-local-ai` provides browser-side CSV/XLSX parsing, LLM mapping helpers, and deterministic QTI 3.0 package generation.

## TAO PCI

`@citolab/qti-convert-tao-pci` provides TAO-specific PCI conversion helpers and bundled runtime assets.

## License

GPL-3.0-only. See [LICENSE](./LICENSE). Versions up to 0.7.0 were published under Apache-2.0.
