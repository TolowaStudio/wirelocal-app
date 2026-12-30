# wirelocal.app

## Deploy

A merge does not deploy by itself. The agent that merges to `main` then runs
`scripts/deploy.sh --apply` from a clean checkout of `origin/main`, under the
standing approval TOL-4011.

It uses the existing `gcloud` login (with the `beta` component) and creates no
service account, key or IAM binding. Without `--apply` it only prints the plan.
