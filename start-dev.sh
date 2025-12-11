#!/bin/bash

# Start development servers
echo "🚀 Starting Tencent Cloud Dashboard development servers..."

# Check if ports are available
if lsof -Pi :3001 -sTCP:LISTEN -t >/dev/null ; then
    echo "❌ Port 3001 is already in use. Stopping existing process..."
    lsof -ti:3001 | xargs kill -9 2>/dev/null || true
    sleep 2
fi

if lsof -Pi :5173 -sTCP:LISTEN -t >/dev/null ; then
    echo "❌ Port 5173 is already in use. Stopping existing process..."
    lsof -ti:5173 | xargs kill -9 2>/dev/null || true
    sleep 2
fi

# Start backend in background
echo "🔧 Starting backend server..."
cd backend
/opt/homebrew/bin/pnpm run dev &
BACKEND_PID=$!
cd ..

# Wait a moment for backend to start
echo "⏳ Waiting for backend to initialize..."
sleep 5

# Start frontend
echo "🎨 Starting frontend server..."
cd frontend
/opt/homebrew/bin/pnpm run dev &
FRONTEND_PID=$!
cd ..

echo ""
echo "✅ Development servers started successfully!"
echo ""
echo "📊 Dashboard URLs:"
echo "   Frontend:     http://localhost:5173"
echo "   Backend API:  http://localhost:3001"
echo "   API Docs:     http://localhost:3001/api/docs"
echo "   Health Check: http://localhost:3001/health"
echo ""
echo "🔧 Development Tools:"
echo "   Database Studio: cd backend && pnpm run db:studio"
echo "   Backend Logs:    Check terminal output"
echo "   Frontend Logs:   Check browser console"
echo ""
echo "⚠️  Press Ctrl+C to stop all servers"
echo ""

# Function to cleanup on exit
cleanup() {
    echo ""
    echo "🛑 Stopping development servers..."
    kill $BACKEND_PID $FRONTEND_PID 2>/dev/null || true

    # Force kill if still running
    sleep 2
    lsof -ti:3001 | xargs kill -9 2>/dev/null || true
    lsof -ti:5173 | xargs kill -9 2>/dev/null || true

    echo "✅ All servers stopped"
    exit 0
}

# Set trap to cleanup on interrupt
trap cleanup INT TERM

# Wait for interrupt
wait