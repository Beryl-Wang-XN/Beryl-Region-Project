#!/bin/bash

# Stop development servers
echo "🛑 Stopping Tencent Cloud Dashboard development servers..."

# Kill processes on ports 3001 and 5173
echo "🔧 Stopping backend server (port 3001)..."
lsof -ti:3001 | xargs kill -9 2>/dev/null || true

echo "🎨 Stopping frontend server (port 5173)..."
lsof -ti:5173 | xargs kill -9 2>/dev/null || true

# Wait a moment
sleep 2

# Check if processes are still running
if lsof -Pi :3001 -sTCP:LISTEN -t >/dev/null ; then
    echo "⚠️  Backend server still running on port 3001"
else
    echo "✅ Backend server stopped"
fi

if lsof -Pi :5173 -sTCP:LISTEN -t >/dev/null ; then
    echo "⚠️  Frontend server still running on port 5173"
else
    echo "✅ Frontend server stopped"
fi

echo "🎉 Development servers stopped successfully!"
