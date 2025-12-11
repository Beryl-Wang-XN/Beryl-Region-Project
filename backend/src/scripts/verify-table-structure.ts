/**
 * 验证新创建的表与源表结构是否一致
 * 使用方法: npx tsx src/scripts/verify-table-structure.ts <newTableName> [sourceTableName]
 */

import { DatabaseManager } from '../database/connection';
import { dbConfig } from '../database/config';

// 获取表的详细信息
async function getTableInfo(db: DatabaseManager, tableName: string): Promise<{
  columns: any[];
  recordCount: number;
  tableExists: boolean;
}> {
  try {
    // 检查表是否存在
    const tableCheckResult = await db.query(
      `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
      [tableName]
    );
    
    const tableExists = tableCheckResult && tableCheckResult.length > 0;
    
    if (!tableExists) {
      return {
        columns: [],
        recordCount: 0,
        tableExists: false
      };
    }
    
    // 获取表结构
    const columns = await db.query(`PRAGMA table_info("${tableName}")`);
    
    // 获取记录数
    const countResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}"`);
    const recordCount = countResult[0]?.count || 0;
    
    return {
      columns: Array.isArray(columns) ? columns : [],
      recordCount,
      tableExists: true
    };
  } catch (error) {
    console.error(`❌ 获取表信息失败: ${tableName}`, error);
    return {
      columns: [],
      recordCount: 0,
      tableExists: false
    };
  }
}

async function verifyTableStructure(newTableName: string, sourceTableName: string): Promise<void> {
  const db = new DatabaseManager(dbConfig);
  
  try {
    console.log('🔗 正在连接数据库...\n');
    await db.connect();
    
    // 获取新表信息
    console.log(`📋 获取新表信息: ${newTableName}`);
    const newTableInfo = await getTableInfo(db, newTableName);
    
    // 获取源表信息
    console.log(`📋 获取源表信息: ${sourceTableName}\n`);
    const sourceTableInfo = await getTableInfo(db, sourceTableName);
    
    // 验证表是否存在
    if (!newTableInfo.tableExists) {
      console.error(`❌ 新表不存在: ${newTableName}`);
      return;
    }
    
    if (!sourceTableInfo.tableExists) {
      console.error(`❌ 源表不存在: ${sourceTableName}`);
      return;
    }
    
    console.log('✅ 两个表都存在\n');
    
    // 显示表信息
    console.log('═'.repeat(70));
    console.log('📊 表信息对比');
    console.log('═'.repeat(70));
    console.log(`\n新表: ${newTableName}`);
    console.log(`  • 列数: ${newTableInfo.columns.length}`);
    console.log(`  • 记录数: ${newTableInfo.recordCount}`);
    
    console.log(`\n源表: ${sourceTableName}`);
    console.log(`  • 列数: ${sourceTableInfo.columns.length}`);
    console.log(`  • 记录数: ${sourceTableInfo.recordCount}`);
    
    // 比较列结构
    console.log('\n' + '═'.repeat(70));
    console.log('📋 列结构对比');
    console.log('═'.repeat(70));
    
    if (newTableInfo.columns.length === sourceTableInfo.columns.length) {
      console.log(`✅ 列数相同: ${newTableInfo.columns.length} 列\n`);
    } else {
      console.warn(`⚠️  列数不同: 新表 ${newTableInfo.columns.length} 列 vs 源表 ${sourceTableInfo.columns.length} 列\n`);
    }
    
    // 详细显示列信息
    console.log('新表列结构:');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    if (Array.isArray(newTableInfo.columns) && newTableInfo.columns.length > 0) {
      newTableInfo.columns.forEach((col, index) => {
        const colName = col.name || '未知';
        const colType = col.type || '未知';
        const notNull = col.notnull ? '✓' : '✗';
        console.log(`│ ${index + 1}. ${colName.padEnd(20)} | ${colType.padEnd(15)} | NOT NULL: ${notNull}`);
      });
    } else {
      console.log('│ (无法获取列信息)');
    }
    console.log('└─────────────────────────────────────────────────────────────┘');
    
    console.log('\n源表列结构:');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    if (Array.isArray(sourceTableInfo.columns) && sourceTableInfo.columns.length > 0) {
      sourceTableInfo.columns.forEach((col, index) => {
        const colName = col.name || '未知';
        const colType = col.type || '未知';
        const notNull = col.notnull ? '✓' : '✗';
        console.log(`│ ${index + 1}. ${colName.padEnd(20)} | ${colType.padEnd(15)} | NOT NULL: ${notNull}`);
      });
    } else {
      console.log('│ (无法获取列信息)');
    }
    console.log('└─────────────────────────────────────────────────────────────┘');
    
    // 验证结果
    console.log('\n' + '═'.repeat(70));
    console.log('✅ 验证结果');
    console.log('═'.repeat(70));
    
    let allPassed = true;
    
    // 检查表是否为空
    if (newTableInfo.recordCount === 0) {
      console.log('✅ 新表为空表（记录数: 0）');
    } else {
      console.warn(`⚠️  新表不为空（记录数: ${newTableInfo.recordCount}）`);
      allPassed = false;
    }
    
    // 检查列数是否相同
    if (newTableInfo.columns.length === sourceTableInfo.columns.length) {
      console.log(`✅ 列数相同（${newTableInfo.columns.length} 列）`);
    } else {
      console.warn(`⚠️  列数不同（新表: ${newTableInfo.columns.length}, 源表: ${sourceTableInfo.columns.length}）`);
      allPassed = false;
    }
    
    console.log('\n' + '═'.repeat(70));
    if (allPassed) {
      console.log('✅ 所有验证通过！表创建成功。');
    } else {
      console.log('⚠️  部分验证未通过，请检查表结构。');
    }
    console.log('═'.repeat(70) + '\n');
    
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
  console.error('使用方法: npx tsx src/scripts/verify-table-structure.ts <newTableName> [sourceTableName]');
  console.error('示例: npx tsx src/scripts/verify-table-structure.ts international_normal_2025-11-13_14-28-16');
  process.exit(1);
}

verifyTableStructure(newTableName, sourceTableName)
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('验证过程中发生错误:', error);
    process.exit(1);
  });

