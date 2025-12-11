#!/usr/bin/env node

/**
 * 查询国际站TDStore最新测试记录
 * 用于确认要删除的记录
 */

import { databaseService } from '../database/service';

async function queryLatestTDStoreRecord() {
  try {
    const tableName = 'international_normal_2025-11-13_14-30-05';
    const websiteUrl = 'https://buy.tencentcloud.com/tdstore';

    console.log('\n' + '='.repeat(80));
    console.log('🔍 查询国际站TDStore最新测试记录');
    console.log('='.repeat(80));

    // 第1步：获取表总记录数
    console.log(`\n📊 第1步：获取表总记录数...`);
    const totalCount = await databaseService.countRecords(tableName, '1=1');
    console.log(`✅ 表总记录数: ${totalCount}`);

    // 第2步：查询最新的TDStore记录
    console.log(`\n📊 第2步：查询最新的TDStore记录...`);
    
    const { db } = await import('../database/connection');
    const latestRecords = await db.query(
      `SELECT * FROM "${tableName}" WHERE websiteUrl = ? ORDER BY timestamp DESC LIMIT 1`,
      [websiteUrl]
    );

    if (latestRecords.length === 0) {
      console.log('⚠️ 未找到任何TDStore记录');
      return;
    }

    const record = latestRecords[0];

    console.log(`\n📌 最新的TDStore记录详情:\n`);
    console.log(`产品名称: ${record.productName}`);
    console.log(`产品子类: ${record.productSubCategory}`);
    console.log(`地域大区: ${record.regionGroup}`);
    console.log(`具体地域: ${record.region}`);
    console.log(`计费模式: ${record.billingMode}`);
    console.log(`内核版本: ${record.kernelVersion || 'N/A'}`);
    console.log(`实例类型: ${record.instanceType}`);
    console.log(`集群架构: ${record.clusterArchitecture}`);
    console.log(`网站链接: ${record.websiteUrl}`);
    console.log(`时间戳: ${record.timestamp}`);

    // 第3步：显示删除前后的统计
    console.log('\n' + '='.repeat(80));
    console.log('📊 删除统计信息:');
    console.log('='.repeat(80));
    console.log(`表名: ${tableName}`);
    console.log(`删除前总记录数: ${totalCount}`);
    console.log(`要删除的记录数: 1`);
    console.log(`删除后预期记录数: ${totalCount - 1}`);

    console.log('\n⚠️ 请确认是否删除这条最新的TDStore测试记录');
    console.log('💡 提示：删除操作不可逆，请务必确认数据内容无误后再删除');

  } catch (error) {
    console.error('❌ 查询失败:', error);
    process.exit(1);
  }
}

// 执行查询
queryLatestTDStoreRecord().then(() => {
  console.log('\n✅ 查询完成');
  process.exit(0);
}).catch((error) => {
  console.error('❌ 执行失败:', error);
  process.exit(1);
});

