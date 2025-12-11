/**
 * 数据库配置文件
 * 支持MySQL、PostgreSQL和SQLite
 */

import * as path from 'path';

export interface DatabaseConfig {
  type: 'mysql' | 'postgresql' | 'sqlite';
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  database?: string;
  filename?: string; // SQLite文件路径
  ssl?: boolean;
  connectionLimit?: number;
}

// 默认使用SQLite，便于开发和部署
export const defaultConfig: DatabaseConfig = {
  type: 'sqlite',
  filename: path.join(__dirname, '../../data/tencent_cloud_scraper.db')  // 🔧 修复：使用 __dirname 构建绝对路径，确保无论从哪个目录运行都能正确找到数据库
};

// 生产环境可以使用MySQL或PostgreSQL
export const productionConfig: DatabaseConfig = {
  type: 'mysql',
  host: process.env['DB_HOST'] || 'localhost',
  port: parseInt(process.env['DB_PORT'] || '3306'),
  username: process.env['DB_USERNAME'] || 'root',
  password: process.env['DB_PASSWORD'] || '',
  database: process.env['DB_DATABASE'] || 'tencent_cloud_scraper',
  ssl: process.env['DB_SSL'] === 'true',
  connectionLimit: parseInt(process.env['DB_CONNECTION_LIMIT'] || '10')
};

// 根据环境变量选择配置
export const dbConfig: DatabaseConfig = process.env['NODE_ENV'] === 'production'
  ? productionConfig
  : defaultConfig;

// 表命名规则
export const TABLE_NAMING = {
  CHINA_NORMAL: 'china_normal',
  CHINA_WHITELIST: 'china_whitelist', 
  INTERNATIONAL_NORMAL: 'international_normal',
  INTERNATIONAL_WHITELIST: 'international_whitelist'
} as const;

// 生成表名的工具函数
export function generateTableName(
  site: 'china' | 'international',
  mode: 'normal' | 'whitelist',
  timestamp?: Date
): string {
  const date = timestamp || new Date();
  const dateStr = date.toISOString().split('T')[0]; // YYYY-MM-DD
  const timePart = date.toISOString().split('T')[1];
  const timeStr = timePart ? timePart.replace(/[:.]/g, '-').split('-').slice(0, 3).join('-') : '00-00-00'; // HH-mm-ss

  return `${site}_${mode}_${dateStr}_${timeStr}`;
}

// 解析表名获取信息
export function parseTableName(tableName: string): {
  site: 'china' | 'international';
  mode: 'normal' | 'whitelist';
  date: string;
  time?: string;
} | null {
  const parts = tableName.split('_');
  if (parts.length < 3) return null;

  // 安全地获取站点和模式，确保类型正确
  const site = parts[0];
  const mode = parts[1];

  // 验证站点和模式是否有效
  if (!site || !mode ||
      !['china', 'international'].includes(site) ||
      !['normal', 'whitelist'].includes(mode)) {
    return null;
  }

  // 🔧 修复：支持包含 'final' 的表名
  // 格式1: china_normal_2025-08-28_12-35-36
  // 格式2: china_normal_final_2025-09-09_16-03-17
  let date: string;
  let time: string | undefined;

  if (parts[2] === 'final' && parts.length >= 4) {
    // 包含 final 的表名
    date = parts[3] || '';
    time = parts.length > 4 ? parts[4] : undefined;
  } else {
    // 标准表名
    date = parts[2] || '';
    time = parts.length > 3 ? parts[3] : undefined;
  }

  // 确保日期不为空
  if (!date) {
    return null;
  }

  // 构建返回对象，明确处理 time 属性
  const result: {
    site: 'china' | 'international';
    mode: 'normal' | 'whitelist';
    date: string;
    time?: string;
  } = {
    site: site as 'china' | 'international',
    mode: mode as 'normal' | 'whitelist',
    date
  };

  // 只有当 time 存在时才添加到结果中
  if (time !== undefined) {
    result.time = time;
  }

  return result;
}
