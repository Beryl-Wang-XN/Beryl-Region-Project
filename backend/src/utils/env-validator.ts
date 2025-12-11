import { z } from 'zod';
import { logger } from './logger';

// Define environment schema
const envSchema = z.object({
  // Database
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection string'),
  
  // Server
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().regex(/^\d+$/, 'PORT must be a number').transform(Number).default('3001'),
  HOST: z.string().default('localhost'),
  
  // Authentication & Security
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  BCRYPT_ROUNDS: z.string().regex(/^\d+$/).transform(Number).default('12'),
  
  // Chrome MCP Server
  CHROME_MCP_URL: z.string().url().optional(),
  CHROME_MCP_ENABLED: z.string().transform(val => val === 'true').default('true'),
  
  // Bright Data (optional)
  BRIGHT_DATA_API_TOKEN: z.string().optional(),
  BRIGHT_DATA_ENABLED: z.string().transform(val => val === 'true').default('false'),
  
  // Scraping Configuration
  SCRAPING_ENABLED: z.string().transform(val => val === 'true').default('true'),
  SCRAPING_SCHEDULE: z.string().default('0 0 */14 * *'), // Bi-weekly
  SCRAPING_TIMEOUT: z.string().regex(/^\d+$/).transform(Number).default('300000'),
  SCRAPING_RETRY_ATTEMPTS: z.string().regex(/^\d+$/).transform(Number).default('3'),
  SCRAPING_RETRY_DELAY: z.string().regex(/^\d+$/).transform(Number).default('5000'),
  
  // Target URLs
  CVM_BASE_URL: z.string().url().default('https://buy.cloud.tencent.com/cvm'),
  EKS_BASE_URL: z.string().url().default('https://buy.cloud.tencent.com/eks'),
  
  // Logging
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),
  LOG_FILE_ENABLED: z.string().transform(val => val === 'true').default('true'),
  LOG_FILE_PATH: z.string().default('logs'),
  LOG_MAX_SIZE: z.string().default('20m'),
  LOG_MAX_FILES: z.string().default('14d'),
  
  // Email Notifications (optional)
  EMAIL_ENABLED: z.string().transform(val => val === 'true').default('false'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().regex(/^\d+$/).transform(Number).optional(),
  SMTP_SECURE: z.string().transform(val => val === 'true').optional(),
  SMTP_USER: z.string().email().optional(),
  SMTP_PASS: z.string().optional(),
  NOTIFICATION_EMAIL: z.string().email().optional(),
  
  // Rate Limiting
  RATE_LIMIT_WINDOW_MS: z.string().regex(/^\d+$/).transform(Number).default('900000'),
  RATE_LIMIT_MAX_REQUESTS: z.string().regex(/^\d+$/).transform(Number).default('100'),
  
  // CORS
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  CORS_CREDENTIALS: z.string().transform(val => val === 'true').default('true'),
  
  // Data Validation
  VALIDATION_ENABLED: z.string().transform(val => val === 'true').default('true'),
  AUTO_APPROVE_THRESHOLD: z.string().regex(/^0?\.\d+$|^1\.0+$/).transform(Number).default('0.95'),
  
  // Performance Monitoring
  MONITORING_ENABLED: z.string().transform(val => val === 'true').default('true'),
  METRICS_COLLECTION_INTERVAL: z.string().regex(/^\d+$/).transform(Number).default('60000'),
  
  // Cache (optional)
  REDIS_URL: z.string().url().optional(),
  CACHE_TTL: z.string().regex(/^\d+$/).transform(Number).default('3600'),
  
  // File Upload
  UPLOAD_MAX_SIZE: z.string().default('10mb'),
  UPLOAD_ALLOWED_TYPES: z.string().default('csv,json,xlsx'),
  
  // API Configuration
  API_VERSION: z.string().default('v1'),
  API_RATE_LIMIT: z.string().regex(/^\d+$/).transform(Number).default('1000'),
  API_TIMEOUT: z.string().regex(/^\d+$/).transform(Number).default('30000'),
});

// Type for validated environment
export type ValidatedEnv = z.infer<typeof envSchema>;

// Validate environment variables
export const validateEnv = (): ValidatedEnv => {
  try {
    const env = envSchema.parse(process.env);
    
    // Additional validation logic
    validateAdditionalConstraints(env);
    
    logger.info('Environment variables validated successfully');
    return env;
    
  } catch (error) {
    if (error instanceof z.ZodError) {
      logger.error('Environment validation failed:');
      error.errors.forEach((err) => {
        logger.error(`  ${err.path.join('.')}: ${err.message}`);
      });
    } else {
      logger.error('Unexpected error during environment validation:', error);
    }
    
    process.exit(1);
  }
};

// Additional validation constraints
const validateAdditionalConstraints = (env: ValidatedEnv) => {
  // Validate scraping configuration
  if (env.SCRAPING_ENABLED) {
    if (!env.CHROME_MCP_ENABLED && !env.BRIGHT_DATA_ENABLED) {
      throw new Error('At least one scraping method (Chrome MCP or Bright Data) must be enabled when scraping is enabled');
    }
    
    if (env.CHROME_MCP_ENABLED && !env.CHROME_MCP_URL) {
      throw new Error('CHROME_MCP_URL is required when Chrome MCP is enabled');
    }
    
    if (env.BRIGHT_DATA_ENABLED && !env.BRIGHT_DATA_API_TOKEN) {
      throw new Error('BRIGHT_DATA_API_TOKEN is required when Bright Data is enabled');
    }
  }
  
  // Validate email configuration
  if (env.EMAIL_ENABLED) {
    const requiredEmailFields = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'NOTIFICATION_EMAIL'];
    const missingFields = requiredEmailFields.filter(field => !process.env[field]);
    
    if (missingFields.length > 0) {
      throw new Error(`Email is enabled but missing required fields: ${missingFields.join(', ')}`);
    }
  }
  
  // Validate production-specific requirements
  if (env.NODE_ENV === 'production') {
    if (env.JWT_SECRET.length < 64) {
      logger.warn('JWT_SECRET should be at least 64 characters long in production');
    }
    
    if (!env.LOG_FILE_ENABLED) {
      logger.warn('File logging should be enabled in production');
    }
    
    if (env.LOG_LEVEL === 'debug') {
      logger.warn('Debug logging should not be used in production');
    }
  }
  
  // Validate timeout values
  if (env.SCRAPING_TIMEOUT < 30000) {
    logger.warn('SCRAPING_TIMEOUT is less than 30 seconds, which may cause timeouts');
  }
  
  if (env.API_TIMEOUT < 5000) {
    logger.warn('API_TIMEOUT is less than 5 seconds, which may cause timeouts');
  }
  
  // Validate retry configuration
  if (env.SCRAPING_RETRY_ATTEMPTS > 10) {
    logger.warn('SCRAPING_RETRY_ATTEMPTS is very high, which may cause long delays');
  }
  
  if (env.SCRAPING_RETRY_DELAY < 1000) {
    logger.warn('SCRAPING_RETRY_DELAY is less than 1 second, which may overwhelm the target server');
  }
  
  // Validate auto-approve threshold
  if (env.AUTO_APPROVE_THRESHOLD > 0.99) {
    logger.warn('AUTO_APPROVE_THRESHOLD is very high, most validations will require manual review');
  }
  
  if (env.AUTO_APPROVE_THRESHOLD < 0.5) {
    logger.warn('AUTO_APPROVE_THRESHOLD is very low, most validations will be auto-approved');
  }
};

// Helper function to get typed environment variables
export const getEnv = (): ValidatedEnv => {
  return validateEnv();
};

// Helper function to check if we're in development
export const isDevelopment = (): boolean => {
  return process.env.NODE_ENV === 'development';
};

// Helper function to check if we're in production
export const isProduction = (): boolean => {
  return process.env.NODE_ENV === 'production';
};

// Helper function to check if we're in test
export const isTest = (): boolean => {
  return process.env.NODE_ENV === 'test';
};
