# Remote access to the homelab host

How the `Deploy homelab` workflow (`.github/workflows/deploy.yml`) reaches
this machine. Nothing here is exposed to the public internet — the only
public endpoint is the ErsatzTV funnel (ADR-007).

- Host: `estebans-macbook-pro-1.tail27222.ts.net` (tailnet IP `100.115.95.122`)
- Transport: SSH (Remote Login) over Tailscale
- Identity model: the connection is the identity — the workflow is trusted
  because it authenticates to SSH as `estvmachine`

## CI deploy path

The `Deploy homelab` workflow (manual trigger) joins the tailnet as an
ephemeral `tag:ci` node and SSHes in with a dedicated, restricted key:

- Deploy key: ed25519, installed in `~/.ssh/authorized_keys` restricted to
  `from="100.64.0.0/10"` (tailnet sources only) with no port/agent/X11
  forwarding — useless from anywhere but the tailnet.
- Host key pinned via the `DEPLOY_HOST_KEY` repo variable (no trust-on-first-use).
- Tailscale: the workflow runner joins via an OAuth client
  (`TS_OAUTH_CLIENT_ID` / `TS_OAUTH_SECRET` secrets).
- Repo config: secrets `DEPLOY_SSH_KEY`, `TS_OAUTH_CLIENT_ID`, `TS_OAUTH_SECRET`;
  variables `DEPLOY_HOST`, `DEPLOY_HOST_KEY`.
- The local private key file `~/.ssh/estebarr_ci_deploy` is redundant (the
  GitHub secret holds it) and can be deleted; only the `authorized_keys` line
  matters on this side.

The tailnet ACL must allow `tag:ci` → this Mac on port 22. With default
(allow-all) ACLs there is nothing to configure.

## Gotchas learned the hard way (macOS, Jan 2027)

- **Enabling Remote Login from the CLI needs Full Disk Access.**
  `sudo systemsetup -setremotelogin on` fails with
  "requires Full Disk Access privileges" unless the terminal app has been
  granted FDA (Privacy & Security → Full Disk Access) and been restarted.
  The GUI path has no such requirement.
- **Remote Login is hidden in System Settings** — General → Sharing →
  click **Advanced…** at the bottom of the pane. It is not in the top-level
  toggle list.
- SSH sessions source `~/.bashrc`, which prints `nvm` and dotfile noise
  (including a broken `.rover/env` line). Cosmetic; the deploy workflow pins
  its own `PATH` and works regardless.
- Non-interactive SSH (`BatchMode`) gets a minimal `PATH`; anything run over
  SSH that needs node/pnpm/docker must prepend them explicitly (see the deploy
  workflow's script for the working prefix).

## References

- Tailscale GitHub Action: <https://github.com/tailscale/github-action>
