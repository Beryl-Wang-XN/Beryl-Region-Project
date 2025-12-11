/**
 * 地域产品可用性矩阵数据表管理
 * 用于创建和管理最终的矩阵数据表
 */

import { db } from './connection';
import { getAllTables, queryData } from './schema';

// 地域产品矩阵数据接口
export interface RegionalProductMatrix {
  id?: number;
  productCategory: string;
  productSubCategory: string;
  site: string;
  billingMode: string;
  productName: string;
  // 地域可用性字段
  上海: boolean;
  南京: boolean;
  北京: boolean;
  广州: boolean;
  成都: boolean;
  重庆: boolean;
  中国香港: boolean;
  首尔: boolean;
  东京: boolean;
  新加坡: boolean;
  曼谷: boolean;
  雅加达: boolean;
  硅谷: boolean;
  法兰克福: boolean;
  弗吉尼亚: boolean;
  圣保罗: boolean;
  created_at?: string;
}

// 所有地域列表
export const ALL_REGIONS = [
  '上海', '南京', '北京', '广州', '成都', '重庆', '中国香港',
  '首尔', '东京', '新加坡', '曼谷', '雅加达', '硅谷', '法兰克福', '弗吉尼亚', '圣保罗'
];

/**
 * 生成矩阵表名（带时间戳）
 */
export function generateMatrixTableName(site: 'china' | 'international', timestamp?: Date): string {
  const date = timestamp || new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const second = String(date.getSeconds()).padStart(2, '0');

  return `${site}_normal_final_${year}-${month}-${day}_${hour}-${minute}-${second}`;
}

/**
 * 获取固定的矩阵表名（不带时间戳）
 */
export function getFixedMatrixTableName(site: 'china' | 'international'): string {
  return `${site}_normal_final`;
}

/**
 * 创建矩阵数据表的SQL
 */
export function getCreateMatrixTableSQL(tableName: string): string {
  const regionColumns = ALL_REGIONS.map(region => `"${region}" BOOLEAN DEFAULT FALSE`).join(',\n          ');
  
  return `
    CREATE TABLE IF NOT EXISTS "${tableName}" (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      productCategory TEXT NOT NULL,
      productSubCategory TEXT NOT NULL,
      site TEXT NOT NULL,
      billingMode TEXT NOT NULL,
      productName TEXT NOT NULL,
      ${regionColumns},
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(productCategory, productSubCategory, site, billingMode, productName)
    )
  `;
}

/**
 * 创建矩阵数据表
 */
export async function createMatrixTable(tableName: string): Promise<void> {
  const sql = getCreateMatrixTableSQL(tableName);

  try {
    await db.execute(sql);
    console.log(`✅ 矩阵数据表创建成功: ${tableName}`);
  } catch (error) {
    console.error(`❌ 矩阵数据表创建失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 清空矩阵数据表
 */
export async function clearMatrixTable(tableName: string): Promise<void> {
  try {
    await db.execute(`DELETE FROM "${tableName}"`);
    console.log(`✅ 矩阵数据表清空成功: ${tableName}`);
  } catch (error) {
    console.error(`❌ 矩阵数据表清空失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 插入矩阵数据
 */
export async function insertMatrixData(tableName: string, data: RegionalProductMatrix): Promise<void> {
  const regionValues = ALL_REGIONS.map(region => data[region as keyof RegionalProductMatrix] ? 1 : 0);
  
  const sql = `
    INSERT OR REPLACE INTO "${tableName}" (
      productCategory, productSubCategory, site, billingMode, productName,
      ${ALL_REGIONS.map(region => `"${region}"`).join(', ')}
    ) VALUES (?, ?, ?, ?, ?, ${regionValues.map(() => '?').join(', ')})
  `;

  const params = [
    data.productCategory,
    data.productSubCategory,
    data.site,
    data.billingMode,
    data.productName,
    ...regionValues
  ];

  try {
    await db.execute(sql, params);
  } catch (error) {
    console.error(`❌ 矩阵数据插入失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 批量插入矩阵数据
 */
export async function insertBatchMatrixData(tableName: string, dataList: RegionalProductMatrix[]): Promise<void> {
  if (dataList.length === 0) return;

  try {
    // 逐条插入，避免事务冲突
    for (let i = 0; i < dataList.length; i++) {
      const data = dataList[i];
      if (data) {
        await insertMatrixData(tableName, data);
      }

      // 每100条记录显示一次进度
      if ((i + 1) % 100 === 0 || i === dataList.length - 1) {
        console.log(`✅ 已插入 ${i + 1}/${dataList.length} 条记录`);
      }
    }

    console.log(`✅ 批量矩阵数据插入成功: ${tableName}, 共 ${dataList.length} 条记录`);
  } catch (error) {
    console.error(`❌ 批量矩阵数据插入失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 查询矩阵数据
 */
export async function queryMatrixData(tableName: string, limit?: number, offset?: number): Promise<RegionalProductMatrix[]> {
  let sql = `SELECT * FROM "${tableName}" ORDER BY productCategory, productSubCategory, site, billingMode, productName`;
  const params: any[] = [];

  if (limit) {
    sql += ` LIMIT ?`;
    params.push(limit);
    
    if (offset) {
      sql += ` OFFSET ?`;
      params.push(offset);
    }
  }

  try {
    const result = await db.query(sql, params);
    return result.map((row: any) => ({
      ...row,
      // 将数字转换为布尔值
      ...ALL_REGIONS.reduce((acc, region) => {
        acc[region as keyof RegionalProductMatrix] = Boolean(row[region]);
        return acc;
      }, {} as any)
    }));
  } catch (error) {
    console.error(`❌ 矩阵数据查询失败: ${tableName}`, error);
    throw error;
  }
}

/**
 * 获取矩阵表统计信息
 */
export async function getMatrixTableStats(tableName: string): Promise<{
  totalProducts: number;
  regionStats: Record<string, number>;
}> {
  try {
    // 获取总产品数
    const countResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}"`);
    const totalProducts = countResult[0]?.count || 0;

    // 获取各地域统计
    const regionStats: Record<string, number> = {};
    for (const region of ALL_REGIONS) {
      const regionResult = await db.query(`SELECT COUNT(*) as count FROM "${tableName}" WHERE "${region}" = 1`);
      regionStats[region] = regionResult[0]?.count || 0;
    }

    return { totalProducts, regionStats };
  } catch (error) {
    console.error(`❌ 获取矩阵表统计失败: ${tableName}`, error);
    throw error;
  }
}
