import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = (url) => JSON.parse(readFileSync(url, 'utf8'));
const root = new URL('../../', import.meta.url);
const expected = read(new URL('tests/e2e/fixtures/browser-inventory.json', root));
const key = (x) => JSON.stringify([x.project, x.file, x.title]);
const expectedKeys = expected.map(key).sort();
const counts = Object.fromEntries(['mock', 'guarded-http'].map(project => [project, expected.filter(x => x.project === project).length]));
if (expected.length !== 66 || counts.mock !== 27 || counts['guarded-http'] !== 39 || new Set(expectedKeys).size !== 66) throw new Error('Browser identity inventory changed (63 retained + 2 WP5 + 1 WP6)');
for (const fixture of read(new URL('tests/e2e/fixtures/finance/provenance.json', root))) {
  const actual = createHash('sha256').update(readFileSync(new URL('tests/e2e/fixtures/finance/' + fixture.file, root))).digest('hex');
  if (actual !== fixture.sha256) throw new Error(`Synthetic fixture integrity mismatch: ${fixture.file}`);
}
const [mode, path, output] = process.argv.slice(2);
if (mode === '--fixtures') {
  console.log('Seven retained synthetic fixture identities verified.');
} else {
  if (!['--list', '--results'].includes(mode) || !path) throw new Error('Expected --list or --results and a Playwright JSON report');
  const report = read(path), actual = [];
  function visit(suite, parents = []) {
    for (const spec of suite.specs ?? []) for (const test of spec.tests) {
      actual.push({ project: test.projectName, file: spec.file, title: [...parents, spec.title].join(' › '), test });
    }
    for (const child of suite.suites ?? []) visit(child, [...parents, child.title]);
  }
  for (const suite of report.suites) visit(suite);
  if (JSON.stringify(actual.map(key).sort()) !== JSON.stringify(expectedKeys)) throw new Error('Missing, duplicate, or unexpected browser test identities');
  if (report.errors?.length) throw new Error('Browser report contains global errors');
  if (mode === '--results') {
    if (report.stats.expected !== 66 || ['unexpected', 'flaky', 'skipped'].some(k => report.stats[k] !== 0)) throw new Error('Browser campaign must pass all 66 cases without skips or flaky passes');
    for (const row of actual) {
      const t = row.test;
      if (t.expectedStatus !== 'passed' || t.status !== 'expected' || t.results.length !== 1 || t.results[0].status !== 'passed' || t.results[0].retry !== 0) throw new Error(`Non-clean browser acceptance: ${key(row)}`);
    }
  }
  const summary = { mode, counts, total: actual.length, identities: actual.map(({test, ...identity}) => ({...identity, ...(mode === '--results' ? {status:test.results[0].status,durationMs:test.results[0].duration} : {})})) };
  if (output) writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
  console.log(`Browser identities verified: ${counts.mock} mock + ${counts['guarded-http']} guarded HTTP = ${actual.length}; ${mode === '--results' ? 'all passed once, no retries or skips' : 'complete discovery'}.`);
}
