/**
 * 数据处理与导出脚本
 * 从SQLite数据库读取数据、在内存中进行数据清洗和转换、然后导出为Excel文件
 * 支持中国站和国际站数据处理
 *
 * 使用方法:
 *   npx tsx src/scripts/process-and-export-international-data.ts                    # 默认处理国际站
 *   npx tsx src/scripts/process-and-export-international-data.ts --site=international
 *   npx tsx src/scripts/process-and-export-international-data.ts --site=china
 *   npx tsx src/scripts/process-and-export-international-data.ts --site=both
 */

import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';
import * as XLSX from 'xlsx';
import * as fs from 'fs';

interface InternationalData {
  id: number;
  productCategory: string;
  productSubCategory: string;
  site: string;
  websiteUrl: string;
  billingMode: string;
  regiongroup: string;
  region: string;
  zone?: string;
  'product_Cat.1': string;
  'product_Cat.2': string;
  productName: string;
  mark: string;
  timestamp: string;
  created_at: string;
}

interface SiteConfig {
  name: 'international' | 'china';
  tablePrefix: string;
  excelFileName: string;
  outputFilePrefix: string;
}

// 站点配置
const siteConfigs: Record<string, SiteConfig> = {
  international: {
    name: 'international',
    tablePrefix: 'international_normal',
    excelFileName: 'international-manual-data.xlsx',
    outputFilePrefix: 'international_normal_processed'
  },
  china: {
    name: 'china',
    tablePrefix: 'china_normal',
    excelFileName: 'china-manual-data.xlsx',
    outputFilePrefix: 'china_normal_processed'
  }
};

// 地域到地域组的映射表
const regionToRegionGroupMap: Record<string, string> = {
  // 中国
  '上海': '中国',
  '上海金融': '中国',
  '上海自动驾驶云': '中国',
  '南京': '中国',
  '广州': '中国',
  '深圳': '中国',
  '深圳金融': '中国',
  '清远': '中国',
  '杭州': '中国',
  '北京': '中国',
  '北京金融': '中国',
  '成都': '中国',
  '重庆': '中国',
  '中国香港': '中国',
  '中国台湾': '中国',

  // 亚太和中东
  '首尔': '亚太和中东',
  '东京': '亚太和中东',
  '新加坡': '亚太和中东',
  '曼谷': '亚太和中东',
  '孟买': '亚太和中东',
  '雅加达': '亚太和中东',
  '利雅得': '亚太和中东',

  // 欧洲与美洲
  '硅谷': '欧洲与美洲',
  '法兰克福': '欧洲与美洲',
  '弗吉尼亚': '欧洲与美洲',
  '圣保罗': '欧洲与美洲'
};

/**
 * 解析命令行参数
 */
function parseCommandLineArgs(): 'international' | 'china' | 'both' {
  const args = process.argv.slice(2);
  const siteArg = args.find(arg => arg.startsWith('--site='));

  if (siteArg) {
    const site = siteArg.replace('--site=', '').toLowerCase();
    if (site === 'international' || site === 'china' || site === 'both') {
      return site;
    }
  }

  // 默认返回 international
  return 'international';
}

/**
 * 查找最新的表（支持多个站点）
 * 查找格式为 {tablePrefix}_YYYY-MM-DD_HH-mm-ss 的表（不包含其他前缀如 final）
 */
async function findLatestTimestampTable(db: Database, tablePrefix: string): Promise<string | null> {
  try {
    // 查询所有指定前缀的表
    const allTables = await db.all(`
      SELECT name FROM sqlite_master
      WHERE type='table' AND name LIKE '${tablePrefix}_%'
      ORDER BY name DESC
    `);

    if (allTables.length === 0) {
      return null;
    }

    // 筛选出符合标准格式的表：{tablePrefix}_YYYY-MM-DD_HH-mm-ss
    // 使用正则表达式匹配
    const escapedPrefix = tablePrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escapedPrefix}_\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}$`);
    const standardFormatTables = allTables.filter(table =>
      regex.test(table.name)
    );

    if (standardFormatTables.length > 0) {
      // 返回最新的表（按名称排序，最后一个是最新的）
      return standardFormatTables[0].name;
    }

    // 如果没有找到标准格式的表，返回第一个表
    return allTables[0].name;
  } catch (error) {
    console.error('❌ 查找表时出错:', error);
    return null;
  }
}

/**
 * 步骤1: 从数据库读取数据到内存
 */
async function step1ReadData(db: Database, siteConfig: SiteConfig): Promise<InternationalData[]> {
  console.log('\n【步骤1】从数据库读取数据');
  console.log('─'.repeat(100));

  try {
    console.log('🔗 已连接到数据库');

    const tableName = await findLatestTimestampTable(db, siteConfig.tablePrefix);
    if (!tableName) {
      throw new Error(`未找到 ${siteConfig.tablePrefix}_* 表`);
    }

    console.log(`📋 找到最新表: ${tableName}`);

    const records = await db.all(`SELECT * FROM "${tableName}" ORDER BY id`);

    console.log(`✅ 读取记录数: ${records.length} 条`);
    console.log(`✅ 数据列数: ${records.length > 0 ? Object.keys(records[0]).length : 0} 列`);

    return records as InternationalData[];
  } catch (error) {
    console.error('❌ 读取数据失败:', error);
    throw error;
  }
}

/**
 * 步骤1.5: 数据源整合 - 读取Excel文件并与数据库数据合并
 */
async function step1_5IntegrateDataSources(databaseRecords: InternationalData[], siteConfig: SiteConfig): Promise<InternationalData[]> {
  console.log('\n【步骤1.5】数据源整合');
  console.log('─'.repeat(100));

  const inputPath = path.join(__dirname, '../../input');
  const excelFilePath = path.join(inputPath, siteConfig.excelFileName);

  // 确保 input 目录存在
  if (!fs.existsSync(inputPath)) {
    fs.mkdirSync(inputPath, { recursive: true });
    console.log(`📂 创建输入目录: ${inputPath}`);
  }

  console.log(`📂 读取Excel文件: ${excelFilePath}`);

  let excelRecords: InternationalData[] = [];

  try {
    // 检查文件是否存在
    if (!fs.existsSync(excelFilePath)) {
      console.log(`⚠️  Excel文件不存在，跳过Excel数据读取`);
      console.log(`✅ 数据库记录: ${databaseRecords.length} 条`);
      console.log(`✅ Excel记录: 0 条`);
      console.log(`✅ 合并后总记录数: ${databaseRecords.length} 条`);
      return databaseRecords;
    }

    // 读取Excel文件
    const workbook = XLSX.readFile(excelFilePath);
    const firstSheetName = workbook.SheetNames[0];

    if (!firstSheetName) {
      console.log(`⚠️  Excel文件为空，跳过Excel数据读取`);
      console.log(`✅ 数据库记录: ${databaseRecords.length} 条`);
      console.log(`✅ Excel记录: 0 条`);
      console.log(`✅ 合并后总记录数: ${databaseRecords.length} 条`);
      return databaseRecords;
    }

    const worksheet = workbook.Sheets[firstSheetName];
    if (!worksheet) {
      console.log(`⚠️  Excel工作表为空，跳过Excel数据读取`);
      console.log(`✅ 数据库记录: ${databaseRecords.length} 条`);
      console.log(`✅ Excel记录: 0 条`);
      console.log(`✅ 合并后总记录数: ${databaseRecords.length} 条`);
      return databaseRecords;
    }

    const rawData = XLSX.utils.sheet_to_json(worksheet);

    // 转换Excel数据为 InternationalData 格式
    const now = new Date().toISOString();
    excelRecords = rawData.map((row: any, index: number) => {
      // 字段映射：处理可能的列名差异
      const record: InternationalData = {
        id: row.id || (databaseRecords.length + index + 1),
        productCategory: row.productCategory || row['产品类别'] || '',
        productSubCategory: row.productSubCategory || row['产品子类'] || '',
        site: row.site || row['站点'] || siteConfig.name,
        websiteUrl: row.websiteUrl || row['网站URL'] || '',
        billingMode: row.billingMode || row['计费模式'] || '',
        regiongroup: row.regiongroup || row['地域组'] || '',
        region: row.region || row['地域'] || '',
        zone: row.zone || row['可用区'] || undefined,
        'product_Cat.1': row['product_Cat.1'] || row['产品分类1'] || '',
        'product_Cat.2': row['product_Cat.2'] || row['产品分类2'] || '',
        productName: row.productName || row['产品名称'] || '',
        mark: row.mark || row['标记'] || '✅',
        timestamp: row.timestamp || row['时间戳'] || now,
        created_at: row.created_at || row['创建时间'] || now
      };
      return record;
    });

    console.log(`✅ Excel文件读取成功: ${excelRecords.length} 条记录`);

  } catch (error) {
    console.error(`❌ 读取Excel文件失败: ${error}`);
    console.log(`⚠️  继续使用数据库数据`);
  }

  // 合并数据
  const mergedRecords = [...databaseRecords, ...excelRecords];

  console.log(`✅ 数据库记录: ${databaseRecords.length} 条`);
  console.log(`✅ Excel记录: ${excelRecords.length} 条`);
  console.log(`✅ 合并后总记录数: ${mergedRecords.length} 条`);

  return mergedRecords;
}

/**
 * 步骤2.1: 替换 region 字段的特定值
 */
function step2_1ReplaceRegionValues(records: InternationalData[]): void {
  console.log('\n【步骤2.1】替换 region 字段的特定值');
  console.log('─'.repeat(100));

  const replacements: Record<string, string> = {
    '沙特阿拉伯': '利雅得',
    '中国台北': '中国台湾',
    '泰国': '曼谷'
  };

  const stats: Record<string, number> = {};

  for (const [oldValue, newValue] of Object.entries(replacements)) {
    let count = 0;
    for (const record of records) {
      if (record.region && record.region === oldValue) {
        record.region = newValue;
        count++;
      }
    }
    stats[oldValue] = count;
    console.log(`  ✅ "${oldValue}" → "${newValue}": ${count} 条记录`);
  }

  const totalModified = Object.values(stats).reduce((a, b) => a + b, 0);
  console.log(`  📊 总计: ${totalModified} 条记录被修改`);
}

/**
 * 步骤2.2: 清理 region 字段的营销后缀
 */
function step2_2CleanRegionSuffix(records: InternationalData[]): void {
  console.log('\n【步骤2.2】清理 region 字段的营销后缀');
  console.log('─'.repeat(100));

  const examples: Array<{ before: string; after: string }> = [];
  let count = 0;

  for (const record of records) {
    if (!record.region) continue;

    const before = record.region;
    record.region = record.region.replace(/\(.*?\)$/, '').trim();

    if (before !== record.region) {
      count++;
      if (examples.length < 5) {
        examples.push({ before, after: record.region });
      }
    }
  }

  console.log(`  ✅ 清理了括号后缀的记录数: ${count} 条`);

  if (examples.length > 0) {
    console.log(`  📋 清理示例:`);
    examples.forEach(ex => {
      console.log(`    • "${ex.before}" → "${ex.after}"`);
    });
  }
}

/**
 * 步骤2.3: 根据 region 值重置 regiongroup 字段
 */
function step2_3ResetRegionGroup(records: InternationalData[]): void {
  console.log('\n【步骤2.3】根据 region 值重置 regiongroup 字段');
  console.log('─'.repeat(100));
  
  const unmappedRegions = new Map<string, { count: number; regiongroup: string }>();
  const examples: Array<{ region: string; oldGroup: string; newGroup: string }> = [];
  let successCount = 0;
  
  for (const record of records) {
    const newRegionGroup = regionToRegionGroupMap[record.region];
    
    if (newRegionGroup) {
      if (record.regiongroup !== newRegionGroup) {
        if (examples.length < 5) {
          examples.push({
            region: record.region,
            oldGroup: record.regiongroup,
            newGroup: newRegionGroup
          });
        }
      }
      record.regiongroup = newRegionGroup;
      successCount++;
    } else {
      // 记录未映射的地域
      if (!unmappedRegions.has(record.region)) {
        unmappedRegions.set(record.region, { count: 0, regiongroup: record.regiongroup });
      }
      const info = unmappedRegions.get(record.region)!;
      info.count++;
    }
  }
  
  console.log(`  ✅ 成功重置 regiongroup 的记录数: ${successCount} 条`);
  
  if (unmappedRegions.size > 0) {
    console.log(`\n  ⚠️  以下 region 值未在映射表中找到，保持原有 regiongroup 不变:`);
    unmappedRegions.forEach((info, region) => {
      console.log(`    • "${region}": 出现 ${info.count} 次，当前 regiongroup 为 "${info.regiongroup}"`);
    });
  }
  
  if (examples.length > 0) {
    console.log(`\n  📋 重置示例（前${examples.length}条）:`);
    examples.forEach(ex => {
      console.log(`    • region="${ex.region}", regiongroup: "${ex.oldGroup}" → "${ex.newGroup}"`);
    });
  }
}

/**
 * 步骤2.4: 标准化 site 字段值
 */
function step2_4StandardizeSiteField(records: InternationalData[]): void {
  console.log('\n【步骤2.4】标准化 site 字段值');
  console.log('─'.repeat(100));

  const replacements: Record<string, string> = {
    'china': '中国站',
    'international': '国际站'
  };

  const stats: Record<string, number> = {};

  for (const [oldValue, newValue] of Object.entries(replacements)) {
    let count = 0;
    for (const record of records) {
      if (record.site && record.site === oldValue) {
        record.site = newValue;
        count++;
      }
    }
    stats[oldValue] = count;
    if (count > 0) {
      console.log(`  ✅ "${oldValue}" → "${newValue}": ${count} 条记录`);
    }
  }

  const totalModified = Object.values(stats).reduce((a, b) => a + b, 0);
  console.log(`  📊 总计: ${totalModified} 条记录被修改`);
}

/**
 * 生成时间戳字符串 (YYYY-MM-DD_HH-mm-ss)
 */
function generateTimestamp(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
}

/**
 * 步骤3: 导出修改后的数据为Excel文件
 */
async function step3ExportToExcel(records: InternationalData[], siteConfig: SiteConfig): Promise<{
  filePath: string;
  fileSize: string;
  recordCount: number;
  columnCount: number;
}> {
  console.log('\n【步骤3】导出修改后的Excel文件');
  console.log('─'.repeat(100));

  const outputPath = path.join(__dirname, '../../output');

  // 创建输出目录
  if (!fs.existsSync(outputPath)) {
    fs.mkdirSync(outputPath, { recursive: true });
    console.log(`📁 创建输出目录: ${outputPath}`);
  }

  // 创建Excel工作簿
  console.log(`📝 创建Excel文件...`);

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.json_to_sheet(records);

  // 设置列宽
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

  XLSX.utils.book_append_sheet(workbook, worksheet, 'Processed Data');

  // 生成文件名（使用当前时间戳）
  const timestamp = generateTimestamp();
  const fileName = `${siteConfig.outputFilePrefix}_${timestamp}.xlsx`;
  const filePath = path.join(outputPath, fileName);

  // 写入文件
  console.log(`💾 写入文件: ${filePath}`);
  XLSX.writeFile(workbook, filePath);

  // 获取文件大小
  const stats = fs.statSync(filePath);
  const fileSizeInBytes = stats.size;
  const fileSizeInMB = (fileSizeInBytes / (1024 * 1024)).toFixed(2);

  const columnCount = records.length > 0 && records[0] ? Object.keys(records[0]).length : 0;

  return {
    filePath,
    fileSize: `${fileSizeInMB} MB (${fileSizeInBytes} bytes)`,
    recordCount: records.length,
    columnCount
  };
}

/**
 * 处理单个站点的完整流程
 */
async function processSite(db: Database, siteConfig: SiteConfig): Promise<void> {
  try {
    console.log('═'.repeat(100));
    console.log(`【数据处理与导出】${siteConfig.name === 'international' ? '国际站' : '中国站'} Normal 数据清洗和导出`);
    console.log('═'.repeat(100));

    // 步骤1: 读取数据
    let records = await step1ReadData(db, siteConfig);

    // 步骤1.5: 数据源整合
    records = await step1_5IntegrateDataSources(records, siteConfig);

    // 步骤2: 修改数据
    console.log('\n【步骤2】在内存中修改数据');
    console.log('─'.repeat(100));

    step2_1ReplaceRegionValues(records);
    step2_2CleanRegionSuffix(records);
    step2_3ResetRegionGroup(records);
    step2_4StandardizeSiteField(records);

    // 步骤3: 导出数据
    const result = await step3ExportToExcel(records, siteConfig);

    // 输出最终结果
    console.log('\n✅ 导出的记录数: ' + result.recordCount + ' 条');
    console.log('✅ 导出的列数: ' + result.columnCount + ' 列');
    console.log('✅ 文件大小: ' + result.fileSize);
    console.log('✅ 文件路径: ' + result.filePath);

    console.log('\n' + '═'.repeat(100));
    console.log('✅ 所有操作完成！');
    console.log('═'.repeat(100) + '\n');

  } catch (error) {
    console.error('❌ 处理过程中发生错误:', error);
    throw error;
  }
}

/**
 * 主函数
 */
async function main() {
  const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
  const db = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  try {
    // 解析命令行参数
    const siteArg = parseCommandLineArgs();

    // 确定要处理的站点
    const sitesToProcess: Array<'international' | 'china'> =
      siteArg === 'both'
        ? ['international', 'china']
        : [siteArg];

    // 处理每个站点
    for (const siteName of sitesToProcess) {
      const siteConfig = siteConfigs[siteName];
      if (siteConfig) {
        await processSite(db, siteConfig);
      }
    }

  } catch (error) {
    console.error('❌ 处理过程中发生错误:', error);
    process.exit(1);
  } finally {
    await db.close();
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

