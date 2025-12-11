/**
 * 数据库表结构修改和数据更新脚本
 * 为指定的4个表添加zone字段并更新数据
 */

import { db } from './connection';

/**
 * 目标表列表
 */
const TARGET_TABLES = [
  'china_normal_2025-08-28_12-35-36',
  'china_whitelist_2025-08-28_12-35-36', 
  'international_normal_2025-08-28_12-35-36',
  'international_whitelist_2025-08-28_12-35-36'
];

/**
 * 检查表是否存在
 */
async function checkTableExists(tableName: string): Promise<boolean> {
  try {
    const result = await db.query(`SELECT name FROM sqlite_master WHERE type='table' AND name='${tableName}'`);
    return result && result.length > 0;
  } catch (error) {
    console.error(`❌ 检查表存在性失败: ${tableName}`, error);
    return false;
  }
}

/**
 * 获取表的记录数量
 */
async function getTableRecordCount(tableName: string): Promise<number> {
  try {
    const result = await db.query(`SELECT COUNT(*) as count FROM "${tableName}"`);
    return result[0]?.count || 0;
  } catch (error) {
    console.error(`❌ 获取表记录数量失败: ${tableName}`, error);
    return 0;
  }
}

/**
 * 检查字段是否已存在
 */
async function checkColumnExists(tableName: string, columnName: string): Promise<boolean> {
  try {
    const result = await db.query(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${tableName}'`);
    if (result && result.length > 0) {
      const createSql = result[0].sql;
      return createSql.includes(`"${columnName}"`) || createSql.includes(`'${columnName}'`) || createSql.includes(columnName);
    }
    return false;
  } catch (error) {
    console.error(`❌ 检查字段存在性失败: ${tableName}.${columnName}`, error);
    return false;
  }
}

/**
 * 为表添加zone字段
 */
async function addZoneColumn(tableName: string): Promise<boolean> {
  try {
    console.log(`🔧 为表 ${tableName} 添加zone字段...`);
    
    // 检查字段是否已存在
    const columnExists = await checkColumnExists(tableName, 'zone');
    if (columnExists) {
      console.log(`⚠️ 表 ${tableName} 中zone字段已存在，跳过添加`);
      return true;
    }
    
    // 添加zone字段（允许为空）
    const alterSql = `ALTER TABLE "${tableName}" ADD COLUMN "zone" TEXT`;
    await db.execute(alterSql);
    
    console.log(`✅ 成功为表 ${tableName} 添加zone字段`);
    return true;
  } catch (error) {
    console.error(`❌ 为表 ${tableName} 添加zone字段失败:`, error);
    return false;
  }
}

/**
 * 更新表中所有记录的zone字段值
 */
async function updateZoneValues(tableName: string): Promise<boolean> {
  try {
    console.log(`📝 更新表 ${tableName} 中所有记录的zone字段值...`);
    
    // 获取更新前的记录数量
    const beforeCount = await getTableRecordCount(tableName);
    console.log(`📊 更新前记录数量: ${beforeCount}`);
    
    if (beforeCount === 0) {
      console.log(`⚠️ 表 ${tableName} 没有记录，跳过数据更新`);
      return true;
    }
    
    // 更新所有记录的zone字段为"随机可用区"
    const updateSql = `UPDATE "${tableName}" SET "zone" = '随机可用区' WHERE "zone" IS NULL OR "zone" = ''`;
    const result = await db.execute(updateSql);
    
    // 获取更新后的记录数量
    const afterCount = await getTableRecordCount(tableName);
    console.log(`📊 更新后记录数量: ${afterCount}`);
    
    // 验证记录数量是否保持不变
    if (beforeCount !== afterCount) {
      console.error(`❌ 记录数量不一致! 更新前: ${beforeCount}, 更新后: ${afterCount}`);
      return false;
    }
    
    console.log(`✅ 成功更新表 ${tableName} 中所有记录的zone字段值`);
    console.log(`📈 影响的记录数: ${result.changes || '未知'}`);
    return true;
  } catch (error) {
    console.error(`❌ 更新表 ${tableName} 的zone字段值失败:`, error);
    return false;
  }
}

/**
 * 验证zone字段更新结果
 */
async function verifyZoneUpdate(tableName: string): Promise<boolean> {
  try {
    console.log(`🔍 验证表 ${tableName} 的zone字段更新结果...`);
    
    // 检查是否有zone字段为空或null的记录
    const nullZoneResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}" WHERE "zone" IS NULL OR "zone" = ''`);
    const nullZoneCount = nullZoneResult[0]?.count || 0;
    
    // 检查zone字段为"随机可用区"的记录数
    const updatedZoneResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}" WHERE "zone" = '随机可用区'`);
    const updatedZoneCount = updatedZoneResult[0]?.count || 0;
    
    // 获取总记录数
    const totalCount = await getTableRecordCount(tableName);
    
    console.log(`📊 验证结果:`);
    console.log(`   总记录数: ${totalCount}`);
    console.log(`   zone为"随机可用区"的记录数: ${updatedZoneCount}`);
    console.log(`   zone为空或null的记录数: ${nullZoneCount}`);
    
    if (totalCount > 0 && updatedZoneCount === totalCount && nullZoneCount === 0) {
      console.log(`✅ 表 ${tableName} 的zone字段更新验证通过`);
      return true;
    } else if (totalCount === 0) {
      console.log(`✅ 表 ${tableName} 为空表，验证通过`);
      return true;
    } else {
      console.error(`❌ 表 ${tableName} 的zone字段更新验证失败`);
      return false;
    }
  } catch (error) {
    console.error(`❌ 验证表 ${tableName} 的zone字段更新失败:`, error);
    return false;
  }
}

/**
 * 处理单个表的完整操作
 */
async function processTable(tableName: string): Promise<boolean> {
  console.log(`\n🎯 开始处理表: ${tableName}`);
  console.log('=' .repeat(60));
  
  try {
    // 1. 检查表是否存在
    const tableExists = await checkTableExists(tableName);
    if (!tableExists) {
      console.error(`❌ 表 ${tableName} 不存在，跳过处理`);
      return false;
    }
    
    // 2. 添加zone字段
    const addColumnSuccess = await addZoneColumn(tableName);
    if (!addColumnSuccess) {
      console.error(`❌ 为表 ${tableName} 添加zone字段失败`);
      return false;
    }
    
    // 3. 更新zone字段值
    const updateSuccess = await updateZoneValues(tableName);
    if (!updateSuccess) {
      console.error(`❌ 更新表 ${tableName} 的zone字段值失败`);
      return false;
    }
    
    // 4. 验证更新结果
    const verifySuccess = await verifyZoneUpdate(tableName);
    if (!verifySuccess) {
      console.error(`❌ 验证表 ${tableName} 的zone字段更新失败`);
      return false;
    }
    
    console.log(`✅ 表 ${tableName} 处理完成`);
    return true;
  } catch (error) {
    console.error(`❌ 处理表 ${tableName} 时发生错误:`, error);
    return false;
  }
}

/**
 * 主执行函数
 */
async function main(): Promise<void> {
  console.log('🚀 开始执行数据库表结构修改和数据更新操作...\n');
  
  const results: { [tableName: string]: boolean } = {};
  let successCount = 0;
  
  try {
    // 处理每个目标表
    for (const tableName of TARGET_TABLES) {
      const success = await processTable(tableName);
      results[tableName] = success;
      if (success) {
        successCount++;
      }
    }
    
    // 输出总结报告
    console.log('\n📋 操作总结报告');
    console.log('=' .repeat(60));
    console.log(`📊 总表数: ${TARGET_TABLES.length}`);
    console.log(`✅ 成功处理: ${successCount}`);
    console.log(`❌ 处理失败: ${TARGET_TABLES.length - successCount}`);
    console.log('');
    
    console.log('📝 详细结果:');
    TARGET_TABLES.forEach((tableName, index) => {
      const status = results[tableName] ? '✅ 成功' : '❌ 失败';
      console.log(`${index + 1}. ${tableName}: ${status}`);
    });
    
    if (successCount === TARGET_TABLES.length) {
      console.log('\n🎉 所有表处理完成！');
    } else {
      console.log('\n⚠️ 部分表处理失败，请检查错误信息');
    }
    
  } catch (error) {
    console.error('❌ 执行过程中发生致命错误:', error);
  } finally {
    // 关闭数据库连接
    try {
      await db.close();
      console.log('\n🔒 数据库连接已关闭');
    } catch (error) {
      console.error('❌ 关闭数据库连接失败:', error);
    }
  }
}

// 如果直接运行此脚本
if (require.main === module) {
  main();
}

export { processTable, addZoneColumn, updateZoneValues, verifyZoneUpdate };
