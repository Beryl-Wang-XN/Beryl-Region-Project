/**
 * 查询CDH记录并准备删除
 * 使用方法: npx tsx src/scripts/query-cdh-records.ts
 */

import { databaseService } from '../database/service';
import * as sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import * as path from 'path';

async function queryCDHRecords() {
  const tableName = 'china_normal_2025-11-24_14-30-00';
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  
  try {
    const db = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });

    console.log('🔗 已连接到数据库\n');
    console.log(`📋 目标数据表: ${tableName}`);
    console.log(`🔍 查询条件: productSubCategory = "专用宿主机 CDH"\n`);

    // 先检查表的列信息
    const columns = await db.all(`PRAGMA table_info("${tableName}")`);
    console.log(`📋 表的列信息：`);
    columns.forEach((col: any) => {
      console.log(`   - ${col.name} (${col.type})`);
    });
    console.log('');

    // 查询所有CDH记录，按timestamp降序排序
    const records = await db.all(`
      SELECT
        id,
        productName,
        region,
        timestamp,
        productSubCategory
      FROM "${tableName}"
      WHERE productSubCategory = '专用宿主机 CDH'
      ORDER BY timestamp DESC
    `);

    console.log(`📊 查询结果：`);
    console.log(`- 总共找到 ${records.length} 条 "专用宿主机 CDH" 记录\n`);

    if (records.length === 0) {
      console.log('✅ 没有找到CDH记录');
      await db.close();
      return;
    }

    // 显示保留的记录（最新2条）
    console.log(`✅ 保留的记录（最新2条）：`);
    for (let i = 0; i < Math.min(2, records.length); i++) {
      const record = records[i];
      console.log(`${i + 1}. ID: ${record.id}`);
      console.log(`   产品名称: ${record.productName}`);
      console.log(`   地域: ${record.region}`);
      console.log(`   时间戳: ${record.timestamp}\n`);
    }

    // 显示待删除的记录
    if (records.length > 2) {
      console.log(`❌ 待删除的记录（${records.length - 2} 条）：`);
      for (let i = 2; i < records.length; i++) {
        const record = records[i];
        console.log(`${i - 1}. ID: ${record.id}`);
        console.log(`   产品名称: ${record.productName}`);
        console.log(`   地域: ${record.region}`);
        console.log(`   时间戳: ${record.timestamp}\n`);
      }
    } else {
      console.log(`❌ 待删除的记录：无（所有记录都将保留）\n`);
    }

    console.log(`⚠️ 请确认是否删除以上标记为 ❌ 的记录？`);
    console.log(`📝 删除前请仔细检查上述信息\n`);

    await db.close();
  } catch (error) {
    console.error('❌ 查询失败:', error);
    process.exit(1);
  }
}

queryCDHRecords().catch(console.error);

