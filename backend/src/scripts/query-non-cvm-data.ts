/**
 * 步骤1：查询数据
 * 从源表中查询所有 productSubCategory 不等于 "云服务器 CVM" 的数据记录
 * 使用方法: npx tsx src/scripts/query-non-cvm-data.ts
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

interface QueryResult {
  totalCount: number;
  categoryStats: Map<string, number>;
  sampleRecords: any[];
}

async function queryNonCVMData(sourceTable: string): Promise<QueryResult> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    // 查询所有 productSubCategory 不等于 "云服务器 CVM" 的记录
    const query = `
      SELECT * FROM "${sourceTable}" 
      WHERE productSubCategory != '云服务器 CVM'
      ORDER BY productSubCategory, id
    `;
    
    console.log('📋 执行查询...\n');
    const allRecords = await db.all(query);
    
    // 统计不同的 productSubCategory 及其数量
    const categoryStats = new Map<string, number>();
    allRecords.forEach((record) => {
      const category = record.productSubCategory;
      categoryStats.set(category, (categoryStats.get(category) || 0) + 1);
    });
    
    // 获取前10条记录作为示例
    const sampleRecords = allRecords.slice(0, 10);
    
    return {
      totalCount: allRecords.length,
      categoryStats,
      sampleRecords
    };
  } finally {
    await db.close();
  }
}

async function main() {
  const sourceTable = 'international_normal_2025-08-28_12-35-36';
  
  try {
    console.log('═'.repeat(100));
    console.log('【步骤1】查询数据 - 查询所有 productSubCategory 不等于 "云服务器 CVM" 的记录');
    console.log('═'.repeat(100));
    console.log(`\n源表: ${sourceTable}\n`);
    
    const result = await queryNonCVMData(sourceTable);
    
    // 显示统计信息
    console.log('📊 查询结果统计');
    console.log('─'.repeat(100));
    console.log(`\n✅ 符合条件的记录总数: ${result.totalCount} 条\n`);
    
    // 显示不同的 productSubCategory 及其数量
    console.log('📈 不同的 productSubCategory 及其数量:');
    console.log('┌──────────────────────────────────────────┬────────┐');
    console.log('│ productSubCategory                       │ 数量   │');
    console.log('├──────────────────────────────────────────┼────────┤');
    
    const sortedCategories = Array.from(result.categoryStats.entries())
      .sort((a, b) => b[1] - a[1]);
    
    sortedCategories.forEach(([category, count]) => {
      const categoryStr = category.padEnd(40);
      const countStr = count.toString().padStart(6);
      console.log(`│ ${categoryStr} │ ${countStr} │`);
    });
    console.log('└──────────────────────────────────────────┴────────┘');
    
    // 显示前10条记录的示例数据
    console.log('\n📋 前10条记录的示例数据:');
    console.log('┌────┬──────────────────────┬──────────────────────────────────┬──────────────────────────────────────┐');
    console.log('│ ID │ productCategory      │ productSubCategory               │ productName                          │');
    console.log('├────┼──────────────────────┼──────────────────────────────────┼──────────────────────────────────────┤');
    
    result.sampleRecords.forEach((record) => {
      const id = record.id.toString().padStart(2);
      const category = (record.productCategory || '').substring(0, 20).padEnd(20);
      const subCategory = (record.productSubCategory || '').substring(0, 32).padEnd(32);
      const productName = (record.productName || '').substring(0, 36).padEnd(36);
      console.log(`│ ${id} │ ${category} │ ${subCategory} │ ${productName} │`);
    });
    console.log('└────┴──────────────────────┴──────────────────────────────────┴──────────────────────────────────────┘');
    
    console.log('\n' + '═'.repeat(100));
    console.log('✅ 查询完成！');
    console.log('═'.repeat(100));
    console.log('\n⏳ 等待你的确认...');
    console.log('请确认是否继续执行数据复制操作。');
    console.log('回复 "确认"、"继续" 或类似的肯定答复后，我将执行步骤3的数据复制操作。\n');
    
  } catch (error) {
    console.error('❌ 查询过程中发生错误:', error);
    process.exit(1);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('错误:', error);
    process.exit(1);
  });

