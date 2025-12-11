# Getting Started with Tencent Cloud Regional Availability Dashboard

This guide will help you set up and run the Tencent Cloud Regional Availability Dashboard on your local development environment.

## Prerequisites

Before you begin, ensure you have the following installed on your system:

### Required Software

1. **Node.js 18+** - [Download from nodejs.org](https://nodejs.org/)
2. **PostgreSQL 14+** - [Download from postgresql.org](https://www.postgresql.org/download/)
3. **Chrome/Chromium Browser** - For web scraping functionality
4. **Git** - For version control

### Recommended Tools

1. **pnpm** - Faster package manager (install with `npm install -g pnpm`)
2. **VS Code** - Recommended IDE with extensions:
   - TypeScript and JavaScript Language Features
   - Prisma
   - Tailwind CSS IntelliSense
   - ES7+ React/Redux/React-Native snippets

## Quick Setup

### Automated Setup (Recommended)

Run the automated setup script:

```bash
# Make the script executable (if not already)
chmod +x scripts/setup.sh

# Run the setup script
./scripts/setup.sh
```

This script will:
- Check system requirements
- Install all dependencies
- Set up environment files
- Configure the database
- Install Chrome MCP Server
- Create development scripts

### Manual Setup

If you prefer to set up manually or the automated script fails:

#### 1. Clone and Install Dependencies

```bash
# Install backend dependencies
cd backend
pnpm install  # or npm install

# Install frontend dependencies
cd ../frontend
pnpm install  # or npm install
cd ..
```

#### 2. Environment Configuration

```bash
# Copy environment files
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Edit `backend/.env` with your configuration:

```env
# Database (required)
DATABASE_URL="postgresql://username:password@localhost:5432/tencent_dashboard"

# JWT Secret (required)
JWT_SECRET="your-super-secret-jwt-key-change-this-in-production"

# Chrome MCP Server (optional but recommended)
CHROME_MCP_URL="http://127.0.0.1:12306/mcp"
CHROME_MCP_ENABLED=true

# Other settings can use defaults for development
```

#### 3. Database Setup

```bash
cd backend

# Generate Prisma client
pnpm run db:generate

# Run database migrations
pnpm run db:migrate

# Seed with initial data
pnpm run db:seed
```

#### 4. Chrome MCP Server Setup (Optional but Recommended)

For authenticated web scraping, install Chrome MCP Server:

```bash
# Install globally
pnpm install -g mcp-chrome-bridge

# Download Chrome extension
# Visit: https://github.com/hangwin/mcp-chrome/releases
# Download the latest release and extract it

# Install in Chrome:
# 1. Open chrome://extensions/
# 2. Enable "Developer mode"
# 3. Click "Load unpacked"
# 4. Select the extracted extension folder
# 5. Click the extension icon and connect
```

## Running the Application

### Development Mode

#### Option 1: Use the Start Script (Recommended)

```bash
# Start both backend and frontend
./start-dev.sh
```

#### Option 2: Start Manually

```bash
# Terminal 1: Start backend
cd backend
pnpm run dev

# Terminal 2: Start frontend
cd frontend
pnpm run dev
```

### Access the Application

- **Frontend Dashboard**: http://localhost:5173
- **Backend API**: http://localhost:3001
- **API Documentation**: http://localhost:3001/api/docs
- **Health Check**: http://localhost:3001/health

### Stop Development Servers

```bash
# If using start script
./stop-dev.sh

# Or manually stop with Ctrl+C in each terminal
```

## First Steps After Setup

### 1. Verify Installation

1. Open http://localhost:5173 in your browser
2. You should see the dashboard homepage
3. Check that the API is responding at http://localhost:3001/health

### 2. Test Data Collection

1. Navigate to the "Scraping" section in the dashboard
2. Try triggering a manual CVM data collection
3. Monitor the progress and check for any errors

### 3. Explore the Dashboard

- **Dashboard**: Overview of regional availability
- **Products**: Manage CVM and EKS products
- **Regions**: Manage supported regions
- **Availability Matrix**: Interactive availability grid
- **Validation**: Review and approve scraped data
- **Reports**: Generate availability reports
- **Scraping**: Monitor and control data collection

## Development Workflow

### Making Changes

1. **Backend Changes**: 
   - Edit files in `backend/src/`
   - Server auto-restarts with `tsx watch`
   - Check logs in terminal

2. **Frontend Changes**:
   - Edit files in `frontend/src/`
   - Hot reload updates browser automatically
   - Check browser console for errors

3. **Database Changes**:
   ```bash
   cd backend
   # Edit schema.prisma
   pnpm run db:migrate
   ```

### Testing

```bash
# Backend tests
cd backend
pnpm run test
pnpm run test:coverage

# Frontend tests
cd frontend
pnpm run test
pnpm run test:ui
```

### Code Quality

```bash
# Lint and format backend
cd backend
pnpm run lint
pnpm run format

# Lint and format frontend
cd frontend
pnpm run lint
pnpm run format
```

## Troubleshooting

### Common Issues

#### Database Connection Error

```
Error: Can't reach database server
```

**Solution**: 
1. Ensure PostgreSQL is running
2. Check DATABASE_URL in `backend/.env`
3. Create the database if it doesn't exist:
   ```sql
   CREATE DATABASE tencent_dashboard;
   ```

#### Port Already in Use

```
Error: Port 3001 is already in use
```

**Solution**:
```bash
# Find and kill process using the port
lsof -ti:3001 | xargs kill -9

# Or change the port in backend/.env
PORT=3002
```

#### Chrome MCP Server Not Working

**Solution**:
1. Ensure Chrome extension is installed and enabled
2. Check that the extension is connected (green status)
3. Verify CHROME_MCP_URL in `backend/.env`
4. Try restarting Chrome

#### Build Errors

**Solution**:
1. Clear node_modules and reinstall:
   ```bash
   rm -rf node_modules package-lock.json
   pnpm install
   ```
2. Check Node.js version (must be 18+)
3. Update dependencies if needed

### Getting Help

1. **Check Logs**: Look at terminal output for error messages
2. **API Logs**: Check `backend/logs/` directory
3. **Browser Console**: Check for frontend errors
4. **Database Studio**: Use `pnpm run db:studio` to inspect data
5. **Health Check**: Visit http://localhost:3001/health

### Performance Tips

1. **Use pnpm**: Faster than npm for package management
2. **Enable Caching**: Redis for API caching (optional)
3. **Optimize Queries**: Use database indexes effectively
4. **Monitor Memory**: Watch for memory leaks during development

## Next Steps

Once you have the application running:

1. **Configure Scraping**: Set up Chrome MCP Server for authenticated scraping
2. **Add Regions**: Configure the regions you want to monitor
3. **Schedule Collection**: Set up automated bi-weekly data collection
4. **Customize Dashboard**: Modify the frontend to match your needs
5. **Deploy**: Follow the deployment guide for production setup

## Additional Resources

- [API Documentation](http://localhost:3001/api/docs)
- [Architecture Overview](./ARCHITECTURE.md)
- [Deployment Guide](./DEPLOYMENT.md)
- [Contributing Guidelines](./CONTRIBUTING.md)
- [Chrome MCP Server](https://github.com/hangwin/mcp-chrome)
- [Bright Data MCP](https://brightdata.com/blog/ai/web-scraping-with-mcp)
