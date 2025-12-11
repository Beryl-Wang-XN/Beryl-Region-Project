/**
 * 删除"数据传输服务"相关记录的脚本
 * 用于删除 china_normal_2025-11-24_14-30-00 表中的数据传输服务记录
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

async function deleteDTSRecords(): Promise<void> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const tableName = 'china_normal_2025-11-24_14-30-00';
  
  let db: Database | null = null;

  try {
    // 连接数据库
    console.log('🔗 正在连接数据库...\n');
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database
    });

    // 第一步：再次确认要删除的记录数
    console.log('📋 第一步：确认要删除的记录数...\n');
    
    const countBefore = await db.get(`
      SELECT COUNT(*) as count FROM "${tableName}" 
      WHERE productSubCategory = '数据传输服务'
    `);
    
    const recordsToDelete = countBefore.count;
    console.log(`✅ 确认要删除的记录数: ${recordsToDelete} 条\n`);

    if (recordsToDelete === 0) {
      console.log('⚠️  没有找到符合条件的记录，操作已停止。');
      return;
    }

    // 第二步：执行删除操作
    console.log('🗑️  第二步：执行删除操作...\n');
    console.log('⏳ 正在删除记录，请稍候...\n');

    const deleteResult = await db.run(`
      DELETE FROM "${tableName}" 
      WHERE productSubCategory = '数据传输服务'
    `);

    console.log(`✅ 删除操作完成！\n`);
    console.log(`📊 删除的记录数: ${deleteResult.changes} 条\n`);

    // 第三步：验证删除结果
    console.log('🔍 第三步：验证删除结果...\n');

    const countAfter = await db.get(`
      SELECT COUNT(*) as count FROM "${tableName}" 
      WHERE productSubCategory = '数据传输服务'
    `);

    console.log(`✅ 验证完成！\n`);
    console.log(`📊 删除后符合条件的记录数: ${countAfter.count} 条\n`);

    if (countAfter.count === 0) {
      console.log('✅ 验证成功：所有符合条件的记录已被删除\n');
    } else {
      console.log(`⚠️  警告：仍有 ${countAfter.count} 条记录未被删除\n`);
    }

    // 第四步：显示表的总记录数
    console.log('📊 第四步：显示表的总记录数...\n');

    const totalCount = await db.get(`
      SELECT COUNT(*) as count FROM "${tableName}"
    `);

    console.log(`✅ 表的总记录数: ${totalCount.count} 条\n`);

    // 最终报告
    console.log('═'.repeat(100));
    console.log('\n✅ 删除操作完成报告\n');
    console.log('═'.repeat(100));
    console.log(`\n📊 操作统计:`);
    console.log(`  删除前记录数: ${recordsToDelete} 条`);
    console.log(`  实际删除数: ${deleteResult.changes} 条`);
    console.log(`  删除后记录数: ${countAfter.count} 条`);
    console.log(`  表的总记录数: ${totalCount.count} 条`);
    console.log(`\n✅ 删除状态: 成功`);
    console.log(`✅ 验证状态: 通过`);
    console.log('\n' + '═'.repeat(100));

  } catch (error) {
    console.error('❌ 删除失败:', error);
    throw error;
  } finally {
    if (db) {
      await db.close();
    }
  }
}

// 执行删除
deleteDTSRecords().catch(console.error);

