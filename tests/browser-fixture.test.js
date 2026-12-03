const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const browser = process.env.UM_BROWSER_PATH ||
  (process.platform === 'win32' ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' : '');
const formHtml = fs.readFileSync(path.join(__dirname, 'fixtures', 'course-form.html'), 'utf8');
const contentSource = fs.readFileSync(path.join(root, 'content.js'), 'utf8')
  .replace("const SITE = 'umpass.umindanao.edu.ph';", "const SITE = '127.0.0.1';");

async function runBrowserFixture(variant = '') {
  const server = http.createServer((request, response) => {
    if (request.url === '/__content.js') {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      response.end(contentSource);
    } else if (request.url.startsWith('/feedback-form/course-assessment/answer')) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(formHtml);
    } else {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(`<!doctype html><html><body><script>
        const run = JSON.parse(sessionStorage.getItem('umpassSurveyFillerRun') || 'null');
        document.body.dataset.processed = String(run?.processed ?? -1);
        document.body.dataset.skipped = String(run?.skipped ?? -1);
        document.body.dataset.confirmed = sessionStorage.getItem('fixtureConfirmed') || '0';
      </script></body></html>`);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'um-survey-browser-'));
  try {
    const url = `http://127.0.0.1:${server.address().port}/feedback-form/course-assessment/answer${variant ? `?${variant}=1` : ''}`;
    const output = await new Promise((resolve, reject) => {
      const process = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run',
        `--user-data-dir=${profile}`, '--virtual-time-budget=5000', '--dump-dom', url]);
      let stdout = '', stderr = '';
      process.stdout.on('data', chunk => { stdout += chunk; });
      process.stderr.on('data', chunk => { stderr += chunk; });
      const timeout = setTimeout(() => { process.kill(); reject(new Error('Browser fixture timed out')); }, 30000);
      process.on('error', reject);
      process.on('exit', code => {
        clearTimeout(timeout);
        if (code === 0) resolve(stdout);
        else reject(new Error(`Browser fixture exited ${code}: ${stderr.slice(-600)}`));
      });
    });
    const value = name => Number(output.match(new RegExp(`data-${name}="(\\d+)"`))?.[1]);
    return { processed: value('processed'), skipped: value('skipped'), confirmed: value('confirmed') };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    const resolvedProfile = fs.realpathSync(profile);
    if (path.dirname(resolvedProfile) !== fs.realpathSync(os.tmpdir())) {
      throw new Error('Browser profile resolved outside the temporary directory');
    }
    fs.rmSync(resolvedProfile, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
  }
}

test('real browser fixture submits a complete known layout and skips an extra choice',
  { skip: !browser || !fs.existsSync(browser) }, async () => {
    assert.deepEqual(await runBrowserFixture(), { processed: 1, skipped: 0, confirmed: 1 });
    assert.deepEqual(await runBrowserFixture('unknown'), { processed: 0, skipped: 1, confirmed: 0 });
    assert.deepEqual(await runBrowserFixture('missing'), { processed: 0, skipped: 1, confirmed: 0 });
  });
