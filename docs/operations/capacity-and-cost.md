# Capacity, Monthly Cost & Scaling Triggers (`#98`)

## Launch Baseline Monthly Cost (Single Box + Shared R2 Tiles)
| Component | Sizing | Est. Monthly Cost (USD) |
|---|---|---|
| Primary API + Search box (`m7g.xlarge`, 4 vCPU, 16 GiB RAM, 100 GB gp3) | us-east-1 | ~$115 |
| S3 artifacts & encrypted backups (~60 GB) | us-east-1 | ~$2 |
| Cloudflare Workers Paid + R2 tiles/assets | Global edge | ~$6 |
| Optional EU replica (`m7g.xlarge`, eu-central-1, `#99`) | eu-central-1 | ~$125 |
| Optional Routing box (Valhalla `m7g.large` 8 GiB, ADR 0006) | us-east-1 | ~$58 |

## Scaling Triggers
1. **Typesense RSS > 75% of RAM (12 GiB on 16 GiB box)**: Promote to `r7g.xlarge` (32 GiB RAM) or shard NA/EU across two boxes.
2. **Sustained p95 `/v1/suggest` > 100 ms or CPU > 70% for 15 min**: Add EU read replica (`eu-central-1`) with Cloudflare geo-routing (`#99`).
3. **Cloudflare R2 / Worker requests > 50M/month**: Review edge cache TTLs (`#62`) and per-key abuse limits (`#67`).
