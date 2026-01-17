#!/bin/bash
#
# Install HAMA (HTTP AniDB Metadata Agent) for Plex
# Also installs Absolute Series Scanner (ASS) which is recommended
#

set -e

PLEX_CONFIG="/config/plex-config"
PLUGINS_DIR="${PLEX_CONFIG}/Library/Application Support/Plex Media Server/Plug-ins"
SCANNERS_DIR="${PLEX_CONFIG}/Library/Application Support/Plex Media Server/Scanners/Series"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}Installing HAMA and Absolute Series Scanner for Plex${NC}"
echo ""

# Check if Plex config directory exists
if [ ! -d "$PLEX_CONFIG" ]; then
    echo -e "${RED}Error: Plex config directory not found at ${PLEX_CONFIG}${NC}"
    echo "Make sure Plex has been started at least once."
    exit 1
fi

# Create directories if they don't exist
echo -e "${YELLOW}Creating directories...${NC}"
mkdir -p "$PLUGINS_DIR"
mkdir -p "$SCANNERS_DIR"

# Install Absolute Series Scanner (ASS)
echo -e "${YELLOW}Installing Absolute Series Scanner...${NC}"
ASS_URL="https://raw.githubusercontent.com/ZeroQI/Absolute-Series-Scanner/master/Scanners/Series/Absolute%20Series%20Scanner.py"
ASS_FILE="${SCANNERS_DIR}/Absolute Series Scanner.py"

if curl -L -f -o "$ASS_FILE" "$ASS_URL" 2>/dev/null; then
    chmod +x "$ASS_FILE"
    echo -e "${GREEN}✓ Absolute Series Scanner installed${NC}"
else
    echo -e "${RED}✗ Failed to download Absolute Series Scanner${NC}"
    exit 1
fi

# Install HAMA bundle
echo -e "${YELLOW}Installing HAMA bundle...${NC}"
HAMA_URL="https://github.com/ZeroQI/Hama.bundle/archive/refs/heads/master.zip"
TEMP_DIR=$(mktemp -d)
HAMA_BUNDLE_DIR="${PLUGINS_DIR}/Hama.bundle"

# Download and extract HAMA
if curl -L -f -o "${TEMP_DIR}/hama.zip" "$HAMA_URL" 2>/dev/null; then
    cd "$TEMP_DIR"
    unzip -q hama.zip
    
    # Remove old installation if it exists
    if [ -d "$HAMA_BUNDLE_DIR" ]; then
        echo -e "${YELLOW}Removing old HAMA installation...${NC}"
        rm -rf "$HAMA_BUNDLE_DIR"
    fi
    
    # Move to plugins directory
    mv Hama.bundle-master "$HAMA_BUNDLE_DIR"
    
    # Clean up
    rm -rf "$TEMP_DIR"
    
    echo -e "${GREEN}✓ HAMA bundle installed${NC}"
else
    echo -e "${RED}✗ Failed to download HAMA bundle${NC}"
    rm -rf "$TEMP_DIR"
    exit 1
fi

# Set permissions
echo -e "${YELLOW}Setting permissions...${NC}"
chmod -R 755 "$HAMA_BUNDLE_DIR"
chmod 755 "$ASS_FILE"

echo ""
echo -e "${GREEN}Installation complete!${NC}"
echo ""
echo -e "${BLUE}Next steps:${NC}"
echo "1. Restart Plex: docker compose restart plex"
echo "2. In Plex web interface, go to Settings > Server > Agents (Legacy)"
echo "3. For Shows: Select 'HamaTV' agent and enable 'Local Media Assets (TV)'"
echo "4. For Movies: Select 'HamaMovies' agent and enable 'Local Media Assets (Movies)'"
echo "5. Set 'Absolute Series Scanner' as the scanner for your anime library"
echo "6. Move 'Local Media Assets' to the top of the agent list for best results"
echo ""
echo "For more information, see: https://github.com/ZeroQI/Hama.bundle"

