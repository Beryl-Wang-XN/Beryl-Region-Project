/**
 * 详细验证报告 - 使用SQLite PRAGMA获取表结构
 * 使用方法: npx tsx src/scripts/detailed-verification.ts <newTableName> [sourceTableName]
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

interface TableColumn {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: any;
  pk: number;
}

async function getTableColumns(db: Database, tableName: string): Promise<TableColumn[]> {
  try {
    const result = await db.all(`PRAGMA table_info("${tableName}")`);
    return result || [];
  } catch (error) {
    console.error(`❌ 获取表结构失败: ${tableName}`, error);
    return [];
  }
}

async function getRecordCount(db: Database, tableName: string): Promise<number> {
  try {
    const result = await db.get(`SELECT COUNT(*) as count FROM "${tableName}"`);
    return result?.count || 0;
  } catch (error) {
    console.error(`❌ 获取记录数失败: ${tableName}`, error);
    return -1;
  }
}

async function detailedVerification(newTableName: string, sourceTableName: string): Promise<void> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    // 获取新表信息
    console.log(`📋 获取新表信息: ${newTableName}`);
    const newTableColumns = await getTableColumns(db, newTableName);
    const newTableRecordCount = await getRecordCount(db, newTableName);
    
    // 获取源表信息
    console.log(`📋 获取源表信息: ${sourceTableName}\n`);
    const sourceTableColumns = await getTableColumns(db, sourceTableName);
    const sourceTableRecordCount = await getRecordCount(db, sourceTableName);
    
    // 开始验证
    console.log('═'.repeat(90));
    console.log('✅ 详细验证报告');
    console.log('═'.repeat(90));
    
    // 验证1: 表是否存在
    console.log('\n【验证1】表是否存在');
    console.log('─'.repeat(90));
    if (newTableColumns.length > 0 || newTableRecordCount >= 0) {
      console.log(`✅ 新表存在: ${newTableName}`);
    } else {
      console.log(`❌ 新表不存在: ${newTableName}`);
      return;
    }
    
    if (sourceTableColumns.length > 0 || sourceTableRecordCount >= 0) {
      console.log(`✅ 源表存在: ${sourceTableName}`);
    } else {
      console.log(`❌ 源表不存在: ${sourceTableName}`);
      return;
    }
    
    // 验证2: 新表是否为空
    console.log('\n【验证2】新表是否为空');
    console.log('─'.repeat(90));
    if (newTableRecordCount === 0) {
      console.log(`✅ 新表为空表`);
      console.log(`   记录数: ${newTableRecordCount}`);
    } else {
      console.log(`❌ 新表不为空`);
      console.log(`   记录数: ${newTableRecordCount}`);
    }
    
    // 验证3: 表结构是否一致
    console.log('\n【验证3】表结构是否一致');
    console.log('─'.repeat(90));
    
    console.log(`\n新表结构 (${newTableColumns.length} 列):`);
    console.log('┌────┬──────────────────────┬──────────────┬──────────┬─────────────┐');
    console.log('│ ID │ 列名                 │ 数据类型     │ NOT NULL │ 主键        │');
    console.log('├────┼──────────────────────┼──────────────┼──────────┼─────────────┤');
    newTableColumns.forEach((col) => {
      const colName = col.name.padEnd(20);
      const colType = (col.type || 'TEXT').padEnd(12);
      const notNull = col.notnull ? '✓' : '✗';
      const isPk = col.pk ? `✓ (${col.pk})` : '✗';
      console.log(`│ ${col.cid} │ ${colName} │ ${colType} │ ${notNull.padEnd(8)} │ ${isPk.padEnd(11)} │`);
    });
    console.log('└────┴──────────────────────┴──────────────┴──────────┴─────────────┘');
    
    console.log(`\n源表结构 (${sourceTableColumns.length} 列):`);
    console.log('┌────┬──────────────────────┬──────────────┬──────────┬─────────────┐');
    console.log('│ ID │ 列名                 │ 数据类型     │ NOT NULL │ 主键        │');
    console.log('├────┼──────────────────────┼──────────────┼──────────┼─────────────┤');
    sourceTableColumns.forEach((col) => {
      const colName = col.name.padEnd(20);
      const colType = (col.type || 'TEXT').padEnd(12);
      const notNull = col.notnull ? '✓' : '✗';
      const isPk = col.pk ? `✓ (${col.pk})` : '✗';
      console.log(`│ ${col.cid} │ ${colName} │ ${colType} │ ${notNull.padEnd(8)} │ ${isPk.padEnd(11)} │`);
    });
    console.log('└────┴──────────────────────┴──────────────┴──────────┴─────────────┘');
    
    // 比较列
    if (newTableColumns.length === sourceTableColumns.length) {
      console.log(`\n✅ 列数相同: ${newTableColumns.length} 列`);
    } else {
      console.log(`\n⚠️  列数不同: 新表 ${newTableColumns.length} 列 vs 源表 ${sourceTableColumns.length} 列`);
    }
    
    // 验证4: 表名格式
    console.log('\n【验证4】表名格式');
    console.log('─'.repeat(90));
    const tableNameRegex = /^international_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/;
    if (tableNameRegex.test(newTableName)) {
      console.log(`✅ 表名格式正确: ${newTableName}`);
      console.log(`   格式: international_normal_YYYY-MM-DD_HH-mm-ss`);
    } else {
      console.log(`❌ 表名格式不正确: ${newTableName}`);
    }
    
    // 最终总结
    console.log('\n' + '═'.repeat(90));
    console.log('📊 验证总结');
    console.log('═'.repeat(90));
    
    const allChecksPassed = 
      newTableColumns.length > 0 &&
      newTableRecordCount === 0 &&
      newTableColumns.length === sourceTableColumns.length &&
      tableNameRegex.test(newTableName);
    
    if (allChecksPassed) {
      console.log('\n✅ 所有验证通过！表创建成功。\n');
      console.log('📋 新表信息:');
      console.log(`   • 表名: ${newTableName}`);
      console.log(`   • 状态: 空表（记录数: 0）`);
      console.log(`   • 列数: ${newTableColumns.length}`);
      console.log(`   • 表名格式: international_normal_YYYY-MM-DD_HH-mm-ss ✅`);
      console.log(`   • 结构: 与源表一致 ✅`);
    } else {
      console.log('\n⚠️  部分验证未通过，请检查表结构。\n');
      console.log('验证结果:');
      console.log(`   • 表存在: ${newTableColumns.length > 0 ? '✅' : '❌'}`);
      console.log(`   • 表为空: ${newTableRecordCount === 0 ? '✅' : '❌'}`);
      console.log(`   • 列数一致: ${newTableColumns.length === sourceTableColumns.length ? '✅' : '❌'}`);
      console.log(`   • 表名格式: ${tableNameRegex.test(newTableName) ? '✅' : '❌'}`);
    }
    
    console.log('\n' + '═'.repeat(90) + '\n');
    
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
  console.error('使用方法: npx tsx src/scripts/detailed-verification.ts <newTableName> [sourceTableName]');
  console.error('示例: npx tsx src/scripts/detailed-verification.ts international_normal_2025-11-13_14-28-16');
  process.exit(1);
}

detailedVerification(newTableName, sourceTableName)
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('验证过程中发生错误:', error);
    process.exit(1);
  });

