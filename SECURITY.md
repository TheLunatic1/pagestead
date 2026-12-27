# Security Policy

Pagestead serves websites, keeps accounts and orders, and runs code that belongs to a site, so security reports are taken seriously. Pagestead has **not** had an independent security audit.

## Supported versions

Only the latest release. Fixes ship in a new release; older ones are not patched separately.

## Reporting a vulnerability

Please report privately, not in a public issue:

1. If GitHub's private vulnerability reporting is enabled for the repository, open the **Security** tab and choose **Report a vulnerability**, or go straight to <https://github.com/TheLunatic1/pagestead/security/advisories/new>. Only the maintainer sees a report sent this way.
2. If that form is not available, open a public issue that says only that you have a security report and want a private channel. Do not put details in the issue.

A useful report says which version and operating system you used, what you did, what happened, and what an attacker gains. A proof of concept helps but is not required.

There is no bug bounty and no guaranteed response time.

## Scope

In scope: the code in this repository, the published builds, and the packs in [`packs/`](packs/).

Out of scope: packs and templates made by others, a site's own code, the host a site runs on, and bugs in third-party components (report those upstream, but tell us if the way Pagestead uses one makes it exploitable).

## Threat model

What Pagestead is designed to do:

- Draw the page being edited in a sandboxed frame that cannot reach the Studio's session.
- Listen on this machine only by default, ask for a token or an account, and refuse requests for host names it was not told about.
- Check every change against the permissions of the person or agent who makes it.
- Hold code written by an AI, or that came with a pack or template, until a person allows it: it is not run in the server or on published pages before that.
- Never run the install scripts of npm packages.
- Refuse to fetch addresses inside the server's own network when the address came from data.

What it does not protect against:

- **Other software running as your user.** API keys, the Stripe key and secrets of server functions are in files in the site's `.cms` folder. They are not encrypted. Git leaves that folder out.
- **Code you allowed.** A component or server function you allow runs with what it was given, and npm packages come with their authors' code.
- **An AI agent with live access.** It can change everything its key allows, and text it reads can try to steer it. Give an agent access to drafts only if you want to look first.
- **A compromised release channel.** Builds are not code-signed.
