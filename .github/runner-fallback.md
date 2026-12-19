# Linux runner selection

The local reusable workflow checks `blacksmith-8vcpu-ubuntu-2604` once per workflow run, with no checkout or token permissions. If the probe starts, it returns the Blacksmith label. If setup fails (for example when service is paused), it returns the fallback labels. Only the probe allows failure. A job that starts after the probe is never replayed, including if the provider goes down between jobs.

Set the Actions variable `BLACKSMITH_UNAVAILABLE=true` to bypass Blacksmith for new runs. Clear it after recovery. Existing queued jobs keep their original labels.

Fork pull requests always use GitHub-hosted runners. Public repositories default to GitHub-hosted `ubuntu-latest` on failure. Set `ISOLATED_RUNNERS=true` only after provisioning fresh, isolated, single-job runners scoped to this repository with the custom label `ha-rainforest-emu2-fallback`. Never attach a persistent private runner to a public repository. Treat every job, including the probe, as untrusted.

## Jobs that stay queued

The workflow timeout starts only when the probe gets a runner. Queue pickup requires a separately running controller and launcher. Committing these files does not provision that infrastructure.

GitHub requires [every requested label to match](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job). It [keeps an unassigned job queued](https://docs.github.com/en/actions/reference/runners/self-hosted-runners). To pick up that same job during an outage, the standby controller starts a single-use runner with the original Blacksmith label once a job has been queued for two minutes. GitHub chooses a matching queued job, which may be a different job in the same pool. Each new launch requires fresh queue evidence. Running, completed, and failed jobs are never retried.

## Connect the standby host

Use a controller outside the job VM. A permanently online runner with the Blacksmith label would compete with Blacksmith on every job. Registering only a generic self-hosted runner will not pick up queued Blacksmith jobs.

1. On the controller, install Node.js 24.2+ and GitHub CLI. Give `gh` **Actions read** access to this repository. Use a trusted copy of `runner-fallback.mjs` from main and keep controller credentials outside job VMs.
2. Provide a local executable that launches one fresh repository-scoped Linux x64 runner. It receives one comma-separated argument for the runner's custom `--labels`, either `ha-rainforest-emu2-fallback,blacksmith-8vcpu-ubuntu-2604` or `ha-rainforest-emu2-fallback`. Preserve the default `self-hosted`, `linux`, and `x64` labels. The executable receives only `PATH` in its environment. Use a compatible Ubuntu 26.04 image with the tools and resources of the primary runner.
3. Keep the launcher in the foreground until the job ends. Destroy the VM after one job and retire idle instances if Blacksmith wins the race. Isolate each job from the host, private networks and other jobs, including pull request and release workloads. See [GitHub's guidance on secure runner use](https://docs.github.com/en/actions/reference/security/secure-use).
4. Run one long-lived controller under a service supervisor. Replace any previous cron entry. Use a host with capacity for four isolated job VMs. The lock below prevents duplicate controllers while the controller itself can launch up to four runners concurrently.

```sh
flock -n /run/ha-rainforest-emu2/standby.lock node /opt/ha-rainforest-emu2/runner-fallback.mjs /opt/ha-rainforest-emu2/launch-ephemeral-runner
```

The controller waits 30 seconds between scans and starts at most one new runner per scan. The two-minute grace period starts when the controller first observes a queued Blacksmith job attempt. Approval waits do not count. The timer resets when the attempt leaves the queue, a scan fails, or the controller restarts. A waiting CI gate can occupy one slot while other runners finish the validation it needs.

Omit the launcher argument for a continuous dry run. The controller prints eligible labels and launches nothing. Stop it with Ctrl+C. Monitor stderr for failed scans and launcher errors. The controller keeps polling after errors.
