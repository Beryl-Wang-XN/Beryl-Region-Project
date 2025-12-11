#!/usr/bin/env node

/**
 * 删除国际站TDStore测试数据
 * 删除 international_normal_2025-11-13_14-30-05 表中的TDStore数据
 */

import { databaseService } from '../database/service';

async function deleteInternationalTDStoreData() {
  try {
    const tableName = 'international_normal_2025-11-13_14-30-05';
    const websiteUrl = 'https://buy.tencentcloud.com/tdstore';

    console.log('\n' + '='.repeat(80));
    console.log('🗑️ 删除国际站TDStore测试数据');
    console.log('='.repeat(80));

    // 第1步：获取删除前的总记录数
    console.log(`\n📊 第1步：获取删除前的总记录数...`);
    const beforeCount = await databaseService.countRecords(tableName, '1=1');
    console.log(`✅ 删除前总记录数: ${beforeCount}`);

    // 第2步：获取要删除的记录数
    console.log(`\n📊 第2步：获取要删除的TDStore记录数...`);
    const deleteCount = await databaseService.countRecords(
      tableName,
      `websiteUrl = ?`,
      [websiteUrl]
    );
    console.log(`✅ 要删除的记录数: ${deleteCount}`);

    if (deleteCount === 0) {
      console.log('\n⚠️ 未找到任何TDStore测试数据，无需删除');
      return;
    }

    // 第3步：执行删除操作
    console.log(`\n🗑️ 第3步：执行删除操作...`);
    console.log(`⏳ 正在删除 ${deleteCount} 条TDStore记录...`);
    
    const deletedCount = await databaseService.deleteRecords(
      tableName,
      `websiteUrl = ?`,
      [websiteUrl]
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
deleteInternationalTDStoreData().then(() => {
  console.log('\n✅ 脚本执行完成');
  process.exit(0);
}).catch((error) => {
  console.error('❌ 执行失败:', error);
  process.exit(1);
});

