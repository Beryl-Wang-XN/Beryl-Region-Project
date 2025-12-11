# Tencent Cloud Regional Availability Dashboard

A comprehensive dashboard for tracking regional availability of Tencent Cloud products, specifically Cloud Virtual Machine (CVM) and Serverless Container Service Reserved Instances.

## Project Overview

This project creates an automated system to collect, validate, and display regional availability data for Tencent Cloud products through web scraping, data processing, and an interactive dashboard.

## Architecture

```
├── backend/                 # Node.js/Express API server
│   ├── src/
│   │   ├── scrapers/       # Web scraping modules
│   │   ├── database/       # Database models and migrations
│   │   ├── api/           # REST API endpoints
│   │   ├── scheduler/     # Automated data collection
│   │   └── validation/    # Data validation logic
│   └── package.json
├── frontend/               # React dashboard
│   ├── src/
│   │   ├── components/    # React components
│   │   ├── pages/         # Dashboard pages
│   │   ├── hooks/         # Custom React hooks
│   │   └── utils/         # Utility functions
│   └── package.json
├── database/              # Database schema and migrations
├── docs/                  # Documentation
└── scripts/              # Utility scripts
```

## Technology Stack

### Backend
- **Node.js** with **Express.js** - API server
- **Puppeteer** - Web scraping with Chrome automation
- **PostgreSQL** - Primary database
- **Prisma** - Database ORM
- **node-cron** - Scheduled tasks
- **Winston** - Logging

### Frontend
- **React 18** with **TypeScript**
- **Vite** - Build tool
- **Tailwind CSS** - Styling
- **React Query** - Data fetching
- **React Router** - Navigation
- **Recharts** - Data visualization

### Authentication & Scraping
- **Chrome MCP Server** - Browser automation for authenticated sessions
- **Bright Data MCP** - Alternative scraping solution
- **Puppeteer Stealth** - Anti-detection measures

## Features

### Phase 1: Data Collection
- ✅ Automated web scraping of Tencent Cloud purchase pages
- ✅ Support for CVM and EKS product data
- ✅ Authentication bypass using Chrome MCP Server
- ✅ Comprehensive error handling and retry logic

### Phase 2: Data Processing
- ✅ Matrix format organization (products vs regions)
- ✅ Data normalization and validation
- ✅ Change detection between collection cycles

### Phase 3: Database Storage
- ✅ PostgreSQL schema for product availability data
- ✅ Audit trails and historical data tracking
- ✅ Optimized queries with proper indexing

### Phase 4: Validation Interface
- ✅ Professional staff validation workflow
- ✅ Bulk editing capabilities
- ✅ Approval and flagging system

### Phase 5: Dashboard
- ✅ Interactive regional availability matrix
- ✅ Product and billing mode filtering
- ✅ Real-time data updates
- ✅ Export capabilities

### Phase 6: Automation
- ✅ Bi-weekly automated data collection
- ✅ Error notifications and monitoring
- ✅ Performance metrics and reporting

## Quick Start

### Prerequisites
- Node.js 18+
- PostgreSQL 14+
- Chrome/Chromium browser
- pnpm (recommended) or npm

### Installation

1. **Clone the repository**
```bash
git clone <repository-url>
cd tencent-cloud-dashboard
```

2. **Install dependencies**
```bash
# Install backend dependencies
cd backend
pnpm install

# Install frontend dependencies
cd ../frontend
pnpm install
```

3. **Setup database**
```bash
cd ../backend
cp .env.example .env
# Edit .env with your database credentials
pnpm run db:migrate
pnpm run db:seed
```

4. **Setup Chrome MCP Server** (for authentication bypass)
```bash
# Install Chrome MCP Server globally
pnpm install -g mcp-chrome-bridge

# Download and install Chrome extension from:
# https://github.com/hangwin/mcp-chrome/releases
```

5. **Start development servers**
```bash
# Terminal 1: Backend
cd backend
pnpm run dev

# Terminal 2: Frontend
cd frontend
pnpm run dev
```

## Configuration

### Environment Variables

Create `.env` files in both `backend/` and `frontend/` directories:

**Backend (.env)**
```env
DATABASE_URL="postgresql://user:password@localhost:5432/tencent_dashboard"
NODE_ENV="development"
PORT=3001
CHROME_MCP_URL="http://127.0.0.1:12306/mcp"
BRIGHT_DATA_API_TOKEN="your_bright_data_token"
LOG_LEVEL="info"
SCRAPING_SCHEDULE="0 0 */14 * *"  # Bi-weekly
```

**Frontend (.env)**
```env
VITE_API_BASE_URL="http://localhost:3001/api"
VITE_APP_TITLE="Tencent Cloud Regional Availability Dashboard"
```

## Usage

### Manual Data Collection
```bash
cd backend
pnpm run scrape:cvm
pnpm run scrape:eks
```

### API Endpoints
- `GET /api/products` - List all products
- `GET /api/regions` - List all regions
- `GET /api/availability` - Get availability matrix
- `POST /api/validation` - Submit validation data
- `GET /api/reports` - Generate reports

### Dashboard Features
- **Product Filter**: Filter by CVM, EKS, or all products
- **Region View**: Interactive map and list views
- **Billing Mode**: Filter by monthly, yearly, or spot instances
- **Export**: CSV, JSON, and PDF export options
- **Validation**: Staff validation interface with approval workflow

## Development

### Project Structure
```
backend/src/
├── scrapers/
│   ├── cvm-scraper.ts      # CVM product scraping
│   ├── eks-scraper.ts      # EKS product scraping
│   └── base-scraper.ts     # Common scraping utilities
├── database/
│   ├── models/             # Prisma models
│   └── migrations/         # Database migrations
├── api/
│   ├── routes/             # API route handlers
│   └── middleware/         # Express middleware
└── scheduler/
    └── cron-jobs.ts        # Scheduled tasks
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

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Support

For support and questions:
- Create an issue in the GitHub repository
- Check the [documentation](docs/)
- Review the [troubleshooting guide](docs/TROUBLESHOOTING.md)
