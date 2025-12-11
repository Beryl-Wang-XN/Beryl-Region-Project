import { db } from '../database/connection';

async function listTables() {
  try {
    console.log('================================================================================');
    console.log('📋 列出所有数据表');
    console.log('================================================================================\n');

    // 查询所有表
    const result = await db.query(
      `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`
    );

    if (result.length === 0) {
      console.log('❌ 没有找到任何表');
      await db.close();
      return;
    }

    console.log(`找到 ${result.length} 个表:\n`);
    result.forEach((row: any, index: number) => {
      console.log(`${index + 1}. ${row.name}`);
    });

    console.log('\n================================================================================');

    // 查询包含 "international" 的表
    const internationalTables = result.filter((row: any) => row.name.includes('international'));
    if (internationalTables.length > 0) {
      console.log(`\n🌍 国际站表 (${internationalTables.length} 个):\n`);
      internationalTables.forEach((row: any) => {
        console.log(`  - ${row.name}`);
      });
    }

  } catch (error) {
    console.error('❌ 查询失败:', error);
  } finally {
    await db.close();
  }
}

listTables();

