/**
 * 创建地域产品可用性矩阵数据表脚本
 * 从现有的normal表中提取数据并转换为矩阵格式
 */

import {
  createMatrixTable,
  generateMatrixTableName,
  insertBatchMatrixData,
  getMatrixTableStats,
  RegionalProductMatrix,
  ALL_REGIONS
} from '../database/matrix-tables';
import { queryData, TencentCloudCVMData } from '../database/schema';
import { databaseService } from '../database/service';

/**
 * 生成产品唯一键
 */
function generateProductKey(data: TencentCloudCVMData): string {
  return `${data.productCategory}|${data.productSubCategory}|${data.site}|${data.billingMode}|${data.productName}`;
}

/**
 * 查找最新的时间戳矩阵表
 */
async function findLatestMatrixTable(site: 'china' | 'international'): Promise<string | null> {
  try {
    const tablesInfo = await databaseService.getTablesInfo();

    // 筛选出指定站点的final表
    const finalTables = tablesInfo.filter(table =>
      table.site === site &&
      table.name.includes('_final_') &&
      table.name.match(/_final_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
    );

    if (finalTables.length === 0) {
      return null;
    }

    // 按表名排序，获取最新的表（时间戳最大的）
    finalTables.sort((a, b) => b.name.localeCompare(a.name));
    const latestTable = finalTables[0];

    if (latestTable) {
      console.log(`🔍 找到 ${site} 站点最新矩阵表: ${latestTable.name} (${latestTable.recordCount} 条记录)`);
      return latestTable.name;
    }

    return null;
  } catch (error) {
    console.error(`❌ 查找最新矩阵表失败 (${site}):`, error);
    return null;
  }
}

/**
 * 从原始数据转换为矩阵数据
 */
function convertToMatrixData(rawData: TencentCloudCVMData[]): RegionalProductMatrix[] {
  const productMap = new Map<string, RegionalProductMatrix>();

  // 处理每条原始数据
  for (const item of rawData) {
    const key = generateProductKey(item);
    
    if (!productMap.has(key)) {
      // 创建新的产品记录，所有地域默认为false
      const matrixItem: RegionalProductMatrix = {
        productCategory: item.productCategory,
        productSubCategory: item.productSubCategory,
        site: item.site === 'china' ? '中国站' : '国际站',
        billingMode: item.billingMode,
        productName: item.productName,
        // 初始化所有地域为false
        上海: false,
        南京: false,
        北京: false,
        广州: false,
        成都: false,
        重庆: false,
        中国香港: false,
        首尔: false,
        东京: false,
        新加坡: false,
        曼谷: false,
        雅加达: false,
        硅谷: false,
        法兰克福: false,
        弗吉尼亚: false,
        圣保罗: false
      };
      
      productMap.set(key, matrixItem);
    }

    // 标记该产品在当前地域可用
    const matrixItem = productMap.get(key)!;
    if (ALL_REGIONS.includes(item.region)) {
      (matrixItem as any)[item.region] = true;
    }
  }

  return Array.from(productMap.values());
}

/**
 * 处理单个站点的数据（使用最新时间戳表）
 */
async function processSiteData(
  site: 'china' | 'international',
  sourceTableName: string
): Promise<string> {
  console.log(`\n🔄 开始处理 ${site} 站点数据...`);
  console.log(`📊 数据源表: ${sourceTableName}`);

  // 查找最新的时间戳矩阵表
  const existingTableName = await findLatestMatrixTable(site);

  let targetTableName: string;
  if (existingTableName) {
    // 使用现有的最新表
    targetTableName = existingTableName;
    console.log(`📋 使用现有矩阵表: ${targetTableName}`);
  } else {
    // 如果没有找到现有表，创建新的时间戳表
    targetTableName = generateMatrixTableName(site, new Date());
    console.log(`� 创建新矩阵表: ${targetTableName}`);
    await createMatrixTable(targetTableName);
  }

  // 查询源数据
  console.log(`📥 正在读取源数据...`);
  const rawData = await queryData(sourceTableName);
  console.log(`📈 源数据记录数: ${rawData.length}`);

  if (rawData.length === 0) {
    console.log(`⚠️ 源表 ${sourceTableName} 无数据，跳过处理`);
    return targetTableName;
  }

  // 转换为矩阵数据
  console.log(`🔄 正在转换数据格式...`);
  const matrixData = convertToMatrixData(rawData);
  console.log(`📊 转换后产品数量: ${matrixData.length}`);

  // 使用 INSERT OR REPLACE 累加数据（不清空原有数据）
  console.log(`💾 正在累加矩阵数据到现有表...`);
  await insertBatchMatrixData(targetTableName, matrixData);

  // 获取统计信息
  const stats = await getMatrixTableStats(targetTableName);
  console.log(`✅ ${site} 站点处理完成:`);
  console.log(`   - 目标表: ${targetTableName}`);
  console.log(`   - 产品总数: ${stats.totalProducts}`);
  console.log(`   - 地域分布:`);

  // 显示各地域产品数量
  for (const [region, count] of Object.entries(stats.regionStats)) {
    if (count > 0) {
      console.log(`     * ${region}: ${count} 个产品`);
    }
  }

  return targetTableName;
}

/**
 * 主函数：创建矩阵数据表（使用最新时间戳表）
 */
export async function createMatrixTables(): Promise<{
  chinaTable: string;
  internationalTable: string;
}> {
  console.log(`🚀 开始创建地域产品可用性矩阵数据表...`);
  console.log(`📋 策略: 自动查找最新时间戳表并累加数据`);

  try {
    // 获取现有表信息，排除final表
    const tablesInfo = await databaseService.getTablesInfo();
    const chinaSourceTable = tablesInfo.find(t =>
      t.site === 'china' &&
      t.mode === 'normal' &&
      !t.name.includes('_final_')
    );
    const internationalSourceTable = tablesInfo.find(t =>
      t.site === 'international' &&
      t.mode === 'normal' &&
      !t.name.includes('_final_')
    );

    if (!chinaSourceTable || !internationalSourceTable) {
      throw new Error('未找到必要的源数据表 (china_normal 或 international_normal)');
    }

    console.log(`📋 数据源表:`);
    console.log(`   - 中国站: ${chinaSourceTable.name} (${chinaSourceTable.recordCount} 条记录)`);
    console.log(`   - 国际站: ${internationalSourceTable.name} (${internationalSourceTable.recordCount} 条记录)`);

    // 并行处理两个站点的数据
    const [chinaTable, internationalTable] = await Promise.all([
      processSiteData('china', chinaSourceTable.name),
      processSiteData('international', internationalSourceTable.name)
    ]);

    console.log(`\n🎉 矩阵数据表处理完成!`);
    console.log(`📊 目标表:`);
    console.log(`   - 中国站: ${chinaTable}`);
    console.log(`   - 国际站: ${internationalTable}`);

    return {
      chinaTable,
      internationalTable
    };

  } catch (error) {
    console.error(`❌ 矩阵数据表处理失败:`, error);
    throw error;
  }
}

/**
 * 直接执行脚本
 */
if (require.main === module) {
  createMatrixTables()
    .then((result) => {
      console.log(`\n✅ 脚本执行成功!`);
      console.log(`📋 创建的表:`);
      console.log(`   - ${result.chinaTable}`);
      console.log(`   - ${result.internationalTable}`);
      process.exit(0);
    })
    .catch((error) => {
      console.error(`❌ 脚本执行失败:`, error);
      process.exit(1);
    });
}
