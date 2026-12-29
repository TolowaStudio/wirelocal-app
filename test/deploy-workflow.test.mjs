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

test('deploy.yml configures keyless Cloud Run deploy on main and workflow_dispatch only', () => {
  const workflowPath = path.join(rootDir, '.github/workflows/deploy.yml');
  const yml = fs.readFileSync(workflowPath, 'utf8');

  // Extract the `on:` block up to the next top-level key so triggers are checked structurally.
  const onBlockMatch = yml.match(/^on:\n([\s\S]*?)^\S/m);
  assert.ok(onBlockMatch, 'deploy.yml must define a top-level on: block');
  const onBlock = onBlockMatch[1];
  assert.match(
    onBlock,
    /^\s+push:\n\s+branches:(?:\s*\[main\]|\n\s+-\s*main\b)/m,
    'must trigger on push to main',
  );
  assert.match(onBlock, /^\s+workflow_dispatch:/m, 'must trigger on workflow_dispatch');
  assert.doesNotMatch(onBlock, /pull_request/i, 'must never trigger on pull_request');

  // Job-level permissions and concurrency.
  assert.match(yml, /^concurrency:\n\s+group:\s*\S+\n\s+cancel-in-progress:\s*false/m);
  const jobsSection = yml.slice(yml.indexOf('\njobs:\n'));
  assert.match(jobsSection, /^\s{4}permissions:\n(?:\s{6}(?:contents:\s*read|id-token:\s*write)\n){2}/m);

  // Keyless WIF auth via repository variables (no secrets or static keys).
  assert.match(yml, /uses:\s*google-github-actions\/auth@v2/);
  assert.match(yml, /workload_identity_provider:\s*\$\{\{\s*vars\.GCP_WORKLOAD_IDENTITY_PROVIDER\s*\}\}/);
  assert.match(yml, /service_account:\s*\$\{\{\s*vars\.GCP_SERVICE_ACCOUNT\s*\}\}/);
  assert.doesNotMatch(yml, /credentials_json|GCP_SA_KEY|secrets\.GCP_/);

  // Docker build/push to Artifact Registry and Cloud Run deploy + smoke check + traffic shift.
  assert.match(yml, /gcloud auth configure-docker "\$\{\{\s*env\.GCP_REGION\s*\}\}-docker\.pkg\.dev"/);
  assert.match(yml, /GCP_PROJECT:\s*tolowa-studio/);
  assert.match(yml, /GCP_REGION:\s*us-west1/);
  assert.match(yml, /AR_REPO:\s*wirelocal-app/);
  assert.match(yml, /SERVICE_NAME:\s*wirelocal-app/);
  assert.match(yml, /RUNTIME_SA:\s*wirelocal-runtime@tolowa-studio\.iam\.gserviceaccount\.com/);
  assert.match(yml, /docker build -t "\$\{IMAGE\}" \./);
  assert.match(yml, /docker push "\$\{IMAGE\}"/);
  assert.match(yml, /gcloud run deploy "\$\{SERVICE_NAME\}"/);
  assert.match(yml, /--service-account "\$\{RUNTIME_SA\}"/);
  assert.match(yml, /--allow-unauthenticated/);
  assert.match(yml, /--no-traffic/);
  assert.match(yml, /--tag "\$\{TAG\}"/);
  assert.match(yml, /for path in \/ \/privacy \/terms;/);
  assert.match(yml, /for attempt in 1 2 3 4 5;/);
  assert.match(yml, /"\$\{code\}" = "200"/);
  assert.match(yml, /gcloud run services update-traffic "\$\{SERVICE_NAME\}"[\s\S]*--to-latest/);

  // After promotion, the public hostnames must serve the build (WL-16 / WL-19 consumer-layer check).
  const promoteAt = yml.indexOf('Promote tagged revision to 100% traffic');
  const verifyAt = yml.indexOf('Verify public hostnames serve this build');
  assert.ok(promoteAt > 0 && verifyAt > promoteAt, 'public-host verification must run after promotion');
  const verify = yml.slice(verifyAt);
  assert.match(verify, /for host in wirelocal\.app www\.wirelocal\.app;/);
  assert.match(verify, /for path in \/ \/privacy \/terms \/privacy\/ \/terms\/;/);
  assert.match(verify, /\*:8080\*/);
  assert.match(verify, /grep -qiE \$'\^server:.*Google Frontend/);

  const mappingAt = yml.indexOf('Verify Cloud Run domain mappings are ready');
  assert.ok(mappingAt > promoteAt, 'domain-mapping check must run after auth and promotion');
  assert.match(yml, /install_components:\s*beta/);
  const mapping = yml.slice(mappingAt, verifyAt);
  assert.match(mapping, /for host in wirelocal\.app www\.wirelocal\.app;/);
  assert.match(mapping, /gcloud beta run domain-mappings describe/);
  assert.match(mapping, /\("Ready", "CertificateProvisioned"\)/);
});

// Runs a step's script the way Actions does, with stubbed network tools on PATH.
function runStep(name, stubs) {
  const yml = fs.readFileSync(path.join(rootDir, '.github/workflows/deploy.yml'), 'utf8');
  const from = yml.indexOf(`- name: ${name}`);
  assert.ok(from > 0, `missing step ${name}`);
  const lines = yml.slice(yml.indexOf('run: |\n', from) + 'run: |\n'.length).split('\n');
  const end = lines.findIndex((line) => line !== '' && !line.startsWith(' '.repeat(10)));
  const script = lines.slice(0, end === -1 ? lines.length : end).map((line) => line.slice(10)).join('\n');

  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-step-'));
  try {
    for (const [tool, body] of Object.entries({ sleep: 'exit 0', ...stubs })) {
      fs.writeFileSync(path.join(bin, tool), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    }
    return spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        TMPDIR: bin,
        GCP_REGION: 'us-west1',
        GCP_PROJECT: 'tolowa-studio',
      },
    });
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

test('domain-mapping step passes only when both conditions are True', () => {
  const step = 'Verify Cloud Run domain mappings are ready';
  const mapping = (ready, cert) =>
    `echo '${JSON.stringify({
      status: {
        conditions: [
          { type: 'Ready', status: ready },
          { type: 'CertificateProvisioned', status: cert },
        ],
      },
    })}'`;

  assert.equal(runStep(step, { gcloud: mapping('True', 'True') }).status, 0);
  assert.equal(runStep(step, { gcloud: mapping('True', 'False') }).status, 1);
  assert.equal(runStep(step, { gcloud: mapping('Unknown', 'True') }).status, 1);
  assert.equal(runStep(step, { gcloud: 'echo PERMISSION_DENIED >&2; exit 1' }).status, 1);
  // Only www is stuck: the apex passing must not hide it.
  const wwwStuck = `case "$*" in *www.*) ${mapping('True', 'False')} ;; *) ${mapping('True', 'True')} ;; esac`;
  assert.equal(runStep(step, { gcloud: wwwStuck }).status, 1);
});

test('public-host step requires server: Google Frontend on every response', () => {
  const step = 'Verify public hostnames serve this build';
  const curl = (server, redirect = '') => `
headers=''
while [ "$#" -gt 0 ]; do
  [ "$1" = '-D' ] && headers="$2"
  url="$1"
  shift
done
if [ -z "$headers" ]; then echo '<html>Wire Local</html>'; exit 0; fi
printf 'HTTP/2 200\\r\\nserver: ${server}\\r\\n\\r\\n' > "$headers"
${redirect || "printf '200 '"}`;

  const good = runStep(step, { curl: curl('Google Frontend') });
  assert.equal(good.status, 0, good.stdout + good.stderr);

  const wrongServer = runStep(step, { curl: curl('nginx') });
  assert.equal(wrongServer.status, 1);
  assert.match(wrongServer.stdout, /missing 'server: Google Frontend'/);

  const port = runStep(step, {
    curl: curl('Google Frontend', `printf '301 http://wirelocal.app:8080/x/'`),
  });
  assert.equal(port.status, 1);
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

test('scripts/gcp-setup.sh is valid bash and pins WIF to TolowaStudio/wirelocal-app main', () => {
  const scriptPath = path.join(rootDir, 'scripts/gcp-setup.sh');
  execFileSync('bash', ['-n', scriptPath]);
  const dryRun = execFileSync('bash', [scriptPath], { encoding: 'utf8' });

  assert.match(dryRun, /--attribute-condition=.*TolowaStudio\/wirelocal-app.*refs\/heads\/main/);
  assert.match(dryRun, /wirelocal-deployer@tolowa-studio\.iam\.gserviceaccount\.com/);
  assert.match(dryRun, /wirelocal-runtime@tolowa-studio\.iam\.gserviceaccount\.com/);
  assert.match(dryRun, /--role=roles\/run\.developer/);
  assert.match(dryRun, /--role=roles\/artifactregistry\.writer/);
  assert.match(dryRun, /--role=roles\/iam\.serviceAccountUser/);
  assert.match(dryRun, /gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER/);
  assert.match(dryRun, /gh variable set GCP_SERVICE_ACCOUNT/);
});
