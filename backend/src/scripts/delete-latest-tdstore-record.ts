#!/usr/bin/env node

/**
 * 删除国际站TDStore最新测试记录
 * 删除 international_normal_2025-11-13_14-30-05 表中最新的TDStore记录
 */

import { databaseService } from '../database/service';

async function deleteLatestTDStoreRecord() {
  try {
    const tableName = 'international_normal_2025-11-13_14-30-05';
    const websiteUrl = 'https://buy.tencentcloud.com/tdstore';

    console.log('\n' + '='.repeat(80));
    console.log('🗑️ 删除国际站TDStore最新测试记录');
    console.log('='.repeat(80));

    // 第1步：获取删除前的总记录数
    console.log(`\n📊 第1步：获取删除前的总记录数...`);
    const beforeCount = await databaseService.countRecords(tableName, '1=1');
    console.log(`✅ 删除前总记录数: ${beforeCount}`);

    // 第2步：获取最新的TDStore记录的时间戳
    console.log(`\n📊 第2步：获取最新的TDStore记录的时间戳...`);
    
    const { db } = await import('../database/connection');
    const latestRecords = await db.query(
      `SELECT timestamp FROM "${tableName}" WHERE websiteUrl = ? ORDER BY timestamp DESC LIMIT 1`,
      [websiteUrl]
    );

    if (latestRecords.length === 0) {
      console.log('⚠️ 未找到任何TDStore记录，无需删除');
      return;
    }

    const latestTimestamp = latestRecords[0].timestamp;
    console.log(`✅ 最新记录时间戳: ${latestTimestamp}`);

    // 第3步：执行删除操作（删除最新的1条记录）
    console.log(`\n🗑️ 第3步：执行删除操作...`);
    console.log(`⏳ 正在删除最新的TDStore记录...`);
    
    const deletedCount = await databaseService.deleteRecords(
      tableName,
      `websiteUrl = ? AND timestamp = ?`,
      [websiteUrl, latestTimestamp]
    );
    
    console.log(`✅ 成功删除 ${deletedCount} 条记录`);

    // 第4步：获取删除后的总记录数
    console.log(`\n📊 第4步：获取删除后的总记录数...`);
    const afterCount = await databaseService.countRecords(tableName, '1=1');
    console.log(`✅ 删除后总记录数: ${afterCount}`);

    // 第5步：显示删除结果统计
    console.log('\n' + '='.repeat(80));
    console.log('📊 删除结果统计:');
    console.log('='.repeat(80));
    console.log(`表名: ${tableName}`);
    console.log(`删除前总记录数: ${beforeCount}`);
    console.log(`删除的记录数: ${deletedCount}`);
    console.log(`删除后总记录数: ${afterCount}`);
    console.log(`验证: ${beforeCount - deletedCount === afterCount ? '✅ 正确' : '❌ 异常'}`);

    console.log('\n✅ 删除操作完成！');

  } catch (error) {
    console.error('❌ 删除失败:', error);
    process.exit(1);
  }
}

// 执行删除
deleteLatestTDStoreRecord().then(() => {
  console.log('\n✅ 脚本执行完成');
  process.exit(0);
}).catch((error) => {
  console.error('❌ 执行失败:', error);
  process.exit(1);
});

