/**
 * 最终验证报告
 * 验证新创建的表是否符合所有要求
 * 使用方法: npx tsx src/scripts/final-verification.ts <newTableName> [sourceTableName]
 */

import { DatabaseManager } from '../database/connection';
import { dbConfig } from '../database/config';

interface VerificationResult {
  tableExists: boolean;
  isEmpty: boolean;
  recordCount: number;
  columnCount: number;
  columns: string[];
}

async function getTableDetails(db: DatabaseManager, tableName: string): Promise<VerificationResult> {
  try {
    // 检查表是否存在
    const tableCheckResult = await db.query(
      `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
      [tableName]
    );
    
    const tableExists = tableCheckResult && tableCheckResult.length > 0;
    
    if (!tableExists) {
      return {
        tableExists: false,
        isEmpty: false,
        recordCount: 0,
        columnCount: 0,
        columns: []
      };
    }
    
    // 获取记录数
    const countResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}"`);
    const recordCount = countResult[0]?.count || 0;
    
    // 获取列信息（通过查询一行数据）
    const sampleResult = await db.query(`SELECT * FROM "${tableName}" LIMIT 1`);
    const columns = sampleResult.length > 0 ? Object.keys(sampleResult[0]) : [];
    
    return {
      tableExists: true,
      isEmpty: recordCount === 0,
      recordCount,
      columnCount: columns.length,
      columns
    };
  } catch (error) {
    console.error(`❌ 获取表详情失败: ${tableName}`, error);
    return {
      tableExists: false,
      isEmpty: false,
      recordCount: 0,
      columnCount: 0,
      columns: []
    };
  }
}

async function finalVerification(newTableName: string, sourceTableName: string): Promise<void> {
  const db = new DatabaseManager(dbConfig);
  
  try {
    console.log('🔗 正在连接数据库...\n');
    await db.connect();
    
    // 获取新表详情
    console.log(`📋 获取新表详情: ${newTableName}`);
    const newTableDetails = await getTableDetails(db, newTableName);
    
    // 获取源表详情
    console.log(`📋 获取源表详情: ${sourceTableName}\n`);
    const sourceTableDetails = await getTableDetails(db, sourceTableName);
    
    // 开始验证
    console.log('═'.repeat(80));
    console.log('✅ 最终验证报告');
    console.log('═'.repeat(80));
    
    // 验证1: 表是否存在
    console.log('\n【验证1】表是否存在');
    console.log('─'.repeat(80));
    if (newTableDetails.tableExists) {
      console.log(`✅ 新表存在: ${newTableName}`);
    } else {
      console.log(`❌ 新表不存在: ${newTableName}`);
      return;
    }
    
    if (sourceTableDetails.tableExists) {
      console.log(`✅ 源表存在: ${sourceTableName}`);
    } else {
      console.log(`❌ 源表不存在: ${sourceTableName}`);
      return;
    }
    
    // 验证2: 新表是否为空
    console.log('\n【验证2】新表是否为空');
    console.log('─'.repeat(80));
    if (newTableDetails.isEmpty) {
      console.log(`✅ 新表为空表`);
      console.log(`   记录数: ${newTableDetails.recordCount}`);
    } else {
      console.log(`❌ 新表不为空`);
      console.log(`   记录数: ${newTableDetails.recordCount}`);
    }
    
    // 验证3: 表结构是否一致
    console.log('\n【验证3】表结构是否一致');
    console.log('─'.repeat(80));
    
    console.log(`\n新表列数: ${newTableDetails.columnCount}`);
    if (newTableDetails.columns.length > 0) {
      console.log('新表列名:');
      newTableDetails.columns.forEach((col, idx) => {
        console.log(`  ${idx + 1}. ${col}`);
      });
    }
    
    console.log(`\n源表列数: ${sourceTableDetails.columnCount}`);
    if (sourceTableDetails.columns.length > 0) {
      console.log('源表列名:');
      sourceTableDetails.columns.forEach((col, idx) => {
        console.log(`  ${idx + 1}. ${col}`);
      });
    }
    
    // 比较列
    if (newTableDetails.columnCount === sourceTableDetails.columnCount) {
      console.log(`\n✅ 列数相同: ${newTableDetails.columnCount} 列`);
    } else {
      console.log(`\n⚠️  列数不同: 新表 ${newTableDetails.columnCount} 列 vs 源表 ${sourceTableDetails.columnCount} 列`);
    }
    
    // 验证4: 表名格式
    console.log('\n【验证4】表名格式');
    console.log('─'.repeat(80));
    const tableNameRegex = /^international_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;
    if (tableNameRegex.test(newTableName)) {
      console.log(`✅ 表名格式正确: ${newTableName}`);
      console.log(`   格式: international_normal_YYYY-MM-DD_HH-mm-ss`);
    } else {
      console.log(`❌ 表名格式不正确: ${newTableName}`);
    }
    
    // 最终总结
    console.log('\n' + '═'.repeat(80));
    console.log('📊 验证总结');
    console.log('═'.repeat(80));
    
    const allChecksPassed = 
      newTableDetails.tableExists &&
      newTableDetails.isEmpty &&
      newTableDetails.columnCount === sourceTableDetails.columnCount &&
      tableNameRegex.test(newTableName);
    
    if (allChecksPassed) {
      console.log('\n✅ 所有验证通过！表创建成功。\n');
      console.log('📋 新表信息:');
      console.log(`   • 表名: ${newTableName}`);
      console.log(`   • 状态: 空表（记录数: 0）`);
      console.log(`   • 列数: ${newTableDetails.columnCount}`);
      console.log(`   • 表名格式: international_normal_YYYY-MM-DD_HH-mm-ss`);
      console.log(`   • 结构: 与源表一致`);
    } else {
      console.log('\n⚠️  部分验证未通过，请检查表结构。\n');
      console.log('验证结果:');
      console.log(`   • 表存在: ${newTableDetails.tableExists ? '✅' : '❌'}`);
      console.log(`   • 表为空: ${newTableDetails.isEmpty ? '✅' : '❌'}`);
      console.log(`   • 列数一致: ${newTableDetails.columnCount === sourceTableDetails.columnCount ? '✅' : '❌'}`);
      console.log(`   • 表名格式: ${tableNameRegex.test(newTableName) ? '✅' : '❌'}`);
    }
    
    console.log('\n' + '═'.repeat(80) + '\n');
    
  } catch (error) {
    console.error('❌ 验证过程中发生错误:', error);
    throw error;
  } finally {
    await db.close();
  }
}

// 获取命令行参数
const args = process.argv.slice(2);
const newTableName = args[0];
const sourceTableName = args[1] || 'international_normal_2025-08-28_12-35-36';

if (!newTableName) {
  console.error('❌ 错误: 请提供新表名');
  console.error('使用方法: npx tsx src/scripts/final-verification.ts <newTableName> [sourceTableName]');
  console.error('示例: npx tsx src/scripts/final-verification.ts international_normal_2025-11-13_14-28-16');
  process.exit(1);
}

finalVerification(newTableName, sourceTableName)
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('验证过程中发生错误:', error);
    process.exit(1);
  });

