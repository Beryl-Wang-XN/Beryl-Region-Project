/**
 * 查询国际站CDH记录
 * 使用方法: npx tsx src/scripts/query-international-cdh-records.ts
 */

import * as sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import * as path from 'path';

async function queryCDHRecords() {
  const tableName = 'international_normal_2025-11-13_14-30-05';
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  
  try {
    const db = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });

    console.log('🔗 已连接到数据库\n');
    console.log(`📊 查询结果：`);
    console.log(`- 数据表: ${tableName}`);
    console.log(`- 查询条件: productSubCategory = "专用宿主机 CDH"\n`);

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

    console.log(`- 总共找到 ${records.length} 条记录\n`);

    if (records.length === 0) {
      console.log('✅ 未找到任何 "专用宿主机 CDH" 记录');
      await db.close();
      return;
    }

    // 显示待删除的记录
    console.log(`❌ 待删除的记录（${records.length} 条）：`);
    records.forEach((record: any, index: number) => {
      console.log(`${index + 1}. ID: ${record.id} | 产品: ${record.productName} | 地域: ${record.region} | 时间: ${record.timestamp}`);
    });

    console.log(`\n⚠️ 请确认是否删除以上所有记录？`);
    console.log(`📝 删除前请仔细检查上述信息\n`);

    await db.close();
  } catch (error) {
    console.error('❌ 查询失败:', error);
    process.exit(1);
  }
}

queryCDHRecords().catch(console.error);

