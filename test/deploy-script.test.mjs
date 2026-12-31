import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkFiles(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.astro') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, files);
    } else if (entry.name !== 'package-lock.json') {
      files.push(full);
    }
  }
  return files;
}

const host = (server, redirect = "printf '200 '") => `
headers=''
while [ "$#" -gt 0 ]; do
  [ "$1" = '-D' ] && headers="$2"
  url="$1"
  shift
done
echo "curl $url" >> "$CALL_LOG"
case "$url" in *tag.example*)
  if [ "$url" = "https://tag.example\${FAIL_PATH:-}" ]; then printf 500; else printf 200; fi
  exit 0 ;;
esac
if [ -z "$headers" ]; then echo '<html>Wire Local</html>'; exit 0; fi
printf 'HTTP/2 200\\r\\nserver: ${server}\\r\\n\\r\\n' > "$headers"
${redirect}`;

const mapping = (ready, cert) =>
  JSON.stringify({
    status: {
      conditions: [
        { type: 'Ready', status: ready },
        { type: 'CertificateProvisioned', status: cert },
      ],
    },
  });

// Runs the real script in a throwaway clone, with gcloud, curl and sleep stubbed on PATH.
function deploy({ args = ['--apply'], prepare, curl = host('Google Frontend'), www = mapping('True', 'True'), env } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-'));
  try {
    const repo = path.join(tmp, 'repo');
    const bin = path.join(tmp, 'bin');
    const log = path.join(tmp, 'gcloud.log');
    const git = (...a) =>
      execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { stdio: 'pipe' });
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(tmp, 'origin.git')]);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    fs.mkdirSync(path.join(repo, 'scripts'));
    fs.copyFileSync(path.join(rootDir, 'scripts/deploy.sh'), path.join(repo, 'scripts/deploy.sh'));
    git('add', '-A');
    git('commit', '-qm', 'one');
    git('remote', 'add', 'origin', path.join(tmp, 'origin.git'));
    git('push', '-q', 'origin', 'main');
    prepare?.(repo, git);
    const head = String(git('rev-parse', 'HEAD')).trim();

    const gcloud = `echo "$*" >> "${log}"
case "$*" in
  *"services describe"*) tag="sha-$(git rev-parse HEAD | cut -c1-7)"
    echo '{"status":{"traffic":[{"tag":"sha-0000000","url":"https://old.example"},{"tag":"'"$tag"'","url":"https://tag.example"}]}}' ;;
  *domain-mappings*www.*) echo '${www}' ;;
  *domain-mappings*) echo '${mapping('True', 'True')}' ;;
esac`;
    fs.mkdirSync(bin);
    for (const [tool, body] of Object.entries({ gcloud, curl, sleep: 'exit 0' })) {
      fs.writeFileSync(path.join(bin, tool), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    }
    const result = spawnSync('bash', [path.join(repo, 'scripts/deploy.sh'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, CALL_LOG: log, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: tmp, ...env },
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    return { ...result, calls, head };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('dry run is the default and calls no gcloud', () => {
  const run = deploy({ args: [] });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Dry run/);
  assert.equal(run.calls, '');
});

test('--apply deploys with no traffic, then promotes the checked tag, with no access changes', () => {
  const run = deploy();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  // The label is the checkout commit, and the promoted tag is the one deployed and checked.
  const tag = `sha-${run.head.slice(0, 7)}`;
  assert.match(
    run.calls,
    new RegExp(`run deploy wirelocal-app --source \\. .*--no-traffic --tag ${tag} --update-labels commit-sha=${run.head} `),
  );
  assert.match(run.calls, new RegExp(`update-traffic wirelocal-app .*--to-tags ${tag}=100 `));
  assert.doesNotMatch(run.calls, /iam|--service-account|unauthenticated/i);

  const script = fs.readFileSync(path.join(rootDir, 'scripts/deploy.sh'), 'utf8');
  assert.doesNotMatch(script, /\biam\b|iam-policy|--service-account|unauthenticated/i);
});

test('--apply refuses a dirty or non-main tree before calling gcloud', () => {
  const cases = {
    untracked: (repo) => fs.writeFileSync(path.join(repo, 'stray'), 'x'),
    modified: (repo) => fs.appendFileSync(path.join(repo, 'scripts/deploy.sh'), '\n'),
    unpushed: (repo, git) => git('commit', '-qm', 'two', '--allow-empty'),
    behind: (repo, git) => {
      git('commit', '-qm', 'two', '--allow-empty');
      git('push', '-q', 'origin', 'main');
      git('reset', '-q', '--hard', 'HEAD~1');
    },
  };
  for (const [name, prepare] of Object.entries(cases)) {
    const run = deploy({ prepare });
    assert.equal(run.status, 1, name);
    assert.equal(run.calls, '', name);
  }
});

test('/, /privacy and /terms are checked on the tagged URL before promotion', () => {
  const run = deploy();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const promoted = run.calls.indexOf('update-traffic');
  assert.notEqual(promoted, -1);
  for (const route of ['/', '/privacy', '/terms']) {
    const checked = run.calls.indexOf(`curl https://tag.example${route}\n`);
    assert.ok(checked !== -1 && checked < promoted, `${route} not checked before promotion`);
  }
  // An older tag is listed first; its URL must never be the one checked.
  assert.doesNotMatch(run.calls, /old\.example/);
});

test('a failure on any one tagged path is never promoted', () => {
  for (const route of ['/', '/privacy', '/terms']) {
    const run = deploy({ env: { FAIL_PATH: route } });
    assert.equal(run.status, 1, route);
    assert.doesNotMatch(run.calls, /update-traffic/, route);
  }
});

test('public hostname checks run after promotion', () => {
  const run = deploy();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const promoted = run.calls.indexOf('update-traffic');
  assert.notEqual(promoted, -1);
  for (const host of ['wirelocal.app', 'www.wirelocal.app']) {
    for (const route of ['/', '/privacy', '/terms', '/privacy/', '/terms/']) {
      const checked = run.calls.indexOf(`curl https://${host}${route}\n`);
      assert.ok(checked > promoted, `${host}${route} not checked after promotion`);
    }
  }
});

test('post-promotion checks fail on a stuck mapping, wrong server or port redirect', () => {
  assert.equal(deploy({ www: mapping('True', 'False') }).status, 1);
  assert.equal(deploy({ curl: host('nginx') }).status, 1);
  const port = host('Google Frontend', `printf '301 http://wirelocal.app:8080/x/'`);
  assert.equal(deploy({ curl: port }).status, 1);
});

test('.dockerignore and repo contain no legacy edge-vendor traces', () => {
  const forbidden = new RegExp(['cloud' + 'flare', 'wrang' + 'ler'].join('|'), 'i');
  const dockerignore = fs.readFileSync(path.join(rootDir, '.dockerignore'), 'utf8');
  assert.doesNotMatch(dockerignore, forbidden);

  for (const file of walkFiles(rootDir)) {
    const rel = path.relative(rootDir, file);
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, forbidden, `unexpected legacy reference in ${rel}`);
  }
});

