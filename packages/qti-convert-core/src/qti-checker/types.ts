export type QtiCheckSeverity = 'error' | 'warning' | 'info';

const SEVERITY_RANK: Record<QtiCheckSeverity, number> = { info: 0, warning: 1, error: 2 };

/** Whether an issue of `severity` is reported at log level `level`. */
export const isAtLevel = (severity: QtiCheckSeverity, level: QtiCheckSeverity) =>
  SEVERITY_RANK[severity] >= SEVERITY_RANK[level];

/** The most severe of the given severities, or undefined for none. */
export const worstSeverity = (severities: Iterable<QtiCheckSeverity>): QtiCheckSeverity | undefined => {
  let worst: QtiCheckSeverity | undefined;
  for (const severity of severities) if (!worst || SEVERITY_RANK[severity] > SEVERITY_RANK[worst]) worst = severity;
  return worst;
};

/** Where an issue comes from: XML parsing, the XSD, or a QTI rule the XSD cannot express. */
export type QtiCheckSource = 'xml' | 'xsd' | 'rule' | 'reference';

/** The source lines around an issue. */
export interface QtiCheckSnippet {
  /** Line number of the first line of `code`; absent when the document was upgraded from QTI 2.x in memory. */
  line?: number;
  code: string;
  /** Line the issue is on (within the source), to highlight. */
  highlight?: number;
}

export interface QtiCheckIssue {
  /** Stable code, e.g. `simultaneous-adaptive-item`; see `QTI_CHECKS` for its title, explanation and examples. */
  code: string;
  severity: QtiCheckSeverity;
  source: QtiCheckSource;
  message: string;
  /** Package path of the file the issue is in. */
  file?: string;
  line?: number;
  /** Identifier of the element the issue is about (item, item ref, interaction, ...). */
  identifier?: string;
  /** Id of the `QtiCheckTarget` (interaction, item, test part, ...) the issue belongs to. */
  target?: string;
  /** The markup where it goes wrong. */
  snippet?: QtiCheckSnippet;
}

/** The kinds of things checks run on. A document has exactly one of item, test, stimulus, manifest or file. */
export type QtiCheckTargetKind =
  | 'package'
  | 'item'
  | 'test'
  | 'stimulus'
  | 'manifest'
  | 'file'
  | 'interaction'
  | 'response-processing'
  | 'test-part'
  | 'outcome-processing';

/** Something the checks ran on, with the checks that applied to it. Targets form a tree through `parent`. */
export interface QtiCheckTarget {
  /** Unique in the report: `package`, the file path for a document, `path#kind:identifier` below that. */
  id: string;
  kind: QtiCheckTargetKind;
  label: string;
  parent?: string;
  file?: string;
  identifier?: string;
  /** Element name, e.g. `qti-choice-interaction`. */
  element?: string;
  /** Short facts about the target, e.g. the response's cardinality and base-type or a test part's modes. */
  description?: string;
  line?: number;
  endLine?: number;
  /** Codes of the checks that ran on this target (failed or passed). */
  checks: string[];
}

export interface QtiCheckReport {
  /** True when there are no issues with severity `error`. */
  valid: boolean;
  issues: QtiCheckIssue[];
  /** Counts per severity. */
  counts: Record<QtiCheckSeverity, number>;
  /** What was checked; use `checkResults` for pass / fail per target and check. */
  targets: QtiCheckTarget[];
  /** Codes of checks that did not run (XSD turned off or unavailable, references or rules turned off). */
  skipped: string[];
}

export const createReport = (
  issues: QtiCheckIssue[],
  targets: QtiCheckTarget[] = [],
  skipped: string[] = []
): QtiCheckReport => {
  const counts: Record<QtiCheckSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity]++;
  return { valid: counts.error === 0, issues, counts, targets, skipped };
};
