/**
 * 验证矩阵数据表结构和数据的脚本
 */

import { db } from '../database/connection';
import { queryMatrixData, getMatrixTableStats, ALL_REGIONS } from '../database/matrix-tables';
import { databaseService } from '../database/service';

/**
 * 获取表结构信息
 */
async function getTableSchema(tableName: string): Promise<any[]> {
  try {
    const result = await db.query(`PRAGMA table_info("${tableName}")`);
    return result;
  } catch (error) {
    console.error(`❌ 获取表结构失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 验证单个矩阵表
 */
async function verifyMatrixTable(tableName: string): Promise<void> {
  console.log(`\n🔍 验证矩阵表: ${tableName}`);
  console.log('=' .repeat(60));

  try {
    // 1. 检查表结构
    console.log('\n📋 表结构:');
    const schema = await getTableSchema(tableName);

    if (Array.isArray(schema)) {
      console.log('基础字段:');
      const baseFields = schema.filter(col =>
        ['id', 'productCategory', 'productSubCategory', 'site', 'billingMode', 'productName', 'created_at'].includes(col.name)
      );
      baseFields.forEach(col => {
        console.log(`  - ${col.name}: ${col.type} ${col.notnull ? 'NOT NULL' : ''} ${col.pk ? 'PRIMARY KEY' : ''}`);
      });

      console.log('\n地域字段:');
      const regionFields = schema.filter(col => ALL_REGIONS.includes(col.name));
      regionFields.forEach(col => {
        console.log(`  - ${col.name}: ${col.type} ${col.dflt_value !== null ? `DEFAULT ${col.dflt_value}` : ''}`);
      });
    } else {
      console.log('表结构信息:', schema);
    }

    // 2. 获取统计信息
    console.log('\n📊 数据统计:');
    const stats = await getMatrixTableStats(tableName);
    console.log(`总产品数: ${stats.totalProducts}`);

    if (stats.totalProducts > 0) {
      console.log('\n地域分布:');
      const sortedRegions = Object.entries(stats.regionStats)
        .filter(([_, count]) => count > 0)
        .sort(([_, a], [__, b]) => b - a);
      
      sortedRegions.forEach(([region, count]) => {
        const percentage = ((count / stats.totalProducts) * 100).toFixed(1);
        console.log(`  - ${region}: ${count} 个产品 (${percentage}%)`);
      });
    }

    // 3. 查看示例数据
    console.log('\n📝 示例数据 (前3条):');
    const sampleData = await queryMatrixData(tableName, 3);
    
    if (sampleData.length > 0) {
      sampleData.forEach((item, index) => {
        console.log(`\n示例 ${index + 1}:`);
        console.log(`  产品L2目录: ${item.productCategory}`);
        console.log(`  产品L3目录: ${item.productSubCategory}`);
        console.log(`  站点: ${item.site}`);
        console.log(`  计费模式: ${item.billingMode}`);
        console.log(`  产品名称: ${item.productName}`);
        
        const availableRegions = ALL_REGIONS.filter(region => 
          (item as any)[region] === true
        );
        console.log(`  可用地域 (${availableRegions.length}): ${availableRegions.join(', ')}`);
      });
    } else {
      console.log('  (无数据)');
    }

  } catch (error) {
    console.error(`❌ 验证表失败: ${tableName}`, error);
  }
}

/**
 * 主函数：验证所有矩阵表
 */
async function verifyAllMatrixTables(): Promise<void> {
  console.log('🔍 开始验证地域产品可用性矩阵数据表...');
  
  try {
    // 获取所有表信息
    const tablesInfo = await databaseService.getTablesInfo();
    const matrixTables = tablesInfo.filter(table => table.name.includes('_final_'));

    if (matrixTables.length === 0) {
      console.log('⚠️ 未找到矩阵数据表 (包含 "_final_" 的表)');
      return;
    }

    console.log(`📊 找到 ${matrixTables.length} 个矩阵数据表:`);
    matrixTables.forEach(table => {
      console.log(`  - ${table.name} (${table.recordCount} 条记录)`);
    });

    // 验证每个矩阵表
    for (const table of matrixTables) {
      await verifyMatrixTable(table.name);
    }

    console.log('\n🎉 矩阵表验证完成!');

  } catch (error) {
    console.error('❌ 验证矩阵表失败:', error);
    throw error;
  }
}

/**
 * 直接执行脚本
 */
if (require.main === module) {
  verifyAllMatrixTables()
    .then(() => {
      console.log('\n✅ 验证脚本执行成功!');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n❌ 验证脚本执行失败:', error);
      process.exit(1);
    });
}
