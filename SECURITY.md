# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's private vulnerability reporting: open the **Security** tab
of this repository and choose **Report a vulnerability**. Do not open a public issue or pull request for a security
problem.

Include what you found, how to reproduce it, and the impact you expect. We aim to acknowledge reports within three
working days and will keep you informed while we fix the issue. We are glad to credit reporters who want to be
named.

## In scope

- Code in this repository: `apps/web`, `packages/*` and the CI configuration.
- Anything that lets the interface leak key material, notes or the link between a wallet and its private balance,
  sends a user's funds somewhere they did not choose, or weakens the Content-Security-Policy.

## Out of scope

- The contracts and circuits. Report those to [moor-cash/moorcash-core](https://github.com/moor-cash/moorcash-core) the same
  way.
- Findings in third-party dependencies that are already public; report those upstream.
