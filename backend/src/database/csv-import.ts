/**
 * CSV数据导入脚本
 * 将CSV文件数据导入到数据库表中，支持字段映射和数据过滤
 */

import * as fs from 'fs';
import { parse } from 'csv-parse/sync';
import { db } from './connection';
import { TencentCloudCVMData, insertBatchData, createTable } from './schema';

interface ImportOptions {
  csvFilePath: string;
  tableName: string;
  skipTestData?: boolean;
  batchSize?: number;
}

interface ImportResult {
  success: boolean;
  totalRows: number;
  skippedRows: number;
  importedRows: number;
  errors: string[];
}

/**
 * 导入CSV数据到指定表
 */
export async function importCSVToTable(options: ImportOptions): Promise<ImportResult> {
  const { csvFilePath, tableName, skipTestData = true, batchSize = 100 } = options;
  
  console.log(`📥 开始导入CSV数据: ${csvFilePath} -> ${tableName}`);
  
  const result: ImportResult = {
    success: false,
    totalRows: 0,
    skippedRows: 0,
    importedRows: 0,
    errors: []
  };

  try {
    // 检查CSV文件是否存在
    if (!fs.existsSync(csvFilePath)) {
      throw new Error(`CSV文件不存在: ${csvFilePath}`);
    }

    // 确保目标表存在
    await createTable(tableName);

    // 读取CSV文件
    console.log('📖 读取CSV文件...');
    const csvContent = fs.readFileSync(csvFilePath, 'utf-8');
    const records = parse(csvContent, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });

    result.totalRows = records.length;
    console.log(`📊 CSV文件包含 ${result.totalRows} 条记录（包含标题行）`);

    // 过滤和转换数据
    console.log('🔄 开始数据过滤和转换...');
    const validData: TencentCloudCVMData[] = [];
    let rowIndex = 0;

    for (const record of records) {
      rowIndex++;
      
      try {
        // 跳过测试数据
        if (skipTestData && isTestData(record)) {
          result.skippedRows++;
          console.log(`⏭️ 跳过测试数据行 ${rowIndex}: ${record.billingMode || 'N/A'}`);
          continue;
        }

        // 验证必要字段
        if (!isValidRecord(record)) {
          result.skippedRows++;
          result.errors.push(`行 ${rowIndex}: 缺少必要字段`);
          console.log(`⚠️ 跳过无效数据行 ${rowIndex}: 缺少必要字段`);
          continue;
        }

        // 转换为数据库格式（只保留8个核心字段）
        const dbRecord: TencentCloudCVMData = {
          productCategory: record.productCategory || '',
          productSubCategory: record.productSubCategory || '',
          site: record.site || '',
          websiteUrl: record.websiteUrl || '',
          billingMode: record.billingMode || '',
          region: record.region || '',
          productName: record.productName || '',
          timestamp: record.timestamp || new Date().toISOString()
        };

        validData.push(dbRecord);

      } catch (error) {
        result.skippedRows++;
        const errorMsg = `行 ${rowIndex}: ${error instanceof Error ? error.message : String(error)}`;
        result.errors.push(errorMsg);
        console.log(`❌ 处理数据行失败 ${rowIndex}: ${errorMsg}`);
      }
    }

    console.log(`✅ 数据过滤完成: 有效数据 ${validData.length} 条，跳过 ${result.skippedRows} 条`);

    // 批量插入数据
    if (validData.length > 0) {
      console.log('💾 开始批量插入数据...');
      
      // 分批插入以提高性能和稳定性
      for (let i = 0; i < validData.length; i += batchSize) {
        const batch = validData.slice(i, i + batchSize);
        
        try {
          await insertBatchData(tableName, batch);
          result.importedRows += batch.length;
          console.log(`✅ 批次 ${Math.floor(i / batchSize) + 1}: 成功插入 ${batch.length} 条记录`);
        } catch (error) {
          const errorMsg = `批次 ${Math.floor(i / batchSize) + 1} 插入失败: ${error instanceof Error ? error.message : String(error)}`;
          result.errors.push(errorMsg);
          console.log(`❌ ${errorMsg}`);
        }
      }
    }

    result.success = result.importedRows > 0;
    
    console.log(`🎉 导入完成: ${result.importedRows}/${validData.length} 条记录成功导入`);
    
    return result;

  } catch (error) {
    const errorMsg = `导入过程失败: ${error instanceof Error ? error.message : String(error)}`;
    result.errors.push(errorMsg);
    console.error(`❌ ${errorMsg}`);
    return result;
  }
}

/**
 * 判断是否为测试数据
 */
function isTestData(record: any): boolean {
  const testKeywords = ['测试', 'test', 'Test', 'TEST'];
  
  // 检查关键字段是否包含测试关键词
  const fieldsToCheck = [
    record.billingMode,
    record.region,
    record.productName,
    record.architecture,
    record.instanceFamily,
    record.instanceType
  ];

  return fieldsToCheck.some(field => 
    field && testKeywords.some(keyword => String(field).includes(keyword))
  );
}

/**
 * 验证记录是否包含必要字段
 */
function isValidRecord(record: any): boolean {
  const requiredFields = [
    'productCategory',
    'productSubCategory', 
    'site',
    'websiteUrl',
    'billingMode',
    'region',
    'productName'
  ];

  return requiredFields.every(field => 
    record[field] && String(record[field]).trim() !== ''
  );
}

/**
 * 主导入函数 - 导入中国站和国际站数据
 */
export async function importAllCSVData(): Promise<void> {
  console.log('🚀 开始导入所有CSV数据到数据库...');

  try {
    // 导入中国站数据
    console.log('\n📍 第一步：导入中国站数据');
    const chinaResult = await importCSVToTable({
      csvFilePath: './output/CVM-scrape-2025-08-28T04-11-58-609Z.csv',
      tableName: 'china_normal_2025-08-28_12-35-36',
      skipTestData: true,
      batchSize: 100
    });

    console.log('\n📊 中国站导入结果:');
    console.log(`- 总行数: ${chinaResult.totalRows}`);
    console.log(`- 跳过行数: ${chinaResult.skippedRows}`);
    console.log(`- 成功导入: ${chinaResult.importedRows}`);
    console.log(`- 错误数量: ${chinaResult.errors.length}`);

    // 导入国际站数据
    console.log('\n🌍 第二步：导入国际站数据');
    const intlResult = await importCSVToTable({
      csvFilePath: './output/CVM-international-scrape-2025-08-28T07-49-28-470Z.csv',
      tableName: 'international_normal_2025-08-28_12-35-36',
      skipTestData: true,
      batchSize: 100
    });

    console.log('\n📊 国际站导入结果:');
    console.log(`- 总行数: ${intlResult.totalRows}`);
    console.log(`- 跳过行数: ${intlResult.skippedRows}`);
    console.log(`- 成功导入: ${intlResult.importedRows}`);
    console.log(`- 错误数量: ${intlResult.errors.length}`);

    // 总结
    console.log('\n🎯 导入总结:');
    console.log(`✅ 中国站: ${chinaResult.importedRows} 条记录`);
    console.log(`✅ 国际站: ${intlResult.importedRows} 条记录`);
    console.log(`📈 总计: ${chinaResult.importedRows + intlResult.importedRows} 条记录`);

    if (chinaResult.errors.length > 0 || intlResult.errors.length > 0) {
      console.log('\n⚠️ 导入过程中的错误:');
      [...chinaResult.errors, ...intlResult.errors].forEach((error, index) => {
        console.log(`${index + 1}. ${error}`);
      });
    }

  } catch (error) {
    console.error('❌ 导入过程失败:', error);
    throw error;
  }
}

// 如果直接运行此文件，则执行导入
if (require.main === module) {
  importAllCSVData()
    .then(() => {
      console.log('\n🎉 所有CSV数据导入完成');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\n💥 CSV数据导入失败:', error);
      process.exit(1);
    });
}
