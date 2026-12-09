#!/usr/bin/env node
// Newman-style command-line runner for Bruno collections.
// Wraps the Bruno CLI (`bru`), runs every collection under a folder, prints one
// summary, writes optional JSON reports, and exits 1 if anything failed.
//
// Usage:
//   node tools/bruno-run.js <path> -e "Demo (httpbin)" [options]
//
//   <path>                  A Bruno collection folder (has bruno.json), or a folder
//                           that contains collection folders (one level down).
//   -e, --env <name>        Environment name, as in environments/<name>.bru.
//   --env-var K=V           Override one environment variable (repeatable).
//   --secrets-env-file <f>  Passed to bru: .env file with BRUNO_* vault provider config
//                           (not secret values; see the Word guide, section 6).
//   --reports <dir>         Write one <collection>.json report per collection here.
//   --reports-junit <dir>   Write one <collection>.xml JUnit report per collection here.
//   --bail                  Stop after the first collection that fails.
//   -h, --help              Show this help.
//
// Exit codes: 0 = all requests and tests passed, 1 = any failure, 2 = usage or setup error.
// Bruno CLI is found via $BRU_BIN, then ./node_modules/.bin/bru, then `bru` on PATH.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

function usage(code) {
  const text = fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 19)
    .map((l) => l.replace(/^\/\/ ?/, '')).join('\n');
  (code === 0 ? console.log : console.error)(text);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { target: null, env: null, envVars: [], secrets: null, reports: null, junit: null, bail: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) { console.error(`Missing value for ${a}`); usage(2); }
      return argv[++i];
    };
    if (a === '-h' || a === '--help') usage(0);
    else if (a === '-e' || a === '--env') opts.env = next();
    else if (a === '--env-var') opts.envVars.push(next());
    else if (a === '--secrets-env-file') opts.secrets = next();
    else if (a === '--reports') opts.reports = next();
    else if (a === '--reports-junit') opts.junit = next();
    else if (a === '--bail') opts.bail = true;
    else if (a.startsWith('-')) { console.error(`Unknown option: ${a}`); usage(2); }
    else if (!opts.target) opts.target = a;
    else { console.error(`Unexpected argument: ${a}`); usage(2); }
  }
  if (!opts.target) { console.error('Missing <path>.'); usage(2); }
  if (!opts.env) { console.error('Missing -e <environment name>.'); usage(2); }
  return opts;
}

function findBru() {
  if (process.env.BRU_BIN) return process.env.BRU_BIN;
  const local = path.join(__dirname, '..', 'node_modules', '.bin', 'bru');
  if (fs.existsSync(local)) return local;
  const probe = spawnSync('bru', ['--version'], { encoding: 'utf8' });
  if (probe.status === 0) return 'bru';
  console.error('Bruno CLI not found. Run `npm install` in the project, or set BRU_BIN.');
  process.exit(2);
}

function collectionRoots(target) {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) { console.error(`Path not found: ${abs}`); process.exit(2); }
  if (fs.existsSync(path.join(abs, 'bruno.json'))) return [abs];
  const roots = fs.readdirSync(abs)
    .map((n) => path.join(abs, n))
    .filter((p) => fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'bruno.json')));
  if (!roots.length) { console.error(`No Bruno collections (folders with bruno.json) under: ${abs}`); process.exit(2); }
  return roots.sort();
}

// Count requests, tests and assertions from the Bruno JSON reporter.
// The CLI's own summary table shows "Tests 0/0" for script tests, so it is not used for counts.
function summarise(report) {
  const s = { requests: 0, requestsFailed: 0, tests: 0, testsFailed: 0, failures: [] };
  for (const iter of report) {
    for (const r of iter.results || []) {
      s.requests++;
      const name = (r.test && r.test.filename) || '(unnamed)';
      if (r.status !== 'pass' || r.error) s.requestsFailed++;
      const tests = [
        ...(r.preRequestTestResults || []),
        ...(r.postResponseTestResults || []),
        ...(r.testResults || []),
        ...(r.assertionResults || []),
      ];
      for (const t of tests) {
        s.tests++;
        if (t.status !== 'pass') {
          s.testsFailed++;
          s.failures.push(`${name}: ${t.description || t.name || 'test'}${t.error ? ' - ' + t.error : ''}`);
        }
      }
      if (r.error) s.failures.push(`${name}: request error - ${r.error}`);
      else if (r.status !== 'pass' && !tests.some((t) => t.status !== 'pass')) {
        s.failures.push(`${name}: request ${r.status}`);
      }
    }
  }
  return s;
}

function runCollection(bru, root, opts, slug) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bruno-run-'));
  const jsonPath = path.join(tmp, 'report.json');
  const xmlPath = path.join(tmp, 'report.xml');
  const args = ['run', '-r', '--env', opts.env, '--reporter-json', jsonPath];
  if (opts.junit) args.push('--reporter-junit', xmlPath);
  if (opts.secrets) args.push('--secrets-env-file', path.resolve(opts.secrets));
  for (const kv of opts.envVars) args.push('--env-var', kv);

  const res = spawnSync(bru, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let report = null;
  if (fs.existsSync(jsonPath)) report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (opts.reports) {
    fs.mkdirSync(opts.reports, { recursive: true });
    if (report) fs.copyFileSync(jsonPath, path.join(opts.reports, `${slug}.json`));
  }
  if (opts.junit && fs.existsSync(xmlPath)) {
    fs.mkdirSync(opts.junit, { recursive: true });
    fs.copyFileSync(xmlPath, path.join(opts.junit, `${slug}.xml`));
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  if (!report) {
    return { slug, requests: 0, requestsFailed: 0, tests: 0, testsFailed: 0,
      failures: [`bru produced no report (exit ${res.status}): ${(res.stderr || res.stdout).trim().split('\n').slice(-3).join(' | ')}`] };
  }
  return { slug, ...summarise(report) };
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const bru = findBru();
  const roots = collectionRoots(opts.target);
  const results = [];

  for (const root of roots) {
    const name = path.basename(root);
    const slug = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const r = runCollection(bru, root, opts, slug);
    r.name = name;
    results.push(r);
    const ok = r.requestsFailed === 0 && r.testsFailed === 0 && !r.failures.length;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${plural(r.requests, 'request')}, tests ${r.tests - r.testsFailed}/${r.tests} passed`);
    if (opts.bail && !ok) break;
  }

  const bad = results.filter((r) => r.failures.length);
  if (bad.length) {
    console.log('\nFailures:');
    for (const r of bad) for (const f of r.failures) console.log(`  - ${f}`);
  }
  const tot = results.reduce((a, r) => ({
    requests: a.requests + r.requests, tests: a.tests + r.tests, testsFailed: a.testsFailed + r.testsFailed,
    requestsFailed: a.requestsFailed + r.requestsFailed,
  }), { requests: 0, tests: 0, testsFailed: 0, requestsFailed: 0 });
  console.log(`\nTotal: ${plural(results.length, 'collection')}, ${plural(tot.requests, 'request')}, ` +
    `tests ${tot.tests - tot.testsFailed}/${tot.tests} passed, ${tot.requestsFailed} failed request(s).`);

  process.exit(bad.length ? 1 : 0);
}

main();
