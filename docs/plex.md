# Plex Setup Guide

Plex is a media server that organizes and streams your media collection. It provides a Netflix-like interface across many devices like your laptop, computer, phone, and TV.

## Initial Setup

1. Start the Plex container:

   ```bash
   docker compose up -d plex
   ```

2. Access the web interface at `http://your-server-ip:32400/web`

3. Complete the initial setup wizard:
   - Sign in or create a Plex account
   - Claim your server (if using `PLEX_CLAIM` environment variable, this is automatic)
   - Add your media libraries

4. Configure your media libraries:
   - Add libraries for Movies, TV Shows, Music, etc.
   - Point each library to the appropriate directory in `/data/media/`

## Configuration

The Plex configuration is stored in `/config/plex-config`. Ensure this directory has correct ownership matching `PUID_PLEX` and `PGID` environment variables.

### Preventing Database Corruption

**Important**: To prevent database corruption, follow these best practices:

#### Filesystem Best Practices

- **unRAID users**: Use `/mnt/cache/appdata/plex` instead of `/mnt/user/appdata/plex` to avoid the union filesystem layer which can cause database corruption.
- **All systems**: Use a direct path to a single filesystem (not a union/overlay filesystem) for the Plex config directory.
- **Avoid network filesystems**: Don't store the Plex database on NFS, CIFS/SMB, or other network-mounted filesystems if possible. If you must, ensure they're reliable and have proper locking support.
- **Use local storage**: Prefer local disk storage (SSD recommended) for the Plex config directory for better performance and reliability.
- **Avoid overlay filesystems**: Don't use Docker volumes with overlay2 driver issues, or union filesystems like MergerFS without proper configuration.

#### Additional Prevention Tips

1. **Regular database maintenance**: Run [DBRepair](https://github.com/ChuckPa/DBRepair) periodically to check and optimize the database (see [DBRepair Usage](#dbrepair-usage) section below).

2. **Proper shutdown**: Always stop Plex gracefully before shutting down the system:

   ```bash
   docker compose stop plex
   ```

3. **Backup regularly**: Set up automated backups of your Plex database directory.

4. **Monitor disk space**: Ensure adequate free space on the filesystem containing the Plex config (at least 10-20% free).

5. **Use WAL mode safely**: The database uses WAL (Write-Ahead Logging) mode. Ensure the filesystem properly supports this (most modern filesystems do).

Update the volume mount in `stacks/plex/compose.yml` if needed:

```yaml
volumes:
  - /mnt/cache/appdata/plex:/config  # Use cache-only path on unRAID
  # or
  - /config/plex-config:/config      # Direct path on other systems (preferred)
  # Avoid: network mounts, union filesystems, overlay filesystems
```

This prevents the common "database disk image is malformed" error caused by filesystem layer issues.

## Troubleshooting

### Database Corruption Error

If you see "database disk image is malformed", try repairing the database first using DBRepair:

1. **Try DBRepair first** (recommended):

   ```bash
   docker compose stop plex
   docker run --rm \
     -v /config/plex-config:/config \
     lscr.io/linuxserver/plex:latest \
     /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' auto"
   docker compose start plex
   ```

2. **If DBRepair cannot fix it**, restore from backup or recreate:
   - Stop Plex:

     ```bash
     docker compose stop plex
     ```

   - Backup the corrupted database:

     ```bash
     cp /config/plex-config/Library/Application\ Support/Plex\ Media\ Server/Plug-in\ Support/Databases/com.plexapp.plugins.library.db /config/plex-config/Library/Application\ Support/Plex\ Media\ Server/Plug-in\ Support/Databases/backups/
     ```

   - Remove corrupted database files:

     ```bash
     rm -f /config/plex-config/Library/Application\ Support/Plex\ Media\ Server/Plug-in\ Support/Databases/com.plexapp.plugins.library.db*
     ```

   - Start Plex (it will create a new database):

     ```bash
     docker compose up -d plex
     ```

   - Re-add your media libraries through the web interface

### Permission Issues

If Plex cannot access your media files or configuration:

1. Ensure the Plex config directory has correct ownership:

   ```bash
   sudo chown -R plex:mediacenter /config/plex-config
   ```

2. Verify the `PUID_PLEX` and `PGID` environment variables in your `.env` file match the user/group IDs

3. Ensure media directories are accessible:

   ```bash
   sudo chmod -R 775 /data/media
   sudo chown -R $(id -u):mediacenter /data/media
   ```

## DBRepair Usage

[DBRepair](https://github.com/ChuckPa/DBRepair) is a database repair and maintenance utility for Plex Media Server. It can check, repair, optimize, and reindex your Plex databases.

### Setup

1. Download DBRepair.sh:

   ```bash
   curl -L -o DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh
   chmod +x DBRepair.sh
   ```

### Running DBRepair with Docker

Since the Plex SQLite executable is inside the container, you need to run DBRepair using Docker.

**Quick Start**: Use the helper script for easier execution:

```bash
./scripts/plex-dbrepair.sh auto    # Automatic repair (recommended)
./scripts/plex-dbrepair.sh check   # Check database integrity
./scripts/plex-dbrepair.sh status  # Check status
```

**Manual Commands**: Here are the manual Docker commands if you prefer:

#### Check Database Status

```bash
docker compose stop plex
docker run --rm \
  -v /config/plex-config:/config \
  lscr.io/linuxserver/plex:latest \
  /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' status"
```

#### Automatic Repair (Recommended)

This will check, repair/optimize, and reindex the databases:

```bash
docker compose stop plex
docker run --rm \
  -v /config/plex-config:/config \
  lscr.io/linuxserver/plex:latest \
  /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' auto"
docker compose start plex
```

#### Other Useful Commands

**Check database integrity only:**

```bash
docker compose stop plex
docker run --rm \
  -v /config/plex-config:/config \
  lscr.io/linuxserver/plex:latest \
  /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' check"
docker compose start plex
```

**Reindex databases:**

```bash
docker compose stop plex
docker run --rm \
  -v /config/plex-config:/config \
  lscr.io/linuxserver/plex:latest \
  /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' reindex"
docker compose start plex
```

**Prune old transcoder cache files:**

```bash
docker compose stop plex
docker run --rm \
  -v /config/plex-config:/config \
  lscr.io/linuxserver/plex:latest \
  /bin/sh -c "cd /config && wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && chmod +x DBRepair.sh && ./DBRepair.sh --sqlite /usr/lib/plexmediaserver --databases '/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases' prune"
docker compose start plex
```

### Automatic Corruption Detection and Repair

The Plex stack includes a `plex-monitor` service that automatically monitors the Plex container. If it detects that Plex has stopped due to database corruption, it will automatically run DBRepair to fix the issue and restart Plex.

The monitor checks every 60 seconds for:

- Container stopped unexpectedly
- Database corruption errors in logs (e.g., "database disk image is malformed")
- Automatic repair and restart

This service is enabled by default in `stacks/plex/compose.yml`. To disable it, comment out the `plex-monitor` service.

**Manual Monitoring**: You can also run the monitor script manually:

```bash
# One-time check
./scripts/plex-monitor.sh

# Continuous monitoring (daemon mode)
./scripts/plex-monitor.sh --daemon
```

### Scheduling Regular Maintenance

You can create a cron job or scheduled task to run DBRepair automatically for preventive maintenance. For example, to run automatic repair weekly:

```bash
# Add to crontab (crontab -e)
0 3 * * 0 cd /path/to/ezarr && ./scripts/plex-dbrepair.sh auto
```

### Available Commands

- `auto` - Automatically check, repair/optimize, and reindex (recommended)
- `check` - Check database integrity
- `repair` - Repair and optimize databases
- `reindex` - Rebuild database indexes
- `prune` - Remove old image files from transcoder cache
- `purge` - Remove all temporary files left by PMS
- `deflate` - Deflate a bloated database
- `status` - Report PMS status and database state

For more information, see the [DBRepair GitHub repository](https://github.com/ChuckPa/DBRepair).

## Additional Resources

- [Plex Documentation](https://support.plex.tv/)
- [Plex Forums](https://forums.plex.tv/)
- [DBRepair Tool](https://github.com/ChuckPa/DBRepair) - Database repair utility for Plex Media Server
- [unRAID Database Corruption Prevention](https://www.reddit.com/r/unRAID/comments/u0q8is/plex_database_in_container_gets_corrupted_every/) - Discussion on preventing corruption with cache-only paths
