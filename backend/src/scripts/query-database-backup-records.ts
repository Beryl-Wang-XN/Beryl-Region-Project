/**
 * 查询数据库中"数据库备份"相关记录的脚本
 * 用于查询和更新 china_normal_2025-11-24_14-30-00 表中的数据
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

async function queryDatabaseBackupRecords(): Promise<void> {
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

    // 查询符合条件的记录
    console.log(`📋 查询表 "${tableName}" 中 productSubCategory = "数据库备份" 的记录...\n`);
    
    const records = await db.all(`
      SELECT 
        id,
        productCategory,
        productSubCategory,
        site,
        websiteUrl,
        productName,
        region,
        billingMode,
        "product_Cat.1" as databaseType,
        "product_Cat.2" as backupMethod
      FROM "${tableName}" 
      WHERE productSubCategory = '数据库备份'
      ORDER BY id
    `);

    console.log(`✅ 查询完成！\n`);
    console.log(`📊 符合条件的记录总数: ${records.length} 条\n`);

    if (records.length === 0) {
      console.log('⚠️  没有找到符合条件的记录，操作已停止。');
      return;
    }

    // 展示前10条记录
    const displayCount = Math.min(10, records.length);
    console.log(`📋 展示前 ${displayCount} 条记录的关键字段:\n`);
    console.log('─'.repeat(120));

    records.slice(0, displayCount).forEach((record, index) => {
      console.log(`\n记录 ${index + 1}:`);
      console.log(`  ID: ${record.id}`);
      console.log(`  产品大类: ${record.productCategory}`);
      console.log(`  产品子类: ${record.productSubCategory}`);
      console.log(`  站点: ${record.site}`);
      console.log(`  产品名称: ${record.productName}`);
      console.log(`  地域: ${record.region}`);
      console.log(`  计费模式: ${record.billingMode}`);
      console.log(`  数据库类型: ${record.databaseType}`);
      console.log(`  备份方式: ${record.backupMethod}`);
    });

    console.log('\n' + '─'.repeat(120));
    console.log(`\n📊 统计信息:`);
    console.log(`  总记录数: ${records.length}`);
    console.log(`  展示记录数: ${displayCount}`);
    console.log(`  未展示记录数: ${records.length - displayCount}`);

    // 统计站点分布
    const siteDistribution = records.reduce((acc: any, record: any) => {
      acc[record.site] = (acc[record.site] || 0) + 1;
      return acc;
    }, {});

    console.log(`\n🌍 站点分布:`);
    Object.entries(siteDistribution).forEach(([site, count]) => {
      console.log(`  ${site}: ${count} 条`);
    });

    console.log('\n' + '='.repeat(120));
    console.log('\n⏸️  请确认是否要继续执行更新操作？');
    console.log('   将把所有符合条件的记录的 site 字段从 "china" 更新为 "中国站"');
    console.log('\n请输入 "确认" 继续，或 "取消" 停止操作:');

  } catch (error) {
    console.error('❌ 查询失败:', error);
    throw error;
  } finally {
    if (db) {
      await db.close();
    }
  }
}

// 执行查询
queryDatabaseBackupRecords().catch(console.error);

