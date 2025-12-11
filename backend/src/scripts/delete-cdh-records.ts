/**
 * 删除CDH旧记录
 * 使用方法: npx tsx src/scripts/delete-cdh-records.ts
 */

import * as sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import * as path from 'path';

async function deleteCDHRecords() {
  const tableName = 'china_normal_2025-11-24_14-30-00';
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  
  try {
    const db = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });

    console.log('🔗 已连接到数据库\n');
    console.log(`📋 目标数据表: ${tableName}`);
    console.log(`🔍 删除条件: productSubCategory = "专用宿主机 CDH" 且 ID 不在 (6211, 6212) 中\n`);

    // 查询待删除的记录
    const recordsToDelete = await db.all(`
      SELECT id, productName, timestamp
      FROM "${tableName}"
      WHERE productSubCategory = '专用宿主机 CDH'
      AND id NOT IN (6211, 6212)
      ORDER BY timestamp DESC
    `);

    console.log(`📊 待删除记录数: ${recordsToDelete.length}\n`);
    
    if (recordsToDelete.length === 0) {
      console.log('✅ 没有需要删除的记录');
      await db.close();
      return;
    }

    // 显示待删除的记录
    console.log(`❌ 即将删除以下记录：`);
    recordsToDelete.forEach((record: any, index: number) => {
      console.log(`${index + 1}. ID: ${record.id} | 产品: ${record.productName} | 时间: ${record.timestamp}`);
    });
    console.log('');

    // 执行删除操作
    console.log('🔄 开始执行删除操作...\n');
    
    const result = await db.run(`
      DELETE FROM "${tableName}"
      WHERE productSubCategory = '专用宿主机 CDH'
      AND id NOT IN (6211, 6212)
    `);

    console.log(`✅ 删除操作完成！`);
    console.log(`📊 实际删除记录数: ${result.changes} 条\n`);

    // 验证删除结果
    console.log('📊 验证删除结果...\n');
    const remainingRecords = await db.all(`
      SELECT id, productName, timestamp
      FROM "${tableName}"
      WHERE productSubCategory = '专用宿主机 CDH'
      ORDER BY timestamp DESC
    `);

    console.log(`✅ 删除后CDH记录数: ${remainingRecords.length} 条\n`);
    console.log(`✅ 保留的记录：`);
    remainingRecords.forEach((record: any, index: number) => {
      console.log(`${index + 1}. ID: ${record.id} | 产品: ${record.productName} | 时间: ${record.timestamp}`);
    });

    console.log('\n✅ 数据库清理完成！');
    await db.close();
  } catch (error) {
    console.error('❌ 删除失败:', error);
    process.exit(1);
  }
}

deleteCDHRecords().catch(console.error);

