/**
 * 腾讯云CVM自动化数据爬取系统 - 数据处理器
 * 
 * 负责数据清洗、验证、格式化和特殊字符处理
 * 确保数据质量和一致性
 */

import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../utils/logger';
import {
  ScrapedData,
  ValidationResult,
  SpecialMarker,
  LogLevel
} from './types';

/**
 * 数据处理器类
 */
export class DataProcessor {
  private processedCount: number = 0;
  private validationErrors: string[] = [];
  private specialMarkerStats: Map<string, number> = new Map();

  constructor() {
    this.log('🔧 数据处理器初始化完成', LogLevel.INFO);
  }

  /**
   * 处理原始数据
   * @param rawData 原始数据
   * @returns 处理后的数据
   */
  async processRawData(rawData: Partial<ScrapedData>): Promise<ScrapedData> {
    try {
      this.log('🔄 开始处理原始数据', LogLevel.INFO, { 
        hasRegion: !!rawData.region,
        hasProductName: !!rawData.productName 
      });

      // 1. 数据清洗
      const cleanedData = this.cleanData(rawData);

      // 2. 特殊字符处理
      const processedData = this.processSpecialCharacters(cleanedData);

      // 3. 数据格式化
      const formattedData = this.formatData(processedData);

      // 4. 添加元数据
      const finalData = this.addMetadata(formattedData);

      this.processedCount++;
      
      this.log('✅ 数据处理完成', LogLevel.INFO, {
        productName: finalData.productName,
        region: finalData.region,
        specialMarkers: finalData.rawData?.specialMarkers?.length || 0
      });

      return finalData;
    } catch (error) {
      this.handleError('数据处理失败', error);
      throw error;
    }
  }

  /**
   * 数据清洗
   * @param data 原始数据
   * @returns 清洗后的数据
   */
  private cleanData(data: Partial<ScrapedData>): Partial<ScrapedData> {
    const cleaned = { ...data };

    // 清理字符串字段的空白字符
    const stringFields = ['region', 'regionGroup', 'billingMode', 'productName', 'architecture', 'instanceFamily', 'instanceType'];
    
    for (const field of stringFields) {
      if (cleaned[field as keyof ScrapedData] && typeof cleaned[field as keyof ScrapedData] === 'string') {
        cleaned[field as keyof ScrapedData] = (cleaned[field as keyof ScrapedData] as string).trim();
      }
    }

    // 移除空值和undefined
    Object.keys(cleaned).forEach(key => {
      if (cleaned[key as keyof ScrapedData] === null || cleaned[key as keyof ScrapedData] === undefined || cleaned[key as keyof ScrapedData] === '') {
        delete cleaned[key as keyof ScrapedData];
      }
    });

    this.log('🧹 数据清洗完成', LogLevel.DEBUG, {
      cleanedFields: Object.keys(cleaned).length
    });

    return cleaned;
  }

  /**
   * 处理特殊字符
   * @param data 数据
   * @returns 处理后的数据
   */
  private processSpecialCharacters(data: Partial<ScrapedData>): Partial<ScrapedData> {
    const processed = { ...data };

    // 处理地域名称中的特殊字符
    if (processed.region) {
      const { cleanText, markers } = this.extractAndCleanSpecialMarkers(processed.region);
      processed.region = cleanText;
      
      // 记录特殊标记统计
      markers.forEach(marker => {
        const count = this.specialMarkerStats.get(marker) || 0;
        this.specialMarkerStats.set(marker, count + 1);
      });

      // 保存原始数据
      if (!processed.rawData) {
        processed.rawData = {
          regionText: data.region || '',
          productText: '',
          specialMarkers: []
        };
      }
      processed.rawData.regionText = data.region || '';
      processed.rawData.specialMarkers = [...(processed.rawData.specialMarkers || []), ...markers];
    }

    // 处理产品名称中的特殊字符
    if (processed.productName) {
      const { cleanText, markers } = this.extractAndCleanSpecialMarkers(processed.productName);
      processed.productName = cleanText;
      
      // 记录特殊标记统计
      markers.forEach(marker => {
        const count = this.specialMarkerStats.get(marker) || 0;
        this.specialMarkerStats.set(marker, count + 1);
      });

      // 保存原始数据
      if (!processed.rawData) {
        processed.rawData = {
          regionText: '',
          productText: data.productName || '',
          specialMarkers: []
        };
      }
      processed.rawData.productText = data.productName || '';
      processed.rawData.specialMarkers = [...(processed.rawData.specialMarkers || []), ...markers];
    }

    this.log('⚠️ 特殊字符处理完成', LogLevel.DEBUG, {
      regionCleaned: !!data.region && data.region !== processed.region,
      productCleaned: !!data.productName && data.productName !== processed.productName,
      markersFound: processed.rawData?.specialMarkers?.length || 0
    });

    return processed;
  }

  /**
   * 提取并清理特殊标记
   * @param text 原始文本
   * @returns 清理后的文本和提取的标记
   */
  private extractAndCleanSpecialMarkers(text: string): { cleanText: string; markers: string[] } {
    const markers: string[] = [];
    let cleanText = text;

    // 检查所有特殊标记
    Object.values(SpecialMarker).forEach(marker => {
      if (text.includes(marker)) {
        markers.push(marker);
        cleanText = cleanText.replace(new RegExp(marker, 'g'), '');
      }
    });

    // 清理多余的空白字符
    cleanText = cleanText.trim().replace(/\s+/g, ' ');

    return { cleanText, markers };
  }

  /**
   * 数据格式化
   * @param data 数据
   * @returns 格式化后的数据
   */
  private formatData(data: Partial<ScrapedData>): Partial<ScrapedData> {
    const formatted = { ...data };

    // 格式化产品名称
    if (formatted.architecture && formatted.instanceFamily && formatted.instanceType) {
      formatted.productName = `${formatted.architecture}-${formatted.instanceFamily}${formatted.instanceType}`;
    }

    // 确保地域ID格式正确
    if (formatted.region && !formatted.regionId) {
      formatted.regionId = this.generateRegionId(formatted.region);
    }

    this.log('📝 数据格式化完成', LogLevel.DEBUG, {
      productName: formatted.productName,
      regionId: formatted.regionId
    });

    return formatted;
  }

  /**
   * 添加元数据
   * @param data 数据
   * @returns 添加元数据后的完整数据
   */
  private addMetadata(data: Partial<ScrapedData>): ScrapedData {
    const completeData: ScrapedData = {
      // 固定字段
      productCategory: "计算",
      productSubCategory: "云服务器 CVM",
      site: "中国站",
      websiteUrl: data.websiteUrl || '',

      // 动态字段
      regionGroup: data.regionGroup || '',
      region: data.region || '',
      billingMode: data.billingMode || '',
      productName: data.productName || '',

      // 内部字段
      regionId: data.regionId || '',
      architecture: data.architecture || '',
      instanceFamily: data.instanceFamily || '',
      instanceType: data.instanceType || '',
      verified: false, // 初始状态为未验证
      timestamp: new Date().toISOString(),

      // 可选字段
      coordinates: data.coordinates,
      rawData: data.rawData
    };

    this.log('🏷️ 元数据添加完成', LogLevel.DEBUG, {
      timestamp: completeData.timestamp,
      hasRawData: !!completeData.rawData
    });

    return completeData;
  }

  /**
   * 验证数据完整性
   * @param data 数据
   * @returns 验证结果
   */
  validateData(data: ScrapedData): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    let validatedFields = 0;

    // 必需字段验证
    const requiredFields: (keyof ScrapedData)[] = [
      'productCategory', 'productSubCategory', 'site', 'websiteUrl',
      'regionGroup', 'region', 'billingMode', 'productName'
    ];

    requiredFields.forEach(field => {
      if (!data[field] || (typeof data[field] === 'string' && (data[field] as string).trim() === '')) {
        errors.push(`必需字段缺失或为空: ${field}`);
      } else {
        validatedFields++;
      }
    });

    // 数据格式验证
    if (data.productName && !data.productName.includes('-')) {
      warnings.push('产品名称格式异常：缺少架构和实例类型分隔符');
    }

    if (data.timestamp && isNaN(Date.parse(data.timestamp))) {
      errors.push('时间戳格式无效');
    }

    if (data.websiteUrl && !this.isValidUrl(data.websiteUrl)) {
      errors.push('网站URL格式无效');
    }

    // 数据一致性验证
    if (data.productName && data.architecture && data.instanceFamily && data.instanceType) {
      const expectedProductName = `${data.architecture}-${data.instanceFamily}${data.instanceType}`;
      if (data.productName !== expectedProductName) {
        warnings.push(`产品名称不一致：期望 ${expectedProductName}，实际 ${data.productName}`);
      }
    }

    const result: ValidationResult = {
      isValid: errors.length === 0,
      errors,
      warnings,
      validatedFields
    };

    if (errors.length > 0) {
      this.validationErrors.push(...errors);
    }

    this.log(result.isValid ? '✅ 数据验证通过' : '❌ 数据验证失败', 
      result.isValid ? LogLevel.DEBUG : LogLevel.WARN, result);

    return result;
  }

  /**
   * 获取处理统计信息
   */
  getProcessingStats() {
    return {
      processedCount: this.processedCount,
      validationErrors: this.validationErrors.length,
      specialMarkerStats: Object.fromEntries(this.specialMarkerStats),
      topSpecialMarkers: Array.from(this.specialMarkerStats.entries())
        .sort(([,a], [,b]) => b - a)
        .slice(0, 5)
    };
  }

  /**
   * 生成地域ID
   * @param regionName 地域名称
   * @returns 地域ID
   */
  private generateRegionId(regionName: string): string {
    const regionMap: Record<string, string> = {
      '北京': 'bj',
      '上海': 'sh',
      '广州': 'gz',
      '深圳': 'szx',
      '成都': 'cd',
      '重庆': 'cq',
      '南京': 'nj',
      '天津': 'tsn',
      '杭州': 'hzh',
      '济南': 'jn'
    };

    return regionMap[regionName] || regionName.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  /**
   * 验证URL格式
   * @param url URL字符串
   * @returns 是否有效
   */
  private isValidUrl(url: string): boolean {
    try {
      new URL(url);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 统一日志记录
   */
  private log(message: string, level: LogLevel = LogLevel.INFO, context?: any): void {
    const logData = {
      timestamp: new Date().toISOString(),
      component: 'DataProcessor',
      message,
      level,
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
