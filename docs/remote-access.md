# Remote access to the homelab host

How to reach this machine (the estebarr host) from other devices. Everything
runs over the tailnet — nothing is exposed to the public internet except the
ErsatzTV funnel (ADR-007).

- Host: `estebans-macbook-pro-1.tail27222.ts.net` (tailnet IP `100.115.95.122`)
- Transport: SSH (Remote Login) over Tailscale
- Identity model: the connection is the identity — Rex and the deploy workflow
  both trust whoever can authenticate to SSH as `estvmachine`

## Rex (terminal / agent sessions)

[Rex](https://www.superlogical.com/rex) runs its server on this Mac (sessions
survive disconnects; agents and shells keep running). Remote clients reach it
through SSH — Rex's recommended transport, since the server identifies callers
by their SSH login.

Address (same from any device):

```
ssh://estvmachine@estebans-macbook-pro-1.tail27222.ts.net
```

- **Rex for Mac**: `Add Remote Host…` → paste the address. Uses your existing
  SSH keys/config.
- **iPhone / iPad (Rex for iOS)**: add the host by the same address. Needs the
  Tailscale app on the device so the tailnet name resolves.
- **CLI from anywhere**: `rex hosts add estebarr-mac ssh://estvmachine@estebans-macbook-pro-1.tail27222.ts.net`,
  then `rex -S estebarr-mac ls`. (`rex hosts` is CLI-only today; it doesn't
  sync to the GUI clients.)

Setup that exists on this machine (done 2027-01-02):

- `~/.local/bin/rex` — symlink to the Rex CLI. Rex's SSH transport checks
  `~/.local/bin` explicitly, so `rex` is findable even in bare non-interactive
  SSH sessions with a minimal `PATH`.
- The host's tailnet SSH host key is in `~/.ssh/known_hosts`.

Verify the whole path anytime:

```bash
ssh estvmachine@estebans-macbook-pro-1.tail27222.ts.net 'rex ls'
```

It should list the live Rex sessions.

### Authentication notes

- Password auth with the Mac login password works out of the box.
- Key auth requires the device's **public** key in `~/.ssh/authorized_keys` on
  this Mac. The owner's personal keys are not in their own `authorized_keys`
  (normal — there was never a reason to SSH to this Mac before), so append a
  device's pubkey there when you want key-based login from it.

## CI deploy (same infrastructure)

The `Deploy homelab` workflow (`.github/workflows/deploy.yml`, manual trigger)
uses the same tailnet + SSH path with a dedicated, restricted key:

- Deploy key: ed25519, installed in `~/.ssh/authorized_keys` restricted to
  `from="100.64.0.0/10"` (tailnet sources only) with no port/agent/X11
  forwarding — useless from anywhere but the tailnet.
- Host key pinned via the `DEPLOY_HOST_KEY` repo variable (no trust-on-first-use).
- Tailscale: the workflow runner joins the tailnet as an ephemeral `tag:ci`
  node via an OAuth client (`TS_OAUTH_CLIENT_ID` / `TS_OAUTH_SECRET` secrets).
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
  (including a broken `.rover/env` line). Cosmetic; the Rex SSH transport and
  the deploy workflow both pin their own `PATH` and work regardless.
- Non-interactive SSH (`BatchMode`) gets a minimal `PATH`; anything run over
  SSH that needs node/pnpm/docker must prepend them explicitly (see the deploy
  workflow's script for the working prefix).

## References

- Rex remote access: <https://www.superlogical.com/rex/docs/linux/remote-access>
- Rex agents & CLI: <https://www.superlogical.com/rex/docs/automate/agent-skill>
- Tailscale GitHub Action: <https://github.com/tailscale/github-action>
