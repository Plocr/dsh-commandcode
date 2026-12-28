## Summary

<!-- What problem does this PR solve, and what changed? Link related issues. -->

Fixes #

## Type of change

- [ ] Bug fix
- [ ] New feature / capability
- [ ] Documentation / templates
- [ ] Compatibility / host adaptation
- [ ] Build, test, or CI change
- [ ] Refactor / internal cleanup

## Testing

<!-- Check what you ran and paste key results. Describe real-host or real-device checks separately from simulated/offline tests. -->

- [ ] `npm test` (offline suite)
- [ ] `npm run verify:client` (or `npm run build:client` when `src/client/` changed)
- [ ] `npm run verify:dollar`
- [ ] `npm run verify:host` in a disposable `DSH_HOME` (state `DSH_BIN`)
- [ ] dsh-go `@dsh-go/plugin-kit check --load` (state kit version; required for native changes)
- [ ] Real host/device check (describe host version, platform/device, and what was checked)
- [ ] Host update path checked with a fake `pluginManager` (or real host, state which); npm auth/Registry limits noted
- [ ] ZDR path checked where relevant (config, `x-cmd-zdr` only on generated routes, unknown capability, 422 no strip-retry, export)
- [ ] Not applicable (explain)

Host versions / Node version tested:

## Compatibility, privacy, and data flow

- Affected hosts: <!-- DSH Desktop/Web 0.3/0.4, dsh-go version, Node -->
- Settings / export format / credential-reference changes:
- New outbound destinations or changes to data sent/stored (see `docs/privacy.md`):
- ZDR / request-header changes and whether capability claims or 422 retry behavior changed:
- Host plugin-manager update / npm Registry behavior changes (must keep GitHub/tgz as read-only fallback):
- Verification status wording: <!-- State exactly what was run (offline test, local isolated host, real Desktop/device, or Actions); do not claim untested hosts or Actions runs as passed -->
- Breaking changes / migration notes:

## Screenshots (UI changes only)

<!-- Light and dark theme, Chinese and English. Redact API keys, auth headers, account names, emails, and conversation content. -->

## Checklist

- [ ] I read `CONTRIBUTING.md` and kept this change focused.
- [ ] I did not edit `lib/client.js` by hand; generated client output is rebuilt and in sync (if client sources changed).
- [ ] Tests cover the behavior change, or I explained why none are needed.
- [ ] I updated relevant docs under `docs/` and kept relative links valid.
- [ ] No API keys, auth headers, cookies, account names, emails, prompts, tool arguments, or conversation content are included in code, tests, fixtures, logs, or screenshots.
- [ ] I did not commit `node_modules`, `.npm-cache`, `scratch/`, or temporary tarballs.
- [ ] I ran the checks listed above, or explained what could not be run.
