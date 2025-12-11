import { db } from '../database/connection';

const TABLE_NAME = 'international_normal_2025-08-28_12-35-36';

async function deleteGWLBRecords() {
  try {
    console.log('================================================================================');
    console.log('🗑️  GWLB 测试数据删除');
    console.log('================================================================================\n');

    // 第一步：查询删除前的总记录数
    const beforeCountResult = await db.query(
      `SELECT COUNT(*) as total FROM "${TABLE_NAME}"`
    );
    const beforeCount = parseInt(beforeCountResult[0].total);
    console.log(`📊 删除前的总记录数: ${beforeCount} 条\n`);

    // 第二步：查询要删除的 GWLB 记录数
    const gwlbCountResult = await db.query(
      `SELECT COUNT(*) as total FROM "${TABLE_NAME}" 
       WHERE productSubCategory = '网关负载均衡'`
    );
    const gwlbCount = parseInt(gwlbCountResult[0].total);
    console.log(`🎯 要删除的 GWLB 记录数: ${gwlbCount} 条\n`);

    if (gwlbCount === 0) {
      console.log('❌ 没有找到符合条件的 GWLB 记录，无需删除');
      await db.close();
      return;
    }

    // 第三步：显示要删除的记录详情
    console.log('📋 要删除的记录详情:\n');
    const recordsToDelete = await db.query(
      `SELECT 
        id,
        productCategory,
        productSubCategory,
        regiongroup,
        region,
        billingMode,
        productName,
        timestamp
       FROM "${TABLE_NAME}" 
       WHERE productSubCategory = '网关负载均衡'
       ORDER BY timestamp DESC`
    );

    recordsToDelete.forEach((row: any, index: number) => {
      console.log(`${index + 1}. ID: ${row.id}`);
      console.log(`   产品大类: ${row.productCategory}`);
      console.log(`   产品子类: ${row.productSubCategory}`);
      console.log(`   地域大区: ${row.regiongroup}`);
      console.log(`   地域: ${row.region}`);
      console.log(`   计费模式: ${row.billingMode}`);
      console.log(`   产品名称: ${row.productName}`);
      console.log(`   时间戳: ${row.timestamp}`);
      console.log('');
    });

    // 第四步：执行删除操作
    console.log('================================================================================');
    console.log('🔄 执行删除操作...\n');

    const deleteResult = await db.execute(
      `DELETE FROM "${TABLE_NAME}" 
       WHERE productSubCategory = '网关负载均衡'`
    );

    console.log(`✅ 删除操作完成\n`);

    // 第五步：验证删除结果
    const afterCountResult = await db.query(
      `SELECT COUNT(*) as total FROM "${TABLE_NAME}"`
    );
    const afterCount = parseInt(afterCountResult[0].total);
    const deletedCount = beforeCount - afterCount;

    console.log('================================================================================');
    console.log('📊 删除结果验证\n');
    console.log(`删除前的总记录数: ${beforeCount} 条`);
    console.log(`删除后的总记录数: ${afterCount} 条`);
    console.log(`实际删除的记录数: ${deletedCount} 条\n`);

    if (deletedCount === gwlbCount) {
      console.log('✅ 验证成功：删除的记录数与查询到的记录数一致\n');
    } else {
      console.log(`⚠️  警告：删除的记录数 (${deletedCount}) 与查询到的记录数 (${gwlbCount}) 不一致\n`);
    }

    console.log('================================================================================');
    console.log('✅ 删除操作完成');
    console.log('================================================================================\n');

    console.log('📌 删除摘要:');
    console.log(`   - 删除的 GWLB 记录: ${gwlbCount} 条`);
    console.log(`   - 表的总记录数: ${beforeCount} → ${afterCount}`);
    console.log(`   - 删除成功: ${deletedCount === gwlbCount ? '✅ 是' : '❌ 否'}\n`);

  } catch (error) {
    console.error('❌ 删除失败:', error);
  } finally {
    await db.close();
  }
}

deleteGWLBRecords();

