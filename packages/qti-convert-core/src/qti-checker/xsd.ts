import type { QtiCheckIssue } from './types';

// XSD validation with xmllint compiled to WebAssembly (xmllint-wasm), so it runs the same in Node and the browser.
// The official schemas are fetched once per schema URL and prepared:
// - xs:annotation is stripped (the QTI 3 XSD shrinks from 18.7 MB to ~0.6 MB, and compiles in ~0.1 s);
// - xml.xsd is replaced by a local copy, MathML / SSML / XInclude / APIP imports by lax stubs, so the QTI part
//   is checked strictly without fetching (and compiling) those schemas.
// purl.imsglobal.org serves the QTI 3 XSD with CORS; the QTI 2.x XSDs on www.imsglobal.org do not, so in a
// browser pass `schemas` to load those from somewhere else.

export const QTI3_NAMESPACE = 'http://www.imsglobal.org/xsd/imsqtiasi_v3p0';
export const QTI21_NAMESPACE = 'http://www.imsglobal.org/xsd/imsqti_v2p1';
export const QTI22_NAMESPACE = 'http://www.imsglobal.org/xsd/imsqti_v2p2';

export const QTI3_XSD_URL = 'https://purl.imsglobal.org/spec/qti/v3p0/schema/xsd/imsqti_asiv3p0p1_v1p0.xsd';
export const QTI21_XSD_URL = 'https://www.imsglobal.org/xsd/qti/qtiv2p1/imsqti_v2p1p2.xsd';
export const QTI22_XSD_URL = 'https://www.imsglobal.org/xsd/qti/qtiv2p2/imsqti_v2p2p3.xsd';

/** Schema per root-element namespace: a URL to fetch, or the XSD text itself. */
export const DEFAULT_QTI_SCHEMAS: Record<string, string> = {
  [QTI3_NAMESPACE]: QTI3_XSD_URL,
  [QTI21_NAMESPACE]: QTI21_XSD_URL,
  [QTI22_NAMESPACE]: QTI22_XSD_URL
};

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** The attributes of the W3C xml.xsd, so the schema needs no network for it. */
const XML_XSD = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="${XML_NAMESPACE}" xml:lang="en">
  <xs:attribute name="lang"><xs:simpleType><xs:union memberTypes="xs:language"><xs:simpleType><xs:restriction base="xs:string"><xs:enumeration value=""/></xs:restriction></xs:simpleType></xs:union></xs:simpleType></xs:attribute>
  <xs:attribute name="space"><xs:simpleType><xs:restriction base="xs:NCName"><xs:enumeration value="default"/><xs:enumeration value="preserve"/></xs:restriction></xs:simpleType></xs:attribute>
  <xs:attribute name="base" type="xs:anyURI"/>
  <xs:attribute name="id" type="xs:ID"/>
  <xs:attributeGroup name="specialAttrs"><xs:attribute ref="xml:base"/><xs:attribute ref="xml:lang"/><xs:attribute ref="xml:space"/><xs:attribute ref="xml:id"/></xs:attributeGroup>
</xs:schema>`;

const laxSchema = (namespace: string, elements: string[]) => `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="${namespace}" elementFormDefault="qualified">
${elements
  .map(
    name =>
      `<xs:element name="${name}"><xs:complexType mixed="true"><xs:sequence><xs:any processContents="skip" minOccurs="0" maxOccurs="unbounded"/></xs:sequence><xs:anyAttribute processContents="skip"/></xs:complexType></xs:element>`
  )
  .join('\n')}
</xs:schema>`;

interface XmllintFile {
  fileName: string;
  contents: string;
}
interface XmllintResult {
  valid: boolean;
  errors: ReadonlyArray<{ rawMessage: string; message: string; loc: null | { fileName: string; lineNumber: number } }>;
  rawOutput: string;
}
/** The `validateXML` function of xmllint-wasm. */
export type XmllintValidate = (options: {
  xml: XmllintFile[];
  schema: XmllintFile;
  preload: XmllintFile[];
  maxMemoryPages?: number;
}) => Promise<XmllintResult>;

export interface PreparedSchema {
  schema: XmllintFile;
  preload: XmllintFile[];
}

/**
 * Strips annotations and replaces imports by local files: xml.xsd by a local copy, anything else by a lax stub.
 * `name` prefixes the file names, so several prepared schemas can be loaded together. Exported for tests.
 */
export const prepareSchema = (xsd: string, name = 'qti'): PreparedSchema => {
  let schema = xsd.replace(/<xs:annotation\b[\s\S]*?<\/xs:annotation>/g, '');
  const preload: XmllintFile[] = [];
  for (const [statement, namespace, location] of schema.matchAll(
    /<xs:import\s+namespace="([^"]+)"\s+schemaLocation="([^"]+)"\s*\/>/g
  )) {
    let fileName: string;
    if (namespace === XML_NAMESPACE) {
      fileName = 'xml.xsd';
      preload.push({ fileName, contents: XML_XSD });
    } else {
      fileName = `${name === 'qti' ? '' : `${name}-`}import-${preload.length}.xsd`;
      // stub every element the schema references in this namespace
      const prefixes = [...schema.matchAll(/xmlns:([\w-]+)="([^"]+)"/g)].filter(m => m[2] === namespace).map(m => m[1]);
      const elements = [
        ...new Set(prefixes.flatMap(p => [...schema.matchAll(new RegExp(`ref="${p}:([\\w-]+)"`, 'g'))].map(m => m[1])))
      ];
      preload.push({ fileName, contents: laxSchema(namespace, elements.length ? elements : ['unused']) });
    }
    schema = schema.replace(statement, statement.replace(location, fileName));
  }
  // remote includes can't be loaded (and are not fetched): drop them
  schema = schema.replace(/<xs:include\s+schemaLocation="[^"]*"\s*\/>/g, '');
  return { schema: { fileName: `${name}.xsd`, contents: schema }, preload };
};

/** A schema that loads `qti.xsd` and extension schemas side by side, so wildcards find the extension elements. */
const combine = (main: PreparedSchema, namespace: string, extensions: XsdExtension[]): PreparedSchema => {
  const parts = extensions.map((extension, i) => ({ extension, prepared: prepareSchema(extension.xsd, `ext-${i}`) }));
  const files = new Map<string, XmllintFile>();
  for (const file of [
    main.schema,
    ...main.preload,
    ...parts.flatMap(p => [p.prepared.schema, ...p.prepared.preload])
  ]) {
    files.set(file.fileName, file);
  }
  const imports = [
    `<xs:import namespace="${namespace}" schemaLocation="${main.schema.fileName}"/>`,
    ...parts.map(
      p => `<xs:import namespace="${p.extension.namespace}" schemaLocation="${p.prepared.schema.fileName}"/>`
    )
  ];
  return {
    schema: {
      fileName: 'combined.xsd',
      contents: `<?xml version="1.0"?>\n<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">\n${imports.join('\n')}\n</xs:schema>`
    },
    preload: [...files.values()]
  };
};

export interface XsdValidatorOptions {
  /** Schema per root namespace (URL or XSD text). Default DEFAULT_QTI_SCHEMAS. */
  schemas?: Record<string, string>;
  /** fetch used to download schemas. Default globalThis.fetch. */
  fetch?: (url: string) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
  /** xmllint-wasm's validateXML; default a dynamic import of xmllint-wasm. */
  xmllint?: XmllintValidate;
  /** Max wasm memory in 64 KiB pages. Default 8192 (512 MiB). */
  maxMemoryPages?: number;
}

/** An extension schema the document points to with xsi:schemaLocation, for elements in a non-QTI namespace. */
export interface XsdExtension {
  namespace: string;
  xsd: string;
}

export interface XsdInputFile {
  path: string;
  xml: string;
  /** Namespace of the root element. */
  namespace: string;
  /** Extension schemas from the package (QTI allows elements of other namespaces in some places). */
  extensions?: XsdExtension[];
}

/** Validates XML files against an XSD and returns issues. */
export type XsdValidator = (files: XsdInputFile[]) => Promise<QtiCheckIssue[]>;

const schemaCache = new Map<string, Promise<PreparedSchema>>();

const loadXmllint = async (): Promise<XmllintValidate> => {
  const mod = (await import('xmllint-wasm')) as unknown as {
    validateXML?: XmllintValidate;
    default?: { validateXML: XmllintValidate };
  };
  const validate = mod.validateXML ?? mod.default?.validateXML;
  if (!validate) throw new Error('xmllint-wasm has no validateXML export');
  return validate;
};

/** Creates an XSD validator backed by xmllint-wasm. Files whose root namespace has no schema are skipped. */
export const createXsdValidator = (options: XsdValidatorOptions = {}): XsdValidator => {
  const schemas = options.schemas ?? DEFAULT_QTI_SCHEMAS;
  const doFetch = options.fetch ?? ((url: string) => globalThis.fetch(url));
  let xmllint: Promise<XmllintValidate> | undefined;

  const getSchema = (source: string) => {
    const isUrl = !source.trimStart().startsWith('<');
    const key = isUrl ? source : `inline:${source.length}:${source.slice(0, 200)}`;
    let cached = schemaCache.get(key);
    if (!cached) {
      cached = (async () => {
        if (!isUrl) return prepareSchema(source);
        const response = await doFetch(source);
        if (!response.ok) throw new Error(`${source}: HTTP ${response.status}`);
        return prepareSchema(await response.text());
      })();
      cached.catch(() => schemaCache.delete(key));
      schemaCache.set(key, cached);
    }
    return cached;
  };

  return async files => {
    const issues: QtiCheckIssue[] = [];
    // one run per root namespace and set of extension schemas
    const groups = new Map<string, XsdInputFile[]>();
    for (const file of files) {
      if (!schemas[file.namespace]) continue;
      const extensions = (file.extensions ?? []).map(e => `${e.namespace}:${e.xsd.length}`).sort();
      const key = [file.namespace, ...extensions].join('|');
      groups.set(key, [...(groups.get(key) ?? []), file]);
    }
    for (const group of groups.values()) {
      const { namespace, extensions = [] } = group[0];
      let prepared: PreparedSchema;
      let validate: XmllintValidate;
      try {
        const main = await getSchema(schemas[namespace]);
        prepared = extensions.length ? combine(main, namespace, extensions) : main;
        validate = await (xmllint ??= options.xmllint ? Promise.resolve(options.xmllint) : loadXmllint());
      } catch (error) {
        issues.push({
          code: 'xsd-unavailable',
          severity: 'info',
          source: 'xsd',
          message: `XSD validation skipped for ${namespace}: ${error instanceof Error ? error.message : String(error)}`
        });
        continue;
      }
      // emscripten's file system has no folders: use flat names and map them back
      const pathByName = new Map<string, string>();
      const xml = group.map((file, i) => {
        const fileName = `doc-${i}.xml`;
        pathByName.set(fileName, file.path);
        return { fileName, contents: file.xml };
      });
      const result = await validate({
        xml,
        schema: prepared.schema,
        preload: prepared.preload,
        maxMemoryPages: options.maxMemoryPages ?? 8192
      });
      if (result.valid) continue;
      for (const error of result.errors) {
        if (/ fails to validate$/.test(error.rawMessage)) continue;
        const file = error.loc ? pathByName.get(error.loc.fileName) : undefined;
        issues.push({
          code: 'xsd',
          severity: 'error',
          source: 'xsd',
          message: error.message
            .replace(/^Schemas validity error : /, '')
            .replace(/\{http:\/\/www\.imsglobal\.org\/xsd\/[^}]+\}/g, '')
            .trim(),
          file,
          line: error.loc?.lineNumber
        });
      }
    }
    return issues;
  };
};
