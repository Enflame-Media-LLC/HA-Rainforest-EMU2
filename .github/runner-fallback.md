# Linux runner selection

The GitHub-hosted selector reads the result of a permissionless Blacksmith probe. The default branch starts the probe independently on `workflow_run` and supersedes pending probes when the parent finishes. Both jobs skip checkout. The selector has only Actions read access. When adding a Linux workflow, include its workflow name in `blacksmith-probe.yml`.

Only a successful check on a matching `blacksmith-4vcpu-ubuntu-2404-*` runner for this run ID and attempt selects Blacksmith. Rejection, a missing probe, unavailable API access or ten unsuccessful polls select fallback. Each request allows three seconds followed by a two-second wait. Fork pull requests, pull request target events and Dependabot skip probing. The next run checks again automatically without any repository variable or external controller.

Public workloads fall back to GitHub-hosted Ubuntu. No self-hosted pool is requested.

A probe verifies availability at selection time. GitHub cannot move a workload that already has runner labels. If availability changes afterwards, inspect the affected run before retrying, especially for deployments. The selector never retries a workload. The GitHub-hosted selector needs available GitHub Actions capacity.
