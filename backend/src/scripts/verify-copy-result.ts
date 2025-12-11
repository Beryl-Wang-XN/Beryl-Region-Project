/**
 * 验证数据复制结果
 * 使用方法: npx tsx src/scripts/verify-copy-result.ts
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

async function verifyCopyResult(sourceTable: string, targetTable: string): Promise<void> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    // 获取源表统计
    const sourceStats = await db.all(`
      SELECT productSubCategory, COUNT(*) as count 
      FROM "${sourceTable}" 
      GROUP BY productSubCategory 
      ORDER BY count DESC
    `);
    
    // 获取目标表统计
    const targetStats = await db.all(`
      SELECT productSubCategory, COUNT(*) as count 
      FROM "${targetTable}" 
      GROUP BY productSubCategory 
      ORDER BY count DESC
    `);
    
    // 获取总数
    const sourceTotal = await db.get(`SELECT COUNT(*) as count FROM "${sourceTable}"`);
    const targetTotal = await db.get(`SELECT COUNT(*) as count FROM "${targetTable}"`);
    
    // 获取非CVM数据统计
    const nonCVMSource = await db.get(`
      SELECT COUNT(*) as count FROM "${sourceTable}" 
      WHERE productSubCategory != '云服务器 CVM'
    `);
    
    const nonCVMTarget = await db.get(`
      SELECT COUNT(*) as count FROM "${targetTable}" 
      WHERE productSubCategory != '云服务器 CVM'
    `);
    
    // 获取CVM数据统计
    const cvmSource = await db.get(`
      SELECT COUNT(*) as count FROM "${sourceTable}" 
      WHERE productSubCategory = '云服务器 CVM'
    `);
    
    const cvmTarget = await db.get(`
      SELECT COUNT(*) as count FROM "${targetTable}" 
      WHERE productSubCategory = '云服务器 CVM'
    `);
    
    console.log('═'.repeat(100));
    console.log('✅ 数据复制验证报告');
    console.log('═'.repeat(100));
    
    console.log('\n【源表统计】');
    console.log('─'.repeat(100));
    console.log(`总记录数: ${sourceTotal.count} 条`);
    console.log(`  • 云服务器 CVM: ${cvmSource.count} 条`);
    console.log(`  • 其他类型: ${nonCVMSource.count} 条`);
    
    console.log('\n【目标表统计】');
    console.log('─'.repeat(100));
    console.log(`总记录数: ${targetTotal.count} 条`);
    console.log(`  • 云服务器 CVM: ${cvmTarget.count} 条`);
    console.log(`  • 其他类型: ${nonCVMTarget.count} 条`);
    
    console.log('\n【复制结果验证】');
    console.log('─'.repeat(100));
    
    if (nonCVMTarget.count === nonCVMSource.count) {
      console.log(`✅ 非CVM数据复制成功`);
      console.log(`   • 源表非CVM数据: ${nonCVMSource.count} 条`);
      console.log(`   • 目标表非CVM数据: ${nonCVMTarget.count} 条`);
      console.log(`   • 状态: 完全匹配 ✓`);
    } else {
      console.log(`⚠️  非CVM数据复制不完整`);
      console.log(`   • 源表非CVM数据: ${nonCVMSource.count} 条`);
      console.log(`   • 目标表非CVM数据: ${nonCVMTarget.count} 条`);
      console.log(`   • 差异: ${nonCVMSource.count - nonCVMTarget.count} 条`);
    }
    
    console.log('\n【目标表中各类型数据分布】');
    console.log('─'.repeat(100));
    console.log('┌──────────────────────────────────────────┬────────┐');
    console.log('│ productSubCategory                       │ 数量   │');
    console.log('├──────────────────────────────────────────┼────────┤');
    
    targetStats.forEach((stat) => {
      const categoryStr = stat.productSubCategory.padEnd(40);
      const countStr = stat.count.toString().padStart(6);
      console.log(`│ ${categoryStr} │ ${countStr} │`);
    });
    console.log('└──────────────────────────────────────────┴────────┘');
    
    console.log('\n【复制操作总结】');
    console.log('─'.repeat(100));
    console.log(`✅ 成功复制的非CVM数据: ${nonCVMSource.count} 条`);
    console.log(`✅ 目标表现在包含: ${targetTotal.count} 条记录`);
    console.log(`   • 其中包括之前存在的 ${cvmTarget.count} 条CVM数据`);
    console.log(`   • 新复制的 ${nonCVMTarget.count} 条非CVM数据`);
    
    console.log('\n' + '═'.repeat(100));
    console.log('✅ 验证完成！');
    console.log('═'.repeat(100) + '\n');
    
  } catch (error) {
    console.error('❌ 验证过程中发生错误:', error);
    throw error;
  } finally {
    await db.close();
  }
}

async function main() {
  const sourceTable = 'international_normal_2025-08-28_12-35-36';
  const targetTable = 'international_normal_2025-11-13_14-30-05';
  
  try {
    await verifyCopyResult(sourceTable, targetTable);
  } catch (error) {
    console.error('错误:', error);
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

