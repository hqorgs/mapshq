# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in MapsHQ (`mapshq.org`, `api.mapshq.org`, `tiles.mapshq.org`, or this repository), please report it privately so we can investigate and remediate it before public disclosure.

- **Email:** `security@mapshq.org`
- **GitHub Private Vulnerability Reporting:** use the **Security → Report a vulnerability** button in `hqorgs/mapshq`.
- **Please do not** open a public GitHub issue for undisclosed security vulnerabilities.

## What to Include

- A clear description of the vulnerability and affected endpoint, component, or package.
- Minimal reproduction steps or proof-of-concept request/payload.
- Any relevant request IDs (`X-Request-Id`), timestamps, or expected vs. actual behavior.

## Response Targets

- **Acknowledgement:** within 2 business days.
- **Triage & severity assessment:** within 5 business days.
- **Remediation:** critical and high-severity issues are prioritized immediately; we coordinate disclosure timing with the reporter once a fix is deployed.

## Scope & Safe Harbor

- Test only against your own account, team, projects, and API keys.
- Avoid automated volumetric traffic, denial-of-service testing, or accessing other customers' data.
- Good-faith security research following this policy will not result in legal action against you.
