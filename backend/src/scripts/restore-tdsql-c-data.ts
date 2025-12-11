import * as fs from 'fs';
import * as path from 'path';
import * as readline from 'readline';
import sqlite3 from 'sqlite3';

const dbPath = path.join(__dirname, '../../data/tencent_cloud_scraper.db');
const tclusterCsvPath = path.join(__dirname, '../../output/TDSQL-C-TCluster-scrape-2025-11-27T12-31-23-1764246683499.csv');
const aclusterCsvPath = path.join(__dirname, '../../output/TDSQL-C-ACluster-scrape-2025-11-28T02-21-38-1764296498239.csv');
const tableName = 'china_normal_2025-11-24_14-30-00';

// 地域到地域大区的映射
const regionToRegionGroup: Record<string, string> = {
  '广州': '中国',
  '上海': '中国',
  '南京': '中国',
  '中国香港': '中国',
  '北京': '中国',
  '成都': '中国',
  '重庆': '中国',
  '新加坡': '亚太',
  '首尔': '亚太',
  '曼谷': '亚太',
  '雅加达': '亚太',
  '东京': '亚太',
  '孟买': '亚太',
  '硅谷': '北美',
  '弗吉尼亚': '北美',
  '多伦多': '北美',
  '法兰克福': '欧洲',
  '伦敦': '欧洲',
  '莫斯科': '欧洲'
};

interface CsvRow {
  [key: string]: string;
}

async function readCsvFile(filePath: string): Promise<CsvRow[]> {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter(line => line.trim());

  if (lines.length === 0) return [];

  // 解析CSV行（处理引号和逗号）
  const parseCSVLine = (line: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const nextChar = line[i + 1];

      if (char === '"') {
        if (inQuotes && nextChar === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }

    result.push(current.trim());
    return result;
  };

  const headers = parseCSVLine(lines[0]);
  const rows: CsvRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const row: CsvRow = {};

    headers.forEach((header, idx) => {
      let value = values[idx] || '';
      value = value.replace(/^"|"$/g, '');
      row[header] = value;
    });

    rows.push(row);
  }

  return rows;
}

async function validateCsvData(rows: CsvRow[], productType: string): Promise<boolean> {
  console.log(`\n✅ 第2步：数据验证 - ${productType}`);
  console.log(`${'─'.repeat(60)}`);
  
  let validCount = 0;
  let invalidCount = 0;

  rows.forEach((row, idx) => {
    const requiredFields = ['productCategory', 'productSubCategory', 'site', 'websiteUrl', 'billingMode', 'region', 'productName', 'timestamp'];
    const isValid = requiredFields.every(field => row[field] && row[field].trim());
    
    if (isValid) {
      validCount++;
    } else {
      invalidCount++;
      if (invalidCount <= 3) {
        console.log(`⚠️  第 ${idx + 1} 行数据缺失必要字段`);
      }
    }
  });

  console.log(`📊 数据验证结果:`);
  console.log(`   有效记录: ${validCount}`);
  console.log(`   无效记录: ${invalidCount}`);
  console.log(`   验证通过: ${invalidCount === 0 ? '✅ 是' : '❌ 否'}`);

  return invalidCount === 0;
}

async function importCsvData(rows: CsvRow[], productType: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath);

    console.log(`\n✅ 第3步：数据导入 - ${productType}`);
    console.log(`${'─'.repeat(60)}`);

    let importedCount = 0;
    const errors: string[] = [];

    db.serialize(() => {
      const stmt = db.prepare(`
        INSERT INTO "${tableName}"
        (productCategory, productSubCategory, site, websiteUrl, billingMode, regiongroup, region, productName, mark, timestamp, "product_Cat.1", "product_Cat.2")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const regionGroup = regionToRegionGroup[row.region] || '中国'; // 默认为中国

        stmt.run(
          row.productCategory,
          row.productSubCategory,
          row.site,
          row.websiteUrl,
          row.billingMode,
          regionGroup, // regiongroup - 根据region推导
          row.region,
          row.productName,
          '✅', // mark - 默认值
          row.timestamp,
          row.product_Cat_1,
          row.product_Cat_2,
          function(err: any) {
            if (err) {
              if (errors.length < 5) {
                errors.push(`第 ${i + 1} 行: ${err.message}`);
              }
            } else {
              importedCount++;
            }
          }
        );
      }

      stmt.finalize(() => {
        console.log(`📊 导入结果:`);
        console.log(`   成功导入: ${importedCount} 条`);
        console.log(`   导入失败: ${errors.length} 条`);

        if (errors.length > 0 && errors.length <= 5) {
          errors.forEach(err => console.log(`   ❌ ${err}`));
        }

        db.close(() => {
          resolve(importedCount);
        });
      });
    });
  });
}

async function verifyImport(): Promise<void> {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath);

    console.log(`\n✅ 第4步：导入验证`);
    console.log(`${'─'.repeat(60)}`);

    db.serialize(() => {
      // 查询总记录数
      db.get(`SELECT COUNT(*) as count FROM "${tableName}"`, (err: any, row: any) => {
        const totalCount = row?.count || 0;

        // 查询TDSQL-C记录数
        db.get(`
          SELECT COUNT(*) as count FROM "${tableName}"
          WHERE productSubCategory = '云原生数据库 TDSQL-C'
        `, (err: any, row: any) => {
          const tdsqlCount = row?.count || 0;

          // 查询事务集群
          db.get(`
            SELECT COUNT(*) as count FROM "${tableName}"
            WHERE productSubCategory = '云原生数据库 TDSQL-C' AND productName LIKE '%事务集群%'
          `, (err: any, row: any) => {
            const tclusterCount = row?.count || 0;

            // 查询分析集群
            db.get(`
              SELECT COUNT(*) as count FROM "${tableName}"
              WHERE productSubCategory = '云原生数据库 TDSQL-C' AND productName LIKE '%分析集群%'
            `, (err: any, row: any) => {
              const aclusterCount = row?.count || 0;

              console.log(`📊 数据库表统计:`);
              console.log(`   表名: ${tableName}`);
              console.log(`   总记录数: ${totalCount}`);
              console.log(`   TDSQL-C 总记录数: ${tdsqlCount}`);
              console.log(`   ├─ 事务集群 (TCluster): ${tclusterCount}`);
              console.log(`   └─ 分析集群 (ACluster): ${aclusterCount}`);

              // 显示样本数据
              console.log(`\n📋 导入数据样本 (前3条):`);
              db.all(`
                SELECT productName, region, billingMode, timestamp FROM "${tableName}"
                WHERE productSubCategory = '云原生数据库 TDSQL-C'
                ORDER BY timestamp DESC LIMIT 3
              `, (err: any, rows: any[]) => {
                rows?.forEach((sample, idx) => {
                  console.log(`   ${idx + 1}. ${sample.productName}`);
                  console.log(`      地域: ${sample.region}, 计费: ${sample.billingMode}`);
                  console.log(`      时间: ${sample.timestamp}`);
                });

                db.close(() => {
                  resolve();
                });
              });
            });
          });
        });
      });
    });
  });
}

async function main() {
  console.log('🔄 TDSQL-C 数据恢复流程启动\n');
  console.log('='.repeat(60));

  try {
    // 读取CSV文件
    console.log('\n📖 读取 CSV 文件...');
    const tclusterRows = await readCsvFile(tclusterCsvPath);
    const aclusterRows = await readCsvFile(aclusterCsvPath);
    console.log(`✅ TDSQL-C-TCluster: ${tclusterRows.length} 条记录`);
    console.log(`✅ TDSQL-C-ACluster: ${aclusterRows.length} 条记录`);

    // 数据验证
    const tclusterValid = await validateCsvData(tclusterRows, 'TDSQL-C-TCluster');
    const aclusterValid = await validateCsvData(aclusterRows, 'TDSQL-C-ACluster');

    if (!tclusterValid || !aclusterValid) {
      console.log('\n❌ 数据验证失败，中止导入');
      process.exit(1);
    }

    // 数据导入
    const tclusterImported = await importCsvData(tclusterRows, 'TDSQL-C-TCluster');
    const aclusterImported = await importCsvData(aclusterRows, 'TDSQL-C-ACluster');

    console.log(`\n📊 导入总结:`);
    console.log(`   TDSQL-C-TCluster: ${tclusterImported}/${tclusterRows.length}`);
    console.log(`   TDSQL-C-ACluster: ${aclusterImported}/${aclusterRows.length}`);
    console.log(`   总计: ${tclusterImported + aclusterImported}/${tclusterRows.length + aclusterRows.length}`);

    // 导入验证
    await verifyImport();

    console.log('\n' + '='.repeat(60));
    console.log('✅ 数据恢复完成！');
  } catch (error) {
    console.error('❌ 错误:', error);
    process.exit(1);
  }
}

main();

