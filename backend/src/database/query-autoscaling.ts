/**
 * 查询弹性伸缩数据脚本
 * 用于查询和删除数据库中的弹性伸缩产品数据
 */

import { queryData, countRecords, deleteRecords } from './schema';

const TABLE_NAME = 'china_normal_2025-11-24_14-30-00';
const PRODUCT_SUB_CATEGORY = '弹性伸缩';

async function main() {
  try {
    console.log('🔍 开始查询弹性伸缩数据...\n');
    console.log(`📋 查询条件：`);
    console.log(`   表名: ${TABLE_NAME}`);
    console.log(`   产品子类: ${PRODUCT_SUB_CATEGORY}\n`);

    // 第一步：查询符合条件的记录总数
    const totalCount = await countRecords(
      TABLE_NAME,
      `productSubCategory = ?`,
      [PRODUCT_SUB_CATEGORY]
    );

    console.log(`📊 查询结果统计：`);
    console.log(`   符合条件的记录总数: ${totalCount} 条\n`);

    if (totalCount === 0) {
      console.log('✅ 没有找到弹性伸缩数据，无需删除');
      process.exit(0);
    }

    // 第二步：查询所有符合条件的记录
    const allData = await queryData(TABLE_NAME);
    const autoscalingData = allData.filter(
      record => record.productSubCategory === PRODUCT_SUB_CATEGORY
    );

    console.log(`📋 前10条记录详细信息：\n`);
    const displayData = autoscalingData.slice(0, 10);
    
    displayData.forEach((record, index) => {
      console.log(`记录 ${index + 1}:`);
      console.log(`  - 产品大类: ${record.productCategory}`);
      console.log(`  - 产品子类: ${record.productSubCategory}`);
      console.log(`  - 站点: ${record.site}`);
      console.log(`  - 网站URL: ${record.websiteUrl}`);
      console.log(`  - 地域: ${record.region}`);
      console.log(`  - 计费模式: ${record.billingMode}`);
      console.log(`  - 产品名称: ${record.productName}`);
      console.log(`  - 时间戳: ${record.timestamp}`);
      console.log('');
    });

    // 第三步：显示关键特征摘要
    const regions = new Set(autoscalingData.map(r => r.region));
    const billingModes = new Set(autoscalingData.map(r => r.billingMode));
    const sites = new Set(autoscalingData.map(r => r.site));

    console.log(`📊 关键特征摘要：`);
    console.log(`   涉及的地域: ${Array.from(regions).join(', ')}`);
    console.log(`   计费模式: ${Array.from(billingModes).join(', ')}`);
    console.log(`   站点: ${Array.from(sites).join(', ')}`);
    console.log(`   总记录数: ${autoscalingData.length} 条\n`);

    console.log('⚠️  请确认是否要删除这些记录');
    console.log('💡 提示：删除操作不可逆，请谨慎操作\n');

    // 等待用户输入确认
    console.log('请在命令行中输入 "DELETE" 来确认删除操作，或按 Ctrl+C 取消');
    
    // 读取用户输入
    const readline = require('readline');
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    rl.question('请输入确认命令: ', async (answer: string) => {
      rl.close();

      if (answer.toUpperCase() === 'DELETE') {
        console.log('\n🗑️  开始删除弹性伸缩数据...\n');
        
        const deletedCount = await deleteRecords(
          TABLE_NAME,
          `productSubCategory = ?`,
          [PRODUCT_SUB_CATEGORY]
        );

        console.log(`✅ 删除完成！`);
        console.log(`   删除的记录数: ${deletedCount} 条`);

        // 验证删除结果
        const remainingCount = await countRecords(TABLE_NAME, '1=1');
        console.log(`   表中剩余记录数: ${remainingCount} 条\n`);

        // 再次验证是否还有弹性伸缩数据
        const verifyCount = await countRecords(
          TABLE_NAME,
          `productSubCategory = ?`,
          [PRODUCT_SUB_CATEGORY]
        );

        if (verifyCount === 0) {
          console.log('✅ 验证成功：所有弹性伸缩数据已被删除');
        } else {
          console.log(`⚠️  验证失败：仍有 ${verifyCount} 条弹性伸缩数据未被删除`);
        }
      } else {
        console.log('\n❌ 删除操作已取消');
      }

      process.exit(0);
    });

  } catch (error) {
    console.error('❌ 操作失败:', error);
    process.exit(1);
  }
}

main();

