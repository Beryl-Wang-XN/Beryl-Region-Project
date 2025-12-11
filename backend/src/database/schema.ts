/**
 * 数据表结构定义
 * 基于CSV文件格式设计的表结构
 */

import { db } from './connection';

// 腾讯云统一数据接口（适用于所有产品：CVM、CDH、Lighthouse、AutoScaling等）
export interface TencentCloudData {
  id?: number;
  productCategory: string;
  productSubCategory: string;
  site: string;
  websiteUrl: string;
  billingMode: string;
  regiongroup: string;
  region: string;
  zone: string;  // 可用区字段
  'product_Cat.1': string;  // 产品分类字段1（架构类型、空值等）
  'product_Cat.2': string;  // 产品分类字段2（实例类型、类别信息等）
  productName: string;
  mark: string;
  timestamp: string;
  created_at?: string;
}

// 为了向后兼容，保留原有接口作为别名
export type TencentCloudCVMData = TencentCloudData;
export type TencentCloudCDHData = TencentCloudData;

// 获取创建表的SQL语句
export function getCreateTableSQL(tableName: string, dbType: 'sqlite' | 'mysql' | 'postgresql' = 'sqlite'): string {
  switch (dbType) {
    case 'sqlite':
      return `
        CREATE TABLE IF NOT EXISTS "${tableName}" (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          productCategory TEXT NOT NULL,
          productSubCategory TEXT NOT NULL,
          site TEXT NOT NULL,
          websiteUrl TEXT NOT NULL,
          billingMode TEXT NOT NULL,
          regiongroup TEXT NOT NULL,
          region TEXT NOT NULL,
          "product_Cat.1" TEXT DEFAULT '',
          "product_Cat.2" TEXT DEFAULT '',
          productName TEXT NOT NULL,
          mark TEXT NOT NULL DEFAULT '✅',
          timestamp TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          zone TEXT
        )
      `;

    case 'mysql':
      return `
        CREATE TABLE IF NOT EXISTS \`${tableName}\` (
          id INT AUTO_INCREMENT PRIMARY KEY,
          productCategory VARCHAR(100) NOT NULL,
          productSubCategory VARCHAR(100) NOT NULL,
          site VARCHAR(50) NOT NULL,
          websiteUrl TEXT NOT NULL,
          billingMode VARCHAR(100) NOT NULL,
          regiongroup VARCHAR(100) NOT NULL,
          region VARCHAR(100) NOT NULL,
          \`product_Cat.1\` VARCHAR(100) DEFAULT '',
          \`product_Cat.2\` VARCHAR(100) DEFAULT '',
          productName VARCHAR(200) NOT NULL,
          mark VARCHAR(10) NOT NULL DEFAULT '✅',
          timestamp VARCHAR(50) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_site_billing (site, billingMode),
          INDEX idx_region (region),
          INDEX idx_regiongroup (regiongroup),
          INDEX idx_timestamp (timestamp)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `;

    case 'postgresql':
      return `
        CREATE TABLE IF NOT EXISTS "${tableName}" (
          id SERIAL PRIMARY KEY,
          productCategory VARCHAR(100) NOT NULL,
          productSubCategory VARCHAR(100) NOT NULL,
          site VARCHAR(50) NOT NULL,
          websiteUrl TEXT NOT NULL,
          billingMode VARCHAR(100) NOT NULL,
          regiongroup VARCHAR(100) NOT NULL,
          region VARCHAR(100) NOT NULL,
          "product_Cat.1" VARCHAR(100) DEFAULT '',
          "product_Cat.2" VARCHAR(100) DEFAULT '',
          productName VARCHAR(200) NOT NULL,
          mark VARCHAR(10) NOT NULL DEFAULT '✅',
          timestamp VARCHAR(50) NOT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_${tableName}_site_billing ON "${tableName}" (site, billingMode);
        CREATE INDEX IF NOT EXISTS idx_${tableName}_region ON "${tableName}" (region);
        CREATE INDEX IF NOT EXISTS idx_${tableName}_regiongroup ON "${tableName}" (regiongroup);
        CREATE INDEX IF NOT EXISTS idx_${tableName}_timestamp ON "${tableName}" (timestamp);
      `;

    default:
      throw new Error(`Unsupported database type: ${dbType}`);
  }
}

// 创建数据表
export async function createTable(tableName: string): Promise<void> {
  const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';
  const sql = getCreateTableSQL(tableName, dbType);
  
  try {
    await db.execute(sql);
    console.log(`✅ 数据表创建成功: ${tableName}`);
  } catch (error) {
    console.error(`❌ 数据表创建失败: ${tableName}`, error);
    throw error;
  }
}

// 插入数据
export async function insertData(tableName: string, data: TencentCloudData): Promise<void> {
  const sql = `
    INSERT INTO "${tableName}" (
      productCategory, productSubCategory, site, websiteUrl,
      billingMode, regiongroup, region, "zone", "product_Cat.1", "product_Cat.2",
      productName, mark, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  const params = [
    data.productCategory,
    data.productSubCategory,
    data.site,
    data.websiteUrl,
    data.billingMode,
    data.regiongroup,
    data.region,
    data.zone,
    data['product_Cat.1'],
    data['product_Cat.2'],
    data.productName,
    data.mark,
    data.timestamp
  ];

  try {
    await db.execute(sql, params);
  } catch (error) {
    console.error(`❌ 数据插入失败: ${tableName}`, error);
    throw error;
  }
}

// 批量插入数据
export async function insertBatchData(tableName: string, dataList: TencentCloudData[]): Promise<void> {
  if (dataList.length === 0) return;

  // 开始事务
  await db.execute('BEGIN TRANSACTION');

  try {
    for (const data of dataList) {
      await insertData(tableName, data);
    }
    
    // 提交事务
    await db.execute('COMMIT');
    console.log(`✅ 批量数据插入成功: ${tableName}, 共 ${dataList.length} 条记录`);
  } catch (error) {
    // 回滚事务
    await db.execute('ROLLBACK');
    console.error(`❌ 批量数据插入失败: ${tableName}`, error);
    throw error;
  }
}

// 查询数据
export async function queryData(tableName: string, limit?: number, offset?: number): Promise<TencentCloudData[]> {
  let sql = `SELECT * FROM "${tableName}" ORDER BY created_at DESC`;
  const params: any[] = [];

  if (limit) {
    sql += ` LIMIT ?`;
    params.push(limit);
    
    if (offset) {
      sql += ` OFFSET ?`;
      params.push(offset);
    }
  }

  try {
    const result = await db.query(sql, params);
    return result;
  } catch (error) {
    console.error(`❌ 数据查询失败: ${tableName}`, error);
    throw error;
  }
}

// 删除表
export async function dropTable(tableName: string): Promise<void> {
  const sql = `DROP TABLE IF EXISTS "${tableName}"`;

  try {
    await db.execute(sql);
    console.log(`✅ 数据表删除成功: ${tableName}`);
  } catch (error) {
    console.error(`❌ 数据表删除失败: ${tableName}`, error);
    throw error;
  }
}

// 删除特定条件的记录
export async function deleteRecords(tableName: string, whereClause: string, params: any[] = []): Promise<number> {
  const sql = `DELETE FROM "${tableName}" WHERE ${whereClause}`;

  try {
    const result = await db.execute(sql, params);
    const deletedCount = result.changes || 0;
    console.log(`✅ 记录删除成功: ${tableName}, 删除了 ${deletedCount} 条记录`);
    return deletedCount;
  } catch (error) {
    console.error(`❌ 记录删除失败: ${tableName}`, error);
    throw error;
  }
}

// 查询符合条件的记录数量
export async function countRecords(tableName: string, whereClause: string, params: any[] = []): Promise<number> {
  const sql = `SELECT COUNT(*) as count FROM "${tableName}" WHERE ${whereClause}`;

  try {
    const result = await db.query(sql, params);
    return result[0]?.count || 0;
  } catch (error) {
    console.error(`❌ 记录计数失败: ${tableName}`, error);
    throw error;
  }
}

// 获取所有表名
export async function getAllTables(): Promise<string[]> {
  const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';
  let sql: string;

  switch (dbType) {
    case 'sqlite':
      sql = "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'";
      break;
    case 'mysql':
      sql = "SHOW TABLES";
      break;
    case 'postgresql':
      sql = "SELECT tablename FROM pg_tables WHERE schemaname = 'public'";
      break;
    default:
      throw new Error(`Unsupported database type: ${dbType}`);
  }

  try {
    const result = await db.query(sql);
    
    // 不同数据库返回格式不同，需要统一处理
    if (dbType === 'sqlite') {
      return result.map((row: any) => row.name);
    } else if (dbType === 'mysql') {
      if (result.length > 0) {
        const tableKey = Object.keys(result[0])[0];
        return result.map((row: any) => row[tableKey as keyof typeof row]);
      }
      return [];
    } else { // postgresql
      return result.map((row: any) => row.tablename);
    }
  } catch (error) {
    console.error('❌ 获取表列表失败', error);
    throw error;
  }
}

// CDH专用数据库操作函数

// 插入CDH数据
export async function insertCDHData(tableName: string, data: TencentCloudData): Promise<void> {
  const sql = `
    INSERT INTO "${tableName}" (
      productCategory, productSubCategory, site, websiteUrl,
      billingMode, regiongroup, region, "zone", "product_Cat.1", "product_Cat.2",
      productName, mark, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  const params = [
    data.productCategory,
    data.productSubCategory,
    data.site,
    data.websiteUrl,
    data.billingMode,
    data.regiongroup,
    data.region,
    data.zone,
    data['product_Cat.1'],
    data['product_Cat.2'],
    data.productName,
    data.mark,
    data.timestamp
  ];

  try {
    await db.execute(sql, params);
    console.log(`✅ CDH数据插入成功: ${data.productName}`);
  } catch (error) {
    console.error(`❌ CDH数据插入失败: ${data.productName}`, error);
    throw error;
  }
}

// 批量插入CDH数据
export async function insertBatchCDHData(tableName: string, dataList: TencentCloudData[]): Promise<void> {
  if (dataList.length === 0) return;

  // 开始事务
  await db.execute('BEGIN TRANSACTION');

  try {
    for (const data of dataList) {
      await insertCDHData(tableName, data);
    }

    // 提交事务
    await db.execute('COMMIT');
    console.log(`✅ 批量插入CDH数据成功: ${dataList.length} 条记录`);
  } catch (error) {
    // 回滚事务
    await db.execute('ROLLBACK');
    console.error(`❌ 批量插入CDH数据失败`, error);
    throw error;
  }
}

// 查询CDH数据
export async function queryCDHData(tableName: string, limit?: number, offset?: number): Promise<TencentCloudData[]> {
  let sql = `SELECT * FROM "${tableName}" ORDER BY created_at DESC`;
  const params: any[] = [];

  if (limit) {
    sql += ` LIMIT ?`;
    params.push(limit);
  }

  if (offset) {
    sql += ` OFFSET ?`;
    params.push(offset);
  }

  try {
    const result = await db.query(sql, params);
    return result as TencentCloudData[];
  } catch (error) {
    console.error(`❌ 查询CDH数据失败: ${tableName}`, error);
    throw error;
  }
}
