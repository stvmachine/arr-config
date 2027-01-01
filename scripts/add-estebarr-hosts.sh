#!/bin/bash
# Estebarr media stack: /etc/hosts pins for Plex + ErsatzTV.
# Re-run any time; existing lines are skipped (idempotent). Needs sudo.
#
# - FQDN pin (ADR-007): Plex 1.43.5+ refuses to proxy XMLTV artwork that
#   resolves to private/CGNAT space, so the funnel FQDN must resolve to
#   the PUBLIC funnel ingress. If Tailscale rotates the ingress, refresh
#   the IPs: `dig +short @1.1.1.1 ersatztv.tail27222.ts.net`
# - Bare-name pin (ADR-008): Plex's HDTC tuner traffic uses
#   http://ersatztv:5004, which must land on the tailnet IP — without
#   this, the MagicDNS search domain sends the bare name to the funnel
#   pin above and every tune fails ("Could not tune channel").

set -e

PIN_FQDN_IPS=(43.245.48.174 43.245.48.235)
PIN_FQDN=ersatztv.tail27222.ts.net
PIN_BARE=ersatztv
PIN_BARE_IP=100.124.254.102

for ip in "${PIN_FQDN_IPS[@]}"; do
    line="$ip $PIN_FQDN"
    if grep -q "^$line" /etc/hosts; then
        echo "present: $line"
    else
        echo "$line" | sudo tee -a /etc/hosts >/dev/null
        echo "added:   $line"
    fi
done

line="$PIN_BARE_IP $PIN_BARE"
if grep -q "^$line" /etc/hosts; then
    echo "present: $line"
else
    printf '\n# Plex ErsatzTV tuner (tailnet): bare name must resolve to the tailnet IP, not the funnel (ADR-008)\n%s %s\n' \
        "$PIN_BARE_IP" "$PIN_BARE" | sudo tee -a /etc/hosts >/dev/null
    echo "added:   $line"
fi
