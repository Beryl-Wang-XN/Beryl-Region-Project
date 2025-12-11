import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';

// CSV文件路径
const tclusterCsvPath = path.join(__dirname, '../../output/TDSQL-C-TCluster-scrape-2025-11-27T12-31-23-1764246683499.csv');
const aclusterCsvPath = path.join(__dirname, '../../output/TDSQL-C-ACluster-scrape-2025-11-28T02-21-38-1764296498239.csv');

// 数据库表字段
const dbFields = [
  'id',
  'productCategory',
  'productSubCategory',
  'site',
  'websiteUrl',
  'billingMode',
  'regiongroup',
  'region',
  'productName',
  'mark',
  'timestamp',
  'created_at',
  'product_Cat.1',
  'product_Cat.2',
  'zone'
];

async function readCsvHeader(filePath: string): Promise<string[]> {
  const fileStream = fs.createReadStream(filePath);
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity
  });

  for await (const line of rl) {
    return line.split(',').map(col => col.trim().replace(/^"|"$/g, ''));
  }
  return [];
}

async function analyzeCsvData(filePath: string, productType: string) {
  console.log(`\n📊 分析 ${productType} CSV 文件`);
  console.log(`📁 文件路径: ${filePath}`);
  
  const headers = await readCsvHeader(filePath);
  console.log(`\n📋 CSV 列名 (共 ${headers.length} 列):`);
  headers.forEach((col, idx) => {
    console.log(`   ${idx + 1}. ${col}`);
  });

  // 统计行数
  const lineCount = fs.readFileSync(filePath, 'utf-8').split('\n').length - 1;
  console.log(`\n📈 数据行数: ${lineCount - 1} 条 (不含表头)`);

  // 显示字段映射
  console.log(`\n🔗 字段映射关系:`);
  console.log(`\n数据库字段 → CSV 列名`);
  console.log(`${'─'.repeat(60)}`);
  
  const mapping: Record<string, string | null> = {};
  
  dbFields.forEach(dbField => {
    const csvCol = headers.find(h => h === dbField || h === dbField.replace(/\./g, '_'));
    mapping[dbField] = csvCol || null;
    
    const status = csvCol ? '✅' : '❌';
    const csvName = csvCol ? csvCol : '(未找到)';
    console.log(`${status} ${dbField.padEnd(20)} ← ${csvName}`);
  });

  return { headers, mapping, lineCount: lineCount - 1 };
}

async function main() {
  console.log('🔍 CSV 文件字段映射分析\n');
  console.log('='.repeat(60));

  const tclusterResult = await analyzeCsvData(tclusterCsvPath, 'TDSQL-C-TCluster');
  const aclusterResult = await analyzeCsvData(aclusterCsvPath, 'TDSQL-C-ACluster');

  console.log('\n' + '='.repeat(60));
  console.log('\n📊 数据统计总结');
  console.log(`${'─'.repeat(60)}`);
  console.log(`TDSQL-C-TCluster CSV 数据行数: ${tclusterResult.lineCount}`);
  console.log(`TDSQL-C-ACluster CSV 数据行数: ${aclusterResult.lineCount}`);
  console.log(`总计: ${tclusterResult.lineCount + aclusterResult.lineCount} 条记录`);

  console.log('\n⚠️  注意事项:');
  console.log('1. 两个CSV文件的列名不完全相同');
  console.log('2. TDSQL-C-TCluster 包含: databaseVersion, instanceType');
  console.log('3. TDSQL-C-ACluster 包含: regionId, verified');
  console.log('4. 数据库表中缺少的字段需要设置默认值或留空');
}

main().catch(console.error);

