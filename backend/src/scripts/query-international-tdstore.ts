#!/usr/bin/env node

/**
 * 查询国际站TDStore测试数据
 * 用于查看和删除 international_normal_2025-11-13_14-30-05 表中的TDStore数据
 */

import { databaseService } from '../database/service';

async function queryInternationalTDStoreData() {
  try {
    const tableName = 'international_normal_2025-11-13_14-30-05';
    const websiteUrl = 'https://buy.tencentcloud.com/tdstore';

    console.log('\n' + '='.repeat(80));
    console.log('🔍 查询国际站TDStore测试数据');
    console.log('='.repeat(80));

    // 第1步：获取总记录数
    console.log(`\n📊 第1步：获取表 ${tableName} 的总记录数...`);
    const totalCount = await databaseService.countRecords(tableName, '1=1');
    console.log(`✅ 表总记录数: ${totalCount}`);

    // 第2步：查询符合条件的记录数
    console.log(`\n📊 第2步：查询 websiteUrl = '${websiteUrl}' 的记录数...`);
    const tdstoreCount = await databaseService.countRecords(
      tableName,
      `websiteUrl = ?`,
      [websiteUrl]
    );
    console.log(`✅ TDStore记录数: ${tdstoreCount}`);

    if (tdstoreCount === 0) {
      console.log('\n⚠️ 未找到任何TDStore测试数据');
      return;
    }

    // 第3步：获取所有TDStore记录（使用数据库查询）
    console.log(`\n📋 第3步：从数据库查询所有TDStore记录...`);

    // 使用原生数据库查询获取所有TDStore记录
    const { db } = await import('../database/connection');
    const allTDStoreRecords = await db.query(
      `SELECT * FROM "${tableName}" WHERE websiteUrl = ? ORDER BY timestamp DESC`,
      [websiteUrl]
    );

    console.log(`\n📌 找到 ${allTDStoreRecords.length} 条TDStore记录（显示前10条）:\n`);

    allTDStoreRecords.slice(0, 10).forEach((record: any, index: number) => {
      console.log(`${index + 1}. 产品名称: ${record.productName}`);
      console.log(`   地域: ${record.region}`);
      console.log(`   计费模式: ${record.billingMode}`);
      console.log(`   内核版本: ${record.kernelVersion || 'N/A'}`);
      console.log(`   实例类型: ${record.instanceType}`);
      console.log(`   集群架构: ${record.clusterArchitecture}`);
      console.log(`   时间戳: ${record.timestamp}`);
      console.log('');
    });

    // 第4步：获取时间戳范围
    console.log(`📅 第4步：获取时间戳范围...`);
    if (allTDStoreRecords.length > 0) {
      const timestamps = allTDStoreRecords.map((r: any) => r.timestamp).sort();
      console.log(`✅ 最早时间戳: ${timestamps[0]}`);
      console.log(`✅ 最晚时间戳: ${timestamps[timestamps.length - 1]}`);
    }

    // 第5步：显示删除前的统计
    console.log('\n' + '='.repeat(80));
    console.log('📊 删除前的统计信息:');
    console.log('='.repeat(80));
    console.log(`表名: ${tableName}`);
    console.log(`表总记录数: ${totalCount}`);
    console.log(`TDStore记录数: ${tdstoreCount}`);
    console.log(`删除后预期记录数: ${totalCount - tdstoreCount}`);

    console.log('\n⚠️ 请确认是否删除这 ' + tdstoreCount + ' 条TDStore测试记录');
    console.log('💡 提示：删除操作不可逆，请务必确认数据内容无误后再删除');

  } catch (error) {
    console.error('❌ 查询失败:', error);
    process.exit(1);
  }
}

// 执行查询
queryInternationalTDStoreData().then(() => {
  console.log('\n✅ 查询完成');
  process.exit(0);
}).catch((error) => {
  console.error('❌ 执行失败:', error);
  process.exit(1);
});

