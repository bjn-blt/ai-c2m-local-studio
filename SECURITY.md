# Security policy

## Report a vulnerability privately

Use **Security → Advisories → Report a vulnerability** on the GitHub repository if available. If the button is missing, open an issue asking [@bjn-blt](https://github.com/bjn-blt) for a private reporting channel. Keep technical details and attachments out of the public issue.

In the private report, include the affected version or commit, operating system, engine, impact and minimal steps to reproduce with synthetic data. Remove credentials, personal paths, logs containing private source and real project files.

## Run the studio safely

Keep the service on loopback. Native renderers and plugins run with your account's filesystem and network permissions. Approve only code you trust, including AI-generated edits. When using external AI, review the destination and selected context before sending.

See the [trust model](docs/SECURITY.md) and [verification record](docs/ACCEPTANCE.md) for the available controls and their limits.
