# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's private
vulnerability reporting: open the repository's **Security** tab and choose
**Report a vulnerability**, or go straight to
<https://github.com/LoboDorado/cinc-dashboard/security/advisories/new>.
Please don't open a public issue or pull request for it.

A useful report says:

- which version or commit is affected;
- how to reproduce the problem;
- what an attacker gains, such as signing in without valid credentials,
  acting beyond their role grants, reading another org's data, or running
  script in another user's session.

The report stays private between you and the maintainers until a fix is
released, and the advisory credits you unless you ask otherwise.

## Supported versions

Security fixes go into the newest release only. Upgrade to it to get them.

## Scope

In scope: the dashboard itself, meaning sign-in (local and LDAP), sessions,
role grants, and the requests it signs to cinc-server-ng and cinc-collector,
as well as its container image, Helm chart, and Compose example.

Out of scope: vulnerabilities in cinc-server-ng or cinc-collector
themselves (report those in their own repositories), and in a directory
server or database the dashboard connects to.
