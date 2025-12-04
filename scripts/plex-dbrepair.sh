#!/bin/bash
#
# Plex DBRepair Helper Script
# Usage: ./scripts/plex-dbrepair.sh [command]
# Commands: auto, check, repair, reindex, prune, status
#

set -e

COMMAND=${1:-auto}
PLEX_CONFIG="/config/plex-config"
DB_PATH="/config/Library/Application Support/Plex Media Server/Plug-in Support/Databases"
SQLITE_PATH="/usr/lib/plexmediaserver"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}Plex DBRepair Helper${NC}"
echo "Command: $COMMAND"
echo ""

# Check if Plex is running
if docker compose ps plex | grep -q "Up"; then
    echo -e "${YELLOW}Stopping Plex container...${NC}"
    docker compose stop plex
    STOPPED_BY_SCRIPT=true
else
    echo -e "${GREEN}Plex is already stopped${NC}"
    STOPPED_BY_SCRIPT=false
fi

echo ""
echo -e "${GREEN}Running DBRepair: $COMMAND${NC}"
echo ""

# Run DBRepair using docker exec approach with a temporary container
# We use --entrypoint to prevent Plex from starting
# For repair/auto commands, we add 'ignore' to handle constraint errors
if [ "$COMMAND" = "repair" ] || [ "$COMMAND" = "auto" ]; then
    DBREPAIR_CMD="ignore ${COMMAND}"
else
    DBREPAIR_CMD="${COMMAND}"
fi

docker run --rm \
  --entrypoint /bin/bash \
  -v "${PLEX_CONFIG}:/config" \
  lscr.io/linuxserver/plex:latest \
  -c "cd /config && \
      wget -q -O DBRepair.sh https://raw.githubusercontent.com/ChuckPa/DBRepair/master/DBRepair.sh && \
      chmod +x DBRepair.sh && \
      ./DBRepair.sh --sqlite ${SQLITE_PATH} --databases '${DB_PATH}' ${DBREPAIR_CMD}"

EXIT_CODE=$?

echo ""

# Restart Plex if we stopped it
if [ "$STOPPED_BY_SCRIPT" = true ]; then
    if [ $EXIT_CODE -eq 0 ]; then
        echo -e "${GREEN}Starting Plex container...${NC}"
        docker compose start plex
    else
        echo -e "${RED}DBRepair failed. Plex will remain stopped.${NC}"
        echo "You may want to investigate the issue before starting Plex."
    fi
fi

exit $EXIT_CODE

