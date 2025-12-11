/**
 * 导出沙特阿拉伯/利雅得相关数据为Excel文件
 * 使用方法: npx tsx src/scripts/export-saudi-arabia-data.ts
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';
import * as XLSX from 'xlsx';
import * as fs from 'fs';

async function exportSaudiArabiaData(tableName: string, outputPath: string): Promise<{
  filePath: string;
  fileSize: string;
  recordCount: number;
}> {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    console.log('🔗 已连接到数据库\n');
    
    // 查询所有符合条件的记录
    console.log('📋 查询符合条件的数据...\n');
    
    const records = await db.all(`
      SELECT * FROM "${tableName}" 
      WHERE 
        regiongroup LIKE '%沙特%' OR regiongroup LIKE '%Saudi%' OR regiongroup LIKE '%saudi%' OR
        region LIKE '%沙特%' OR region LIKE '%Saudi%' OR region LIKE '%saudi%' OR
        regiongroup LIKE '%利雅得%' OR regiongroup LIKE '%Riyadh%' OR regiongroup LIKE '%riyadh%' OR
        region LIKE '%利雅得%' OR region LIKE '%Riyadh%' OR region LIKE '%riyadh%'
      ORDER BY regiongroup, region, id
    `);
    
    console.log(`✅ 查询到 ${records.length} 条记录\n`);
    
    if (records.length === 0) {
      throw new Error('没有找到符合条件的记录');
    }
    
    // 创建输出目录（如果不存在）
    if (!fs.existsSync(outputPath)) {
      fs.mkdirSync(outputPath, { recursive: true });
      console.log(`📁 创建输出目录: ${outputPath}\n`);
    }
    
    // 创建Excel工作簿
    console.log('📝 创建Excel文件...\n');
    
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(records);
    
    // 调整列宽
    const columnWidths = [
      { wch: 8 },   // id
      { wch: 15 },  // productCategory
      { wch: 20 },  // productSubCategory
      { wch: 12 },  // site
      { wch: 20 },  // websiteUrl
      { wch: 12 },  // billingMode
      { wch: 15 },  // regiongroup
      { wch: 15 },  // region
      { wch: 15 },  // zone
      { wch: 15 },  // product_Cat.1
      { wch: 15 },  // product_Cat.2
      { wch: 25 },  // productName
      { wch: 10 },  // mark
      { wch: 20 },  // timestamp
      { wch: 20 }   // created_at
    ];
    worksheet['!cols'] = columnWidths;
    
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Saudi Arabia Data');
    
    // 生成文件名
    const fileName = 'saudi_arabia_riyadh_data_2025-11-13.xlsx';
    const filePath = path.join(outputPath, fileName);
    
    // 写入文件
    console.log(`💾 写入文件: ${filePath}\n`);
    XLSX.writeFile(workbook, filePath);
    
    // 获取文件大小
    const stats = fs.statSync(filePath);
    const fileSizeInBytes = stats.size;
    const fileSizeInMB = (fileSizeInBytes / (1024 * 1024)).toFixed(2);
    
    return {
      filePath,
      fileSize: `${fileSizeInMB} MB (${fileSizeInBytes} bytes)`,
      recordCount: records.length
    };
  } catch (error) {
    console.error('❌ 导出过程中发生错误:', error);
    throw error;
  } finally {
    await db.close();
  }
}

async function main() {
  const tableName = 'international_normal_2025-11-13_14-30-05';
  const outputPath = path.join(__dirname, '../../output');
  
  try {
    console.log('═'.repeat(100));
    console.log('【导出数据】沙特阿拉伯/利雅得相关数据导出为Excel');
    console.log('═'.repeat(100));
    console.log(`\n表名: ${tableName}`);
    console.log(`输出目录: ${outputPath}\n`);
    
    const result = await exportSaudiArabiaData(tableName, outputPath);
    
    console.log('═'.repeat(100));
    console.log('✅ 导出完成！');
    console.log('═'.repeat(100));
    console.log('\n📊 导出结果:');
    console.log('─'.repeat(100));
    console.log(`\n✅ 导出的记录数: ${result.recordCount} 条`);
    console.log(`✅ 文件大小: ${result.fileSize}`);
    console.log(`✅ 文件路径: ${result.filePath}\n`);
    
    console.log('═'.repeat(100));
    console.log('✅ 所有操作完成！');
    console.log('═'.repeat(100) + '\n');
    
  } catch (error) {
    console.error('❌ 导出过程中发生错误:', error);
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

