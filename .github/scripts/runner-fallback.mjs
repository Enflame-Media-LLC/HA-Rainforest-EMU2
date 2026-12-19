// Run on the standby host's controller, independent of both runner pools.
// See .github/runner-fallback.md for the one-job launcher contract.
import { execFileSync, spawn } from 'node:child_process';

const primary = 'blacksmith-8vcpu-ubuntu-2604';
const fallback = 'ha-rainforest-emu2-fallback';
const graceMs = 120_000;

function query(path, filter) {
  const output = execFileSync(
    'gh',
    [
      'api',
      '--paginate',
      `repos/Enflame-Media-LLC/HA-Rainforest-EMU2/actions/${path}`,
      '--jq',
      filter,
    ],
    { encoding: 'utf8', timeout: 30_000 }
  );
  return output
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const maxLaunchers = 4;

function queuedJobs(get) {
  // A run can change status during pagination. Inspect each run only once.
  const runs = new Set();
  for (const status of ['queued', 'in_progress', 'waiting']) {
    for (const id of get(`runs?status=${status}&per_page=100`, '.workflow_runs[].id')) {
      runs.add(id);
    }
  }

  const jobs = new Map();
  for (const id of runs) {
    const page = get(
      `runs/${id}/jobs?filter=latest&per_page=100`,
      '.jobs[] | {id, run_attempt, status, labels} | @json'
    );
    for (const job of page) {
      if (
        job.status !== 'queued' ||
        !Number.isSafeInteger(job.id) ||
        !Number.isSafeInteger(job.run_attempt)
      ) {
        continue;
      }
      const key = `${job.id}:${job.run_attempt}`;
      const { labels } = job;
      if (labels.length === 1 && labels[0] === primary) {
        jobs.set(key, primary);
      } else if (
        labels.length === 4 &&
        ['self-hosted', 'linux', 'x64', fallback].every((label) => labels.includes(label))
      ) {
        jobs.set(key, fallback);
      }
    }
  }
  return jobs;
}

export function createController({ get = query, now = () => performance.now(), launch } = {}) {
  let eligibleAt = new Map();
  let active = 0;

  return function poll() {
    // Replace observations on every scan, including failed scans. A job created
    // before approval may only just have become eligible for a runner.
    const previous = eligibleAt;
    eligibleAt = new Map();
    const jobs = queuedJobs(get);
    const time = now();
    for (const [key, pool] of jobs) {
      const delay = pool === primary ? graceMs : 0;
      eligibleAt.set(key, previous.get(key) ?? time + delay);
    }

    // Request at most one new VM per fresh snapshot. A launcher stays alive
    // for the job's lifetime while later polls continue servicing other jobs.
    if (active >= maxLaunchers) {
      return '';
    }
    for (const [key, pool] of jobs) {
      if (time < eligibleAt.get(key)) {
        continue;
      }
      const labels = pool === primary ? `${fallback},${primary}` : fallback;
      if (launch) {
        const child = launch(labels);
        active++;
        // GitHub can give this VM a different matching job. Retry only if
        // the original is still queued after another full grace period.
        eligibleAt.set(key, time + graceMs);
        child.once('error', () => process.emitWarning('Standby launcher could not start'));
        child.once('close', (code) => {
          active--;
          if (code !== 0) {
            process.emitWarning('Standby launcher exited unsuccessfully');
          }
        });
      }
      return labels;
    }
    return '';
  };
}

if (import.meta.main) {
  const launcher = process.argv[2];
  const poll = createController({
    launch: launcher
      ? (labels) => spawn(launcher, [labels], { stdio: 'inherit', env: { PATH: process.env.PATH } })
      : undefined,
  });

  function tick() {
    try {
      const labels = poll();
      if (!launcher && labels) {
        process.stdout.write(`${labels}\n`);
      }
    } catch {
      process.emitWarning(
        'Standby poll failed. Check GitHub CLI access and launcher configuration.'
      );
    }
    setTimeout(tick, 30_000);
  }
  tick();
}
