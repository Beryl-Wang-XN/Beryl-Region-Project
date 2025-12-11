/**
 * 导出数据库表为Excel文件
 * 使用方法: tsx src/scripts/export-table-to-excel.ts <tableName> [outputPath]
 */

import * as path from 'path';
import * as fs from 'fs';
import * as XLSX from 'xlsx';
import { DatabaseManager } from '../database/connection';
import { dbConfig } from '../database/config';

async function exportTableToExcel(tableName: string, outputPath?: string): Promise<void> {
  const db = new DatabaseManager(dbConfig);
  
  try {
    // 连接数据库
    console.log('🔗 正在连接数据库...');
    await db.connect();
    
    // 查询表中的所有数据
    console.log(`📊 正在查询表 "${tableName}" 中的数据...`);
    const sql = `SELECT * FROM "${tableName}"`;
    const data = await db.query(sql);
    
    if (!data || data.length === 0) {
      console.warn(`⚠️  表 "${tableName}" 中没有数据`);
      return;
    }
    
    console.log(`✅ 成功查询到 ${data.length} 条记录`);
    
    // 创建工作簿
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(data);
    
    // 设置列宽
    const columnWidths = Object.keys(data[0]).map(key => ({
      wch: Math.max(key.length, 15)
    }));
    worksheet['!cols'] = columnWidths;
    
    // 添加工作表到工作簿
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Data');
    
    // 确定输出路径
    let finalOutputPath: string;
    if (outputPath) {
      finalOutputPath = outputPath;
    } else {
      // 默认保存到 backend/output 目录
      const outputDir = path.join(__dirname, '../../output');
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }
      
      // 使用表名作为文件名，替换不合法的字符
      const fileName = `${tableName}.xlsx`;
      finalOutputPath = path.join(outputDir, fileName);
    }
    
    // 确保输出目录存在
    const outputDir = path.dirname(finalOutputPath);
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    
    // 写入Excel文件
    console.log(`💾 正在保存Excel文件到: ${finalOutputPath}`);
    XLSX.writeFile(workbook, finalOutputPath);
    
    console.log(`✅ 导出成功！`);
    console.log(`📁 文件路径: ${finalOutputPath}`);
    console.log(`📊 数据行数: ${data.length}`);
    console.log(`📋 列数: ${Object.keys(data[0]).length}`);
    
  } catch (error) {
    console.error('❌ 导出失败:', error);
    throw error;
  } finally {
    await db.close();
  }
}

// 获取命令行参数
const args = process.argv.slice(2);
const tableName = args[0];
const outputPath = args[1];

if (!tableName) {
  console.error('❌ 错误: 请提供表名');
  console.error('使用方法: tsx src/scripts/export-table-to-excel.ts <tableName> [outputPath]');
  console.error('示例: tsx src/scripts/export-table-to-excel.ts international_normal_2025-08-28_12-35-36');
  process.exit(1);
}

exportTableToExcel(tableName, outputPath)
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error('导出过程中发生错误:', error);
    process.exit(1);
  });

