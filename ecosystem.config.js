module.exports = {
  apps: [{
    name: 'complete-auto-scraper',
    script: 'npx',
    args: 'tsx src/scrapers/complete-auto-scraper.ts',
    cwd: './backend',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '2G',
    restart_delay: 4000,
    env: {
      NODE_ENV: 'production'
    },
    log_file: './logs/scraper-combined.log',
    out_file: './logs/scraper-out.log',
    error_file: './logs/scraper-error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    time: true,
    merge_logs: true,
    // 进程崩溃后的重启策略
    min_uptime: '10s',
    max_restarts: 5,
    // 忽略特定的退出码（正常完成）
    ignore_watch: ['node_modules', 'logs', 'src/output'],
    // 环境变量
    env_production: {
      NODE_ENV: 'production',
      LOG_LEVEL: 'info'
    }
  }]
};
