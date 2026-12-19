import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createController } from './runner-fallback.mjs';

const primary = 'blacksmith-8vcpu-ubuntu-2604';
const queued = {
  id: 1,
  run_attempt: 1,
  status: 'queued',
  labels: [primary],
  created_at: '2020-01-01T00:00:00Z',
};
const direct = { ...queued, labels: ['self-hosted', 'linux', 'x64', 'ha-rainforest-emu2-fallback'] };

function fixture(runStatus = 'queued') {
  const children = [];
  let snapshot;
  let time;
  const poll = createController({
    now: () => time,
    get(path) {
      if (path === `runs?status=${runStatus}&per_page=100`) {
        return [123];
      }
      if (path === 'runs/123/jobs?filter=latest&per_page=100') {
        if (snapshot instanceof Error) {
          throw snapshot;
        }
        return snapshot;
      }
      return [];
    },
    launch(labels) {
      const child = new EventEmitter();
      children.push({ child, labels });
      return child;
    },
  });
  return {
    children,
    select: (jobs, ms) => {
      snapshot = jobs;
      time = ms;
      return poll();
    },
  };
}

test('starts the grace period at first queued observation, even for old jobs in active runs', () => {
  for (const status of ['queued', 'in_progress', 'waiting']) {
    const { select } = fixture(status);
    assert.equal(select([queued], 0), '');
    assert.equal(select([queued], 119_999), '');
    assert.equal(select([queued], 120_000), `ha-rainforest-emu2-fallback,${primary}`);
  }
});

test('resets queue age on disappearance, status changes and new attempts', () => {
  for (const change of [
    [],
    ...['waiting', 'in_progress', 'pending', 'completed'].map((status) => [{ ...queued, status }]),
  ]) {
    const { select } = fixture();
    select([queued], 0);
    assert.equal(select(change, 120_000), '');
    assert.equal(select([queued], 121_000), '');
  }
  const { select } = fixture();
  select([queued], 0);
  assert.equal(select([{ ...queued, run_attempt: 2 }], 120_000), '');
});

test('continues polling while a gate waits, without duplicate or unbounded launches', () => {
  const { select, children } = fixture();
  const jobs = Array.from({ length: 5 }, (_, index) => ({ ...queued, id: index + 1 }));
  select(jobs, 0);
  assert.equal(select(jobs, 120_000), `ha-rainforest-emu2-fallback,${primary}`);
  assert.equal(children.length, 1);
  assert.equal(select([queued], 150_000), '');
  assert.equal(select(jobs, 180_000), '');
  for (const ms of [300_000, 330_000, 360_000, 390_000]) {
    select(jobs.slice(1), ms);
  }
  assert.equal(children.length, 4);
  children[1].child.emit('close', 0);
  assert.equal(select(jobs.slice(2), 420_000), `ha-rainforest-emu2-fallback,${primary}`);
  assert.equal(children.length, 5);
});

test('one launcher may pick up a different job while the original remains queued', () => {
  const { select, children } = fixture();
  select([queued], 0);
  select([queued], 120_000);
  assert.equal(select([queued], 239_999), '');
  assert.equal(select([queued], 240_000), `ha-rainforest-emu2-fallback,${primary}`);
  assert.equal(children.length, 2);
});

test('honors a direct outage route immediately and never takes other pools', () => {
  const { select, children } = fixture();
  for (const labels of [
    ['self-hosted'],
    ['ubuntu-latest'],
    [primary, 'gpu'],
    [...direct.labels, 'gpu'],
  ]) {
    assert.equal(select([{ ...queued, labels }], 0), '');
  }
  assert.equal(select([direct], 1), 'ha-rainforest-emu2-fallback');
  assert.equal(children[0].labels, 'ha-rainforest-emu2-fallback');
  assert.equal(select([direct], 2), '');
});

test('never launches on failed reads or reuses stale observations', () => {
  const { select, children } = fixture();
  select([queued], 0);
  assert.throws(() => select(new Error('API unavailable'), 120_000), /API unavailable/u);
  assert.equal(select([queued], 130_000), '');
  assert.equal(children.length, 0);
});
