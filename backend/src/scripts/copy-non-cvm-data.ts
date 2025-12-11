/**
 * 步骤3：复制数据
 * 将所有 productSubCategory 不等于 "云服务器 CVM" 的数据记录复制到目标表
 * 使用方法: npx tsx src/scripts/copy-non-cvm-data.ts
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

interface CopyResult {
  insertedCount: number;
  targetTableTotalCount: number;
  success: boolean;
}

async function copyNonCVMData(sourceTable: string, targetTable: string): Promise<CopyResult> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    // 开始事务
    console.log('📝 开始数据复制事务...\n');
    await db.exec('BEGIN TRANSACTION');
    
    // 查询源表中所有 productSubCategory 不等于 "云服务器 CVM" 的记录
    const sourceRecords = await db.all(`
      SELECT 
        productCategory,
        productSubCategory,
        site,
        websiteUrl,
        billingMode,
        regiongroup,
        region,
        zone,
        "product_Cat.1",
        "product_Cat.2",
        productName,
        mark,
        timestamp,
        created_at
      FROM "${sourceTable}" 
      WHERE productSubCategory != '云服务器 CVM'
      ORDER BY id
    `);
    
    console.log(`📊 从源表查询到 ${sourceRecords.length} 条记录\n`);
    
    // 准备插入语句
    const insertSQL = `
      INSERT INTO "${targetTable}" (
        productCategory,
        productSubCategory,
        site,
        websiteUrl,
        billingMode,
        regiongroup,
        region,
        zone,
        "product_Cat.1",
        "product_Cat.2",
        productName,
        mark,
        timestamp,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    // 批量插入数据
    console.log('⏳ 正在插入数据...\n');
    let insertedCount = 0;
    
    for (const record of sourceRecords) {
      try {
        await db.run(insertSQL, [
          record.productCategory,
          record.productSubCategory,
          record.site,
          record.websiteUrl,
          record.billingMode,
          record.regiongroup,
          record.region,
          record.zone,
          record['product_Cat.1'],
          record['product_Cat.2'],
          record.productName,
          record.mark,
          record.timestamp,
          record.created_at
        ]);
        insertedCount++;
        
        // 每插入100条记录显示一次进度
        if (insertedCount % 100 === 0) {
          console.log(`  ✓ 已插入 ${insertedCount} 条记录...`);
        }
      } catch (error) {
        console.error(`❌ 插入第 ${insertedCount + 1} 条记录时出错:`, error);
        await db.exec('ROLLBACK');
        throw error;
      }
    }
    
    console.log(`\n✅ 所有 ${insertedCount} 条记录插入完成\n`);
    
    // 提交事务
    console.log('💾 提交事务...\n');
    await db.exec('COMMIT');
    
    // 验证目标表的总记录数
    const countResult = await db.get(`SELECT COUNT(*) as count FROM "${targetTable}"`);
    const targetTableTotalCount = countResult?.count || 0;
    
    return {
      insertedCount,
      targetTableTotalCount,
      success: true
    };
  } catch (error) {
    console.error('❌ 复制过程中发生错误:', error);
    try {
      await db.exec('ROLLBACK');
    } catch (rollbackError) {
      console.error('❌ 回滚事务失败:', rollbackError);
    }
    throw error;
  } finally {
    await db.close();
  }
}

async function main() {
  const sourceTable = 'international_normal_2025-08-28_12-35-36';
  const targetTable = 'international_normal_2025-11-13_14-30-05';
  
  try {
    console.log('═'.repeat(100));
    console.log('【步骤3】复制数据 - 将所有 productSubCategory 不等于 "云服务器 CVM" 的记录复制到目标表');
    console.log('═'.repeat(100));
    console.log(`\n源表: ${sourceTable}`);
    console.log(`目标表: ${targetTable}\n`);
    
    const result = await copyNonCVMData(sourceTable, targetTable);
    
    // 显示复制结果
    console.log('═'.repeat(100));
    console.log('✅ 数据复制完成！');
    console.log('═'.repeat(100));
    console.log('\n📊 复制结果:');
    console.log('─'.repeat(100));
    console.log(`\n✅ 成功插入的记录数: ${result.insertedCount} 条`);
    console.log(`✅ 目标表的总记录数: ${result.targetTableTotalCount} 条\n`);
    
    // 验证数据
    console.log('🔍 验证数据完整性...\n');
    
    if (result.insertedCount === result.targetTableTotalCount) {
      console.log('✅ 验证成功！');
      console.log(`   • 插入的记录数与目标表总记录数一致`);
      console.log(`   • 目标表现在包含 ${result.targetTableTotalCount} 条记录`);
    } else {
      console.warn('⚠️  验证警告！');
      console.warn(`   • 插入的记录数: ${result.insertedCount}`);
      console.warn(`   • 目标表总记录数: ${result.targetTableTotalCount}`);
      console.warn(`   • 差异: ${result.targetTableTotalCount - result.insertedCount} 条`);
    }
    
    console.log('\n' + '═'.repeat(100));
    console.log('✅ 所有操作完成！');
    console.log('═'.repeat(100) + '\n');
    
  } catch (error) {
    console.error('❌ 复制过程中发生错误:', error);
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

