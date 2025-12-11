/**
 * 创建新的数据表
 * 表名格式: international_normal_YYYY-MM-DD_HH-mm-ss
 * 使用当前时间作为时间戳
 * 使用方法: npx tsx src/scripts/create-new-table.ts
 */

import { DatabaseManager } from '../database/connection';
import { dbConfig } from '../database/config';
import { getCreateTableSQL } from '../database/schema';

// 生成表名（使用当前时间）
function generateTableName(): string {
  const now = new Date();
  
  // 格式化日期部分 (YYYY-MM-DD)
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const dateStr = `${year}-${month}-${day}`;
  
  // 格式化时间部分 (HH-mm-ss)
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const timeStr = `${hours}-${minutes}-${seconds}`;
  
  return `international_normal_${dateStr}_${timeStr}`;
}

// 获取表中的记录数
async function getRecordCount(db: DatabaseManager, tableName: string): Promise<number> {
  try {
    const result = await db.query(`SELECT COUNT(*) as count FROM "${tableName}"`);
    return result[0]?.count || 0;
  } catch (error) {
    console.error('❌ 获取记录数失败:', error);
    return -1;
  }
}

// 获取表的列信息
async function getTableColumns(db: DatabaseManager, tableName: string): Promise<any[]> {
  try {
    const result = await db.query(`PRAGMA table_info("${tableName}")`);
    // 确保返回数组
    if (Array.isArray(result)) {
      return result;
    }
    return [];
  } catch (error) {
    console.error('❌ 获取表结构失败:', error);
    return [];
  }
}

async function createNewTable(): Promise<void> {
  const db = new DatabaseManager(dbConfig);
  
  try {
    // 连接数据库
    console.log('🔗 正在连接数据库...');
    await db.connect();
    
    // 生成表名
    const newTableName = generateTableName();
    console.log(`📋 新表名: ${newTableName}`);
    
    // 获取数据库类型
    const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';
    console.log(`🗄️  数据库类型: ${dbType}`);
    
    // 获取创建表的SQL语句
    const createTableSQL = getCreateTableSQL(newTableName, dbType);
    
    // 创建表
    console.log(`\n⏳ 正在创建表...`);
    await db.execute(createTableSQL);
    console.log(`✅ 表创建成功！`);
    
    // 验证表是否创建成功
    console.log(`\n🔍 正在验证表结构...`);
    const columns = await getTableColumns(db, newTableName);

    if (!columns || columns.length === 0) {
      console.warn('⚠️  无法获取表结构详情（这在某些数据库中是正常的）');
    } else {
      console.log(`✅ 表结构验证成功，共有 ${columns.length} 列：`);
      console.log('\n📊 表结构详情：');
      console.log('┌─────────────────────────────────────────────────────────────┐');
      if (Array.isArray(columns)) {
        columns.forEach((col, index) => {
          const colName = col.name || '未知';
          const colType = col.type || '未知';
          const notNull = col.notnull ? '✓' : '✗';
          const defaultVal = col.dflt_value ? `(默认: ${col.dflt_value})` : '';
          console.log(`│ ${index + 1}. ${colName.padEnd(20)} | ${colType.padEnd(15)} | NOT NULL: ${notNull} ${defaultVal}`);
        });
      }
      console.log('└─────────────────────────────────────────────────────────────┘');
    }
    
    // 验证记录数
    console.log(`\n🔍 正在验证表数据...`);
    const recordCount = await getRecordCount(db, newTableName);
    
    if (recordCount === 0) {
      console.log(`✅ 表数据验证成功，记录数: 0（空表）`);
    } else {
      console.warn(`⚠️  表中包含 ${recordCount} 条记录（预期为0）`);
    }
    
    // 输出最终结果
    console.log(`\n${'='.repeat(60)}`);
    console.log(`✅ 表创建完成！`);
    console.log(`${'='.repeat(60)}`);
    console.log(`📋 表名: ${newTableName}`);
    console.log(`📊 列数: ${columns.length}`);
    console.log(`📈 记录数: ${recordCount}`);
    console.log(`${'='.repeat(60)}\n`);
    
  } catch (error) {
    console.error('❌ 创建表失败:', error);
    throw error;
  } finally {
    await db.close();
  }
}

// 执行创建表操作
createNewTable()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('创建表过程中发生错误:', error);
    process.exit(1);
  });

