#!/bin/bash

# Tencent Cloud Regional Availability Dashboard Setup Script
# This script sets up the complete development environment

set -e  # Exit on any error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Logging functions
log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Check system requirements
check_requirements() {
    log_info "Checking system requirements..."
    
    # Check Node.js
    if command_exists node; then
        NODE_VERSION=$(node --version | cut -d'v' -f2)
        REQUIRED_NODE_VERSION="18.0.0"
        if [ "$(printf '%s\n' "$REQUIRED_NODE_VERSION" "$NODE_VERSION" | sort -V | head -n1)" = "$REQUIRED_NODE_VERSION" ]; then
            log_success "Node.js $NODE_VERSION is installed"
        else
            log_error "Node.js version $REQUIRED_NODE_VERSION or higher is required. Found: $NODE_VERSION"
            exit 1
        fi
    else
        log_error "Node.js is not installed. Please install Node.js 18+ from https://nodejs.org/"
        exit 1
    fi
    
    # Check pnpm (preferred) or npm
    if command_exists pnpm; then
        PACKAGE_MANAGER="pnpm"
        log_success "pnpm is installed"
    elif command_exists npm; then
        PACKAGE_MANAGER="npm"
        log_warning "Using npm. Consider installing pnpm for better performance: npm install -g pnpm"
    else
        log_error "Neither pnpm nor npm is installed"
        exit 1
    fi
    
    # Check PostgreSQL
    if command_exists psql; then
        log_success "PostgreSQL is installed"
    else
        log_warning "PostgreSQL is not installed. You'll need to install it manually."
        log_info "Install PostgreSQL:"
        log_info "  macOS: brew install postgresql"
        log_info "  Ubuntu: sudo apt-get install postgresql postgresql-contrib"
        log_info "  Windows: Download from https://www.postgresql.org/download/"
    fi
    
    # Check Chrome/Chromium for scraping
    if command_exists google-chrome || command_exists chromium-browser || command_exists chromium; then
        log_success "Chrome/Chromium is installed"
    else
        log_warning "Chrome/Chromium not found. Install for web scraping functionality."
    fi
}

# Setup environment files
setup_environment() {
    log_info "Setting up environment files..."
    
    # Backend environment
    if [ ! -f "backend/.env" ]; then
        cp backend/.env.example backend/.env
        log_success "Created backend/.env from example"
        log_warning "Please edit backend/.env with your database credentials and other settings"
    else
        log_info "backend/.env already exists"
    fi
    
    # Frontend environment
    if [ ! -f "frontend/.env" ]; then
        cp frontend/.env.example frontend/.env
        log_success "Created frontend/.env from example"
    else
        log_info "frontend/.env already exists"
    fi
}

# Install dependencies
install_dependencies() {
    log_info "Installing dependencies..."
    
    # Install backend dependencies
    log_info "Installing backend dependencies..."
    cd backend
    $PACKAGE_MANAGER install
    log_success "Backend dependencies installed"
    cd ..
    
    # Install frontend dependencies
    log_info "Installing frontend dependencies..."
    cd frontend
    $PACKAGE_MANAGER install
    log_success "Frontend dependencies installed"
    cd ..
}

# Setup database
setup_database() {
    log_info "Setting up database..."
    
    # Check if .env exists and has DATABASE_URL
    if [ -f "backend/.env" ]; then
        if grep -q "DATABASE_URL=" backend/.env; then
            log_info "DATABASE_URL found in backend/.env"
            
            # Generate Prisma client
            cd backend
            $PACKAGE_MANAGER run db:generate
            log_success "Prisma client generated"
            
            # Run migrations
            log_info "Running database migrations..."
            $PACKAGE_MANAGER run db:migrate
            log_success "Database migrations completed"
            
            # Seed database
            log_info "Seeding database with initial data..."
            $PACKAGE_MANAGER run db:seed
            log_success "Database seeded"
            
            cd ..
        else
            log_warning "DATABASE_URL not configured in backend/.env"
            log_info "Please configure your database connection and run: cd backend && $PACKAGE_MANAGER run db:migrate"
        fi
    else
        log_warning "backend/.env not found. Skipping database setup."
    fi
}

# Setup Chrome MCP Server
setup_chrome_mcp() {
    log_info "Setting up Chrome MCP Server..."
    
    # Install Chrome MCP Bridge globally
    if command_exists pnpm; then
        pnpm config set enable-pre-post-scripts true
        pnpm install -g mcp-chrome-bridge
    else
        npm install -g mcp-chrome-bridge
    fi
    
    log_success "Chrome MCP Bridge installed globally"
    
    # Download Chrome extension
    log_info "Chrome MCP Server extension setup:"
    log_info "1. Download the latest extension from: https://github.com/hangwin/mcp-chrome/releases"
    log_info "2. Open Chrome and go to chrome://extensions/"
    log_info "3. Enable 'Developer mode'"
    log_info "4. Click 'Load unpacked' and select the downloaded extension folder"
    log_info "5. Click the extension icon and connect to see MCP configuration"
}

# Create necessary directories
create_directories() {
    log_info "Creating necessary directories..."
    
    # Create logs directory
    mkdir -p backend/logs
    mkdir -p frontend/dist
    mkdir -p database/backups
    mkdir -p docs/api
    
    log_success "Directories created"
}

# Setup development scripts
setup_scripts() {
    log_info "Setting up development scripts..."
    
    # Create start script
    cat > start-dev.sh << 'EOF'
#!/bin/bash

# Start development servers
echo "Starting Tencent Cloud Dashboard development servers..."

# Start backend in background
echo "Starting backend server..."
cd backend
npm run dev &
BACKEND_PID=$!
cd ..

# Wait a moment for backend to start
sleep 3

# Start frontend
echo "Starting frontend server..."
cd frontend
npm run dev &
FRONTEND_PID=$!
cd ..

echo "Development servers started!"
echo "Backend: http://localhost:3001"
echo "Frontend: http://localhost:5173"
echo "API Docs: http://localhost:3001/api/docs"
echo ""
echo "Press Ctrl+C to stop all servers"

# Wait for interrupt
trap 'kill $BACKEND_PID $FRONTEND_PID; exit' INT
wait
EOF
    
    chmod +x start-dev.sh
    log_success "Development start script created"
    
    # Create stop script
    cat > stop-dev.sh << 'EOF'
#!/bin/bash

# Stop development servers
echo "Stopping development servers..."

# Kill processes on ports 3001 and 5173
lsof -ti:3001 | xargs kill -9 2>/dev/null || true
lsof -ti:5173 | xargs kill -9 2>/dev/null || true

echo "Development servers stopped"
EOF
    
    chmod +x stop-dev.sh
    log_success "Development stop script created"
}

# Verify installation
verify_installation() {
    log_info "Verifying installation..."
    
    # Check if backend builds
    cd backend
    if $PACKAGE_MANAGER run build > /dev/null 2>&1; then
        log_success "Backend builds successfully"
    else
        log_warning "Backend build failed. Check dependencies and configuration."
    fi
    cd ..
    
    # Check if frontend builds
    cd frontend
    if $PACKAGE_MANAGER run build > /dev/null 2>&1; then
        log_success "Frontend builds successfully"
    else
        log_warning "Frontend build failed. Check dependencies and configuration."
    fi
    cd ..
}

# Main setup function
main() {
    echo "=================================================="
    echo "Tencent Cloud Regional Availability Dashboard"
    echo "Setup Script"
    echo "=================================================="
    echo ""
    
    check_requirements
    create_directories
    setup_environment
    install_dependencies
    setup_database
    setup_chrome_mcp
    setup_scripts
    verify_installation
    
    echo ""
    echo "=================================================="
    log_success "Setup completed successfully!"
    echo "=================================================="
    echo ""
    echo "Next steps:"
    echo "1. Configure your environment variables in backend/.env"
    echo "2. Set up Chrome MCP Server extension (see instructions above)"
    echo "3. Start development servers: ./start-dev.sh"
    echo "4. Open http://localhost:5173 in your browser"
    echo ""
    echo "Useful commands:"
    echo "  Start development: ./start-dev.sh"
    echo "  Stop development:  ./stop-dev.sh"
    echo "  Backend tests:     cd backend && $PACKAGE_MANAGER test"
    echo "  Frontend tests:    cd frontend && $PACKAGE_MANAGER test"
    echo "  Database studio:   cd backend && $PACKAGE_MANAGER run db:studio"
    echo ""
    echo "Documentation:"
    echo "  API Docs: http://localhost:3001/api/docs"
    echo "  README:   ./README.md"
    echo ""
}

# Run main function
main "$@"
