/**
 * 数据库系统测试脚本
 * 测试所有数据库功能
 */

import { databaseService } from './service';
import { generateTableName } from './config';
import { TencentCloudCVMData } from './schema';

/**
 * 运行完整的数据库测试
 */
async function runDatabaseTests(): Promise<void> {
  console.log('🧪 开始数据库系统测试...');

  try {
    // 1. 测试表创建
    await testTableCreation();

    // 2. 测试数据插入
    await testDataInsertion();

    // 3. 测试数据查询
    await testDataQuery();

    // 4. 测试表管理
    await testTableManagement();

    // 5. 测试健康检查
    await testHealthCheck();

    console.log('✅ 所有数据库测试通过');
  } catch (error) {
    console.error('❌ 数据库测试失败:', error);
    throw error;
  }
}

/**
 * 测试表创建
 */
async function testTableCreation(): Promise<void> {
  console.log('📋 测试表创建功能...');

  const tableNames = await databaseService.createRefreshTables();
  
  if (tableNames.length === 4) {
    console.log('✅ 表创建测试通过');
    console.log(`📊 创建的表: ${tableNames.join(', ')}`);
  } else {
    throw new Error(`表创建失败，期望4个表，实际创建${tableNames.length}个`);
  }
}

/**
 * 测试数据插入
 */
async function testDataInsertion(): Promise<void> {
  console.log('💾 测试数据插入功能...');

  // 创建测试数据（简化版 - 8个核心字段）
  const testData: TencentCloudCVMData[] = [
    {
      productCategory: '计算',
      productSubCategory: '云服务器 CVM',
      site: '中国站',
      websiteUrl: 'https://buy.cloud.tencent.com/cvm',
      billingMode: '包年包月',
      region: '北京',
      productName: 'X86计算-标准型S5',
      timestamp: new Date().toISOString()
    },
    {
      productCategory: '计算',
      productSubCategory: '云服务器 CVM',
      site: '国际站',
      websiteUrl: 'https://buy.tencentcloud.com/cvm',
      billingMode: '按量计费',
      region: '香港',
      productName: 'X86计算-标准型SA5',
      timestamp: new Date().toISOString()
    }
  ];

  // 测试中国站数据插入
  const chinaTableName = await databaseService.saveScrapedData('china', [testData[0]!]);
  console.log(`✅ 中国站数据插入成功: ${chinaTableName}`);

  // 测试国际站数据插入
  const intlTableName = await databaseService.saveScrapedData('international', [testData[1]!]);
  console.log(`✅ 国际站数据插入成功: ${intlTableName}`);
}

/**
 * 测试数据查询
 */
async function testDataQuery(): Promise<void> {
  console.log('🔍 测试数据查询功能...');

  const tablesInfo = await databaseService.getTablesInfo();
  
  if (tablesInfo.length > 0) {
    console.log(`✅ 查询到 ${tablesInfo.length} 个数据表`);

    // 测试获取表数据
    const firstTable = tablesInfo[0]!;
    const tableData = await databaseService.getTableData(firstTable.name, 10);

    console.log(`✅ 从表 ${firstTable.name} 查询到 ${tableData.length} 条记录`);
  } else {
    throw new Error('未查询到任何数据表');
  }
}

/**
 * 测试表管理
 */
async function testTableManagement(): Promise<void> {
  console.log('🗂️ 测试表管理功能...');

  const tablesInfo = await databaseService.getTablesInfo();
  const initialCount = tablesInfo.length;

  // 创建一个测试表
  const testTableName = generateTableName('china', 'normal', new Date());
  await databaseService.saveScrapedData('china', [{
    productCategory: '测试',
    productSubCategory: '测试',
    site: '测试站',
    websiteUrl: 'https://test.com',
    billingMode: '测试计费',
    region: '测试地域',
    productName: '测试产品',
    timestamp: new Date().toISOString()
  }]);

  // 验证表已创建
  const updatedTablesInfo = await databaseService.getTablesInfo();
  if (updatedTablesInfo.length > initialCount) {
    console.log('✅ 表创建验证通过');
  } else {
    throw new Error('表创建验证失败');
  }

  // 测试表删除
  await databaseService.deleteTable(testTableName);
  console.log('✅ 表删除测试通过');
}

/**
 * 测试健康检查
 */
async function testHealthCheck(): Promise<void> {
  console.log('💚 测试健康检查功能...');

  const healthStatus = await databaseService.healthCheck();
  
  if (healthStatus.status === 'healthy') {
    console.log('✅ 健康检查测试通过');
    console.log(`📊 表数量: ${healthStatus.tablesCount}`);
    console.log(`📈 记录数量: ${healthStatus.totalRecords}`);
  } else {
    throw new Error(`健康检查失败: ${healthStatus.error}`);
  }
}

/**
 * 清理测试数据
 */
async function cleanupTestData(): Promise<void> {
  console.log('🧹 清理测试数据...');

  try {
    const tablesInfo = await databaseService.getTablesInfo();
    
    // 删除所有测试表
    for (const table of tablesInfo) {
      if (table.name.includes('test') || table.name.includes('测试')) {
        await databaseService.deleteTable(table.name);
        console.log(`🗑️ 删除测试表: ${table.name}`);
      }
    }
    
    console.log('✅ 测试数据清理完成');
  } catch (error) {
    console.warn('⚠️ 清理测试数据时出现警告:', error);
  }
}

// 如果直接运行此文件，则执行测试
if (require.main === module) {
  runDatabaseTests()
    .then(async () => {
      console.log('🎉 数据库测试完成');
      await cleanupTestData();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error('💥 数据库测试失败:', error);
      await cleanupTestData();
      process.exit(1);
    });
}

export { runDatabaseTests };
