/**
 * 检查数据库表中的实际数据
 * 用于了解表结构和数据内容
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

async function inspectDatabaseRecords(): Promise<void> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const tableName = 'china_normal_2025-11-24_14-30-00';
  
  let db: Database | null = null;

  try {
    // 连接数据库
    console.log('🔗 正在连接数据库...\n');
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });

    // 获取表的总记录数
    console.log(`📊 获取表 "${tableName}" 的基本信息...\n`);
    
    const countResult = await db.get(`SELECT COUNT(*) as count FROM "${tableName}"`);
    console.log(`✅ 表中总记录数: ${countResult.count} 条\n`);

    // 获取表的列信息
    console.log(`📋 表的列信息:\n`);
    const columns = await db.all(`PRAGMA table_info("${tableName}")`);
    columns.forEach((col: any) => {
      console.log(`  ${col.name} (${col.type})`);
    });

    // 查询前5条记录，查看所有字段
    console.log(`\n📋 前5条记录的完整数据:\n`);
    const records = await db.all(`
      SELECT * FROM "${tableName}" LIMIT 5
    `);

    records.forEach((record: any, index: number) => {
      console.log(`\n记录 ${index + 1}:`);
      Object.entries(record).forEach(([key, value]) => {
        console.log(`  ${key}: ${value}`);
      });
    });

    // 查询 productSubCategory 的所有不同值
    console.log(`\n\n🔍 productSubCategory 字段的所有不同值:\n`);
    const distinctValues = await db.all(`
      SELECT DISTINCT productSubCategory, COUNT(*) as count 
      FROM "${tableName}" 
      GROUP BY productSubCategory
      ORDER BY count DESC
    `);

    distinctValues.forEach((row: any) => {
      console.log(`  "${row.productSubCategory}": ${row.count} 条`);
    });

  } catch (error) {
    console.error('❌ 查询失败:', error);
    throw error;
  } finally {
    if (db) {
      await db.close();
    }
  }
}

// 执行检查
inspectDatabaseRecords().catch(console.error);

