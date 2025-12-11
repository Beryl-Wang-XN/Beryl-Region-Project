/**
 * 数据库服务层
 * 提供高级数据库操作接口
 */

import * as fs from 'fs';
import { parse } from 'csv-parse/sync';
import { generateTableName, parseTableName } from './config';
import {
  createTable,
  insertBatchData,
  insertBatchCDHData,
  queryData,
  dropTable,
  getAllTables,
  TencentCloudCVMData,
  TencentCloudCDHData
} from './schema';

export interface TableInfo {
  name: string;
  site: 'china' | 'international';
  mode: 'normal' | 'whitelist';
  date: string;
  time?: string;
  recordCount?: number;
  createdAt?: string;
}

export class DatabaseService {
  
  /**
   * 创建新的数据表（用于前端刷新操作）
   */
  async createRefreshTables(timestamp?: Date): Promise<string[]> {
    const date = timestamp || new Date();
    
    const tableNames = [
      generateTableName('china', 'normal', date),
      generateTableName('china', 'whitelist', date),
      generateTableName('international', 'normal', date),
      generateTableName('international', 'whitelist', date)
    ];

    console.log('🔄 开始创建刷新数据表...');
    
    for (const tableName of tableNames) {
      await createTable(tableName);
    }

    console.log(`✅ 刷新数据表创建完成，共创建 ${tableNames.length} 个表`);
    return tableNames;
  }

  /**
   * 从CSV文件导入数据到指定表
   */
  async importFromCSV(csvFilePath: string, tableName: string): Promise<number> {
    if (!fs.existsSync(csvFilePath)) {
      throw new Error(`CSV文件不存在: ${csvFilePath}`);
    }

    console.log(`📥 开始从CSV文件导入数据: ${csvFilePath} -> ${tableName}`);

    // 读取CSV文件
    const csvContent = fs.readFileSync(csvFilePath, 'utf-8');
    const records = parse(csvContent, {
      columns: true,
      skip_empty_lines: true,
      trim: true
    });

    // 转换数据格式
    const dataList: TencentCloudCVMData[] = records.map((record: any) => ({
      productCategory: record.productCategory || '',
      productSubCategory: record.productSubCategory || '',
      site: record.site || '',
      websiteUrl: record.websiteUrl || '',
      billingMode: record.billingMode || '',
      region: record.region || '',
      productName: record.productName || '',
      timestamp: record.timestamp || new Date().toISOString()
    }));

    // 批量插入数据
    await insertBatchData(tableName, dataList);

    console.log(`✅ CSV数据导入完成: ${dataList.length} 条记录`);
    return dataList.length;
  }

  /**
   * 爬虫完成后的数据写入
   */
  async saveScrapedData(
    site: 'china' | 'international',
    data: TencentCloudCVMData[],
    timestamp?: Date
  ): Promise<string> {
    const tableName = generateTableName(site, 'normal', timestamp);
    
    console.log(`💾 开始保存爬虫数据到表: ${tableName}`);
    
    // 确保表存在
    await createTable(tableName);
    
    // 批量插入数据
    await insertBatchData(tableName, data);
    
    console.log(`✅ 爬虫数据保存完成: ${tableName}, 共 ${data.length} 条记录`);
    return tableName;
  }

  /**
   * 获取所有表信息
   */
  async getTablesInfo(): Promise<TableInfo[]> {
    const tableNames = await getAllTables();
    const tablesInfo: TableInfo[] = [];

    console.log(`🔍 数据库服务调试：从 getAllTables() 获取到 ${tableNames.length} 个表名:`, tableNames);

    for (const tableName of tableNames) {
      const parsed = parseTableName(tableName);
      if (parsed) {
        try {
          // 获取记录数量
          const data = await queryData(tableName, 1);
          const recordCount = await this.getTableRecordCount(tableName);

          const tableInfo: TableInfo = {
            name: tableName,
            site: parsed.site,
            mode: parsed.mode,
            date: parsed.date,
            recordCount,
            ...(parsed.time && { time: parsed.time }),
            ...(data.length > 0 && data[0]?.created_at && { createdAt: data[0].created_at })
          };
          tablesInfo.push(tableInfo);
          console.log(`✅ 成功获取表信息: ${tableName} (${recordCount} 条记录)`);
        } catch (error) {
          console.warn(`⚠️ 获取表信息失败: ${tableName}`, error);
          // 🔧 修复：只有在表确实存在时才添加基本信息
          // 不再盲目添加失败的表信息，避免返回不存在的表
          console.log(`❌ 跳过无法访问的表: ${tableName}`);
        }
      } else {
        console.log(`⚠️ 跳过无法解析的表名: ${tableName}`);
      }
    }

    // 按创建时间倒序排列
    return tablesInfo.sort((a, b) => {
      const timeA = a.time || '00-00-00';
      const timeB = b.time || '00-00-00';
      return `${b.date}_${timeB}`.localeCompare(`${a.date}_${timeA}`);
    });
  }

  /**
   * 获取表记录数量
   */
  private async getTableRecordCount(tableName: string): Promise<number> {
    try {
      const result = await queryData(tableName);
      return result.length;
    } catch (error) {
      console.warn(`⚠️ 获取表记录数量失败: ${tableName}`, error);
      return 0;
    }
  }

  /**
   * 获取指定表的数据
   */
  async getTableData(tableName: string, limit?: number, offset?: number): Promise<TencentCloudCVMData[]> {
    return await queryData(tableName, limit, offset);
  }

  /**
   * 追加数据到现有表
   */
  async appendDataToTable(tableName: string, data: TencentCloudCVMData[]): Promise<void> {
    try {
      console.log(`📝 开始追加数据到表: ${tableName}`);
      console.log(`📊 追加记录数量: ${data.length}`);

      // 使用批量插入方法追加数据
      await insertBatchData(tableName, data);

      console.log(`✅ 数据追加成功: ${tableName}`);
    } catch (error) {
      console.error(`❌ 数据追加失败: ${tableName}`, error);
      throw error;
    }
  }

  /**
   * 删除指定表
   */
  async deleteTable(tableName: string): Promise<void> {
    await dropTable(tableName);
  }

  /**
   * 清理旧表（保留最近N个表）
   */
  async cleanupOldTables(keepCount: number = 10): Promise<string[]> {
    const tablesInfo = await this.getTablesInfo();
    const deletedTables: string[] = [];

    if (tablesInfo.length <= keepCount) {
      console.log(`📊 当前表数量 ${tablesInfo.length}，无需清理`);
      return deletedTables;
    }

    // 按站点和模式分组
    const groupedTables = tablesInfo.reduce((acc, table) => {
      const key = `${table.site}_${table.mode}`;
      if (!acc[key]) acc[key] = [];
      acc[key].push(table);
      return acc;
    }, {} as Record<string, TableInfo[]>);

    // 每个分组保留最新的keepCount个表
    for (const [, tables] of Object.entries(groupedTables)) {
      if (tables.length > keepCount) {
        const tablesToDelete = tables.slice(keepCount);
        
        for (const table of tablesToDelete) {
          try {
            await this.deleteTable(table.name);
            deletedTables.push(table.name);
            console.log(`🗑️ 清理旧表: ${table.name}`);
          } catch (error) {
            console.error(`❌ 清理表失败: ${table.name}`, error);
          }
        }
      }
    }

    if (deletedTables.length > 0) {
      console.log(`✅ 表清理完成，删除了 ${deletedTables.length} 个旧表`);
    }

    return deletedTables;
  }

  /**
   * 数据库健康检查
   */
  async healthCheck(): Promise<{
    status: 'healthy' | 'error';
    tablesCount: number;
    totalRecords: number;
    error?: string;
  }> {
    try {
      const tablesInfo = await this.getTablesInfo();
      const totalRecords = tablesInfo.reduce((sum, table) => sum + (table.recordCount || 0), 0);

      return {
        status: 'healthy',
        tablesCount: tablesInfo.length,
        totalRecords
      };
    } catch (error) {
      return {
        status: 'error',
        tablesCount: 0,
        totalRecords: 0,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  /**
   * 追加CDH数据到现有表
   */
  async appendCDHDataToTable(tableName: string, data: TencentCloudCDHData[]): Promise<void> {
    try {
      console.log(`📝 开始追加CDH数据到表: ${tableName}`);
      console.log(`📊 追加CDH记录数量: ${data.length}`);

      // 使用CDH批量插入方法追加数据
      await insertBatchCDHData(tableName, data);

      console.log(`✅ CDH数据追加成功: ${tableName}`);
    } catch (error) {
      console.error(`❌ CDH数据追加失败: ${tableName}`, error);
      throw error;
    }
  }

  /**
   * 删除符合条件的记录
   */
  async deleteRecords(tableName: string, whereClause: string, params: any[] = []): Promise<number> {
    const { deleteRecords } = await import('./schema');
    return await deleteRecords(tableName, whereClause, params);
  }

  /**
   * 查询符合条件的记录数量
   */
  async countRecords(tableName: string, whereClause: string, params: any[] = []): Promise<number> {
    const { countRecords } = await import('./schema');
    return await countRecords(tableName, whereClause, params);
  }
}

// 导出单例实例
export const databaseService = new DatabaseService();
