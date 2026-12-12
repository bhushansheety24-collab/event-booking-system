// Builds docs/test-results.json, docs/test-cases.md, and docs/test-report.html.
//
//   node docs/scripts/build-report.mjs
//
// Every automated status is derived from raw evidence produced by real runs:
//   docs/evidence/vitest-results.json  (npx vitest run --reporter=json)
//   docs/evidence/e2e-results.json     (node tests/e2e/frontend.e2e.mjs)
//   other files in docs/evidence/      (logs and JSON from audit, scan, and integrity runs)
// The build stops with an error if a referenced test or evidence file is missing,
// so a case can never be reported without the evidence behind it.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { categories, cases, defects, observations } from './test-catalog.mjs';

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(DOCS, '..');
const read = (rel) => fs.readFileSync(path.join(DOCS, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const vitest = readJson('evidence/vitest-results.json');
const e2e = readJson('evidence/e2e-results.json');
const gates = readJson('evidence/quality-gates.json');

const assertions = vitest.testResults.flatMap((file) => {
  const rel = path.relative(ROOT, path.resolve(ROOT, file.name)).split(path.sep).join('/');
  return file.assertionResults.map((a) => ({ file: rel, title: a.title, status: a.status, durationMs: Math.round(a.duration ?? 0), failureMessages: a.failureMessages ?? [] }));
});
const sourceCache = new Map();
const source = (file) => {
  if (!sourceCache.has(file)) sourceCache.set(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
  return sourceCache.get(file);
};

const evidenceRules = {
  fiveRunsAllPassed: (text) => {
    const runs = text.split('\n').filter((line) => /Tests\s+13 passed \(13\)/.test(line)).length;
    return { ok: runs === 5 && !/failed/.test(text), detail: `${runs} of 5 runs reported "13 passed (13)"` };
  },
  passField: (text) => {
    const json = JSON.parse(text);
    return { ok: json.pass === true, detail: Object.entries(json.checks).map(([k, v]) => `${k}=${v}`).join(', ') };
  },
  auditClean: (text) => {
    const clean = (text.match(/found 0 vulnerabilities/g) ?? []).length;
    return { ok: clean === 2, detail: `${clean} of 2 packages report "found 0 vulnerabilities"` };
  },
  secretScanClean: (text) => {
    const noMatches = (text.match(/\(no matches\)/g) ?? []).length;
    const lines = text.trim().split('\n');
    const ok = noMatches === 2 && /sourcemap: false/.test(text) && lines[lines.length - 1].trim() === '0';
    return { ok, detail: `${noMatches} of 2 searches returned no matches; sourcemap false; ${lines[lines.length - 1].trim()} .map files in dist` };
  },
  consoleOnlyNetwork: (text) => {
    const json = JSON.parse(text);
    const other = json.consoleErrors.filter((line) => !/Failed to load resource/.test(line));
    return {
      ok: other.length === 0,
      detail: `${json.consoleErrors.length} console errors, all "Failed to load resource" for responses the tests triggered on purpose (401/409/500/503/aborted); ${other.length} other errors`,
    };
  },
};

// Which catalog cases each automated test or browser check backs (filled in by resolveRef).
const vitestToCases = new Map();
const e2eToCases = new Map();
const link = (map, key, caseId) => {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(caseId);
};

function resolveRef(ref, testCase) {
  if (ref.kind === 'vitest') {
    const matches = assertions.filter((a) => a.file === ref.file && a.title.startsWith(ref.title));
    for (const m of matches) link(vitestToCases, `${m.file} › ${m.title}`, testCase.id);
    if (matches.length === 0) throw new Error(`${testCase.id}: no Vitest result for ${ref.file} › "${ref.title}"`);
    const knownDefect = /\[DEF-\d+\]/.test(ref.title) || matches.some((m) => /\[DEF-\d+\]/.test(m.title));
    if (knownDefect) {
      // it.fails() reports "passed" when its assertion of the CORRECT behaviour fails. Confirm the declaration.
      const id = ref.title.split(' ')[0];
      if (!new RegExp(`it\\.fails\\(\\s*'${id} `).test(source(ref.file))) {
        throw new Error(`${testCase.id}: ${id} is tagged as a known defect but is not declared with it.fails()`);
      }
      const reproduced = matches.every((m) => m.status === 'passed');
      return {
        status: reproduced ? 'FAIL' : 'PASS',
        label: `${ref.file} › ${matches[0].title}`,
        detail: reproduced
          ? 'Defect reproduced: the assertion of the correct behaviour failed (it.fails, reported by Vitest as "expected fail").'
          : 'The it.fails() expectation no longer holds: the defect appears to be fixed. Update the test.',
        durationMs: matches.reduce((sum, m) => sum + m.durationMs, 0),
      };
    }
    const failed = matches.filter((m) => m.status !== 'passed');
    return {
      status: failed.length ? 'FAIL' : 'PASS',
      label: `${ref.file} › ${matches.length > 1 ? `${ref.title}… (${matches.length} variants)` : matches[0].title}`,
      detail: failed.length ? failed.flatMap((m) => m.failureMessages).join(' | ').slice(0, 400) : `${matches.length} test${matches.length > 1 ? 's' : ''} passed`,
      durationMs: matches.reduce((sum, m) => sum + m.durationMs, 0),
    };
  }
  if (ref.kind === 'e2e') {
    const result = e2e.results.find((r) => r.id === ref.id);
    if (result) link(e2eToCases, ref.id, testCase.id);
    if (!result) throw new Error(`${testCase.id}: no browser result ${ref.id}`);
    return { status: result.status, label: `tests/e2e/frontend.e2e.mjs › ${ref.id} ${result.title}`, detail: result.detail || (result.status === 'PASS' ? 'All browser assertions held' : ''), durationMs: result.durationMs };
  }
  if (ref.kind === 'evidence') {
    const rule = evidenceRules[ref.rule];
    if (!rule) throw new Error(`${testCase.id}: unknown evidence rule ${ref.rule}`);
    const verdict = rule(read(ref.file));
    return { status: verdict.ok ? 'PASS' : 'FAIL', label: `docs/${ref.file}`, detail: verdict.detail, durationMs: null };
  }
  throw new Error(`${testCase.id}: unknown ref kind ${ref.kind}`);
}

const VALID = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', 'NOT_APPLICABLE']);
const resolved = cases.map((testCase) => {
  const base = {
    id: testCase.id,
    category: testCase.category,
    categoryLabel: categories.find((c) => c.key === testCase.category)?.label,
    scenario: testCase.scenario,
    preconditions: testCase.pre,
    steps: testCase.steps,
    expected: testCase.expected,
    executionType: testCase.type,
    automated: testCase.type.startsWith('Automated'),
    defect: testCase.defect ?? null,
    note: testCase.note ?? null,
  };
  if (testCase.refs?.length) {
    const results = testCase.refs.map((ref) => resolveRef(ref, testCase));
    const status = results.some((r) => r.status === 'FAIL') ? 'FAIL' : 'PASS';
    const actual = status === 'FAIL'
      ? (testCase.actual ?? results.filter((r) => r.status === 'FAIL').map((r) => r.detail).join(' | '))
      : `As expected. ${results.map((r) => r.detail).join('; ')}.`;
    return {
      ...base, status, actual,
      relatedFiles: [...new Set(results.map((r) => r.label.split(' › ')[0]))],
      evidence: results.map((r) => ({ reference: r.label, status: r.status, detail: r.detail, durationMs: r.durationMs })),
    };
  }
  if (!VALID.has(testCase.status)) throw new Error(`${testCase.id}: has no refs and no valid status`);
  for (const file of testCase.evidence ?? []) {
    if (!fs.existsSync(path.join(DOCS, file))) throw new Error(`${testCase.id}: missing evidence file ${file}`);
  }
  const actual = testCase.actual ?? (testCase.status === 'NOT_APPLICABLE' ? `Not applicable: ${testCase.reason}` : `Not run: ${testCase.reason}`);
  return {
    ...base, status: testCase.status, actual, reason: testCase.reason ?? null,
    relatedFiles: (testCase.evidence ?? []).map((file) => `docs/${file}`),
    evidence: (testCase.evidence ?? []).map((file) => ({ reference: `docs/${file}`, status: testCase.status, detail: 'Reviewed manually', durationMs: null })),
  };
});

function countMethodology() {
  const executed = resolved.filter((c) => c.status === 'PASS' || c.status === 'FAIL');
  const by = (pred) => executed.filter(pred).length;
  const cites = (c, prefix) => c.evidence.filter((e) => e.reference.startsWith(prefix) && (prefix !== 'tests/' || !e.reference.startsWith('tests/e2e')));
  const vitestCases = by((c) => cites(c, 'tests/').length > 0);
  const e2eCases = by((c) => cites(c, 'tests/e2e').length > 0);
  const evidenceCases = by((c) => c.automated && c.evidence.every((e) => e.reference.startsWith('docs/evidence')));
  const manualCases = by((c) => !c.automated);
  const shared = [...vitestToCases.values()].filter((set) => set.size > 1).length;
  const multi = resolved.filter((c) => cites(c, 'tests/').length > 1).length;
  if (vitestToCases.size !== assertions.length) throw new Error(`${assertions.length - vitestToCases.size} Vitest tests are not linked to any catalog case`);
  if (e2eToCases.size !== e2e.results.length) throw new Error(`${e2e.results.length - e2eToCases.size} browser checks are not linked to any catalog case`);
  if (vitestCases + e2eCases + evidenceCases + manualCases !== executed.length) throw new Error('Executed cases do not add up by evidence source');
  return {
    vitestTestExecutions: assertions.length,
    vitestExpectedFailures: assertions.filter((a) => /\[DEF-\d+\]/.test(a.title)).length,
    browserChecks: e2e.results.length,
    catalogCases: resolved.length,
    executedCatalogCases: executed.length,
    executedBySource: { vitest: vitestCases, browser: e2eCases, evidenceFiles: evidenceCases, manualScreenshotReview: manualCases },
    vitestTestsBackingMoreThanOneCase: shared,
    maxCasesPerVitestTest: Math.max(...[...vitestToCases.values()].map((set) => set.size)),
    casesCitingMoreThanOneVitestTest: multi,
    browserChecksBackingMoreThanOneCase: [...e2eToCases.values()].filter((set) => set.size > 1).length,
    explanation: [
      `Vitest reports ${assertions.length} test executions. Parameterised tests (it.each) count once per variant, and the ${assertions.filter((a) => /\[DEF-\d+\]/.test(a.title)).length} it.fails() tests for open defects are included.`,
      `The browser script reports ${e2e.results.length} checks.`,
      `The catalog has ${resolved.length} unique cases. A case is a requirement-level scenario, not a test: ${executed.length} were executed (passed or failed) and ${resolved.length - executed.length} were not run or do not apply.`,
      `Vitest tests and catalog cases map many-to-many. The ${assertions.length} tests back ${vitestCases} cases: ${shared} tests count toward more than one case (at most ${Math.max(...[...vitestToCases.values()].map((set) => set.size))}), and ${multi} cases cite more than one test. A case passes only when every test it cites passes.`,
      `Browser checks map one-to-one: ${e2e.results.length} checks back ${e2eCases} cases.`,
      `${evidenceCases} cases are decided from evidence files (repeat runs, audit, secret scan, database integrity, console log) and ${manualCases} from manual screenshot review.`,
      `So ${vitestCases} + ${e2eCases} + ${evidenceCases} + ${manualCases} = ${executed.length} executed cases. The test counts (${assertions.length} + ${e2e.results.length}) are not meant to add up to the case counts.`,
    ],
  };
}

const ids = new Set();
for (const c of resolved) {
  if (ids.has(c.id)) throw new Error(`Duplicate id ${c.id}`);
  ids.add(c.id);
}

const count = (list, status) => list.filter((c) => c.status === status).length;
function tally(list) {
  const passed = count(list, 'PASS');
  const failed = count(list, 'FAIL');
  const executed = passed + failed;
  return {
    total: list.length, passed, failed, blocked: count(list, 'BLOCKED'), notRun: count(list, 'NOT_RUN'), notApplicable: count(list, 'NOT_APPLICABLE'),
    executed, passRate: executed ? Math.round((passed / executed) * 1000) / 10 : null,
  };
}

const pkg = (name, from = ROOT) => {
  try {
    return createRequire(path.join(from, 'package.json'))(`${name}/package.json`).version;
  } catch {
    return 'unknown';
  }
};
const git = (cmd) => {
  try {
    return execSync(`git ${cmd}`, { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};
const FRONT = path.join(ROOT, 'frontend');
const typeTally = {};
for (const c of resolved) typeTally[c.executionType] = tally(resolved.filter((x) => x.executionType === c.executionType));

const results = {
  schemaVersion: 1,
  title: 'Event Booking System — QA audit test results',
  generatedAt: new Date().toISOString(),
  generatedBy: 'docs/scripts/build-report.mjs from docs/scripts/test-catalog.mjs and docs/evidence/*',
  passRateDefinition: 'passed ÷ (passed + failed). Blocked, not-run, and not-applicable cases are excluded.',
  execution: {
    backendSuiteStartedAt: new Date(vitest.startTime).toISOString(),
    browserSuiteFinishedAt: e2e.finishedAt,
    backendSuite: { files: vitest.numTotalTestSuites ? undefined : undefined, tests: vitest.numTotalTests, vitestReportedPassed: vitest.numPassedTests, vitestReportedFailed: vitest.numFailedTests, expectedFailures: resolved.filter((c) => c.evidence?.some((e) => /it\.fails/.test(e.detail))).length },
    browserSuite: e2e.totals,
  },
  environment: {
    git: { branch: git('rev-parse --abbrev-ref HEAD'), baseCommit: git('rev-parse --short HEAD'), baseCommitSubject: git('log -1 --format=%s') },
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    node: process.version,
    backend: { express: pkg('express'), zod: pkg('zod'), typescript: pkg('typescript'), vitest: pkg('vitest'), supertest: pkg('supertest'), database: 'SQLite via node:sqlite (file databases in the OS temp folder)' },
    frontend: { react: pkg('react', FRONT), 'react-router-dom': pkg('react-router-dom', FRONT), vite: pkg('vite', FRONT), oxlint: pkg('oxlint', FRONT) },
    browser: { tool: e2e.tool, playwright: pkg('playwright'), baseUrl: e2e.baseUrl, viewports: 'desktop 1366×900, tablet 820×1180, mobile 390×844' },
  },
  qualityGates: gates,
  countMethodology: countMethodology(),
  summary: tally(resolved),
  byCategory: categories.map((category) => ({ ...category, ...tally(resolved.filter((c) => c.category === category.key)) })),
  byExecutionType: typeTally,
  defects,
  observations,
  testCases: resolved,
};
// Tidy the undefined placeholder.
delete results.execution.backendSuite.files;
results.execution.backendSuite.expectedFailures = assertions.filter((a) => /\[DEF-\d+\]/.test(a.title)).length;

fs.writeFileSync(path.join(DOCS, 'test-results.json'), `${JSON.stringify(results, null, 2)}\n`);
fs.writeFileSync(path.join(DOCS, 'test-cases.md'), renderMarkdown(results));
fs.writeFileSync(path.join(DOCS, 'test-report.html'), renderHtml(results));
const s = results.summary;
console.log(`Wrote test-results.json, test-cases.md, test-report.html — ${s.total} cases: ${s.passed} pass, ${s.failed} fail, ${s.blocked} blocked, ${s.notRun} not run, ${s.notApplicable} n/a; pass rate ${s.passRate}% of ${s.executed} executed.`);

// ---------------------------------------------------------------- Markdown
function renderMarkdown(r) {
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const lines = [
    '# Test cases',
    '',
    `Generated ${r.generatedAt} by \`docs/scripts/build-report.mjs\`. Do not edit by hand: change \`docs/scripts/test-catalog.mjs\` or re-run the tests, then rebuild.`,
    'Statuses come from `docs/test-results.json`.',
    '',
    `**${r.summary.total} cases** — ${r.summary.passed} passed, ${r.summary.failed} failed, ${r.summary.blocked} blocked, ${r.summary.notRun} not run, ${r.summary.notApplicable} not applicable. Pass rate ${r.summary.passRate}% of ${r.summary.executed} executed cases.`,
    '',
    '| Category | Total | Pass | Fail | Blocked | Not run | N/A |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...r.byCategory.map((c) => `| ${c.label} | ${c.total} | ${c.passed} | ${c.failed} | ${c.blocked} | ${c.notRun} | ${c.notApplicable} |`),
    '',
  ];
  for (const category of r.byCategory) {
    lines.push(`## ${category.label}`, '', '| ID | Scenario | Expected | Actual | Status | Type | Evidence |', '|---|---|---|---|---|---|---|');
    for (const c of r.testCases.filter((x) => x.category === category.key)) {
      lines.push(`| ${c.id} | ${esc(c.scenario)}${c.defect ? ` (${c.defect})` : ''} | ${esc(c.expected)} | ${esc(c.actual)} | **${c.status.replace('_', ' ')}** | ${esc(c.executionType)} | ${esc(c.relatedFiles.join(', '))} |`);
    }
    lines.push('');
  }
  lines.push('## Defects', '', '| ID | Severity | Status | Title | Tests |', '|---|---|---|---|---|',
    ...r.defects.map((d) => `| ${d.id} | ${d.severity} | ${d.status} | ${esc(d.title)} | ${esc(d.tests.join(', '))} |`), '');
  return `${lines.join("\n").trimEnd()}\n`;
}

// ---------------------------------------------------------------- HTML
function renderHtml(r) {
  const data = JSON.stringify(r).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>QA Test Report — Event Booking System</title>
<style>
:root{
  color-scheme:light;
  --bg:#f6f7f9;--surface:#ffffff;--surface-2:#f1f3f6;--ink:#191919;--ink-2:#5b6270;--ink-3:#8a909b;
  --line:#e3e6eb;--line-strong:#c9ced6;--accent:#2b5cd6;--accent-soft:#e8eefc;
  --pass:#0aac23;--fail:#dc3c3d;--blocked:#f18a59;--notrun:#fbb315;--na:#a3a8b0;
  --pass-ink:#006c10;--fail-ink:#b3261e;--blocked-ink:#a14a17;--notrun-ink:#7a5200;--na-ink:#555b65;
  --pass-bg:#e6f6e9;--fail-bg:#fdecec;--blocked-bg:#fdf0e8;--notrun-bg:#fff6dc;--na-bg:#eef0f3;
  --shadow:0 1px 2px rgba(16,24,40,.05),0 1px 3px rgba(16,24,40,.06);
  --radius:14px;
}
@media (prefers-color-scheme:dark){:root{
  color-scheme:dark;
  --bg:#111317;--surface:#191b20;--surface-2:#20232a;--ink:#eceef2;--ink-2:#a6acb8;--ink-3:#7d8390;
  --line:#2b2f37;--line-strong:#3b404a;--accent:#7aa2ff;--accent-soft:#1d2740;
  --pass-ink:#53c556;--fail-ink:#ff8a80;--blocked-ink:#f6a77f;--notrun-ink:#fbc24b;--na-ink:#b6bbc4;
  --pass-bg:#15301b;--fail-bg:#3a1a1a;--blocked-bg:#3a2518;--notrun-bg:#3a2f12;--na-bg:#262a31;
  --shadow:none;
}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
a{color:var(--accent)}
code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em}
.wrap{max-width:1280px;margin:0 auto;padding:28px 24px 64px}
header.top{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;justify-content:space-between;margin-bottom:22px}
.eyebrow{font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
h1{font-size:28px;line-height:1.2;margin:4px 0 6px;letter-spacing:-.01em}
h2{font-size:17px;margin:0 0 14px;letter-spacing:-.005em}
.sub{color:var(--ink-2);margin:0}
.meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--surface);border-radius:999px;padding:3px 10px;font-size:12px;color:var(--ink-2)}
.actions{display:flex;gap:8px;flex-wrap:wrap}
button,.btn{font:inherit;font-weight:600;font-size:13px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);border-radius:10px;padding:8px 12px;cursor:pointer}
button:hover{background:var(--surface-2)}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--shadow);padding:18px 20px}
.grid{display:grid;gap:16px}
.kpis{grid-template-columns:repeat(7,minmax(0,1fr));margin-bottom:16px}
.kpi{padding:14px 16px}
.kpi .label{font-size:12px;color:var(--ink-2);font-weight:600;display:flex;align-items:center;gap:6px}
.kpi .value{font-size:30px;font-weight:700;letter-spacing:-.02em;margin-top:2px;font-variant-numeric:tabular-nums}
.kpi .hint{font-size:12px;color:var(--ink-3)}
.kpi.hero{background:linear-gradient(135deg,var(--accent-soft),var(--surface))}
.dot{width:9px;height:9px;border-radius:3px;display:inline-block;flex:none}
.two{grid-template-columns:1.35fr 1fr;margin-bottom:16px}
.three{grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:16px}
.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--ink-2);margin-bottom:12px}
.legend span{display:inline-flex;align-items:center;gap:6px}
.cat{display:grid;grid-template-columns:190px 1fr 92px;gap:12px;align-items:center;padding:7px 0}
.cat + .cat{border-top:1px solid var(--line)}
.cat .name{font-weight:600}
.cat .num{text-align:right;color:var(--ink-2);font-variant-numeric:tabular-nums;font-size:13px}
.bar{display:flex;gap:2px;height:14px;border-radius:4px;overflow:hidden;background:var(--surface-2)}
.bar .seg{height:100%;min-width:3px;position:relative;cursor:default}
.bar .seg:first-child{border-radius:4px 0 0 4px}.bar .seg:last-child{border-radius:0 4px 4px 0}.bar .seg:only-child{border-radius:4px}
.bar .seg:hover{filter:brightness(1.08)}
#tip{position:fixed;pointer-events:none;z-index:50;background:var(--ink);color:var(--surface);font-size:12px;padding:6px 9px;border-radius:8px;opacity:0;transition:opacity .08s;max-width:260px}
.gate{display:flex;align-items:flex-start;gap:10px;padding:9px 0}
.gate + .gate{border-top:1px solid var(--line)}
.gate .title{font-weight:600}
.gate .small{font-size:12px;color:var(--ink-2)}
.badge{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:700;letter-spacing:.02em;border-radius:999px;padding:2px 9px;white-space:nowrap}
.badge::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.b-PASS{color:var(--pass-ink);background:var(--pass-bg)}
.b-FAIL{color:var(--fail-ink);background:var(--fail-bg)}
.b-BLOCKED{color:var(--blocked-ink);background:var(--blocked-bg)}
.b-NOT_RUN{color:var(--notrun-ink);background:var(--notrun-bg)}
.b-NOT_APPLICABLE{color:var(--na-ink);background:var(--na-bg)}
.sev{font-size:11.5px;font-weight:700;border-radius:6px;padding:2px 7px;border:1px solid var(--line-strong);color:var(--ink-2)}
.sev-Medium{border-color:var(--blocked);color:var(--blocked-ink)}
.sev-Low{border-color:var(--notrun);color:var(--notrun-ink)}
.list{margin:0;padding:0;list-style:none}
.list li{padding:10px 0;border-top:1px solid var(--line)}
.list li:first-child{border-top:0;padding-top:0}
.list .row1{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.muted{color:var(--ink-2)}
.small{font-size:12.5px}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:12px}
.toolbar input,.toolbar select{font:inherit;font-size:13px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);border-radius:10px;padding:8px 10px}
.toolbar input{flex:1 1 260px;min-width:200px}
.count{margin-left:auto;font-size:12.5px;color:var(--ink-2)}
table{width:100%;border-collapse:separate;border-spacing:0}
th,td{text-align:left;vertical-align:top;padding:10px 12px;border-bottom:1px solid var(--line)}
th{font-size:12px;font-weight:700;color:var(--ink-2);background:var(--surface-2);position:sticky;top:0;z-index:1;white-space:nowrap}
th button{all:unset;cursor:pointer;display:inline-flex;gap:4px;align-items:center}
th button:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
tbody tr.case:hover{background:var(--surface-2)}
tr.case{cursor:pointer}
td.id{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px;white-space:nowrap}
.tablewrap{overflow:auto;max-height:none;border:1px solid var(--line);border-radius:12px}
.detail td{background:var(--surface-2);padding:16px 18px}
.dgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 22px}
.dgrid h4{margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--ink-3)}
.dgrid ol{margin:0;padding-left:18px}
.ev{font-size:12.5px;border-left:3px solid var(--line-strong);padding:4px 10px;margin:6px 0}
.ev.PASS{border-color:var(--pass)}.ev.FAIL{border-color:var(--fail)}
.caret{display:inline-block;transition:transform .12s;color:var(--ink-3)}
tr.open .caret{transform:rotate(90deg)}
.notes p{margin:0 0 10px}
.env dl{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;margin:0;font-size:13px}
.env dt{color:var(--ink-2)}
.env dd{margin:0}
section{margin-bottom:16px}
footer{color:var(--ink-3);font-size:12px;margin-top:24px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
@media (max-width:1100px){.kpis{grid-template-columns:repeat(4,minmax(0,1fr))}.two{grid-template-columns:1fr}.three{grid-template-columns:1fr}}
@media (max-width:640px){
  .wrap{padding:18px 14px 48px}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi .value{font-size:24px}
  .cat{grid-template-columns:1fr 64px}.cat .bar{grid-column:1 / -1;grid-row:2}
  .dgrid{grid-template-columns:1fr}.env dl{grid-template-columns:1fr}
  th.hide-sm,td.hide-sm{display:none}
}
@media print{
  :root{color-scheme:light}
  body{background:#fff;font-size:11px}
  .actions,.toolbar,#tip,.caret{display:none!important}
  .card{box-shadow:none;break-inside:avoid}
  .tablewrap{overflow:visible;border:0}
  th{position:static}
  tr.detail{display:table-row!important}
  tr.case,tr.detail{break-inside:avoid}
  .kpis{grid-template-columns:repeat(7,1fr)}.two,.three{grid-template-columns:1fr 1fr}
  a{color:inherit;text-decoration:none}
}
@media (forced-colors:active){.bar .seg{forced-color-adjust:none;border:1px solid CanvasText}}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <div class="eyebrow">QA audit · Test report</div>
      <h1>Event Booking System</h1>
      <p class="sub">Comprehensive testing of the API, database, concurrency control, and React frontend.</p>
      <div class="meta" id="meta"></div>
    </div>
    <div class="actions">
      <button type="button" id="expandAll">Expand all</button>
      <button type="button" id="exportCsv">Export CSV</button>
      <button type="button" id="exportJson">Export JSON</button>
      <button type="button" class="primary" onclick="window.print()">Print</button>
    </div>
  </header>

  <section class="grid kpis" id="kpis" aria-label="Summary"></section>

  <section class="grid two">
    <div class="card">
      <h2>Results by category</h2>
      <div class="legend" id="legend"></div>
      <div id="cats" role="list"></div>
    </div>
    <div class="card">
      <h2>Quality gates (final run)</h2>
      <div id="gates"></div>
    </div>
  </section>

  <section class="grid three">
    <div class="card"><h2>Failed cases <span class="muted small" id="failedCount"></span></h2><ul class="list" id="failed"></ul></div>
    <div class="card"><h2>Pending: not run, blocked &amp; not applicable <span class="muted small" id="pendingCount"></span></h2><ul class="list" id="pending"></ul></div>
    <div class="card"><h2>By execution type</h2><div id="types"></div></div>
  </section>

  <section class="card">
    <h2>Defects</h2>
    <div class="tablewrap"><table><thead><tr><th>ID</th><th>Severity</th><th>Status</th><th>Defect</th><th class="hide-sm">Fix / recommendation</th></tr></thead><tbody id="defects"></tbody></table></div>
  </section>

  <section class="card">
    <h2>Test cases</h2>
    <div class="toolbar">
      <label class="sr" for="q">Search test cases</label>
      <input id="q" type="search" placeholder="Search id, scenario, expected, actual, file…">
      <label class="sr" for="fCat">Category</label><select id="fCat"><option value="">All categories</option></select>
      <label class="sr" for="fStatus">Status</label><select id="fStatus"><option value="">All statuses</option></select>
      <label class="sr" for="fType">Execution type</label><select id="fType"><option value="">All execution types</option></select>
      <span class="count" id="count" aria-live="polite"></span>
    </div>
    <div class="tablewrap">
      <table>
        <thead><tr>
          <th><button type="button" data-sort="id">Test ID <span class="si"></span></button></th>
          <th class="hide-sm"><button type="button" data-sort="categoryLabel">Category <span class="si"></span></button></th>
          <th><button type="button" data-sort="scenario">Scenario <span class="si"></span></button></th>
          <th><button type="button" data-sort="status">Status <span class="si"></span></button></th>
          <th class="hide-sm"><button type="button" data-sort="executionType">Execution <span class="si"></span></button></th>
        </tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>
  </section>

  <section class="grid two">
    <div class="card"><h2>Observations (not counted as defects)</h2><ul class="list" id="obs"></ul></div>
    <div class="card env"><h2>Test environment</h2><dl id="env"></dl></div>
  </section>

  <section class="card notes">
    <h2>Execution notes</h2>
    <p><strong>Statuses come from evidence.</strong> This page embeds <code>docs/test-results.json</code>, which <code>docs/scripts/build-report.mjs</code> derives from the raw Vitest JSON report, the Playwright results file, and the logs in <code>docs/evidence/</code>. Automated statuses are never typed by hand.</p>
    <p><strong>Pass rate</strong> = passed ÷ (passed + failed). Not-run, blocked, and not-applicable cases are excluded.</p>
    <p><strong>How the counts relate.</strong> <span id="countText"></span></p>
    <div class="tablewrap" style="margin-bottom:12px"><table><thead><tr><th>Count</th><th>What it counts</th></tr></thead><tbody id="counts"></tbody></table></div>
    <p><strong>Known open defects</strong> are tested with Vitest <code>it.fails()</code>: the test asserts the correct behaviour and is expected to fail. Vitest prints these as "expected fail" and its JSON lists them as passed; this report shows them as <strong>FAIL</strong>, because the correct behaviour does not happen. When a defect is fixed, its <code>it.fails()</code> test turns red and must be changed to <code>it()</code>.</p>
    <p><strong>Fixed defects</strong> (DEF-01, 02, 04, 08) followed Red → Green: the new test failed against the submitted code (logs in <code>evidence/red-green/</code>), the smallest fix was applied, and the test then passed.</p>
    <p><strong>Tests that passed on the first run</strong> describe behaviour that already worked. To show they can detect regressions, four deliberate code mutations were applied one at a time and each was caught by its QA test (<code>evidence/mutation-check.log</code>), then reverted.</p>
    <p><strong>Manual cases</strong> are reviews of screenshots captured during the Playwright run, carried out by the QA agent. They were not performed on physical devices or by a human tester.</p>
    <p><strong>Isolation.</strong> Backend tests use a fresh SQLite file in the OS temp folder per test. The browser run used a throwaway database outside the repository, deleted afterwards. The project's <code>data/</code> database was never touched.</p>
  </section>

  <footer id="foot"></footer>
</div>
<div id="tip" role="tooltip"></div>
<script id="data" type="application/json">${data}</script>
<script>
(function(){
  var R = JSON.parse(document.getElementById('data').textContent);
  var STATUS = [
    {key:'PASS',label:'Passed',color:'var(--pass)',field:'passed'},
    {key:'FAIL',label:'Failed',color:'var(--fail)',field:'failed'},
    {key:'BLOCKED',label:'Blocked',color:'var(--blocked)',field:'blocked'},
    {key:'NOT_RUN',label:'Not run',color:'var(--notrun)',field:'notRun'},
    {key:'NOT_APPLICABLE',label:'Not applicable',color:'var(--na)',field:'notApplicable'}
  ];
  var label = function(k){ for (var i=0;i<STATUS.length;i++) if (STATUS[i].key===k) return STATUS[i].label; return k; };
  var esc = function(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); };
  var fmt = function(iso){ try { return new Date(iso).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}); } catch(e){ return iso; } };
  var badge = function(s){ return '<span class="badge b-'+s+'">'+esc(label(s))+'</span>'; };
  var $ = function(id){ return document.getElementById(id); };

  // Header meta
  var g = R.environment.git;
  $('meta').innerHTML = [
    'Branch <b class="mono">'+esc(g.branch)+'</b>',
    'Base commit <b class="mono">'+esc(g.baseCommit)+'</b>',
    'Backend run '+esc(fmt(R.execution.backendSuiteStartedAt)),
    'Browser run '+esc(fmt(R.execution.browserSuiteFinishedAt)),
    'Report built '+esc(fmt(R.generatedAt))
  ].map(function(x){return '<span class="chip">'+x+'</span>';}).join('');

  // KPIs
  var S = R.summary;
  var kp = [
    {l:'Total test cases',v:S.total,h:S.executed+' executed',hero:true},
    {l:'Passed',v:S.passed,c:'var(--pass)'},
    {l:'Failed',v:S.failed,c:'var(--fail)',h:'incl. '+R.defects.filter(function(d){return d.status==='Open';}).length+' open defects'},
    {l:'Blocked',v:S.blocked,c:'var(--blocked)'},
    {l:'Not run',v:S.notRun,c:'var(--notrun)'},
    {l:'Not applicable',v:S.notApplicable,c:'var(--na)'},
    {l:'Pass rate',v:(S.passRate==null?'—':S.passRate+'%'),h:'of executed cases',hero:true}
  ];
  $('kpis').innerHTML = kp.map(function(k){
    return '<div class="card kpi'+(k.hero?' hero':'')+'"><div class="label">'+(k.c?'<span class="dot" style="background:'+k.c+'"></span>':'')+esc(k.l)+'</div><div class="value">'+esc(k.v)+'</div>'+(k.h?'<div class="hint">'+esc(k.h)+'</div>':'')+'</div>';
  }).join('');

  // Category bars
  $('legend').innerHTML = STATUS.map(function(s){return '<span><i class="dot" style="background:'+s.color+'"></i>'+s.label+'</span>';}).join('');
  $('cats').innerHTML = R.byCategory.map(function(c){
    var segs = STATUS.filter(function(s){return c[s.field]>0;}).map(function(s){
      return '<span class="seg" style="flex:'+c[s.field]+';background:'+s.color+'" data-tip="'+esc(c.label+' · '+s.label+': '+c[s.field]+' of '+c.total)+'"></span>';
    }).join('');
    var rate = c.passRate==null ? 'n/a' : c.passRate+'%';
    return '<div class="cat" role="listitem"><div class="name">'+esc(c.label)+'</div><div class="bar" aria-label="'+esc(c.label+': '+c.passed+' passed, '+c.failed+' failed, '+c.notRun+' not run, '+c.notApplicable+' not applicable')+'">'+segs+'</div><div class="num">'+c.passed+'/'+c.executed+' · '+rate+'</div></div>';
  }).join('');
  var tip = $('tip');
  document.addEventListener('mousemove', function(e){
    var t = e.target.closest && e.target.closest('[data-tip]');
    if (!t){ tip.style.opacity=0; return; }
    tip.textContent = t.getAttribute('data-tip');
    var x = Math.min(e.clientX+12, window.innerWidth-tip.offsetWidth-8);
    tip.style.left = x+'px'; tip.style.top = (e.clientY+14)+'px'; tip.style.opacity=1;
  });

  // Quality gates
  var G = R.qualityGates, gateNames = {backendTests:'Backend tests',backendTypecheck:'Backend type check',frontendBuild:'Frontend build',frontendLint:'Frontend lint',npmAudit:'npm audit',gitDiffCheck:'git diff --check'};
  $('gates').innerHTML = Object.keys(gateNames).map(function(k){
    var x = G[k]; var ok = x.exitCode === 0;
    return '<div class="gate">'+badge(ok?'PASS':'FAIL')+'<div><div class="title">'+gateNames[k]+' <span class="muted small">exit '+x.exitCode+'</span></div><div class="small">'+esc(x.summary)+'</div><div class="small mono muted">'+esc(x.command)+'</div></div></div>';
  }).join('');

  // Failed & pending
  var failed = R.testCases.filter(function(c){return c.status==='FAIL';});
  $('failedCount').textContent = '('+failed.length+')';
  $('failed').innerHTML = failed.length ? failed.map(function(c){
    return '<li><div class="row1"><a href="#row-'+c.id+'" class="mono" data-jump="'+c.id+'">'+c.id+'</a>'+(c.defect?'<span class="sev">'+esc(c.defect)+'</span>':'')+'</div><div class="small">'+esc(c.scenario)+'</div><div class="small muted">Actual: '+esc(c.actual)+'</div></li>';
  }).join('') : '<li class="muted">No failed cases.</li>';
  var pending = R.testCases.filter(function(c){return c.status==='NOT_RUN'||c.status==='BLOCKED'||c.status==='NOT_APPLICABLE';});
  $('pendingCount').textContent = '('+pending.length+')';
  $('pending').innerHTML = pending.map(function(c){
    return '<li><div class="row1"><a href="#row-'+c.id+'" class="mono" data-jump="'+c.id+'">'+c.id+'</a>'+badge(c.status)+'</div><div class="small">'+esc(c.scenario)+'</div><div class="small muted">'+esc(c.reason)+'</div></li>';
  }).join('');

  // Execution types
  $('types').innerHTML = Object.keys(R.byExecutionType).map(function(k){
    var t = R.byExecutionType[k];
    return '<div class="gate"><div style="flex:1"><div class="title">'+esc(k)+'</div><div class="small">'+t.total+' cases · '+t.passed+' passed · '+t.failed+' failed'+(t.notRun?' · '+t.notRun+' not run':'')+(t.notApplicable?' · '+t.notApplicable+' n/a':'')+'</div></div></div>';
  }).join('') + '<p class="small muted" style="margin:10px 0 0">Underlying runs: Vitest '+R.execution.backendSuite.tests+' tests ('+R.execution.backendSuite.expectedFailures+' expected failures for open defects); Playwright '+R.execution.browserSuite.passed+'/'+R.execution.browserSuite.total+' browser checks passed.</p>';

  // Defects
  $('defects').innerHTML = R.defects.map(function(d){
    return '<tr><td class="id">'+d.id+'</td><td><span class="sev sev-'+esc(d.severity)+'">'+esc(d.severity)+'</span></td><td>'+badge(d.status==='Fixed'?'PASS':'FAIL').replace(/Passed|Failed/, d.status==='Fixed'?'Fixed':'Open')+'</td><td><strong>'+esc(d.title)+'</strong><div class="small muted">'+esc(d.detail)+'</div><div class="small muted">Tests: '+esc(d.tests.join(', '))+'</div></td><td class="hide-sm small">'+esc(d.fix)+'<div class="muted">Evidence: '+d.evidence.map(function(e){return '<a href="'+esc(e)+'">'+esc(e.split('/').pop())+'</a>';}).join(', ')+'</div></td></tr>';
  }).join('');

  // Observations & environment
  $('obs').innerHTML = R.observations.map(function(o){
    return '<li><div class="row1"><span class="mono">'+o.id+'</span><span class="chip">'+esc(o.area)+'</span><span class="small muted">'+esc(o.basis)+'</span></div><div class="small">'+esc(o.text)+'</div></li>';
  }).join('');
  var E = R.environment;
  var envRows = [
    ['Branch', E.git.branch+' (based on '+E.git.baseCommit+' — '+E.git.baseCommitSubject+')'],
    ['OS', E.os], ['Node.js', E.node],
    ['Backend', Object.keys(E.backend).map(function(k){return k+' '+E.backend[k];}).join(' · ')],
    ['Frontend', Object.keys(E.frontend).map(function(k){return k+' '+E.frontend[k];}).join(' · ')],
    ['Browser tests', E.browser.tool+' (playwright '+E.browser.playwright+') against '+E.browser.baseUrl+' · '+E.browser.viewports],
    ['Backend run', fmt(R.execution.backendSuiteStartedAt)], ['Browser run', fmt(R.execution.browserSuiteFinishedAt)], ['Report built', fmt(R.generatedAt)]
  ];
  $('env').innerHTML = envRows.map(function(r){return '<dt>'+esc(r[0])+'</dt><dd>'+esc(r[1])+'</dd>';}).join('');
  var M = R.countMethodology;
  $('countText').textContent = M.explanation.join(' ');
  $('counts').innerHTML = [
    [M.vitestTestExecutions, 'Vitest test executions (incl. '+M.vitestExpectedFailures+' expected failures for open defects)'],
    [M.browserChecks, 'Playwright browser checks'],
    [M.catalogCases, 'Unique catalog cases in this report'],
    [M.executedCatalogCases, 'Executed catalog cases (passed + failed): '+M.executedBySource.vitest+' from Vitest, '+M.executedBySource.browser+' from browser checks, '+M.executedBySource.evidenceFiles+' from evidence files, '+M.executedBySource.manualScreenshotReview+' from manual screenshot review'],
    [M.vitestTestsBackingMoreThanOneCase, 'Vitest tests that count toward more than one case (at most '+M.maxCasesPerVitestTest+')'],
    [M.casesCitingMoreThanOneVitestTest, 'Cases that cite more than one Vitest test']
  ].map(function(r){return '<tr><td class="id">'+r[0]+'</td><td>'+esc(r[1])+'</td></tr>';}).join('');
  $('foot').textContent = 'Generated by '+R.generatedBy+'. Pass rate: '+R.passRateDefinition;

  // Filters
  var fCat=$('fCat'), fStatus=$('fStatus'), fType=$('fType'), q=$('q');
  R.byCategory.forEach(function(c){ fCat.insertAdjacentHTML('beforeend','<option value="'+c.key+'">'+esc(c.label)+' ('+c.total+')</option>'); });
  STATUS.forEach(function(s){ var n=R.summary[s.field]; fStatus.insertAdjacentHTML('beforeend','<option value="'+s.key+'">'+s.label+' ('+n+')</option>'); });
  Object.keys(R.byExecutionType).forEach(function(k){ fType.insertAdjacentHTML('beforeend','<option value="'+esc(k)+'">'+esc(k)+'</option>'); });

  var sortKey='id', sortDir=1, open={}, allOpen=false;
  var order = {FAIL:0,BLOCKED:1,NOT_RUN:2,NOT_APPLICABLE:3,PASS:4};
  function visible(){
    var term=q.value.trim().toLowerCase();
    return R.testCases.filter(function(c){
      if (fCat.value && c.category!==fCat.value) return false;
      if (fStatus.value && c.status!==fStatus.value) return false;
      if (fType.value && c.executionType!==fType.value) return false;
      if (!term) return true;
      return [c.id,c.scenario,c.expected,c.actual,c.preconditions,c.categoryLabel,c.defect,(c.relatedFiles||[]).join(' '),(c.steps||[]).join(' ')].join(' ').toLowerCase().indexOf(term)>=0;
    }).sort(function(a,b){
      var x=a[sortKey], y=b[sortKey];
      if (sortKey==='status'){ x=order[x]; y=order[y]; }
      return (x<y?-1:x>y?1:0)*sortDir || (a.id<b.id?-1:1);
    });
  }
  function detail(c){
    var ev = (c.evidence||[]).map(function(e){return '<div class="ev '+e.status+'"><span class="mono">'+esc(e.reference)+'</span><br>'+esc(e.detail)+(e.durationMs!=null?' <span class="muted">('+e.durationMs+' ms)</span>':'')+'</div>';}).join('') || '<span class="muted">—</span>';
    return '<div class="dgrid">'+
      '<div><h4>Preconditions</h4><div>'+esc(c.preconditions)+'</div></div>'+
      '<div><h4>Execution type</h4><div>'+esc(c.executionType)+(c.defect?' · related defect <b>'+esc(c.defect)+'</b>':'')+'</div></div>'+
      '<div><h4>Steps</h4><ol>'+(c.steps||[]).map(function(s){return '<li>'+esc(s)+'</li>';}).join('')+'</ol></div>'+
      '<div><h4>Expected result</h4><div>'+esc(c.expected)+'</div><h4 style="margin-top:12px">Actual result</h4><div>'+esc(c.actual)+'</div>'+(c.note?'<div class="small muted" style="margin-top:6px">'+esc(c.note)+'</div>':'')+'</div>'+
      '<div style="grid-column:1/-1"><h4>Evidence and related files</h4>'+ev+'</div>'+
    '</div>';
  }
  function render(){
    var rows = visible();
    $('count').textContent = rows.length+' of '+R.testCases.length+' cases';
    $('rows').innerHTML = rows.map(function(c){
      var isOpen = allOpen || open[c.id];
      return '<tr class="case'+(isOpen?' open':'')+'" id="row-'+c.id+'" data-id="'+c.id+'" tabindex="0" aria-expanded="'+(isOpen?'true':'false')+'">'+
        '<td class="id"><span class="caret">▸</span> '+c.id+'</td><td class="hide-sm">'+esc(c.categoryLabel)+'</td><td>'+esc(c.scenario)+(c.defect?' <span class="sev">'+esc(c.defect)+'</span>':'')+'</td><td>'+badge(c.status)+'</td><td class="hide-sm small">'+esc(c.executionType)+'</td></tr>'+
        '<tr class="detail" style="display:'+(isOpen?'table-row':'none')+'"><td colspan="5">'+detail(c)+'</td></tr>';
    }).join('') || '<tr><td colspan="5" class="muted">No test cases match these filters.</td></tr>';
    document.querySelectorAll('th button[data-sort]').forEach(function(b){ b.querySelector('.si').textContent = b.getAttribute('data-sort')===sortKey ? (sortDir>0?'▲':'▼') : ''; });
  }
  function toggle(id){ open[id]=!open[id]; render(); }
  $('rows').addEventListener('click', function(e){ var tr=e.target.closest('tr.case'); if (tr) toggle(tr.getAttribute('data-id')); });
  $('rows').addEventListener('keydown', function(e){ var tr=e.target.closest('tr.case'); if (tr && (e.key==='Enter'||e.key===' ')){ e.preventDefault(); toggle(tr.getAttribute('data-id')); var again=$('row-'+tr.getAttribute('data-id')); if(again) again.focus(); } });
  document.querySelectorAll('th button[data-sort]').forEach(function(b){ b.addEventListener('click', function(){ var k=b.getAttribute('data-sort'); if (k===sortKey) sortDir=-sortDir; else { sortKey=k; sortDir=1; } render(); }); });
  [q,fCat,fStatus,fType].forEach(function(el){ el.addEventListener('input', render); });
  $('expandAll').addEventListener('click', function(){ allOpen=!allOpen; if(!allOpen) open={}; this.textContent = allOpen?'Collapse all':'Expand all'; render(); });
  document.addEventListener('click', function(e){
    var a=e.target.closest('[data-jump]'); if(!a) return;
    e.preventDefault(); var id=a.getAttribute('data-jump');
    q.value=''; fCat.value=''; fStatus.value=''; fType.value=''; open[id]=true; render();
    var row=$('row-'+id); if(row){ row.scrollIntoView({behavior:'smooth',block:'center'}); row.focus({preventScroll:true}); }
  });
  window.addEventListener('beforeprint', function(){ allOpen=true; q.value=''; fCat.value=''; fStatus.value=''; fType.value=''; render(); });

  // Export
  function download(name, type, text){
    var blob = new Blob([text],{type:type}); var url = URL.createObjectURL(blob);
    var a = document.createElement('a'); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
  }
  $('exportJson').addEventListener('click', function(){ download('test-results.json','application/json', JSON.stringify(R,null,2)); });
  $('exportCsv').addEventListener('click', function(){
    var cols=['id','categoryLabel','scenario','preconditions','steps','expected','actual','status','executionType','relatedFiles','defect'];
    var head=['Test ID','Category','Scenario','Preconditions','Steps','Expected result','Actual result','Status','Execution type','Related files','Defect'];
    var cell=function(v){ v = Array.isArray(v) ? v.join(' | ') : (v==null?'':String(v)); if (/^[=+\\-@\\t\\r]/.test(v)) v="'"+v; return '"'+v.replace(/"/g,'""')+'"'; };
    var lines=[head.map(cell).join(',')].concat(visible().map(function(c){ return cols.map(function(k){return cell(c[k]);}).join(','); }));
    download('test-results.csv','text/csv;charset=utf-8', '\\ufeff'+lines.join('\\r\\n'));
  });

  render();
})();
</script>
</body>
</html>
`;
}
