# Linux runner selection

Each calling workflow starts a GitHub-hosted selector. Only that selector needs Actions write access to dispatch a checkout-free probe on `main` and cancel its own pending probe. Neither job checks out code or receives deployment secrets. The probe has no token permissions.

A completed `Confirm Blacksmith` step on a matching `blacksmith-4vcpu-ubuntu-2404-*` runner selects `blacksmith-4vcpu-ubuntu-2404`. Rejection, unavailable API access, missing evidence or a 60-second polling deadline selects the fallback. Fork pull requests, pull request target events and Dependabot skip dispatch. The first run after recovery checks again automatically. No repository variable or external controller is needed.

Public workloads fall back to GitHub-hosted Ubuntu. No self-hosted pool is requested.

A probe verifies availability at selection time. GitHub cannot move a workload that already has runner labels. If availability changes afterwards, inspect the affected run before retrying, especially for deployments. The selector never retries a workload. The GitHub-hosted selector needs available GitHub Actions capacity.
