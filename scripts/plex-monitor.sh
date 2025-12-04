#!/bin/bash
#
# Plex Database Corruption Monitor
# Monitors Plex container and automatically repairs database if corruption is detected
# Usage: ./scripts/plex-monitor.sh [--daemon]
#

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
DBREPAIR_SCRIPT="${SCRIPT_DIR}/plex-dbrepair.sh"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Check for database corruption in logs
check_for_corruption() {
    local container_name="plex"
    
    # Check if container exists
    if ! docker ps -a --format '{{.Names}}' | grep -q "^${container_name}$"; then
        return 1
    fi
    
    # Check if container is stopped
    if ! docker ps --format '{{.Names}}' | grep -q "^${container_name}$"; then
        echo -e "${YELLOW}Container ${container_name} is stopped. Checking logs for corruption...${NC}"
        
        # Check logs for database corruption errors
        local corruption_patterns=(
            "database disk image is malformed"
            "sqlite3_statement_backend::loadOne"
            "database.*corrupt"
            "UNIQUE constraint failed"
        )
        
        local logs=$(docker logs "${container_name}" --tail 100 2>&1)
        local found_corruption=false
        
        for pattern in "${corruption_patterns[@]}"; do
            if echo "$logs" | grep -qi "$pattern"; then
                echo -e "${RED}Found corruption pattern: ${pattern}${NC}"
                found_corruption=true
                break
            fi
        done
        
        if [ "$found_corruption" = true ]; then
            echo -e "${RED}Database corruption detected!${NC}"
            return 0
        else
            echo -e "${GREEN}No corruption detected in logs. Container may have stopped for other reasons.${NC}"
            return 1
        fi
    fi
    
    return 1
}

# Main monitoring function
monitor_plex() {
    echo -e "${BLUE}Plex Database Corruption Monitor${NC}"
    echo "Monitoring Plex container for database corruption..."
    echo ""
    
    while true; do
        if check_for_corruption; then
            echo -e "${YELLOW}Attempting automatic database repair...${NC}"
            echo ""
            
            # Run DBRepair
            if [ -f "$DBREPAIR_SCRIPT" ]; then
                cd "$PROJECT_DIR"
                if bash "$DBREPAIR_SCRIPT" auto; then
                    echo -e "${GREEN}Database repair completed successfully!${NC}"
                    echo -e "${GREEN}Plex should now be running.${NC}"
                else
                    echo -e "${RED}Database repair failed. Manual intervention may be required.${NC}"
                fi
            else
                echo -e "${RED}DBRepair script not found at: ${DBREPAIR_SCRIPT}${NC}"
            fi
            
            echo ""
            echo -e "${BLUE}Resuming monitoring...${NC}"
            echo ""
        fi
        
        # Wait before next check
        sleep 60
    done
}

# One-time check function
check_once() {
    if check_for_corruption; then
        echo -e "${YELLOW}Attempting automatic database repair...${NC}"
        echo ""
        
        if [ -f "$DBREPAIR_SCRIPT" ]; then
            cd "$PROJECT_DIR"
            bash "$DBREPAIR_SCRIPT" auto
        else
            echo -e "${RED}DBRepair script not found at: ${DBREPAIR_SCRIPT}${NC}"
            exit 1
        fi
    else
        echo -e "${GREEN}No database corruption detected.${NC}"
    fi
}

# Main
if [ "$1" = "--daemon" ]; then
    monitor_plex
else
    check_once
fi

