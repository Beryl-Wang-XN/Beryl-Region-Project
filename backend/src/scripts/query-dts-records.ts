/**
 * 查询"数据传输服务"相关记录的脚本
 * 用于查询 china_normal_2025-11-24_14-30-00 表中的数据传输服务记录
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

async function queryDTSRecords(): Promise<void> {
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
    console.log(`📋 查询表 "${tableName}" 中 productSubCategory = "数据传输服务" 的记录...\n`);
    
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
      WHERE productSubCategory = '数据传输服务'
      ORDER BY id
    `);

    console.log(`✅ 查询完成！\n`);
    console.log(`📊 符合条件的记录总数: ${records.length} 条\n`);

    if (records.length === 0) {
      console.log('⚠️  没有找到符合条件的记录，操作已停止。');
      return;
    }

    // 展示前20条记录
    const displayCount = Math.min(20, records.length);
    console.log(`📋 展示前 ${displayCount} 条记录的详细信息:\n`);
    console.log('═'.repeat(150));

    records.slice(0, displayCount).forEach((record, index) => {
      console.log(`\n记录 ${index + 1} (ID: ${record.id}):`);
      console.log(`  产品大类: ${record.productCategory}`);
      console.log(`  产品子类: ${record.productSubCategory}`);
      console.log(`  站点: ${record.site}`);
      console.log(`  产品名称: ${record.productName}`);
      console.log(`  地域: ${record.region}`);
      console.log(`  计费模式: ${record.billingMode}`);
      console.log(`  数据库类型: ${record.databaseType || '(空)'}`);
      console.log(`  备份方式: ${record.backupMethod || '(空)'}`);
      console.log(`  网站链接: ${record.websiteUrl}`);
    });

    console.log('\n' + '═'.repeat(150));

    // 统计信息
    console.log(`\n📊 统计信息:`);
    console.log(`  总记录数: ${records.length}`);
    console.log(`  展示记录数: ${displayCount}`);
    console.log(`  未展示记录数: ${records.length - displayCount}`);

    // 按地域统计
    const regionDistribution = records.reduce((acc: any, record: any) => {
      acc[record.region] = (acc[record.region] || 0) + 1;
      return acc;
    }, {});

    console.log(`\n🌍 按地域分布:`);
    Object.entries(regionDistribution)
      .sort((a: any, b: any) => b[1] - a[1])
      .forEach(([region, count]) => {
        console.log(`  ${region}: ${count} 条`);
      });

    // 按计费模式统计
    const billingDistribution = records.reduce((acc: any, record: any) => {
      acc[record.billingMode] = (acc[record.billingMode] || 0) + 1;
      return acc;
    }, {});

    console.log(`\n💰 按计费模式分布:`);
    Object.entries(billingDistribution)
      .sort((a: any, b: any) => b[1] - a[1])
      .forEach(([billing, count]) => {
        console.log(`  ${billing}: ${count} 条`);
      });

    // 按产品名称统计
    const productDistribution = records.reduce((acc: any, record: any) => {
      acc[record.productName] = (acc[record.productName] || 0) + 1;
      return acc;
    }, {});

    console.log(`\n📦 按产品名称分布:`);
    Object.entries(productDistribution)
      .sort((a: any, b: any) => b[1] - a[1])
      .forEach(([product, count]) => {
        console.log(`  ${product}: ${count} 条`);
      });

    console.log('\n' + '═'.repeat(150));
    console.log('\n⚠️  警告：删除操作不可逆！');
    console.log('\n请确认是否要删除这 ' + records.length + ' 条记录？');
    console.log('请输入 "确认删除" 继续，或 "取消" 停止操作:');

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
queryDTSRecords().catch(console.error);

