# Self-Hosted MapsHQ Deployment (`#199`)

Run MapsHQ search entirely inside your own VPC or air-gapped environment with zero outbound callbacks.

## Sizing
- **Single region (e.g. EU or US):** 8 GiB RAM, 4 vCPU, 40 GB SSD (per ADR 0001 benchmarks).
- **Full NA + EU:** 16 GiB RAM, 4–8 vCPU, 100 GB NVMe SSD.

## Offline Installation
1. Download the release directory: every file its `manifest.json` lists ([release layout](https://github.com/hqorgs/mapshq/blob/main/docs/data/releases.md)).
2. Verify offline that your signed licence covers every country in the manifest, and every file's size and SHA-256:
   ```bash
   ./buddy maps:install ./release --licence ./licence.json
   ```
3. Start the stack:
   ```bash
   docker compose -f docker/self-hosted/docker-compose.yml up -d
   ```

## Redistribution-Eligible Sources
Only open-licence sources whose terms permit downstream redistribution (see `docs/legal/data-licences.md`) are included in self-hosted release bundles.
