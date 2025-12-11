/**
 * 删除TDStore测试记录脚本
 * 从指定数据表中删除 productSubCategory 包含 "TDStore" 或 "TDSQL" 的记录
 */

import { databaseService } from '../database/service';

/**
 * 主执行函数
 */
async function main(): Promise<void> {
  const tableName = 'china_normal_2025-11-24_14-30-00';
  const whereClause = 'productSubCategory LIKE ? OR productSubCategory LIKE ?';
  const params = ['%TDStore%', '%TDSQL%'];

  try {
    console.log('🔍 开始删除TDStore测试记录操作...');
    console.log(`📋 目标数据表: ${tableName}`);
    console.log(`📋 删除条件: productSubCategory 包含 "TDStore" 或 "TDSQL"`);
    console.log('');

    // 步骤1: 检查表是否存在
    console.log('📊 步骤1: 检查数据表是否存在...');
    const tablesInfo = await databaseService.getTablesInfo();
    const targetTable = tablesInfo.find(table => table.name === tableName);
    
    if (!targetTable) {
      console.error(`❌ 错误: 数据表 ${tableName} 不存在`);
      console.log('📋 可用的数据表:');
      tablesInfo.forEach(table => {
        console.log(`   - ${table.name} (${table.recordCount} 条记录)`);
      });
      process.exit(1);
    }

    console.log(`✅ 数据表存在: ${tableName} (${targetTable.recordCount} 条记录)`);
    console.log('');

    // 步骤2: 查询将要删除的记录数量
    console.log('📊 步骤2: 查询符合删除条件的记录数量...');
    const recordsToDelete = await databaseService.countRecords(tableName, whereClause, params);
    
    console.log(`📋 查询结果: 找到 ${recordsToDelete} 条符合删除条件的记录`);
    
    if (recordsToDelete === 0) {
      console.log('✅ 没有符合条件的记录需要删除，操作完成');
      return;
    }

    console.log('');

    // 步骤3: 确认删除操作
    console.log('⚠️  步骤3: 删除确认');
    console.log(`📋 即将删除 ${recordsToDelete} 条记录`);
    console.log(`📋 删除条件: productSubCategory 包含 "TDStore" 或 "TDSQL"`);
    console.log(`📋 目标表: ${tableName}`);
    console.log('');
    console.log('🚨 警告: 这是一个不可逆的删除操作！');
    console.log('');

    // 在生产环境中，这里应该有用户确认步骤
    // 为了自动化执行，我们直接进行删除
    console.log('🔄 开始执行删除操作...');

    // 步骤4: 执行删除操作
    console.log('📊 步骤4: 执行删除操作...');
    const deletedCount = await databaseService.deleteRecords(tableName, whereClause, params);
    
    console.log('');
    console.log('✅ 删除操作完成！');
    console.log(`📊 实际删除记录数: ${deletedCount} 条`);
    
    // 步骤5: 验证删除结果
    console.log('');
    console.log('📊 步骤5: 验证删除结果...');
    const remainingRecords = await databaseService.countRecords(tableName, whereClause, params);
    
    if (remainingRecords === 0) {
      console.log('✅ 验证通过: 所有符合条件的记录已成功删除');
    } else {
      console.log(`⚠️  警告: 仍有 ${remainingRecords} 条符合条件的记录未删除`);
    }

    // 显示表的最新状态
    const updatedTablesInfo = await databaseService.getTablesInfo();
    const updatedTable = updatedTablesInfo.find(table => table.name === tableName);
    
    if (updatedTable) {
      console.log(`📊 表当前状态: ${tableName} (${updatedTable.recordCount || 0} 条记录)`);
      console.log(`📊 删除前记录数: ${targetTable.recordCount || 0}`);
      console.log(`📊 删除后记录数: ${updatedTable.recordCount || 0}`);
      console.log(`📊 实际减少记录数: ${(targetTable.recordCount || 0) - (updatedTable.recordCount || 0)}`);
    }

    console.log('');
    console.log('🎉 TDStore测试记录删除操作完成！');

  } catch (error) {
    console.error('❌ 删除操作失败:', error);
    console.error('');
    console.error('🔧 可能的解决方案:');
    console.error('1. 检查数据表名称是否正确');
    console.error('2. 检查数据库连接是否正常');
    console.error('3. 检查删除条件是否正确');
    console.error('4. 检查数据库权限是否足够');
    process.exit(1);
  }
}

// 如果直接运行此脚本，则执行主函数
if (require.main === module) {
  main().catch((error) => {
    console.error('❌ 程序执行失败:', error);
    process.exit(1);
  });
}

export { main };

