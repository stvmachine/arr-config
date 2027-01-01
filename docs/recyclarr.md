# Recyclarr Setup Guide

Recyclarr automatically synchronizes recommended settings from TRaSH guides to Sonarr and Radarr instances.

Recyclarr is deployed as a long-running container (a sleep loop) by the Alchemy
stack; run `docker exec` against the container name for one-off commands.

## Setup

1. Deploy the stack (or just start the container):

   ```bash
   pnpm alchemy deploy
   # or, if it exists but is stopped:
   docker start recyclarr
   ```

2. Generate default configuration file:
   ```bash
   docker exec recyclarr recyclarr config create
   ```
   This creates `/config/recyclarr-config/recyclarr.yml`

3. Get API keys from Sonarr and Radarr:
   - Sonarr: Settings → General → API Key
   - Radarr: Settings → General → API Key

4. Edit `/config/recyclarr-config/recyclarr.yml` and add your instances:
   ```yaml
   sonarr:
     - base_url: http://sonarr:8989
       api_key: YOUR_SONARR_API_KEY_HERE

   radarr:
     - base_url: http://radarr:7878
       api_key: YOUR_RADARR_API_KEY_HERE
   ```

5. Test the configuration:
   ```bash
   docker exec recyclarr recyclarr sync
   ```

## Manual Sync

Run `docker exec recyclarr recyclarr sync` anytime to sync manually.

## Scheduling

To run Recyclarr automatically, set up a cron job or use your system's task scheduler to run the sync command periodically.

Example cron job (runs every 6 hours):
```bash
0 */6 * * * docker exec recyclarr recyclarr sync
```
