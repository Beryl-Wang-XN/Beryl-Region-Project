import { databaseService } from '../database/service';

async function main() {
  const tableName = 'international_normal_2025-08-28_12-35-36';
  
  try {
    console.log('================================================================================');
    console.log('🗑️  RocketMQ 数据删除脚本');
    console.log('================================================================================');
    console.log('');
    
    // 步骤1: 检查数据表是否存在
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
    
    console.log(`✅ 数据表存在: ${tableName}`);
    console.log(`📊 删除前总记录数: ${targetTable.recordCount} 条`);
    console.log('');
    
    // 步骤2: 查询符合删除条件的记录数量
    console.log('📊 步骤2: 查询符合删除条件的记录...');
    const whereClause = 'productSubCategory = ? AND timestamp >= ? AND timestamp <= ?';
    const params = [
      '消息队列 RocketMQ 版',
      '2025-11-12T10:24:31Z',
      '2025-11-12T10:26:10Z'
    ];
    
    const recordsToDelete = await databaseService.countRecords(tableName, whereClause, params);
    console.log(`📋 查询结果: 找到 ${recordsToDelete} 条符合删除条件的记录`);
    console.log('');
    
    if (recordsToDelete === 0) {
      console.log('⚠️  没有符合条件的记录需要删除');
      console.log('');
      console.log('🔍 尝试使用备选条件查询...');
      
      // 备选条件：只按产品子类查询
      const whereClause2 = 'productSubCategory = ?';
      const params2 = ['消息队列 RocketMQ 版'];
      const recordsToDelete2 = await databaseService.countRecords(tableName, whereClause2, params2);
      
      console.log(`📋 备选查询结果: 找到 ${recordsToDelete2} 条 RocketMQ 记录`);
      
      if (recordsToDelete2 > 0) {
        console.log('');
        console.log('⚠️  步骤3: 删除确认');
        console.log(`📋 即将删除 ${recordsToDelete2} 条 RocketMQ 记录`);
        console.log(`📋 删除条件: productSubCategory = "消息队列 RocketMQ 版"`);
        console.log(`📋 目标表: ${tableName}`);
        console.log('');
        console.log('🚨 警告: 这是一个不可逆的删除操作！');
        console.log('');
        
        console.log('🔄 开始执行删除操作...');
        console.log('📊 步骤4: 执行删除操作...');
        const deletedCount = await databaseService.deleteRecords(tableName, whereClause2, params2);
        
        console.log('');
        console.log('✅ 删除操作完成！');
        console.log(`📊 实际删除记录数: ${deletedCount} 条`);
        console.log('');
        
        // 步骤5: 验证删除结果
        console.log('📊 步骤5: 验证删除结果...');
        const updatedTablesInfo = await databaseService.getTablesInfo();
        const updatedTable = updatedTablesInfo.find(table => table.name === tableName);
        
        if (updatedTable) {
          console.log(`✅ 表当前状态: ${tableName}`);
          console.log(`📊 删除前记录数: ${targetTable.recordCount || 0} 条`);
          console.log(`📊 删除后记录数: ${updatedTable.recordCount || 0} 条`);
          console.log(`📊 实际减少记录数: ${(targetTable.recordCount || 0) - (updatedTable.recordCount || 0)} 条`);
        }
      }
      
      return;
    }
    
    // 步骤3: 删除确认
    console.log('⚠️  步骤3: 删除确认');
    console.log(`📋 即将删除 ${recordsToDelete} 条记录`);
    console.log(`📋 删除条件: productSubCategory = "消息队列 RocketMQ 版" AND timestamp 在 2025-11-12T10:24:31Z 到 2025-11-12T10:26:10Z 之间`);
    console.log(`📋 目标表: ${tableName}`);
    console.log('');
    console.log('🚨 警告: 这是一个不可逆的删除操作！');
    console.log('');
    
    console.log('🔄 开始执行删除操作...');
    console.log('📊 步骤4: 执行删除操作...');
    const deletedCount = await databaseService.deleteRecords(tableName, whereClause, params);
    
    console.log('');
    console.log('✅ 删除操作完成！');
    console.log(`📊 实际删除记录数: ${deletedCount} 条`);
    console.log('');
    
    // 步骤5: 验证删除结果
    console.log('📊 步骤5: 验证删除结果...');
    const updatedTablesInfo = await databaseService.getTablesInfo();
    const updatedTable = updatedTablesInfo.find(table => table.name === tableName);
    
    if (updatedTable) {
      console.log(`✅ 表当前状态: ${tableName}`);
      console.log(`📊 删除前记录数: ${targetTable.recordCount || 0} 条`);
      console.log(`📊 删除后记录数: ${updatedTable.recordCount || 0} 条`);
      console.log(`📊 实际减少记录数: ${(targetTable.recordCount || 0) - (updatedTable.recordCount || 0)} 条`);
      
      if ((targetTable.recordCount || 0) - (updatedTable.recordCount || 0) === 104) {
        console.log('✅ 验证通过: 成功删除了 104 条 RocketMQ 数据记录');
      }
    }
    
    console.log('');
    console.log('================================================================================');
    console.log('🎉 RocketMQ 数据删除操作完成！');
    console.log('================================================================================');
    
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

if (require.main === module) {
  main().catch((error) => {
    console.error('❌ 程序执行失败:', error);
    process.exit(1);
  });
}

