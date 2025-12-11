/**
 * 查询数据库表信息的脚本
 * 用于获取所有表名称和china_normal表的结构
 */

import { databaseService } from './service';
import { db } from './connection';

/**
 * 查询所有数据表名称
 */
async function getAllTableNames(): Promise<string[]> {
  try {
    const tablesInfo = await databaseService.getTablesInfo();
    return tablesInfo.map(table => table.name);
  } catch (error) {
    console.error('❌ 获取表名称失败:', error);
    throw error;
  }
}

/**
 * 查询表结构信息
 */
async function getTableStructure(tableName: string): Promise<any[]> {
  try {
    const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';

    if (dbType === 'sqlite') {
      // 对于SQLite，使用简单的查询方法
      try {
        // 先尝试查询表是否存在
        const checkResult = await db.query(`SELECT name FROM sqlite_master WHERE type='table' AND name='${tableName}'`);
        if (!checkResult || checkResult.length === 0) {
          throw new Error(`表 ${tableName} 不存在`);
        }

        // 查询表的列信息
        const columnsResult = await db.query(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${tableName}'`);
        console.log(`🔍 表创建SQL:`, columnsResult);

        // 返回简化的结构信息
        return [{
          name: '表结构查询',
          info: '由于SQLite PRAGMA查询的限制，显示表的创建SQL',
          sql: columnsResult[0]?.sql || '无法获取创建SQL'
        }];
      } catch (error) {
        console.error(`SQLite表结构查询失败:`, error);
        return [{
          name: '查询失败',
          info: `无法查询表 ${tableName} 的结构: ${error}`
        }];
      }
    } else {
      // MySQL和PostgreSQL的查询逻辑
      let sql: string;
      switch (dbType) {
        case 'mysql':
          sql = `DESCRIBE \`${tableName}\``;
          break;
        case 'postgresql':
          sql = `
            SELECT
              column_name,
              data_type,
              is_nullable,
              column_default
            FROM information_schema.columns
            WHERE table_name = '${tableName}'
            ORDER BY ordinal_position
          `;
          break;
        default:
          throw new Error(`Unsupported database type: ${dbType}`);
      }

      const result = await db.query(sql);
      return result;
    }
  } catch (error) {
    console.error(`❌ 获取表结构失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 查找china_normal相关的表
 */
async function findChinaNormalTables(allTables: string[]): Promise<string[]> {
  return allTables.filter(tableName => 
    tableName.includes('china') && tableName.includes('normal')
  );
}

/**
 * 格式化表结构输出
 */
function formatTableStructure(tableName: string, structure: any, dbType: string): void {
  console.log(`\n📋 表结构: ${tableName}`);
  console.log('=' .repeat(80));

  // 确保structure是数组
  const structureArray = Array.isArray(structure) ? structure : [structure];

  if (dbType === 'sqlite') {
    // 对于SQLite，显示创建SQL
    if (structureArray[0]?.sql) {
      console.log('📄 表创建SQL:');
      console.log(structureArray[0].sql);
      console.log('');

      // 尝试解析字段信息
      const createSql = structureArray[0].sql;
      const fieldMatches = createSql.match(/\(([\s\S]*)\)/);
      if (fieldMatches) {
        const fieldsText = fieldMatches[1];
        const fields = fieldsText.split(',').map((field: string) => field.trim()).filter((field: string) => field.length > 0);

        console.log('📋 解析的字段信息:');
        console.log('| 字段定义 |');
        console.log('|----------|');
        fields.forEach((field: string) => {
          console.log(`| ${field} |`);
        });
      }
    } else {
      console.log('⚠️ 无法获取表结构详细信息');
      structureArray.forEach((item: any) => {
        console.log(`${item.name}: ${item.info}`);
      });
    }
  } else if (dbType === 'mysql') {
    console.log('| 字段名 | 数据类型 | 非空 | 键 | 默认值 | 额外信息 |');
    console.log('|--------|----------|------|-----|--------|----------|');
    structureArray.forEach((column: any) => {
      console.log(`| ${column.Field} | ${column.Type} | ${column.Null} | ${column.Key} | ${column.Default || 'NULL'} | ${column.Extra} |`);
    });
  } else if (dbType === 'postgresql') {
    console.log('| 字段名 | 数据类型 | 非空 | 默认值 |');
    console.log('|--------|----------|------|---------|');
    structureArray.forEach((column: any) => {
      console.log(`| ${column.column_name} | ${column.data_type} | ${column.is_nullable} | ${column.column_default || 'NULL'} |`);
    });
  }
}

/**
 * 主查询函数
 */
async function queryDatabaseInfo(): Promise<void> {
  console.log('🔍 开始查询数据库信息...\n');

  try {
    // 1. 获取所有表名称
    console.log('📊 查询所有数据表名称...');
    const allTables = await getAllTableNames();
    
    console.log(`\n✅ 数据库中共有 ${allTables.length} 个数据表:`);
    console.log('=' .repeat(50));
    allTables.forEach((tableName, index) => {
      console.log(`${index + 1}. ${tableName}`);
    });

    // 2. 查找china_normal相关的表
    const chinaNormalTables = await findChinaNormalTables(allTables);
    
    if (chinaNormalTables.length > 0) {
      console.log(`\n🇨🇳 找到 ${chinaNormalTables.length} 个china_normal相关的表:`);
      console.log('=' .repeat(50));
      chinaNormalTables.forEach((tableName, index) => {
        console.log(`${index + 1}. ${tableName}`);
      });

      // 3. 查询所有china_normal表的结构（验证zone字段添加）
      console.log(`\n🔍 验证所有china_normal表的zone字段添加情况:`);

      for (const targetTable of chinaNormalTables) {
        console.log(`\n📋 查询表结构: ${targetTable}`);

        const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';
        const tableStructure = await getTableStructure(targetTable);

        formatTableStructure(targetTable, tableStructure, dbType);

        // 获取表的记录数量
        try {
          const countResult = await db.query(`SELECT COUNT(*) as count FROM "${targetTable}"`);
          const recordCount = countResult[0]?.count || 0;
          console.log(`\n📈 表 ${targetTable} 共有 ${recordCount} 条记录`);

          // 检查zone字段的数据
          if (recordCount > 0) {
            const zoneResult = await db.query(`SELECT COUNT(*) as count FROM "${targetTable}" WHERE "zone" = '随机可用区'`);
            const zoneCount = zoneResult[0]?.count || 0;
            console.log(`📊 zone字段为"随机可用区"的记录数: ${zoneCount}`);
          }
        } catch (error) {
          console.log(`\n⚠️ 无法获取表 ${targetTable} 的记录数量: ${error}`);
        }
      }

    } else {
      console.log('\n⚠️ 未找到china_normal相关的表');
      
      // 如果没有china_normal表，显示所有表的基本信息
      if (allTables.length > 0) {
        console.log('\n📋 显示第一个表的结构作为参考:');
        const firstTable = allTables[0];
        if (firstTable) {
          const dbType = (process.env['DB_TYPE'] as 'sqlite' | 'mysql' | 'postgresql') || 'sqlite';
          const tableStructure = await getTableStructure(firstTable);
          formatTableStructure(firstTable, tableStructure, dbType);
        }
      }
    }

    console.log('\n✅ 数据库信息查询完成');

  } catch (error) {
    console.error('❌ 查询数据库信息失败:', error);
    throw error;
  }
}

/**
 * 运行查询
 */
async function main(): Promise<void> {
  try {
    await queryDatabaseInfo();
  } catch (error) {
    console.error('❌ 程序执行失败:', error);
    process.exit(1);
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

export { queryDatabaseInfo, getAllTableNames, getTableStructure, findChinaNormalTables };
