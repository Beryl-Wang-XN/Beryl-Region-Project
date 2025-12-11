/**
 * 腾讯云CVM自动化数据爬取系统 - 文件输出管理器
 * 
 * 负责实时数据输出、日志记录和统计报告生成
 * 支持JSON、CSV格式的实时追加写入
 */

import * as fs from 'fs';
import * as path from 'path';
import { createWriteStream, WriteStream } from 'fs';
import { logger } from '../utils/logger';
import {
  ScrapedData,
  ScrapingStats,
  ScrapingConfig,
  LogLevel
} from './types';

/**
 * 文件输出管理器类
 */
export class FileOutputManager {
  private config: ScrapingConfig;
  private jsonStream: WriteStream | null = null;
  private csvStream: WriteStream | null = null;
  private logStream: WriteStream | null = null;
  private recordCount: number = 0;
  private csvHeaderWritten: boolean = false;

  // CSV表头定义
  private readonly csvHeaders = [
    'productCategory',
    'productSubCategory', 
    'site',
    'websiteUrl',
    'regionGroup',
    'region',
    'billingMode',
    'productName',
    'regionId',
    'architecture',
    'instanceFamily',
    'instanceType',
    'verified',
    'timestamp',
    'specialMarkers',
    'coordinates'
  ];

  constructor(config: ScrapingConfig) {
    this.config = config;
    this.log('📁 文件输出管理器初始化完成', LogLevel.INFO, {
      jsonFile: config.output.jsonFile,
      csvFile: config.output.csvFile,
      logFile: config.output.logFile
    });
  }

  /**
   * 初始化输出文件
   */
  async initializeOutputFiles(): Promise<void> {
    try {
      this.log('🔧 初始化输出文件', LogLevel.INFO);

      // 确保输出目录存在
      await this.ensureDirectoryExists(path.dirname(this.config.output.jsonFile));
      await this.ensureDirectoryExists(path.dirname(this.config.output.csvFile));
      await this.ensureDirectoryExists(path.dirname(this.config.output.logFile));

      // 初始化JSON输出流
      this.jsonStream = createWriteStream(this.config.output.jsonFile, { flags: 'a' });
      
      // 初始化CSV输出流
      this.csvStream = createWriteStream(this.config.output.csvFile, { flags: 'a' });
      
      // 初始化日志输出流
      this.logStream = createWriteStream(this.config.output.logFile, { flags: 'a' });

      // 写入CSV表头（如果文件为空）
      await this.writeCsvHeaderIfNeeded();

      // 写入会话开始标记
      await this.writeSessionStart();

      this.log('✅ 输出文件初始化完成', LogLevel.INFO);
    } catch (error) {
      this.handleError('输出文件初始化失败', error);
      throw error;
    }
  }

  /**
   * 实时写入数据记录
   * @param data 爬取数据
   */
  async writeDataRecord(data: ScrapedData): Promise<void> {
    try {
      // 写入JSON格式
      await this.writeJsonRecord(data);
      
      // 写入CSV格式
      await this.writeCsvRecord(data);
      
      // 写入操作日志
      await this.writeOperationLog('DATA_RECORD', '数据记录成功', {
        productName: data.productName,
        region: data.region,
        billingMode: data.billingMode
      });

      this.recordCount++;
      
      this.log('💾 数据记录写入完成', LogLevel.DEBUG, {
        recordNumber: this.recordCount,
        productName: data.productName
      });
    } catch (error) {
      this.handleError('数据记录写入失败', error);
      throw error;
    }
  }

  /**
   * 写入JSON记录
   * @param data 数据
   */
  private async writeJsonRecord(data: ScrapedData): Promise<void> {
    if (!this.jsonStream) {
      throw new Error('JSON输出流未初始化');
    }

    const jsonLine = JSON.stringify(data, null, 0) + '\n';
    
    return new Promise((resolve, reject) => {
      this.jsonStream!.write(jsonLine, 'utf8', (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  /**
   * 写入CSV记录
   * @param data 数据
   */
  private async writeCsvRecord(data: ScrapedData): Promise<void> {
    if (!this.csvStream) {
      throw new Error('CSV输出流未初始化');
    }

    const csvValues = this.csvHeaders.map(header => {
      let value = data[header as keyof ScrapedData];
      
      // 特殊处理
      if (header === 'specialMarkers') {
        value = data.rawData?.specialMarkers?.join(';') || '';
      } else if (header === 'coordinates') {
        value = data.coordinates ? `${data.coordinates.x},${data.coordinates.y}` : '';
      } else if (typeof value === 'object') {
        value = JSON.stringify(value);
      }
      
      // CSV转义
      const stringValue = String(value || '');
      return `"${stringValue.replace(/"/g, '""')}"`;
    });

    const csvLine = csvValues.join(',') + '\n';
    
    return new Promise((resolve, reject) => {
      this.csvStream!.write(csvLine, 'utf8', (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  /**
   * 写入操作日志
   * @param operation 操作类型
   * @param message 日志消息
   * @param context 上下文信息
   */
  async writeOperationLog(operation: string, message: string, context?: any): Promise<void> {
    if (!this.logStream) {
      return;
    }

    const logEntry = {
      timestamp: new Date().toISOString(),
      operation,
      message,
      context: context || {}
    };

    const logLine = JSON.stringify(logEntry) + '\n';
    
    return new Promise((resolve, reject) => {
      this.logStream!.write(logLine, 'utf8', (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  /**
   * 生成统计报告
   * @param stats 统计数据
   */
  async generateStatsReport(stats: ScrapingStats): Promise<void> {
    try {
      this.log('📊 生成统计报告', LogLevel.INFO);

      const reportData = {
        summary: {
          sessionId: this.generateSessionId(),
          startTime: stats.startTime,
          endTime: stats.endTime,
          totalDuration: stats.totalDuration,
          totalRecords: this.recordCount,
          successRate: this.recordCount > 0 ? (stats.successCount / (stats.successCount + stats.errorCount)) * 100 : 0
        },
        processing: {
          billingModesProcessed: stats.billingModesProcessed,
          regionGroupsProcessed: stats.regionGroupsProcessed,
          regionsProcessed: stats.regionsProcessed,
          architecturesProcessed: stats.architecturesProcessed,
          instanceFamiliesProcessed: stats.instanceFamiliesProcessed,
          instanceTypesProcessed: stats.instanceTypesProcessed
        },
        results: {
          successCount: stats.successCount,
          errorCount: stats.errorCount,
          skippedCount: stats.skippedCount
        },
        errors: stats.errors,
        files: {
          jsonFile: this.config.output.jsonFile,
          csvFile: this.config.output.csvFile,
          logFile: this.config.output.logFile,
          jsonFileSize: await this.getFileSize(this.config.output.jsonFile),
          csvFileSize: await this.getFileSize(this.config.output.csvFile),
          logFileSize: await this.getFileSize(this.config.output.logFile)
        },
        performance: {
          averageProcessingTime: stats.totalDuration ? stats.totalDuration / this.recordCount : 0,
          recordsPerSecond: stats.totalDuration ? (this.recordCount / (stats.totalDuration / 1000)) : 0
        }
      };

      // 写入统计报告文件
      const reportPath = path.join(path.dirname(this.config.output.jsonFile), `scraping-report-${this.generateSessionId()}.json`);
      await fs.promises.writeFile(reportPath, JSON.stringify(reportData, null, 2), 'utf8');

      // 写入操作日志
      await this.writeOperationLog('STATS_REPORT', '统计报告生成完成', {
        reportPath,
        totalRecords: this.recordCount,
        successRate: reportData.summary.successRate
      });

      this.log('✅ 统计报告生成完成', LogLevel.INFO, {
        reportPath,
        totalRecords: this.recordCount
      });
    } catch (error) {
      this.handleError('统计报告生成失败', error);
      throw error;
    }
  }

  /**
   * 写入错误记录
   * @param error 错误信息
   * @param context 上下文
   */
  async writeErrorRecord(error: string, context?: any): Promise<void> {
    await this.writeOperationLog('ERROR', error, context);
    
    this.log('❌ 错误记录写入', LogLevel.ERROR, {
      error,
      context
    });
  }

  /**
   * 关闭所有输出流
   */
  async closeOutputStreams(): Promise<void> {
    try {
      this.log('🔒 关闭输出流', LogLevel.INFO);

      // 写入会话结束标记
      await this.writeSessionEnd();

      // 关闭所有流
      const closePromises: Promise<void>[] = [];

      if (this.jsonStream) {
        closePromises.push(new Promise(resolve => {
          this.jsonStream!.end(() => resolve());
        }));
      }

      if (this.csvStream) {
        closePromises.push(new Promise(resolve => {
          this.csvStream!.end(() => resolve());
        }));
      }

      if (this.logStream) {
        closePromises.push(new Promise(resolve => {
          this.logStream!.end(() => resolve());
        }));
      }

      await Promise.all(closePromises);

      this.log('✅ 输出流关闭完成', LogLevel.INFO, {
        totalRecords: this.recordCount
      });
    } catch (error) {
      this.handleError('关闭输出流失败', error);
    }
  }

  /**
   * 确保目录存在
   * @param dirPath 目录路径
   */
  private async ensureDirectoryExists(dirPath: string): Promise<void> {
    try {
      await fs.promises.access(dirPath);
    } catch {
      await fs.promises.mkdir(dirPath, { recursive: true });
      this.log('📁 创建目录', LogLevel.DEBUG, { dirPath });
    }
  }

  /**
   * 写入CSV表头（如果需要）
   */
  private async writeCsvHeaderIfNeeded(): Promise<void> {
    try {
      const stats = await fs.promises.stat(this.config.output.csvFile);
      if (stats.size === 0) {
        const headerLine = this.csvHeaders.map(header => `"${header}"`).join(',') + '\n';
        await new Promise<void>((resolve, reject) => {
          this.csvStream!.write(headerLine, 'utf8', (error) => {
            if (error) reject(error);
            else resolve();
          });
        });
        this.csvHeaderWritten = true;
        this.log('📝 CSV表头写入完成', LogLevel.DEBUG);
      }
    } catch (error) {
      // 文件不存在，写入表头
      const headerLine = this.csvHeaders.map(header => `"${header}"`).join(',') + '\n';
      await new Promise<void>((resolve, reject) => {
        this.csvStream!.write(headerLine, 'utf8', (error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      this.csvHeaderWritten = true;
      this.log('📝 CSV表头写入完成', LogLevel.DEBUG);
    }
  }

  /**
   * 写入会话开始标记
   */
  private async writeSessionStart(): Promise<void> {
    await this.writeOperationLog('SESSION_START', '爬取会话开始', {
      sessionId: this.generateSessionId(),
      targetUrl: this.config.targetUrl,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * 写入会话结束标记
   */
  private async writeSessionEnd(): Promise<void> {
    await this.writeOperationLog('SESSION_END', '爬取会话结束', {
      sessionId: this.generateSessionId(),
      totalRecords: this.recordCount,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * 生成会话ID
   */
  private generateSessionId(): string {
    return `cvm-scraper-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  }

  /**
   * 获取文件大小
   * @param filePath 文件路径
   */
  private async getFileSize(filePath: string): Promise<number> {
    try {
      const stats = await fs.promises.stat(filePath);
      return stats.size;
    } catch {
      return 0;
    }
  }

  /**
   * 统一日志记录
   */
  private log(message: string, level: LogLevel = LogLevel.INFO, context?: any): void {
    const logData = {
      timestamp: new Date().toISOString(),
      component: 'FileOutputManager',
      message,
      level,
      recordCount: this.recordCount,
      ...(context && { context })
    };

    switch (level) {
      case LogLevel.DEBUG:
        logger.debug(message, logData);
        break;
      case LogLevel.WARN:
        logger.warn(message, logData);
        break;
      case LogLevel.ERROR:
        logger.error(message, logData);
        break;
      default:
        logger.info(message, logData);
    }
  }

  /**
   * 错误处理
   */
  private handleError(message: string, error: any): void {
    const errorMessage = error instanceof Error ? error.message : String(error);
    this.log(`${message}: ${errorMessage}`, LogLevel.ERROR, {
      error: errorMessage,
      stack: error instanceof Error ? error.stack : undefined
    });
  }
}
