#!/usr/bin/env node

/**
 * 批量更新数据库中轻量应用服务器记录的zone字段
 * 将 productSubCategory = '轻量应用服务器' 的记录的 zone 字段更新为 '不区分'
 */

import { db } from './connection';

interface UpdateResult {
  tableName: string;
  beforeCount: number;
  afterCount: number;
  affectedRows: number;
  success: boolean;
  error?: string;
}

/**
 * 查询符合条件的记录数量
 */
async function countMatchingRecords(tableName: string): Promise<number> {
  try {
    const sql = `SELECT COUNT(*) as count FROM "${tableName}" WHERE productSubCategory = ?`;
    const result = await db.query(sql, ['轻量应用服务器']);
    
    // 处理不同数据库的返回格式
    if (Array.isArray(result) && result.length > 0) {
      return result[0].count || 0;
    }
    return 0;
  } catch (error) {
    console.error(`❌ 查询记录数量失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 查询更新后符合条件且zone='不区分'的记录数量
 */
async function countUpdatedRecords(tableName: string): Promise<number> {
  try {
    const sql = `SELECT COUNT(*) as count FROM "${tableName}" WHERE productSubCategory = ? AND zone = ?`;
    const result = await db.query(sql, ['轻量应用服务器', '不区分']);
    
    // 处理不同数据库的返回格式
    if (Array.isArray(result) && result.length > 0) {
      return result[0].count || 0;
    }
    return 0;
  } catch (error) {
    console.error(`❌ 查询更新后记录数量失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 执行批量更新操作
 */
async function updateZoneField(tableName: string): Promise<UpdateResult> {
  const result: UpdateResult = {
    tableName,
    beforeCount: 0,
    afterCount: 0,
    affectedRows: 0,
    success: false
  };

  try {
    console.log(`\n🔄 开始处理表: ${tableName}`);
    console.log('=' .repeat(60));

    // 1. 查询更新前的记录数量
    console.log('📊 步骤1: 查询符合条件的记录数量...');
    result.beforeCount = await countMatchingRecords(tableName);
    console.log(`✅ 找到 ${result.beforeCount} 条 productSubCategory='轻量应用服务器' 的记录`);

    if (result.beforeCount === 0) {
      console.log('⚠️ 没有找到需要更新的记录，跳过此表');
      result.success = true;
      return result;
    }

    // 2. 执行更新操作
    console.log('\n🔧 步骤2: 执行批量更新操作...');
    const updateSql = `UPDATE "${tableName}" SET zone = ? WHERE productSubCategory = ?`;
    console.log(`📝 执行SQL: ${updateSql}`);
    console.log(`📋 参数: ['不区分', '轻量应用服务器']`);

    const updateResult = await db.execute(updateSql, ['不区分', '轻量应用服务器']);
    
    // 获取受影响的行数（不同数据库返回格式不同）
    if (updateResult && typeof updateResult === 'object') {
      result.affectedRows = updateResult.changes || updateResult.affectedRows || 0;
    }

    console.log(`✅ 更新操作完成，受影响的行数: ${result.affectedRows}`);

    // 3. 验证更新结果
    console.log('\n🔍 步骤3: 验证更新结果...');
    result.afterCount = await countUpdatedRecords(tableName);
    console.log(`✅ 验证完成，现在有 ${result.afterCount} 条记录的zone字段为'不区分'`);

    // 4. 检查数据一致性
    if (result.afterCount >= result.beforeCount) {
      console.log('✅ 数据一致性检查通过');
      result.success = true;
    } else {
      console.log('⚠️ 数据一致性检查异常，更新后的记录数少于预期');
      result.success = false;
      result.error = '更新后记录数不匹配';
    }

  } catch (error) {
    console.error(`❌ 更新操作失败: ${tableName}`, error);
    result.success = false;
    result.error = error instanceof Error ? error.message : String(error);
  }

  return result;
}

/**
 * 主执行函数
 */
async function main() {
  console.log('🚀 开始批量更新数据库zone字段操作');
  console.log('📋 目标: 将轻量应用服务器记录的zone字段更新为"不区分"');
  console.log('📅 执行时间:', new Date().toISOString());
  console.log('');

  const targetTables = [
    'china_normal_2025-08-28_12-35-36',
    'international_normal_2025-08-28_12-35-36'
  ];

  const results: UpdateResult[] = [];

  try {
    // 依次处理每张表
    for (const tableName of targetTables) {
      const result = await updateZoneField(tableName);
      results.push(result);
    }

    // 生成最终报告
    console.log('\n' + '='.repeat(80));
    console.log('📊 批量更新操作完成报告');
    console.log('='.repeat(80));

    let totalBefore = 0;
    let totalAfter = 0;
    let totalAffected = 0;
    let successCount = 0;

    results.forEach((result, index) => {
      console.log(`\n${index + 1}. 表名: ${result.tableName}`);
      console.log(`   更新前记录数: ${result.beforeCount} 条`);
      console.log(`   更新后记录数: ${result.afterCount} 条`);
      console.log(`   受影响行数: ${result.affectedRows} 行`);
      console.log(`   操作状态: ${result.success ? '✅ 成功' : '❌ 失败'}`);
      if (result.error) {
        console.log(`   错误信息: ${result.error}`);
      }

      totalBefore += result.beforeCount;
      totalAfter += result.afterCount;
      totalAffected += result.affectedRows;
      if (result.success) successCount++;
    });

    console.log('\n📈 汇总统计:');
    console.log(`   处理表数量: ${targetTables.length} 张`);
    console.log(`   成功表数量: ${successCount} 张`);
    console.log(`   失败表数量: ${targetTables.length - successCount} 张`);
    console.log(`   总更新前记录数: ${totalBefore} 条`);
    console.log(`   总更新后记录数: ${totalAfter} 条`);
    console.log(`   总受影响行数: ${totalAffected} 行`);

    if (successCount === targetTables.length) {
      console.log('\n🎉 所有表更新操作成功完成！');
    } else {
      console.log('\n⚠️ 部分表更新操作失败，请检查错误信息');
    }

  } catch (error) {
    console.error('❌ 批量更新操作发生致命错误:', error);
    process.exit(1);
  }
}

// 执行主函数
if (require.main === module) {
  main().catch(console.error);
}

export { updateZoneField, countMatchingRecords, countUpdatedRecords };
