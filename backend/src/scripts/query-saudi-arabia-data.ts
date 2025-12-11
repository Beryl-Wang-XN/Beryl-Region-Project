/**
 * 查询沙特阿拉伯/利雅得相关数据
 * 使用方法: npx tsx src/scripts/query-saudi-arabia-data.ts
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';

interface RegionInfo {
  regiongroup: string;
  region: string;
  count: number;
}

async function checkRegionData(tableName: string): Promise<void> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    console.log('═'.repeat(100));
    console.log('【步骤1】检查表中的地域数据');
    console.log('═'.repeat(100));
    
    // 获取所有不同的 regiongroup 值
    console.log('\n📍 表中所有不同的 regiongroup 值（前30个）:');
    console.log('─'.repeat(100));
    
    const regiongroups = await db.all(`
      SELECT DISTINCT regiongroup, COUNT(*) as count 
      FROM "${tableName}" 
      WHERE regiongroup IS NOT NULL AND regiongroup != ''
      GROUP BY regiongroup 
      ORDER BY count DESC 
      LIMIT 30
    `);
    
    console.log('┌──────────────────────────────────────────┬────────┐');
    console.log('│ regiongroup                              │ 数量   │');
    console.log('├──────────────────────────────────────────┼────────┤');
    
    regiongroups.forEach((rg) => {
      const rgStr = (rg.regiongroup || '').substring(0, 40).padEnd(40);
      const countStr = rg.count.toString().padStart(6);
      console.log(`│ ${rgStr} │ ${countStr} │`);
    });
    console.log('└──────────────────────────────────────────┴────────┘');
    
    // 获取所有不同的 region 值
    console.log('\n📍 表中所有不同的 region 值（前30个）:');
    console.log('─'.repeat(100));
    
    const regions = await db.all(`
      SELECT DISTINCT region, COUNT(*) as count 
      FROM "${tableName}" 
      WHERE region IS NOT NULL AND region != ''
      GROUP BY region 
      ORDER BY count DESC 
      LIMIT 30
    `);
    
    console.log('┌──────────────────────────────────────────┬────────┐');
    console.log('│ region                                   │ 数量   │');
    console.log('├──────────────────────────────────────────┼────────┤');
    
    regions.forEach((r) => {
      const rStr = (r.region || '').substring(0, 40).padEnd(40);
      const countStr = r.count.toString().padStart(6);
      console.log(`│ ${rStr} │ ${countStr} │`);
    });
    console.log('└──────────────────────────────────────────┴────────┘');
    
    // 搜索包含"沙特"、"利雅得"、"Saudi"、"Riyadh"的记录
    console.log('\n🔍 搜索包含相关关键词的记录...\n');
    
    const keywords = ['沙特', '利雅得', 'Saudi', 'Riyadh', 'saudi', 'riyadh'];
    const matchedRecords = await db.all(`
      SELECT * FROM "${tableName}" 
      WHERE 
        regiongroup LIKE '%沙特%' OR regiongroup LIKE '%Saudi%' OR regiongroup LIKE '%saudi%' OR
        region LIKE '%沙特%' OR region LIKE '%Saudi%' OR region LIKE '%saudi%' OR
        regiongroup LIKE '%利雅得%' OR regiongroup LIKE '%Riyadh%' OR regiongroup LIKE '%riyadh%' OR
        region LIKE '%利雅得%' OR region LIKE '%Riyadh%' OR region LIKE '%riyadh%'
      ORDER BY regiongroup, region, id
    `);
    
    console.log('═'.repeat(100));
    console.log('【步骤2】查询结果');
    console.log('═'.repeat(100));
    
    if (matchedRecords.length === 0) {
      console.log('\n⚠️  未找到匹配的记录\n');
      console.log('可能的原因：');
      console.log('  • 表中没有沙特阿拉伯或利雅得的数据');
      console.log('  • 地域名称的拼写或格式不同');
      console.log('\n请检查上面列出的 regiongroup 和 region 值，确认正确的地域名称。\n');
    } else {
      console.log(`\n✅ 符合条件的记录总数: ${matchedRecords.length} 条\n`);
      
      // 统计不同的 regiongroup 和 region 组合
      const regionCombinations = new Map<string, number>();
      matchedRecords.forEach((record) => {
        const key = `${record.regiongroup} | ${record.region}`;
        regionCombinations.set(key, (regionCombinations.get(key) || 0) + 1);
      });
      
      console.log('📊 地域组合统计:');
      console.log('┌──────────────────────────────────┬──────────────────────────────────┬────────┐');
      console.log('│ regiongroup                      │ region                           │ 数量   │');
      console.log('├──────────────────────────────────┼──────────────────────────────────┼────────┤');
      
      regionCombinations.forEach((count, key) => {
        const [rg, r] = key.split(' | ');
        const rgStr = (rg || '').substring(0, 32).padEnd(32);
        const rStr = (r || '').substring(0, 32).padEnd(32);
        const countStr = count.toString().padStart(6);
        console.log(`│ ${rgStr} │ ${rStr} │ ${countStr} │`);
      });
      console.log('└──────────────────────────────────┴──────────────────────────────────┴────────┘');
      
      // 显示前10条记录的示例数据
      console.log('\n📋 前10条记录的示例数据:');
      console.log('┌────┬──────────────────────┬──────────────────────┬──────────────────────┬──────────────────────────────────┐');
      console.log('│ ID │ regiongroup          │ region               │ billingMode          │ productName                      │');
      console.log('├────┼──────────────────────┼──────────────────────┼──────────────────────┼──────────────────────────────────┤');
      
      matchedRecords.slice(0, 10).forEach((record) => {
        const id = record.id.toString().padStart(2);
        const rg = (record.regiongroup || '').substring(0, 20).padEnd(20);
        const r = (record.region || '').substring(0, 20).padEnd(20);
        const bm = (record.billingMode || '').substring(0, 20).padEnd(20);
        const pn = (record.productName || '').substring(0, 32).padEnd(32);
        console.log(`│ ${id} │ ${rg} │ ${r} │ ${bm} │ ${pn} │`);
      });
      console.log('└────┴──────────────────────┴──────────────────────┴──────────────────────┴──────────────────────────────────┘');
      
      console.log('\n' + '═'.repeat(100));
      console.log('✅ 查询完成！');
      console.log('═'.repeat(100) + '\n');
    }
    
  } catch (error) {
    console.error('❌ 查询过程中发生错误:', error);
    throw error;
  } finally {
    await db.close();
  }
}

async function main() {
  const tableName = 'international_normal_2025-11-13_14-30-05';
  
  try {
    await checkRegionData(tableName);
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

