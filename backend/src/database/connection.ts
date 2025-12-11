/**
 * 数据库连接管理器
 * 支持多种数据库类型的统一接口
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as mysql from 'mysql2/promise';
import { Pool as PgPool } from 'pg';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseConfig, dbConfig } from './config';

export interface DatabaseConnection {
  connect(config: DatabaseConfig): Promise<void>;
  query(sql: string, params?: any[]): Promise<any>;
  execute(sql: string, params?: any[]): Promise<any>;
  close(): Promise<void>;
}

class SQLiteConnection implements DatabaseConnection {
  private db: Database | null = null;

  async connect(config: DatabaseConfig): Promise<void> {
    if (!config.filename) {
      throw new Error('SQLite filename is required');
    }

    // 确保数据目录存在
    const dir = path.dirname(config.filename);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = await open({
      filename: config.filename,
      driver: sqlite3.Database
    });

    // 启用外键约束
    await this.db.exec('PRAGMA foreign_keys = ON');
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    if (!this.db) throw new Error('Database not connected');

    if (sql.trim().toLowerCase().startsWith('select')) {
      return await this.db.all(sql, params);
    } else {
      return await this.db.run(sql, params);
    }
  }

  async execute(sql: string, params: any[] = []): Promise<any> {
    if (!this.db) throw new Error('Database not connected');
    return await this.db.run(sql, params);
  }

  async close(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }
}

class MySQLConnection implements DatabaseConnection {
  private pool: mysql.Pool | null = null;

  async connect(config: DatabaseConfig): Promise<void> {
    const poolConfig: any = {
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      database: config.database,
      connectionLimit: config.connectionLimit || 10,
      acquireTimeout: 60000,
      timeout: 60000
    };

    if (config.ssl) {
      poolConfig.ssl = {};
    }

    this.pool = mysql.createPool(poolConfig);
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    if (!this.pool) throw new Error('Database not connected');
    const [rows] = await this.pool.execute(sql, params);
    return rows;
  }

  async execute(sql: string, params: any[] = []): Promise<any> {
    if (!this.pool) throw new Error('Database not connected');
    const [result] = await this.pool.execute(sql, params);
    return result;
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

class PostgreSQLConnection implements DatabaseConnection {
  private pool: PgPool | null = null;

  async connect(config: DatabaseConfig): Promise<void> {
    this.pool = new PgPool({
      host: config.host,
      port: config.port,
      user: config.username,
      password: config.password,
      database: config.database,
      ssl: config.ssl,
      max: config.connectionLimit || 10
    });
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    if (!this.pool) throw new Error('Database not connected');
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async execute(sql: string, params: any[] = []): Promise<any> {
    if (!this.pool) throw new Error('Database not connected');
    const result = await this.pool.query(sql, params);
    return result;
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

// 数据库连接管理器
export class DatabaseManager {
  private connection: DatabaseConnection | null = null;
  private config: DatabaseConfig;

  constructor(config: DatabaseConfig = dbConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    if (this.connection) {
      return; // 已连接
    }

    switch (this.config.type) {
      case 'sqlite':
        this.connection = new SQLiteConnection();
        break;
      case 'mysql':
        this.connection = new MySQLConnection();
        break;
      case 'postgresql':
        this.connection = new PostgreSQLConnection();
        break;
      default:
        throw new Error(`Unsupported database type: ${this.config.type}`);
    }

    await this.connection.connect(this.config);
  }

  async query(sql: string, params: any[] = []): Promise<any> {
    await this.connect();
    return await this.connection!.query(sql, params);
  }

  async execute(sql: string, params: any[] = []): Promise<any> {
    await this.connect();
    return await this.connection!.execute(sql, params);
  }

  async close(): Promise<void> {
    if (this.connection) {
      await this.connection.close();
      this.connection = null;
    }
  }
}

// 全局数据库实例
export const db = new DatabaseManager();
