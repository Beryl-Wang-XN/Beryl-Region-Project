/**
 * 查询数据库表信息脚本
 * 查询指定表的结构信息和示例数据
 */

import { databaseService } from '../database/service';
import { db } from '../database/connection';

/**
 * 查询表的示例数据
 */
async function getSampleData(tableName: string, limit: number = 2): Promise<any[]> {
  try {
    const sql = `SELECT * FROM "${tableName}" LIMIT ${limit}`;
    const result = await db.query(sql);
    return Array.isArray(result) ? result : [];
  } catch (error) {
    console.error(`❌ 获取示例数据失败: ${error}`);
    throw error;
  }
}

/**
 * 获取表结构信息（通过PRAGMA）
 */
async function getTableStructure(tableName: string): Promise<any[]> {
  try {
    const sql = `PRAGMA table_info("${tableName}")`;
    const result = await db.query(sql);

    // 处理不同类型的查询结果
    if (Array.isArray(result)) {
      return result;
    } else if (result && typeof result === 'object') {
      // 如果返回的是对象，尝试其他方法
      const createTableSql = `SELECT sql FROM sqlite_master WHERE type='table' AND name='${tableName}'`;
      const createResult = await db.query(createTableSql);
      console.log('🔍 CREATE TABLE语句:', createResult);
      return [];
    }

    return [];
  } catch (error) {
    console.error(`❌ 获取表结构失败: ${error}`);
    return [];
  }
}

/**
 * 格式化显示表结构
 */
function displayTableSchema(schema: any[]): void {
  console.log('📋 表结构信息:');
  console.log('┌─────┬──────────────────────────┬──────────────┬─────────┬─────────────┬─────────┐');
  console.log('│ 序号 │ 字段名称                  │ 数据类型      │ 非空    │ 默认值       │ 主键    │');
  console.log('├─────┼──────────────────────────┼──────────────┼─────────┼─────────────┼─────────┤');
  
  schema.forEach((column) => {
    const cid = String(column.cid).padEnd(3);
    const name = String(column.name).padEnd(24);
    const type = String(column.type).padEnd(12);
    const notNull = column.notnull ? '是' : '否';
    const defaultValue = column.dflt_value || 'NULL';
    const pk = column.pk ? '是' : '否';
    
    console.log(`│ ${cid} │ ${name} │ ${type} │ ${notNull.padEnd(7)} │ ${String(defaultValue).padEnd(11)} │ ${pk.padEnd(7)} │`);
  });
  
  console.log('└─────┴──────────────────────────┴──────────────┴─────────┴─────────────┴─────────┘');
}

/**
 * 格式化显示示例数据
 */
function displaySampleData(data: any[], tableName: string): void {
  console.log(`\n📊 示例数据 (表: ${tableName}):`);
  
  if (data.length === 0) {
    console.log('⚠️ 表中没有数据记录');
    return;
  }

  data.forEach((record, index) => {
    console.log(`\n📝 第${index + 1}条记录:`);
    console.log('┌──────────────────────────┬────────────────────────────────────────────────────────┐');
    console.log('│ 字段名称                  │ 字段值                                                  │');
    console.log('├──────────────────────────┼────────────────────────────────────────────────────────┤');
    
    Object.entries(record).forEach(([key, value]) => {
      const fieldName = String(key).padEnd(24);
      const fieldValue = String(value || '').substring(0, 54).padEnd(54);
      console.log(`│ ${fieldName} │ ${fieldValue} │`);
    });
    
    console.log('└──────────────────────────┴────────────────────────────────────────────────────────┘');
  });
}

/**
 * 主执行函数
 */
async function main(): Promise<void> {
  const tableName = 'china_normal_2025-08-28_12-35-36';

  try {
    console.log('🔍 开始查询数据库表信息...');
    console.log(`📋 目标表: ${tableName}`);
    console.log('');

    // 步骤1: 获取所有表信息
    console.log('📊 步骤1: 获取数据库表信息...');
    const tablesInfo = await databaseService.getTablesInfo();
    const targetTable = tablesInfo.find(table => table.name === tableName);

    if (!targetTable) {
      console.error(`❌ 错误: 数据表 ${tableName} 不存在`);

      // 显示可用的表
      console.log('📋 可用的数据表:');
      tablesInfo.forEach(table => {
        console.log(`   - ${table.name} (${table.recordCount || 0} 条记录)`);
      });
      process.exit(1);
    }

    console.log(`✅ 数据表存在: ${tableName}`);
    console.log(`📊 记录总数: ${targetTable.recordCount || 0} 条`);
    console.log('');

    // 步骤2: 显示表结构信息
    console.log('📊 步骤2: 获取表结构信息...');
    const tableStructure = await getTableStructure(tableName);
    if (tableStructure.length > 0) {
      displayTableSchema(tableStructure);
    } else {
      console.log('⚠️ 无法获取表结构信息，将通过示例数据推断字段信息...');
    }

    // 步骤3: 获取示例数据
    console.log('\n📊 步骤3: 获取示例数据...');
    const totalRecords = targetTable.recordCount || 0;
    const requestedRecords = Math.min(2, totalRecords);

    if (totalRecords === 0) {
      console.log('⚠️ 表中没有数据记录');
    } else {
      console.log(`📋 将返回前 ${requestedRecords} 条记录 (共 ${totalRecords} 条)`);
      const sampleData = await getSampleData(tableName, requestedRecords);
      displaySampleData(sampleData, tableName);

      // 如果没有表结构信息，从示例数据推断
      if (tableStructure.length === 0) {
        console.log('\n📋 从示例数据推断的字段信息:');
        if (sampleData.length > 0) {
          const firstRecord = sampleData[0];
          Object.keys(firstRecord).forEach((fieldName, index) => {
            const value = firstRecord[fieldName];
            const dataType = typeof value === 'number' ? 'NUMBER' :
                           typeof value === 'boolean' ? 'BOOLEAN' : 'TEXT';
            console.log(`   ${index + 1}. ${fieldName} (${dataType})`);
          });
        }
      }
    }

    console.log('\n✅ 数据库表查询完成！');

  } catch (error) {
    console.error('❌ 查询操作失败:', error);
    console.error('');
    console.error('🔧 可能的解决方案:');
    console.error('1. 检查数据表名称是否正确');
    console.error('2. 检查数据库连接是否正常');
    console.error('3. 检查数据库权限是否足够');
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
