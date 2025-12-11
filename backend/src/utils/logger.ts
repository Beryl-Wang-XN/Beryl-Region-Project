import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import path from 'path';

// Define log levels
const logLevels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  debug: 4,
};

// Define colors for each log level
const logColors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  debug: 'white',
};

// Add colors to winston
winston.addColors(logColors);

// Define log format
const logFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss:ms' }),
  winston.format.errors({ stack: true }),
  winston.format.json(),
  winston.format.prettyPrint()
);

// Console format for development
const consoleFormat = winston.format.combine(
  winston.format.colorize({ all: true }),
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss:ms' }),
  winston.format.errors({ stack: true }),
  winston.format.printf(
    (info) => `${info.timestamp} ${info.level}: ${info.message}${info.stack ? '\n' + info.stack : ''}`
  )
);

// Create transports array
const transports: winston.transport[] = [];

// Console transport (always enabled)
transports.push(
  new winston.transports.Console({
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
    format: process.env.NODE_ENV === 'production' ? logFormat : consoleFormat,
  })
);

// File transports (if enabled)
if (process.env.LOG_FILE_ENABLED === 'true') {
  const logDir = process.env.LOG_FILE_PATH || 'logs';
  
  // Error log file
  transports.push(
    new DailyRotateFile({
      filename: path.join(logDir, 'error-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      format: logFormat,
      maxSize: process.env.LOG_MAX_SIZE || '20m',
      maxFiles: process.env.LOG_MAX_FILES || '14d',
      zippedArchive: true,
    })
  );
  
  // Combined log file
  transports.push(
    new DailyRotateFile({
      filename: path.join(logDir, 'combined-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      format: logFormat,
      maxSize: process.env.LOG_MAX_SIZE || '20m',
      maxFiles: process.env.LOG_MAX_FILES || '14d',
      zippedArchive: true,
    })
  );
  
  // HTTP requests log file
  transports.push(
    new DailyRotateFile({
      filename: path.join(logDir, 'http-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      level: 'http',
      format: logFormat,
      maxSize: process.env.LOG_MAX_SIZE || '20m',
      maxFiles: process.env.LOG_MAX_FILES || '14d',
      zippedArchive: true,
    })
  );
}

// Create logger instance
export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  levels: logLevels,
  format: logFormat,
  transports,
  exitOnError: false,
});

// Create specialized loggers for different components
export const scraperLogger = logger.child({ component: 'scraper' });
export const apiLogger = logger.child({ component: 'api' });
export const dbLogger = logger.child({ component: 'database' });
export const schedulerLogger = logger.child({ component: 'scheduler' });

// Helper functions for structured logging
export const logScrapingStart = (productType: string, region?: string) => {
  scraperLogger.info('Scraping started', {
    productType,
    region,
    timestamp: new Date().toISOString(),
  });
};

export const logScrapingComplete = (
  productType: string,
  region: string | undefined,
  duration: number,
  recordsCollected: number,
  recordsUpdated: number,
  errors: number
) => {
  scraperLogger.info('Scraping completed', {
    productType,
    region,
    duration,
    recordsCollected,
    recordsUpdated,
    errors,
    timestamp: new Date().toISOString(),
  });
};

export const logScrapingError = (
  productType: string,
  region: string | undefined,
  error: Error,
  context?: Record<string, any>
) => {
  scraperLogger.error('Scraping error', {
    productType,
    region,
    error: {
      message: error.message,
      stack: error.stack,
      name: error.name,
    },
    context,
    timestamp: new Date().toISOString(),
  });
};

export const logApiRequest = (
  method: string,
  url: string,
  statusCode: number,
  duration: number,
  userAgent?: string,
  ip?: string
) => {
  apiLogger.http('API request', {
    method,
    url,
    statusCode,
    duration,
    userAgent,
    ip,
    timestamp: new Date().toISOString(),
  });
};

export const logApiError = (
  method: string,
  url: string,
  error: Error,
  statusCode: number,
  userAgent?: string,
  ip?: string
) => {
  apiLogger.error('API error', {
    method,
    url,
    error: {
      message: error.message,
      stack: error.stack,
      name: error.name,
    },
    statusCode,
    userAgent,
    ip,
    timestamp: new Date().toISOString(),
  });
};

export const logDatabaseQuery = (query: string, duration: number, error?: Error) => {
  if (error) {
    dbLogger.error('Database query error', {
      query,
      duration,
      error: {
        message: error.message,
        stack: error.stack,
        name: error.name,
      },
      timestamp: new Date().toISOString(),
    });
  } else {
    dbLogger.debug('Database query executed', {
      query,
      duration,
      timestamp: new Date().toISOString(),
    });
  }
};

export const logSchedulerJob = (
  jobName: string,
  status: 'started' | 'completed' | 'failed',
  duration?: number,
  error?: Error
) => {
  const logData = {
    jobName,
    status,
    duration,
    timestamp: new Date().toISOString(),
    ...(error && {
      error: {
        message: error.message,
        stack: error.stack,
        name: error.name,
      },
    }),
  };

  if (status === 'failed') {
    schedulerLogger.error('Scheduled job failed', logData);
  } else {
    schedulerLogger.info('Scheduled job status', logData);
  }
};

// Export default logger
export default logger;
