import { db } from '../database/connection';

const TABLE_NAME = 'international_normal_2025-08-28_12-35-36';

async function queryGWLBRecords() {
  try {
    console.log('================================================================================');
    console.log('🔍 GWLB 测试数据查询');
    console.log('================================================================================\n');

    // 第一步：查询表的总记录数
    const totalCountResult = await db.query(
      `SELECT COUNT(*) as total FROM "${TABLE_NAME}"`
    );
    const totalCount = parseInt(totalCountResult[0].total);
    console.log(`📊 表的总记录数: ${totalCount} 条\n`);

    // 第二步：查询符合条件的 GWLB 记录数
    const gwlbCountResult = await db.query(
      `SELECT COUNT(*) as total FROM "${TABLE_NAME}"
       WHERE productSubCategory = '网关负载均衡'`
    );
    const gwlbCount = parseInt(gwlbCountResult[0].total);
    console.log(`🎯 符合条件的 GWLB 记录数: ${gwlbCount} 条\n`);

    if (gwlbCount === 0) {
      console.log('❌ 没有找到符合条件的 GWLB 记录');
      await db.close();
      return;
    }

    // 第三步：查询时间戳范围
    const timeRangeResult = await db.query(
      `SELECT MIN(timestamp) as earliest, MAX(timestamp) as latest
       FROM "${TABLE_NAME}"
       WHERE productSubCategory = '网关负载均衡'`
    );
    const { earliest, latest } = timeRangeResult[0];
    console.log(`⏰ 时间戳范围:`);
    console.log(`   最早: ${earliest}`);
    console.log(`   最晚: ${latest}\n`);

    // 第四步：查询前 10 条记录样本
    console.log('📋 前 10 条记录样本:\n');
    const sampleResult = await db.query(
      `SELECT
        productCategory,
        productSubCategory,
        regiongroup,
        region,
        billingMode,
        productName,
        timestamp
       FROM "${TABLE_NAME}"
       WHERE productSubCategory = '网关负载均衡'
       ORDER BY timestamp DESC
       LIMIT 10`
    );

    sampleResult.forEach((row: any, index: number) => {
      console.log(`${index + 1}. 产品大类: ${row.productCategory}`);
      console.log(`   产品子类: ${row.productSubCategory}`);
      console.log(`   地域大区: ${row.regiongroup || '(空)'}`);
      console.log(`   地域: ${row.region}`);
      console.log(`   计费模式: ${row.billingMode}`);
      console.log(`   产品名称: ${row.productName}`);
      console.log(`   时间戳: ${row.timestamp}`);
      console.log('');
    });

    // 第五步：显示数据质量检查
    console.log('================================================================================');
    console.log('📊 数据质量检查\n');

    const qualityResult = await db.query(
      `SELECT
        COUNT(*) as total,
        COUNT(CASE WHEN regiongroup IS NULL OR regiongroup = '' THEN 1 END) as empty_regiongroup,
        COUNT(CASE WHEN billingMode IN ('亚太', '欧洲', '美洲', '中国') THEN 1 END) as wrong_billingmode
       FROM "${TABLE_NAME}"
       WHERE productSubCategory = '网关负载均衡'`
    );

    const quality = qualityResult[0];
    console.log(`总记录数: ${quality.total}`);
    console.log(`regionGroup 为空的记录: ${quality.empty_regiongroup} 条`);
    console.log(`billingMode 包含大区名称的记录: ${quality.wrong_billingmode} 条\n`);

    if (quality.empty_regiongroup > 0 || quality.wrong_billingmode > 0) {
      console.log('⚠️  检测到数据质量问题（这是修复前的测试数据）\n');
    }

    console.log('================================================================================');
    console.log('✅ 查询完成');
    console.log('================================================================================\n');
    console.log('📌 请确认是否要删除这 ' + gwlbCount + ' 条 GWLB 记录');
    console.log('   如果确认，请运行: npx tsx src/scripts/delete-gwlb-records.ts\n');

  } catch (error) {
    console.error('❌ 查询失败:', error);
  } finally {
    await db.close();
  }
}

queryGWLBRecords();

