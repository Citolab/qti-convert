#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { checkQtiPackage, type QtiCheckReport, type QtiCheckSeverity } from '@citolab/qti-convert/qti-checker';

// Usage: qti-check-pkg <package.zip | folder-with-zips> [options]
//   --level=error|warning|info     lowest severity to report (default info); --errors-only is --level=error
//   --severity=code:level,...      change the severity of issue codes; level error, warning, info or off
//   --no-xsd                       skip XSD validation
//   --json                         print the reports as JSON
// Exits with 1 when any package has an error.

const USAGE =
  'Usage: qti-check-pkg <package.zip | folder> [--level=error|warning|info] [--severity=code:level,...] [--no-xsd] [--json]';
const LEVELS = ['error', 'warning', 'info'];

const args = process.argv.slice(2);
const inputPath = args.find(arg => !arg.startsWith('--'));
const flags = new Set(args.filter(arg => arg.startsWith('--') && !arg.includes('=')));
const option = (name: string) =>
  args
    .filter(arg => arg.startsWith(`--${name}=`))
    .map(arg => arg.slice(name.length + 3))
    .join(',');

const fail = (message: string) => {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
};

if (!inputPath) fail('Please provide a QTI .zip file or a folder with .zip files.');

const level = (option('level') || (flags.has('--errors-only') ? 'error' : 'info')) as QtiCheckSeverity;
if (!LEVELS.includes(level)) fail(`Unknown level "${level}".`);

const severity: Record<string, QtiCheckSeverity | 'off'> = {};
for (const entry of option('severity').split(',').filter(Boolean)) {
  const [code, value] = entry.split(':');
  if (!code || ![...LEVELS, 'off'].includes(value)) fail(`Invalid --severity entry "${entry}", expected code:level.`);
  severity[code] = value as QtiCheckSeverity | 'off';
}

const print = (zipPath: string, report: QtiCheckReport) => {
  const { error, warning, info } = report.counts;
  console.log(`${zipPath}: ${error} error(s), ${warning} warning(s), ${info} info`);
  for (const issue of report.issues) {
    const where = issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''} ` : '';
    console.log(`  ${issue.severity.padEnd(7)} ${where}[${issue.code}] ${issue.message}`);
  }
};

try {
  if (!existsSync(inputPath!)) throw new Error(`Input path does not exist: ${inputPath}`);
  const zipPaths = statSync(inputPath!).isDirectory()
    ? readdirSync(inputPath!)
        .filter(name => name.toLowerCase().endsWith('.zip'))
        .map(name => path.join(inputPath!, name))
    : [inputPath!];

  const reports: Record<string, QtiCheckReport> = {};
  for (const zipPath of zipPaths) {
    const report = await checkQtiPackage(readFileSync(zipPath), { xsd: !flags.has('--no-xsd'), level, severity });
    reports[zipPath] = report;
    if (!flags.has('--json')) print(zipPath, report);
  }
  if (flags.has('--json')) console.log(JSON.stringify(reports, null, 2));
  process.exit(Object.values(reports).every(report => report.valid) ? 0 : 1);
} catch (error) {
  console.error(error);
  process.exit(1);
}
