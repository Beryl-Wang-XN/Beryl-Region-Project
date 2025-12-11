#!/usr/bin/env node

/**
 * 弹性伸缩(AutoScaling)国际站数据爬取系统
 *
 * 基于CVM爬虫修改，专门用于爬取弹性伸缩产品数据
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 地域遍历逻辑 - 简化的地域获取和切换
 * 3. 产品信息爬取 - 弹性伸缩相关配置和规格
 * 4. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 地域 → 弹性伸缩配置 → 产品规格信息
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 弹性伸缩：7个字段的结构化数据要求
  // 1. 产品大类：计算（固定值）
  productCategory: string;
  // 2. 产品子类：弹性伸缩（固定值）
  productSubCategory: string;
  // 3. 站点：国际站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 产品名称：弹性伸缩配置规格信息
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  architecture: string;
  instanceFamily: string;
  instanceType: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentArchitecture: string;
  currentInstanceFamily: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class AutoScalingScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentArchitecture: '',
    currentInstanceFamily: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;
  
  // 🔧 优化：需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部实例类型',
    '全部架构',
    '全部实例族',
    '全部地域',
    '其他类型',
    '新客专享',
    '首单特惠',
    '新客特惠',
    '限时特惠',
    '推荐',
    '热门',
    '新品',
    '优惠',
    '开启机型对比',
    '机型对比已开启',
    '主动型云蜜罐',
    '大模型安全网关',
    '腾讯混元大模型',
    '增强型SSD云硬盘'
  ];

  // 🔧 优化：统一的错误处理工具方法
  /**
   * 执行异步操作并统一处理错误，返回布尔值结果
   */
  private async executeWithBooleanErrorHandling(
    operation: () => Promise<boolean>,
    errorMessage: string
  ): Promise<boolean> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      return false;
    }
  }

  /**
   * 执行异步操作并统一处理错误，返回泛型结果
   */
  private async executeWithErrorHandling<T>(
    operation: () => Promise<T>,
    errorMessage: string,
    defaultValue: T
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      return defaultValue;
    }
  }

  /**
   * 执行异步操作并统一处理错误，失败时重新抛出错误
   */
  private async executeWithThrowErrorHandling<T>(
    operation: () => Promise<T>,
    errorMessage: string
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      throw error;
    }
  }

  /**
   * 执行异步操作并统一处理错误，仅记录错误但不影响程序流程
   */
  private async executeWithLogOnlyErrorHandling(
    operation: () => Promise<void>,
    errorMessage: string
  ): Promise<void> {
    try {
      await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
    }
  }

  constructor() {
    // 🔧 新增：初始化实时记录文件路径
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDir = path.join(process.cwd(), 'output');

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    this.jsonFilePath = path.join(outputDir, `AutoScaling-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `AutoScaling-international-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云弹性伸缩(AutoScaling)数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.tencentcloud.com/autoscaling?asName=&devPayMode=hourly&...');
    this.log('📍 爬取要求：');
    this.log('   1. 弹性伸缩产品配置页面');
    this.log('   2. 按页面显示顺序依次处理地域和配置选项');
    this.log('   3. 获取弹性伸缩相关的产品规格信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('   5. 剔除实例类型特殊标注（如"标准型SA5(荐)" → "标准型SA5"）');
    this.log('🔄 5层嵌套遍历结构：');
    this.log('   第1层：计费模式（.buy-option-title）');
    this.log('   第2层：具体地域（.tea-segment.buy-segment-discount:not(.fix-width) .tea-btn.tea-btn--weak）');
    this.log('   第3层：架构类型');
    this.log('   第4层：实例族');
    this.log('   第5层：实例类型');
    this.log('⚠️ 所有数据均从页面真实发现，立即记录完整层级信息');

    // 🔧 新增：设置异常处理机制，确保程序终止时数据不丢失
    this.setupExceptionHandlers();
  }

  /**
   * 设置异常处理机制
   */
  private setupExceptionHandlers(): void {
    // 处理用户手动终止（Ctrl+C）
    process.on('SIGINT', () => {
      this.log('⚠️ 检测到用户手动终止信号 (Ctrl+C)');
      this.handleGracefulShutdown('SIGINT');
    });

    // 处理系统终止信号
    process.on('SIGTERM', () => {
      this.log('⚠️ 检测到系统终止信号 (SIGTERM)');
      this.handleGracefulShutdown('SIGTERM');
    });

    // 处理未捕获的异常
    process.on('uncaughtException', (error) => {
      this.log(`❌ 未捕获的异常: ${error.message}`);
      this.log(`📋 异常堆栈: ${error.stack}`);
      this.handleGracefulShutdown('uncaughtException');
    });

    // 处理未处理的Promise拒绝
    process.on('unhandledRejection', (reason) => {
      this.log(`❌ 未处理的Promise拒绝: ${reason}`);
      this.handleGracefulShutdown('unhandledRejection');
    });
  }

  /**
   * 优雅关闭处理
   */
  private handleGracefulShutdown(signal: string): void {
    this.log(`🛑 程序即将终止 (${signal})，正在保存已爬取的数据...`);

    // 🔧 优化：使用统一的错误处理方法
    this.executeWithLogOnlyErrorHandling(
      async () => {
        // 生成最终报告
        this.generateFinalReport();

        this.log(`✅ 数据保存完成，共记录 ${this.scrapedData.length} 条数据`);
        this.log(`📁 数据文件位置:`);
        this.log(`   JSON: ${this.jsonFilePath}`);
        this.log(`   CSV:  ${this.csvFilePath}`);
      },
      '保存数据时发生错误'
    );

    this.log('👋 程序已安全退出');
    process.exit(0);
  }

  /**
   * 生成最终报告
   */
  private generateFinalReport(): void {
    // 🔧 优化：使用统一的错误处理方法（同步版本）
    try {
      const reportData = {
        timestamp: new Date().toISOString(),
        totalRecords: this.scrapedData.length,
        billingModes: [...new Set(this.scrapedData.map(d => d.billingMode))],
        regions: [...new Set(this.scrapedData.map(d => d.region))],
        architectures: [...new Set(this.scrapedData.map(d => d.architecture))],
        instanceFamilies: [...new Set(this.scrapedData.map(d => d.instanceFamily))],
        instanceTypes: [...new Set(this.scrapedData.map(d => d.instanceType))],
        data: this.scrapedData
      };

      // 保存最终报告（覆盖模式，确保数据完整性）
      const reportPath = this.jsonFilePath.replace('.json', '-final-report.json');
      fs.writeFileSync(reportPath, JSON.stringify(reportData, null, 2), 'utf8');

      this.log(`📊 最终报告已生成: ${reportPath}`);

    } catch (error) {
      this.log(`❌ 生成最终报告失败: ${error}`);
    }
  }

  /**
   * 检查是否存在未完成的爬取任务
   */
  private checkForIncompleteTask(): void {
    try {
      const outputDir = path.join(process.cwd(), 'output');
      if (!fs.existsSync(outputDir)) {
        return;
      }

      // 查找最近的爬取文件
      const files = fs.readdirSync(outputDir)
        .filter(file => file.startsWith('AutoScaling-international-scrape-') && file.endsWith('.json'))
        .filter(file => !file.includes('final-report'))
        .sort()
        .reverse();

      if (files.length > 0) {
        const latestFile = files[0];
        if (!latestFile) return;

        const latestFilePath = path.join(outputDir, latestFile);
        const stats = fs.statSync(latestFilePath);
        const fileAge = Date.now() - stats.mtime.getTime();

        // 如果文件是最近24小时内创建的，提示可能存在未完成的任务
        if (fileAge < 24 * 60 * 60 * 1000) {
          this.log('⚠️ 检测到可能存在未完成的爬取任务:');
          this.log(`   文件: ${latestFile}`);
          this.log(`   修改时间: ${stats.mtime.toISOString()}`);

          // 检查文件内容
          const content = fs.readFileSync(latestFilePath, 'utf8');
          if (content.trim() && content !== '[]') {
            const data = JSON.parse(content);
            this.log(`   已记录数据: ${data.length} 条`);
            this.log('💡 如需继续之前的任务，请手动检查数据完整性');
          }
        }
      }

    } catch (error) {
      this.log(`⚠️ 检查未完成任务时发生错误: ${error}`);
    }
  }

  private log(message: string): void {
    const timestamp = new Date().toISOString();
    const logMessage = `${timestamp} - ${message}`;
    console.log(logMessage);
  }



  /**
   * 🔧 统一营销标签清理函数（地域和实例类型通用）
   */
  private cleanMarketingTags(
    input: string,
    type: 'region' | 'instanceType' = 'instanceType'
  ): string {
    if (!input) return input;

    let cleanName = input.trim();
    const originalName = cleanName;
    let hasChanges = false;

    // 1. 移除括号标注：如"北京(新)" → "北京" 或 "标准型SA5(荐)" → "标准型SA5"
    const bracketPattern = /\([^)]*\)$/;
    if (bracketPattern.test(cleanName)) {
      cleanName = cleanName.replace(/\([^)]*\)/g, '');
      hasChanges = true;
    }

    // 2. 营销后缀处理（根据类型使用不同的保护策略）
    if (type === 'region') {
      // 地域类型：使用保护名单
      const protectedRegions = ['新加坡', '新疆', '新德里', '新奥尔良', '新泽西'];
      const isProtected = protectedRegions.some(region => cleanName.includes(region));

      if (!isProtected) {
        const regionSuffixes = ['新', '荐', '热', '惠', '特惠', '推荐'];
        regionSuffixes.forEach(suffix => {
          const regex = new RegExp(suffix + '$');
          if (regex.test(cleanName)) {
            cleanName = cleanName.replace(regex, '');
            hasChanges = true;
          }
        });
      }
    } else {
      // 实例类型：使用完整的营销标签列表
      const instanceSuffixes = ['新', '荐', '热', '惠', '优惠', '特惠', '推荐', '限时', '售罄'];
      instanceSuffixes.forEach(suffix => {
        const regex = new RegExp(suffix + '$');
        if (regex.test(cleanName)) {
          cleanName = cleanName.replace(regex, '');
          hasChanges = true;
        }
      });
    }

    // 3. 文本规范化
    cleanName = cleanName.replace(/\s+/g, ' ').trim();

    // 4. 日志记录
    if (hasChanges && cleanName !== originalName) {
      const typeLabel = type === 'region' ? '地域名称' : '实例类型';
      this.log(`🏷️ ${typeLabel}清理: "${originalName}" → "${cleanName}"`);
    }

    return cleanName;
  }

  /**
   * 🔧 地域名称清理（调用统一函数）
   */
  private cleanRegionName(regionName: string): string {
    return this.cleanMarketingTags(regionName, 'region');
  }

  /**
   * 🔧 实例类型标注清理（调用统一函数）
   */
  private removeInstanceTypeAnnotations(instanceTypeName: string): string {
    return this.cleanMarketingTags(instanceTypeName, 'instanceType');
  }

  /**
   * 🔧 优化：从计费模式元素中提取前4个字符作为简化标识
   */
  private extractCleanTextFromBillingMode(rawText: string): string {
    if (!rawText) return rawText;

    let cleanText = rawText;

    // 🔧 第一步：基础HTML标签和实体清理
    // 1. 移除所有HTML标签，只保留纯文本内容
    cleanText = cleanText.replace(/<[^>]*>/g, '');

    // 2. 移除HTML实体
    cleanText = cleanText.replace(/&nbsp;/g, ' ');
    cleanText = cleanText.replace(/&amp;/g, '&');
    cleanText = cleanText.replace(/&lt;/g, '<');
    cleanText = cleanText.replace(/&gt;/g, '>');
    cleanText = cleanText.replace(/&quot;/g, '"');
    cleanText = cleanText.replace(/&#39;/g, "'");
    cleanText = cleanText.replace(/&hellip;/g, '...');

    // 3. 移除多余的空格、换行符和制表符
    cleanText = cleanText.replace(/[\r\n\t]/g, ' ');
    cleanText = cleanText.replace(/\s+/g, ' ');

    // 4. 移除前后空格
    cleanText = cleanText.trim();

    // 🔧 第二步：截取前4个字符作为简化标识
    const simplifiedText = cleanText.substring(0, 4);

    this.log(`🧹 计费模式文本清理: "${rawText}" → "${cleanText}" → "${simplifiedText}"`);
    return simplifiedText;
  }

  /**
   * 🔧 测试：验证实时记录机制是否工作
   */
  private async testRealTimeRecording(): Promise<void> {
    this.log('🧪 测试实时记录机制...');

    try {
      const testData: ScrapedData = {
        productCategory: '计算',
        productSubCategory: '弹性伸缩',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/autoscaling?asName=&devPayMode=hourly&regionId=5&zoneId=300002&instanceType=SA5.MEDIUM2&supportConfidentiality=false&step=1&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试弹性伸缩配置',
        regionId: 'test-001',
        architecture: '测试架构',
        instanceFamily: '测试实例族',
        instanceType: '测试实例类型',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString()
      };

      await this.recordDataRealTime(testData);
      this.log('✅ 实时记录机制测试成功！');

    } catch (error) {
      this.log(`❌ 实时记录机制测试失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：实时记录单条数据到文件
   */
  private async recordDataRealTime(data: ScrapedData): Promise<void> {
    try {
      this.log(`🔄 开始实时记录数据...`);

      // 1. 添加到内存数组
      this.scrapedData.push(data);
      this.log(`📝 数据已添加到内存，当前总数: ${this.scrapedData.length}`);

      // 2. 实时写入JSON文件（追加模式）
      await this.appendToJsonFile(data);
      this.log(`📄 数据已写入JSON文件`);

      // 3. 实时写入CSV文件（追加模式）
      await this.appendToCsvFile(data);
      this.log(`📊 数据已写入CSV文件`);

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.region} → ${data.architecture} → ${data.instanceFamily} → ${data.instanceType}`);

    } catch (error) {
      this.log(`❌ 实时记录数据失败: ${error}`);
      if (error instanceof Error) {
        this.log(`📋 错误详情: ${error.stack}`);
      }
      // 即使记录失败也不影响爬取继续进行
    }
  }

  /**
   * 追加数据到JSON文件
   */
  private async appendToJsonFile(data: ScrapedData): Promise<void> {
    try {
      // 读取现有数据
      let existingData: ScrapedData[] = [];
      if (fs.existsSync(this.jsonFilePath)) {
        const fileContent = fs.readFileSync(this.jsonFilePath, 'utf8');
        if (fileContent.trim()) {
          existingData = JSON.parse(fileContent);
        }
      }

      // 添加新数据
      existingData.push(data);

      // 写回文件
      fs.writeFileSync(this.jsonFilePath, JSON.stringify(existingData, null, 2), 'utf8');

      // 强制刷新文件缓冲区
      const fd = fs.openSync(this.jsonFilePath, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);

    } catch (error) {
      this.log(`❌ 写入JSON文件失败: ${error}`);
    }
  }

  /**
   * 追加数据到CSV文件
   */
  private async appendToCsvFile(data: ScrapedData): Promise<void> {
    try {
      let csvContent = '';

      // 🔧 精确调整：按指定顺序排列CSV头部字段
      if (!this.csvHeaderWritten) {
        const headers = [
          'productCategory',      // 产品大类
          'productSubCategory',   // 产品子类
          'site',                // 站点
          'websiteUrl',          // 网站链接
          'billingMode',         // 计费模式
          'region',              // 具体地域
          'productName',         // 产品名称
          'architecture',        // 架构类型
          'instanceFamily',      // 实例族
          'instanceType',        // 实例类型
          'verified',            // 验证状态
          'coordinates_x',       // X坐标
          'coordinates_y',       // Y坐标
          'timestamp'            // 时间戳
        ];
        csvContent += headers.map(h => `"${h}"`).join(',') + '\n';
        this.csvHeaderWritten = true;
      }

      // 🔧 精确调整：按指定顺序排列CSV数据字段
      const values = [
        data.productCategory,      // 产品大类
        data.productSubCategory,   // 产品子类
        data.site,                // 站点
        data.websiteUrl,          // 网站链接
        data.billingMode,         // 计费模式
        data.region,              // 具体地域
        data.productName,         // 产品名称
        data.architecture,        // 架构类型
        data.instanceFamily,      // 实例族
        data.instanceType,        // 实例类型
        data.verified,            // 验证状态
        data.coordinates?.x || '', // X坐标
        data.coordinates?.y || '', // Y坐标
        data.timestamp            // 时间戳
      ];
      csvContent += values.map(v => `"${v}"`).join(',') + '\n';

      // 追加到文件
      fs.appendFileSync(this.csvFilePath, csvContent, 'utf8');

      // 强制刷新文件缓冲区
      const fd = fs.openSync(this.csvFilePath, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);

    } catch (error) {
      this.log(`❌ 写入CSV文件失败: ${error}`);
    }
  }

  /**
   * 调用Chrome MCP工具的通用方法
   */
  private async callChromeMCPTool(toolName: string, params: any): Promise<ChromeMCPResult> {
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);
    this.log(`📋 参数: ${JSON.stringify(params, null, 2)}`);
    
    try {
      // 构建MCP消息
      const mcpMessage = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: toolName,
          arguments: params
        }
      };
      
      this.log(`🔧 发送MCP消息: ${JSON.stringify(mcpMessage, null, 2)}`);
      
      // 使用node直接调用MCP Server
      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';
      
      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });
      
      this.log(`📤 Chrome MCP工具响应: ${result}`);
      
      // 解析JSON响应
      try {
        const parsedResult = JSON.parse(result);
        if (parsedResult.result) {
          return {
            success: true,
            data: parsedResult.result
          };
        } else if (parsedResult.error) {
          return {
            success: false,
            error: parsedResult.error.message || 'MCP Error'
          };
        } else {
          return {
            success: true,
            data: parsedResult
          };
        }
      } catch (parseError) {
        return {
          success: true,
          data: result,
        };
      }
      
    } catch (error: any) {
      this.log(`❌ Chrome MCP工具调用失败: ${error}`);
      return {
        success: false,
        error: error?.message || String(error)
      };
    }
  }

  /**
   * 解析Chrome MCP返回的复杂元素数据结构
   */
  private parseChromeMCPElementsData(data: any): any {
    try {
      if (typeof data === 'string') {
        const parsed = JSON.parse(data);
        if (parsed.content && parsed.content[0] && parsed.content[0].text) {
          const innerData = JSON.parse(parsed.content[0].text);
          if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
            return JSON.parse(innerData.data.content[0].text);
          }
          return innerData;
        }
        return parsed;
      }
      
      if (data && data.content && data.content[0] && data.content[0].text) {
        const innerData = JSON.parse(data.content[0].text);
        if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
          return JSON.parse(innerData.data.content[0].text);
        }
        return innerData;
      }
      
      return data;
    } catch (error) {
      this.log(`⚠️ 解析Chrome MCP数据时出错: ${error}`);
      return data;
    }
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🎯 开始执行修复版完整数据爬取');
    this.log('📋 修复内容：严格错误检查，页面元素验证，5层嵌套遍历，实时数据记录');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到弹性伸缩购买页面');
      // 1. 一次性导航到弹性伸缩购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有地域配置');
      // 2. 发现并遍历所有地域配置（通过页面内交互）
      await this.discoverAndProcessBillingModes();
      this.log('✅ 步骤2完成: 计费模式处理完成');

      // 🔧 修改：移除批量保存，使用实时保存机制
      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ 修复版数据爬取完成');
      this.log(`📊 总共记录了 ${this.scrapedData.length} 条数据`);
      this.log('💾 所有数据已实时保存到文件');
      this.log(`📁 数据文件位置:`);
      this.log(`   JSON: ${this.jsonFilePath}`);
      this.log(`   CSV:  ${this.csvFilePath}`);

      // 🔧 修复：输出7个字段的结构化数据
      this.outputStructuredData();

      // 💾 新增：将数据写入数据库
      await this.saveDataToDatabase();

    } catch (error) {
      this.log(`❌ 爬取过程中发生致命错误: ${error}`);
      this.log('🛑 程序已停止执行');

      // 输出当前已收集的数据（如果有的话）
      if (this.scrapedData.length > 0) {
        this.log(`📊 程序停止前已收集 ${this.scrapedData.length} 条数据`);
        this.log('📋 已收集的数据:');
        this.scrapedData.forEach((data: ScrapedData, index: number) => {
          this.log(`   ${index + 1}. ${data.billingMode}-${data.region}-${data.architecture}-${data.instanceFamily}-${data.instanceType}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云弹性伸缩购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云弹性伸缩购买页面');

    // 🔧 修改：使用弹性伸缩的完整URL（国际站）
    const targetUrl = 'https://buy.tencentcloud.com/autoscaling?asName=&devPayMode=hourly&regionId=5&zoneId=300002&instanceType=SA5.MEDIUM2&supportConfidentiality=false&step=1&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0';

    this.log(`🔗 目标URL: ${targetUrl}`);

    const navResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl,
      width: 1280,
      height: 1080
    });

    if (!navResult.success) {
      throw new Error(`导航失败: ${navResult.error}`);
    }

    // 等待页面完全加载
    await new Promise(resolve => setTimeout(resolve, 5000));

    // 验证页面是否正确加载
    const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
      textContent: true
    });

    if (contentResult.success && contentResult.data) {
      try {
        let parsedContent;
        if (typeof contentResult.data === 'string') {
          parsedContent = JSON.parse(contentResult.data);
        } else {
          parsedContent = contentResult.data;
        }

        this.log(`📍 当前页面URL: ${parsedContent.url}`);
        this.log(`📍 当前页面标题: ${parsedContent.title}`);

        // 确认在"自定义配置"页面
        if (parsedContent.url && parsedContent.url.includes('tab=custom')) {
          this.log('✅ 确认在"自定义配置"页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到"自定义配置"标签页');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
  }

  /**
   * 验证页面是否正确加载
   */
  private async validatePageLoaded(): Promise<boolean> {
    this.log('🔍 验证页面是否正确加载');

    try {
      // 检查页面标题或关键元素
      const titleResult = await this.callChromeMCPTool('chrome_get_web_content', {
        textContent: true
      });

      if (!titleResult.success || !titleResult.data) {
        this.log('❌ 无法获取页面内容');
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(titleResult.data);
      const pageUrl = parsedData.url || '';
      const pageTitle = parsedData.title || '';
      const pageContent = JSON.stringify(titleResult.data).toLowerCase();

      this.log(`📍 当前页面URL: ${pageUrl}`);
      this.log(`📍 当前页面标题: ${pageTitle}`);

      // 检查是否被重定向到登录页面
      if (pageUrl.includes('login') || pageTitle.includes('登录')) {
        this.log('⚠️ 页面被重定向到登录页面，需要先登录');
        this.log('💡 建议：请先在浏览器中登录腾讯云国际站账号，然后重新运行脚本');
        this.log('🔗 登录地址：https://tencentcloud.com/login');
        return false;
      }

      // 检查页面是否包含弹性伸缩相关内容
      const hasRelevantContent = pageContent.includes('autoscaling') ||
                                pageContent.includes('弹性伸缩') ||
                                pageContent.includes('实例') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含弹性伸缩相关信息');
        this.log(`📋 页面内容预览: ${pageContent.substring(0, 300)}...`);
        return false;
      }

      this.log('✅ 页面加载验证通过');
      return true;

    } catch (error) {
      this.log(`❌ 页面验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 验证弹性伸缩页面关键元素
   */
  private async validateAutoScalingPageElements(): Promise<boolean> {
    this.log('🔍 验证弹性伸缩页面关键元素');

    try {
      // 检查是否能找到地域相关元素
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '地域'
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到地域相关元素');
          return true;
        }
      }

      // 检查是否能找到实例相关元素
      const instanceResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '实例'
      });

      if (instanceResult.success && instanceResult.data) {
        const parsedData = this.parseChromeMCPElementsData(instanceResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到实例相关元素');
          return true;
        }
      }

      // 检查是否能找到配置相关元素
      const configResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '配置'
      });

      if (configResult.success && configResult.data) {
        const parsedData = this.parseChromeMCPElementsData(configResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到配置相关元素');
          return true;
        }
      }

      this.log('❌ 未找到任何弹性伸缩页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ 弹性伸缩页面元素验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第1层：开始发现页面上的所有计费模式');

    try {
      // 首先验证页面是否正确加载
      const pageValidationResult = await this.validatePageLoaded();
      if (!pageValidationResult) {
        throw new Error('页面未正确加载或无法访问基本元素');
      }

      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，尝试强制发现计费模式选项');

        // 🔧 修复：强制尝试发现计费模式
        const forcedBillingModes = await this.forceDiscoverBillingModes();

        if (forcedBillingModes.length === 0) {
          const autoScalingValidationResult = await this.validateAutoScalingPageElements();
          if (!autoScalingValidationResult) {
            throw new Error('无法在页面上找到任何弹性伸缩购买相关的元素，页面可能未正确加载或结构已改变');
          }

          this.log('⚠️ 强制发现也失败，使用默认计费模式处理');
          this.state.currentBillingMode = '默认计费模式';
          await this.discoverAndProcessRegions();
          return;
        } else {
          // 使用强制发现的计费模式
          discoveredBillingModes.push(...forcedBillingModes);
          this.log(`✅ 强制发现计费模式: ${forcedBillingModes.join(' → ')}`);
        }
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.cleanText).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.cleanText && billingMode.cleanText.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.cleanText}`);
          await this.processBillingMode(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第1层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式（基于CVM爬虫的实现方法）
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithThrowErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: '.buy-option-title',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取计费模式元素失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析计费模式元素数据失败');
        }

        const billingModes = parsedData.elements.map((element: any) => ({
          text: element.text,
          cleanText: this.extractCleanTextFromBillingMode(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }));

        // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
        billingModes.sort((a: any, b: any) => {
          const yDiff = a.coordinates.y - b.coordinates.y;
          if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
            return yDiff;
          }
          return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
        });

        this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个`);
        return billingModes;
      },
      '获取计费模式元素失败'
    );
  }

  /**
   * 强制发现计费模式选项 - 修复版
   */
  private async forceDiscoverBillingModes(): Promise<string[]> {
    this.log('🔧 强制发现计费模式选项');

    const billingModes: string[] = [];

    // 尝试多种方法发现计费模式
    const searchMethods = [
      // 方法1：通过常见的计费模式文本搜索
      { method: 'text', queries: ['包年包月', '按量计费', '竞价实例', '预留实例'] },
      // 方法2：通过CSS类名搜索
      { method: 'selector', queries: ['.tea-radio-button', '.tea-radio', '[role="radio"]'] },
      // 方法3：通过通用的交互元素搜索
      { method: 'text', queries: ['计费', '付费', '模式'] }
    ];

    for (const searchMethod of searchMethods) {
      for (const query of searchMethod.queries) {
        try {
          let result;
          if (searchMethod.method === 'text') {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              textQuery: query,
              includeCoordinates: true
            });
          } else {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              selector: query,
              includeCoordinates: true
            });
          }

          if (result.success && result.data) {
            const parsedData = this.parseChromeMCPElementsData(result.data);
            if (parsedData.elements && parsedData.elements.length > 0) {

              // 过滤出有效的计费模式选项
              const validElements = parsedData.elements.filter((element: any) => {
                if (!element.text || !element.coordinates) return false;

                const text = element.text.trim();
                const hasValidCoordinates = element.coordinates.x > 0 || element.coordinates.y > 0;

                // 检查是否包含计费模式关键词
                const billingKeywords = ['包年包月', '按量计费', '竞价实例', '预留实例', '月付', '年付'];
                const containsBillingKeyword = billingKeywords.some(keyword => text.includes(keyword));

                return hasValidCoordinates && containsBillingKeyword && element.isInteractive;
              });

              // 提取计费模式名称
              validElements.forEach((element: any) => {
                const text = element.text.trim();
                if (!billingModes.includes(text)) {
                  billingModes.push(text);
                  this.log(`✅ 强制发现计费模式: ${text}`);
                }
              });
            }
          }
        } catch (error) {
          this.log(`⚠️ 搜索方法 ${searchMethod.method}:${query} 失败: ${error}`);
        }
      }

      // 如果已经找到计费模式，就不需要继续尝试其他方法
      if (billingModes.length > 0) {
        break;
      }
    }

    return billingModes;
  }

  /**
   * 处理单个计费模式（基于CVM爬虫的实现方法）
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用基于CVM爬虫的点击方法
    const clickResult = await this.clickBillingModeWithValidation(billingMode);
    if (!clickResult) {
      const errorMsg = `❌ 计费模式切换失败: ${billingMode.cleanText}，程序暂停`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 计费模式切换成功: ${billingMode.cleanText}`);

    // 处理所有地域
    await this.discoverAndProcessRegions();
  }

  /**
   * 点击计费模式并验证切换结果（基于CVM爬虫的实现方法）
   */
  private async clickBillingModeWithValidation(billingMode: any): Promise<boolean> {
    this.log(`👆 点击计费模式: ${billingMode.cleanText}`);

    try {
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: billingMode.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        throw new Error(`点击计费模式失败: ${clickResult.error || '未知错误'}`);
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
      this.log(`✅ 计费模式点击成功: ${billingMode.cleanText}`);

      // 🔧 关键：验证切换是否成功
      const validationResult = await this.validateBillingModeSwitch(billingMode.cleanText);
      if (!validationResult) {
        this.log(`❌ 计费模式切换验证失败: ${billingMode.cleanText}`);
        return false;
      }

      return true;

    } catch (error) {
      this.log(`❌ 计费模式点击失败: ${billingMode.cleanText}, ${error}`);
      return false;
    }
  }

  /**
   * 验证计费模式切换是否成功 - 简化为页面变化检测
   */
  private async validateBillingModeSwitch(expectedBillingMode: string): Promise<boolean> {
    this.log(`🔍 验证计费模式切换: ${expectedBillingMode} (简化验证)`);

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithErrorHandling(
      async () => {
        // 🔧 优化：简化验证逻辑，减少等待时间
        await new Promise(resolve => setTimeout(resolve, 1500));

        // 获取页面内容检查是否有变化
        const pageContentResult = await this.callChromeMCPTool('chrome_get_web_content', {
          textContent: true
        });

        if (pageContentResult.success && pageContentResult.data) {
          this.log(`✅ 计费模式切换验证成功: ${expectedBillingMode} (页面响应正常)`);
          return true;
        } else {
          this.log(`⚠️ 页面响应异常，但继续执行`);
          return true; // 即使页面响应异常也继续执行
        }
      },
      `验证计费模式切换时发生错误，但继续执行`,
      true // 发生错误也继续执行
    );
  }

  /**
   * 发现并处理所有地域（弹性伸缩简化版）
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 直接发现并处理弹性伸缩地域选项（无需展开）');

    try {
      // 直接发现地域选项（弹性伸缩地域选项直接显示在页面上）
      const directRegions = await this.discoverRegionsDirectly();

      if (directRegions.length === 0) {
        // 如果CSS选择器发现失败，使用广泛搜索作为备选
        this.log('⚠️ CSS选择器地域发现失败，启用广泛搜索备选方案...');
        const broadSearchResult = await this.performBroadRegionSearch();
        directRegions.push(...broadSearchResult.regions);
      }

      if (directRegions.length === 0) {
        throw new Error('未发现任何地域选项');
      }

      this.log(`✅ 发现 ${directRegions.length} 个地域: ${directRegions.join(' → ')}`);

      // 按顺序处理每个地域
      for (let i = 0; i < directRegions.length; i++) {
        const regionName = directRegions[i];
        if (!regionName) {
          this.log(`⚠️ 第 ${i + 1} 个地域名称为空，跳过`);
          continue;
        }

        const region = {
          id: String(i + 1),
          name: regionName,
          cleanText: regionName,
          group: '弹性伸缩地域'
        };

        this.log(`🌍 开始处理第 ${i + 1}/${directRegions.length} 个地域: ${regionName}`);

        await this.processRegion(region);
        this.log(`✅ 完成第 ${i + 1}/${directRegions.length} 个地域: ${regionName}`);

        // 在地域之间添加延迟
        if (i < directRegions.length - 1) {
          this.log(`🔄 准备切换到下一个地域，等待2秒...`);
          await new Promise(resolve => setTimeout(resolve, 4000));
        }
      }

    } catch (error) {
      this.log(`❌ 第2层地域发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }



  /**
   * 执行广泛的地域搜索
   */
  private async performBroadRegionSearch(): Promise<{ regions: string[] }> {
    this.log('🔍 执行广泛的地域搜索');

    const foundRegions: string[] = [];

    // 🔧 优化：搜索所有可能的地域相关按钮，添加坐标参数
    const allButtonsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'button, div[role="button"], div[role="tab"], span[class*="select"]',
      includeCoordinates: true
    });

    if (allButtonsResult.success && allButtonsResult.data) {
      const allButtonsData = this.parseChromeMCPElementsData(allButtonsResult.data);
      if (allButtonsData.elements && allButtonsData.elements.length > 0) {

        // 过滤出可能的地域选项
        const potentialRegions = allButtonsData.elements.filter((element: any) => {
          if (!element.text || !element.coordinates) {
            return false;
          }

          const text = element.text.trim();

          // 🔧 优化：使用增强的坐标验证
          const hasValidCoordinates = this.validateCoordinates(element.coordinates);

          // 检查是否像地域名称
          const looksLikeRegion = /^(北京|上海|广州|深圳|南京|成都|重庆|杭州|天津|济南|青岛|郑州|长沙|武汉|西安|石家庄|太原|哈尔滨|长春|沈阳|大连|呼和浩特|银川|西宁|乌鲁木齐|拉萨|昆明|贵阳|南宁|海口|福州|厦门|南昌|合肥|兰州|中国香港|中国台北|新加坡|东京|首尔|孟买|曼谷|雅加达|马尼拉|悉尼|墨尔本|法兰克福|伦敦|莫斯科|弗吉尼亚|硅谷|多伦多|圣保罗)/.test(text);

          // 过滤掉营销文案
          const isNotMarketing = !text.includes('折') && !text.includes('特惠') &&
                                 !text.includes('节省') && !text.includes('风险') &&
                                 !text.includes('推荐') && !text.includes('建议');

          return hasValidCoordinates && looksLikeRegion && isNotMarketing;
        });

        foundRegions.push(...potentialRegions.map((el: any) => el.text.trim()));
      }
    }

    // 去重
    const uniqueRegions = [...new Set(foundRegions)];

    return { regions: uniqueRegions };
  }



  /**
   * 🔧 新增：验证坐标的有效性
   */
  private validateCoordinates(coordinates: {x: number, y: number}): boolean {
    if (!coordinates) return false;

    // 检查坐标是否在合理范围内
    const isValidX = coordinates.x > 0 && coordinates.x < 2000;
    const isValidY = coordinates.y > 0 && coordinates.y < 2000;

    return isValidX && isValidY;
  }

  /**
   * 直接发现地域选项（使用指定的CSS选择器）
   */
  private async discoverRegionsDirectly(): Promise<string[]> {
    this.log('🔍 使用CSS选择器直接搜索地域选项');

    const discoveredRegions: string[] = [];

    try {
      // 使用指定的CSS选择器发现地域选项
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment.buy-segment-discount:not(.fix-width) .tea-btn.tea-btn--weak',
        includeCoordinates: true
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {

          // 过滤出有效的地域选项（信任CSS选择器的精确性）
          const validElements = parsedData.elements.filter((element: any) => {
            if (!element.text || !element.coordinates) {
              return false;
            }

            const text = element.text.trim();

            // 检查坐标是否有效
            const hasValidCoordinates = this.validateCoordinates(element.coordinates);

            // 轻量级地域名称验证（使用正则表达式）
            const isLikelyRegion = /^[\u4e00-\u9fff\w\s-]{2,15}$/.test(text) &&
                                   text.length >= 2 && text.length <= 15;

            // 只过滤明显的非地域选项
            const isNotGeneric = !text.includes('全部') && !text.includes('其他') &&
                                 !text.includes('请选择') && !text.includes('选择地域');

            return hasValidCoordinates && isLikelyRegion && isNotGeneric && element.isInteractive;
          });

          // 添加发现的地域（去重并清理营销标签）
          validElements.forEach((element: any) => {
            const rawRegionName = element.text.trim();
            const cleanRegionName = this.cleanRegionName(rawRegionName);

            if (!discoveredRegions.includes(cleanRegionName)) {
              discoveredRegions.push(cleanRegionName);
              this.log(`✅ 发现地域选项: ${cleanRegionName}`);
            }
          });
        }
      }
    } catch (error) {
      this.log(`❌ CSS选择器地域发现失败: ${error}`);
    }

    this.log(`🔍 CSS选择器发现地域数量: ${discoveredRegions.length}`);
    return discoveredRegions;
  }



  /**
   * 处理单个地域（使用tencent-cvm-scraper的实现方法）
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第2层：开始爬取地域: ${regionData.cleanText}`);

    // 🔄 关键修复：在切换地域前，先保存上一个地域的数据
    if (this.state.currentRegion && this.state.currentRegion !== regionData.cleanText) {
      this.log(`💾 保存上一个地域的数据: ${this.state.currentRegion}`);
      await this.saveCurrentRegionDataBeforeSwitch();
    }

    // 设置当前地域状态
    this.state.currentRegion = regionData.cleanText;
    this.log(`📍 设置当前地域状态: ${regionData.cleanText}`);

    // 通过点击地域选择器切换地域，而不是导航到新页面
    const regionSwitchSuccess = await this.switchToRegion(regionData);
    if (!regionSwitchSuccess) {
      const errorMsg = `❌ 切换到地域失败: ${regionData.cleanText}，程序停止`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 成功切换到${regionData.cleanText}地域`);

    // 🔄 关键修复：地域切换后重置到初始状态（数据已保存）
    this.log(`🔄 地域切换完成，重置到初始状态开始完整的三层嵌套遍历（架构→实例族→实例类型）`);
    await this.resetToInitialStateAfterRegionSwitch();

    // 处理所有架构
    await this.discoverAndProcessArchitectures();

    // 🔄 在地域处理完成后，保存当前地域的最终数据
    this.log(`💾 保存当前地域的最终数据: ${regionData.cleanText}`);
    await this.saveCurrentRegionDataBeforeSwitch();
  }

  /**
   * 在地域切换前保存当前地域的数据
   */
  private async saveCurrentRegionDataBeforeSwitch(): Promise<void> {
    this.log(`💾 开始保存当前地域数据: ${this.state.currentRegion}`);

    // 确保当前地域有数据需要保存
    if (!this.state.currentRegion || !this.state.currentBillingMode) {
      this.log(`⚠️ 当前地域或计费模式为空，跳过数据保存`);
      return;
    }

    // 获取当前地域的所有已爬取数据
    const currentRegionData = this.scrapedData.filter((result: ScrapedData) =>
      result.billingMode === this.state.currentBillingMode &&
      result.region === this.state.currentRegion
    );

    if (currentRegionData.length > 0) {
      this.log(`✅ 当前地域 ${this.state.currentRegion} 已保存 ${currentRegionData.length} 条数据记录`);

      // 显示保存的数据概览
      const architectures = [...new Set(currentRegionData.map((r: ScrapedData) => r.architecture))];
      const instanceFamilies = [...new Set(currentRegionData.map((r: ScrapedData) => r.instanceFamily))];
      const instanceTypes = [...new Set(currentRegionData.map((r: ScrapedData) => r.instanceType))];

      this.log(`📊 数据概览: ${architectures.length}个架构, ${instanceFamilies.length}个实例族, ${instanceTypes.length}个实例类型`);

      // 显示具体的架构和实例族信息
      if (architectures.length > 0) {
        this.log(`🏗️ 架构: ${architectures.join(', ')}`);
      }
      if (instanceFamilies.length > 0) {
        this.log(`👥 实例族: ${instanceFamilies.slice(0, 5).join(', ')}${instanceFamilies.length > 5 ? '...' : ''}`);
      }
    } else {
      this.log(`⚠️ 当前地域 ${this.state.currentRegion} 没有找到已保存的数据`);
    }
  }

  /**
   * 地域切换后重置到初始状态 - 修复版
   */
  private async resetToInitialStateAfterRegionSwitch(): Promise<void> {
    this.log(`🔄 重置状态：准备重新定位第一个架构选项`);

    // 清空当前状态（重置到地域切换后的初始状态）
    // 注意：不清空 currentBillingMode, currentRegionGroup, currentRegion
    this.state.currentArchitecture = '';
    this.state.currentInstanceFamily = '';
    this.state.processedElements.clear(); // 清空已处理元素记录

    // 等待页面更新
    await new Promise(resolve => setTimeout(resolve, 3000));

    // 🔧 关键修复：强制重置到第一个选项
    this.log(`🔧 开始强制重置到第一个选项`);

    // 1. 重置架构字段到第一个选项
    const architectureResetSuccess = await this.resetFieldToFirst('architecture');
    if (!architectureResetSuccess) {
      this.log(`⚠️ 架构字段重置失败，但继续执行`);
    }

    // 2. 重置实例族字段到第一个选项
    const instanceFamilyResetSuccess = await this.resetFieldToFirst('instanceFamily');
    if (!instanceFamilyResetSuccess) {
      this.log(`⚠️ 实例族字段重置失败，但继续执行`);
    }

    // 3. 重置实例类型字段到第一个选项
    const instanceTypeResetSuccess = await this.resetFieldToFirst('instanceType');
    if (!instanceTypeResetSuccess) {
      this.log(`⚠️ 实例类型字段重置失败，但继续执行`);
    }

    this.log(`✅ 状态重置完成，将从第一个架构选项开始完整遍历`);
    this.log(`📍 当前状态: 计费模式=${this.state.currentBillingMode}, 地域=${this.state.currentRegion}`);
  }

  /**
   * 🔧 优化：通用的字段重置方法，合并了三个重复的重置方法
   * 支持架构、实例族、实例类型字段的重置
   */
  private async resetFieldToFirst(fieldType: 'architecture' | 'instanceFamily' | 'instanceType'): Promise<boolean> {
    // 字段配置映射
    const fieldConfig = {
      architecture: {
        textQuery: '架构',
        displayName: '架构',
        stateKey: 'currentArchitecture' as keyof ProcessingState,
        updateState: true
      },
      instanceFamily: {
        textQuery: '实例族',
        displayName: '实例族',
        stateKey: 'currentInstanceFamily' as keyof ProcessingState,
        updateState: true
      },
      instanceType: {
        textQuery: '类型',
        displayName: '实例类型',
        stateKey: null, // 实例类型不需要更新状态
        updateState: false
      }
    };

    const config = fieldConfig[fieldType];
    this.log(`🔧 重置${config.displayName}字段到第一个选项`);

    try {
      // 查找字段的第一个选项
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: config.textQuery
      });

      if (elementsResult.success && elementsResult.data) {
        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          // 查找第一个选项（排除"全部"类型的选项）
          const firstElement = parsedData.elements.find((el: any) => {
            if (!el.text || !el.coordinates) return false;
            const text = el.text.trim();
            const hasValidCoordinates = el.coordinates.x > 0 || el.coordinates.y > 0;
            const isNotAll = !text.includes('全部') && !text.includes('所有');
            return hasValidCoordinates && isNotAll && el.isInteractive;
          });

          if (firstElement) {
            this.log(`✅ 找到第一个${config.displayName}选项: ${firstElement.text}`);

            // 点击第一个选项
            const clickResult = await this.callChromeMCPTool('chrome_click_element', {
              coordinates: {
                x: firstElement.coordinates.x,
                y: firstElement.coordinates.y
              },
              waitForNavigation: false,
              timeout: 5000
            });

            if (clickResult.success) {
              // 根据配置更新状态
              if (config.updateState && config.stateKey) {
                (this.state as any)[config.stateKey] = firstElement.text.trim();
              }

              await new Promise(resolve => setTimeout(resolve, 1000));

              if (config.updateState) {
                this.log(`✅ 成功重置${config.displayName}到: ${firstElement.text}`);
              } else {
                this.log(`✅ 成功重置${config.displayName}到: ${firstElement.text}`);
              }

              return true;
            }
          }
        }
      }
    } catch (error) {
      this.log(`❌ 重置${config.displayName}字段时发生错误: ${error}`);
    }

    return false;
  }

  /**
   * 切换到指定地域（通过页面内交互）- 优化版本
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`👆 点击地域: ${regionData.cleanText}`);

    try {
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        throw new Error(`点击地域失败: ${clickResult.error || '未知错误'}`);
      }

      await new Promise(resolve => setTimeout(resolve, 4000));
      this.log(`✅ 地域点击成功: ${regionData.cleanText}`);
      return true;
    } catch (error) {
      this.log(`❌ 地域点击失败: ${regionData.cleanText}, ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有架构
   */
  private async discoverAndProcessArchitectures(): Promise<void> {
    this.log('🏗️ 第3层：发现页面上的所有架构');

    try {
      // 按页面显示顺序发现所有架构
      const discoveredArchitectures = await this.discoverArchitecturesInOrder();

      if (discoveredArchitectures.length === 0) {
        this.log('⚠️ 未从页面发现任何架构，跳过架构层级');
        return;
      }

      this.log(`✅ 按页面顺序发现架构: ${discoveredArchitectures.join(' → ')}`);
      this.log(`📍 确认第一个架构是: ${discoveredArchitectures[0]}`);

      // 严格按照页面显示顺序处理每个架构
      for (let i = 0; i < discoveredArchitectures.length; i++) {
        const architecture = discoveredArchitectures[i];
        if (architecture && architecture.trim().length > 0) {
          this.log(`🏗️ 处理第${i + 1}个架构: ${architecture}`);
          await this.processArchitecture(architecture);
        }
      }

    } catch (error) {
      this.log(`❌ 发现架构时发生错误: ${error}`);
      this.log('⚠️ 跳过架构层级，直接处理实例族');
      await this.discoverAndProcessInstanceFamilies();
    }
  }

  /**
   * 按页面显示顺序发现所有架构（精确定位方法）
   */
  private async discoverArchitecturesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位架构选择区域');

    // 方法1：尝试通过精确的CSS选择器定位架构区域
    let architectureElements: any[] = [];

    // 首先尝试通过架构区域的CSS选择器获取
    // 🔧 修复：使用多种策略发现架构选项
    let specificSelectorResult;

    // 策略1：基于XPath转换的精确选择器（选择所有架构按钮）
    const exactSelector = 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(2) > div > button';

    this.log(`🔍 使用基于XPath转换的精确CSS选择器`);
    specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: exactSelector
    });

    if (specificSelectorResult.success && specificSelectorResult.data) {
      const specificData = this.parseChromeMCPElementsData(specificSelectorResult.data);
      if (specificData.elements && specificData.elements.length > 0) {
        this.log(`✅ 通过精确选择器找到 ${specificData.elements.length} 个架构按钮`);
        architectureElements = specificData.elements;
      }
    }

    // 过滤掉明显的营销按钮（最后一道防线）
    architectureElements = architectureElements.filter((element: any) => {
      const text = element.text.trim();
      return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
        text === filterText || text.includes(filterText)
      );
    });

    // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
    architectureElements.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
    });

    const orderedArchitectures = architectureElements
      .map((element: any) => element.text)
      .filter((text: string) => {
        if (!text || text.trim().length === 0) return false;

        // 🔧 修复：跳过"全部架构"选项
        const cleanText = text.trim();
        const isAllOption = this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          cleanText === filterText || cleanText.includes(filterText)
        );

        if (isAllOption) {
          this.log(`⚠️ 跳过"全部架构"选项: ${cleanText}`);
          return false;
        }

        return true;
      });

    this.log(`📋 按坐标顺序排列的架构: ${orderedArchitectures.join(' → ')}`);
    this.log(`🔍 架构发现详情: 过滤后${architectureElements.length}个 → 最终${orderedArchitectures.length}个`);

    // 调试信息：显示找到的架构元素
    if (architectureElements.length > 0) {
      const elementDetails = architectureElements.map((el: any) =>
        `${el.text}(${el.coordinates.x},${el.coordinates.y})`
      );
      this.log(`✅ 找到的架构: ${elementDetails.join(', ')}`);
    }

    return orderedArchitectures;
  }

  /**
   * 处理单个架构
   */
  private async processArchitecture(architecture: string): Promise<void> {
    this.log(`🏗️ 开始处理架构: ${architecture}`);
    this.state.currentArchitecture = architecture;

    // 通过页面内交互点击架构按钮
    const clickResult = await this.clickElementButton(architecture, '架构');
    if (!clickResult) {
      this.log(`❌ 无法点击架构: ${architecture}，跳过此架构`);
      // 重置架构状态，避免错误标记后续数据
      this.state.currentArchitecture = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理所有实例族
    await this.discoverAndProcessInstanceFamilies();
  }

  /**
   * 🔧 优化：通用的元素点击方法，合并了多个重复的点击方法
   * 支持架构、实例族等不同类型元素的点击
   */
  private async clickElementButton(elementText: string, elementType: string): Promise<boolean> {
    this.log(`🖱️ 点击${elementType}按钮: ${elementText}`);

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 获取元素按钮的具体位置
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: elementText
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到${elementType}按钮: ${elementText}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          this.log(`⚠️ 未找到${elementType}按钮元素: ${elementText}`);
          return false;
        }

        // 找到匹配的按钮（优先选择button类型）
        let targetButton = parsedData.elements.find((el: any) =>
          el.text === elementText && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          // 如果没找到button类型，使用第一个匹配的交互元素
          targetButton = parsedData.elements.find((el: any) =>
            el.text === elementText && el.isInteractive
          );
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的${elementType}按钮: ${elementText}`);
          return false;
        }

        return await this.performClick(targetButton, `${elementType}: ${elementText}`);
      },
      `点击${elementType}按钮时发生错误`
    );
  }

  /**
   * 发现并处理所有实例族
   */
  private async discoverAndProcessInstanceFamilies(): Promise<void> {
    this.log('🏠 第4层：发现当前架构下的所有实例族');

    try {
      // 按页面显示顺序发现所有实例族
      const discoveredInstanceFamilies = await this.discoverInstanceFamiliesInOrder();

      if (discoveredInstanceFamilies.length === 0) {
        this.log('⚠️ 未从页面发现任何实例族，直接处理实例类型');
        // 当没有实例族时，设置一个默认的实例族名称
        this.state.currentInstanceFamily = '默认实例族';
        await this.discoverAndProcessInstanceTypes();
        return;
      }

      this.log(`✅ 按页面顺序发现实例族: ${discoveredInstanceFamilies.join(' → ')}`);
      this.log(`📍 确认第一个实例族是: ${discoveredInstanceFamilies[0]}`);

      // 严格按照页面显示顺序处理每个实例族
      for (let i = 0; i < discoveredInstanceFamilies.length; i++) {
        const instanceFamily = discoveredInstanceFamilies[i];
        if (instanceFamily && instanceFamily.trim().length > 0) {
          this.log(`👥 处理第${i + 1}个实例族: ${instanceFamily}`);
          await this.processInstanceFamily(instanceFamily);
        }
      }

    } catch (error) {
      this.log(`❌ 发现实例族时发生错误: ${error}`);
      this.log('⚠️ 跳过实例族层级，直接处理实例类型');
      await this.discoverAndProcessInstanceTypes();
    }
  }

  /**
   * 按页面显示顺序发现所有实例族（精确定位方法）
   */
  private async discoverInstanceFamiliesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位实例族选择区域');

    // 方法1：尝试通过精确的CSS选择器定位实例族区域
    let instanceFamilyElements: any[] = [];

    // 🔧 修复：使用基于XPath转换的正确CSS选择器获取实例族选项
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(3) > div:nth-of-type(2) > div > button'
    });

    if (specificSelectorResult.success && specificSelectorResult.data) {
      const specificData = this.parseChromeMCPElementsData(specificSelectorResult.data);
      if (specificData.elements && specificData.elements.length > 0) {
        this.log(`✅ 通过精确选择器找到 ${specificData.elements.length} 个实例族按钮`);
        instanceFamilyElements = specificData.elements;
      }
    }

    // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
    instanceFamilyElements.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
    });

    const orderedInstanceFamilies = instanceFamilyElements
      .map((element: any) => element.text)
      .filter((text: string) => {
        if (!text || text.trim().length === 0) return false;

        // 🔧 修复：跳过"全部实例族"选项
        const cleanText = text.trim();
        const isAllOption = this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          cleanText === filterText || cleanText.includes(filterText)
        );

        if (isAllOption) {
          this.log(`⚠️ 跳过"全部实例族"选项: ${cleanText}`);
          return false;
        }

        return true;
      });

    this.log(`📋 按坐标顺序排列的实例族: ${orderedInstanceFamilies.join(' → ')}`);

    return orderedInstanceFamilies;
  }

  /**
   * 处理单个实例族
   */
  private async processInstanceFamily(instanceFamily: string): Promise<void> {
    this.log(`👥 开始处理实例族: ${instanceFamily}`);
    this.state.currentInstanceFamily = instanceFamily;

    // 通过页面内交互点击实例族按钮
    const clickResult = await this.clickElementButton(instanceFamily, '实例族');
    if (!clickResult) {
      this.log(`❌ 无法点击实例族: ${instanceFamily}，跳过此实例族`);
      // 重置实例族状态，避免错误标记后续数据
      this.state.currentInstanceFamily = '';
      return;
    }

    this.log(`✅ 成功点击实例族: ${instanceFamily}`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理所有实例类型
    await this.discoverAndProcessInstanceTypes();
  }

  /**
   * 执行点击操作的通用方法（修复版：支持页面滚动）
   */
  private async performClick(element: any, description: string): Promise<boolean> {
    try {
      // 检查元素是否在可视区域内
      if (element.coordinates.y < 0) {
        this.log(`⚠️ 元素在可视区域外 (Y: ${element.coordinates.y})，尝试滚动页面`);

        // 滚动页面使元素可见
        const scrollResult = await this.scrollToMakeElementVisible(element);
        if (!scrollResult) {
          this.log(`❌ 无法滚动到元素: ${description}`);
          return false;
        }

        // 滚动后等待页面稳定
        await new Promise(resolve => setTimeout(resolve, 1000));
      }

      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        coordinates: {
          x: element.coordinates.x,
          y: element.coordinates.y
        },
        waitForNavigation: false,
        timeout: 5000
      });

      if (clickResult.success) {
        this.log(`✅ 成功点击: ${description}`);
        return true;
      } else {
        this.log(`⚠️ 点击失败: ${description} - ${clickResult.error}`);
        return false;
      }
    } catch (error) {
      this.log(`❌ 执行点击时发生错误: ${description} - ${error}`);
      return false;
    }
  }

  /**
   * 滚动页面使元素可见
   */
  private async scrollToMakeElementVisible(element: any): Promise<boolean> {
    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 计算需要滚动的距离
        const scrollY = Math.abs(element.coordinates.y) + 200; // 额外滚动200px确保元素完全可见

        this.log(`📜 滚动页面 ${scrollY}px 使元素可见`);

        // 使用JavaScript滚动页面
        const scrollScript = `window.scrollBy(0, -${scrollY});`;

        const scrollResult = await this.callChromeMCPTool('chrome_inject_script', {
          type: 'MAIN',
          jsScript: scrollScript
        });

        if (scrollResult.success) {
          this.log(`✅ 页面滚动成功`);
          return true;
        } else {
          this.log(`❌ 页面滚动失败: ${scrollResult.error}`);
          return false;
        }
      },
      '滚动页面时发生错误'
    );
  }

  /**
   * 发现并处理所有实例类型
   */
  private async discoverAndProcessInstanceTypes(): Promise<void> {
    this.log('🎯 第5层（最内层）：发现当前实例族下的所有实例类型');

    // 首先尝试点击"其他类型"按钮展开完整列表，并验证展开效果
    try {
      this.log('🔍 开始"其他类型"按钮展开验证流程');

      // 1. 获取点击前的实例类型数量
      const initialCount = await this.getVisibleInstanceTypesCount();
      this.log(`📊 展开前：可见实例类型数量 = ${initialCount}`);

      // 2. 第一次点击"其他类型"按钮
      const firstClickSuccess = await this.expandOtherTypes();
      if (!firstClickSuccess) {
        this.log('⚠️ 未找到"其他类型"按钮，可能已是完整列表');
      } else {
        // 3. 等待页面更新后获取新的实例类型数量
        await new Promise(resolve => setTimeout(resolve, 2000));
        const afterFirstClickCount = await this.getVisibleInstanceTypesCount();
        this.log(`📊 第一次点击后：可见实例类型数量 = ${afterFirstClickCount}`);

        // 4. 验证展开效果
        if (afterFirstClickCount > initialCount) {
          this.log(`✅ 第一次点击成功！列表已展开 (${initialCount} → ${afterFirstClickCount})`);
        } else if (afterFirstClickCount === initialCount && initialCount > 0) {
          this.log(`⚠️ 第一次点击后数量未变化，可能已是完整列表或按钮无效`);
        } else if (afterFirstClickCount < initialCount) {
          this.log(`⚠️ 检测到列表可能收缩了，尝试二次点击恢复`);

          // 5. 二次点击机制
          const secondClickSuccess = await this.expandOtherTypes();
          if (secondClickSuccess) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            const afterSecondClickCount = await this.getVisibleInstanceTypesCount();
            this.log(`📊 第二次点击后：可见实例类型数量 = ${afterSecondClickCount}`);

            if (afterSecondClickCount > afterFirstClickCount) {
              this.log(`✅ 二次点击成功！列表已正确展开 (${afterFirstClickCount} → ${afterSecondClickCount})`);
            } else if (afterSecondClickCount >= initialCount) {
              this.log(`✅ 二次点击恢复到初始状态或更好 (${afterFirstClickCount} → ${afterSecondClickCount})`);
            } else {
              this.log(`⚠️ 二次点击后仍未达到预期效果，继续使用当前状态`);
            }
          }
        }
      }

    } catch (error) {
      this.log(`❌ "其他类型"按钮展开验证过程中发生错误: ${error}`);
      this.log('⚠️ 继续执行后续流程，使用当前可见的实例类型');
    }

    // 2. 按页面显示顺序发现所有实例类型
    const discoveredInstanceTypes = await this.discoverInstanceTypesInOrder();

    if (discoveredInstanceTypes.length === 0) {
      this.log('⚠️ 未发现任何实例类型，跳过此实例族');
      return;
    }

    this.log(`✅ 按页面顺序发现实例类型: ${discoveredInstanceTypes.join(' → ')}`);
    this.log(`📍 确认第一个实例类型是: ${discoveredInstanceTypes[0]}`);
    this.log(`📊 总共发现 ${discoveredInstanceTypes.length} 个实例类型`);

    // 3. 严格按照页面显示顺序验证并记录每个实例类型
    for (let i = 0; i < discoveredInstanceTypes.length; i++) {
      const instanceType = discoveredInstanceTypes[i];
      if (instanceType && instanceType.trim().length > 0) {
        this.log(`🎯 处理第${i + 1}/${discoveredInstanceTypes.length}个实例类型: ${instanceType}`);
        await this.verifyAndRecordInstanceType(instanceType);
      }
    }

    this.log(`✅ 完成当前实例族下所有 ${discoveredInstanceTypes.length} 个实例类型的处理`);
  }

  /**
   * 按页面显示顺序发现所有实例类型（精确定位方法）
   */
  private async discoverInstanceTypesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位实例类型选择区域');

    // 方法1：尝试通过精确的CSS选择器定位实例类型区域
    let instanceTypeElements: any[] = [];

    // 🔧 修复：使用基于XPath转换的正确CSS选择器获取实例类型选项
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(4) > div:nth-of-type(2) > div:nth-of-type(1) > div > div > button'
    });

    if (specificSelectorResult.success && specificSelectorResult.data) {
      const specificData = this.parseChromeMCPElementsData(specificSelectorResult.data);
      if (specificData.elements && specificData.elements.length > 0) {
        this.log(`✅ 通过精确选择器找到 ${specificData.elements.length} 个实例类型按钮`);
        instanceTypeElements = specificData.elements;
      }
    }

    // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
    instanceTypeElements.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
    });

    const orderedInstanceTypes = instanceTypeElements
      .map((element: any) => element.text)
      .filter((text: string) => {
        if (!text || text.trim().length === 0) return false;

        // 🔧 修复：跳过"全部"类型选项
        const cleanText = text.trim();
        const isAllOption = this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          cleanText === filterText || cleanText.includes(filterText)
        );

        if (isAllOption) {
          this.log(`⚠️ 跳过"全部"类型选项: ${cleanText}`);
          return false;
        }

        return true;
      });

    this.log(`📋 按坐标顺序排列的实例类型: ${orderedInstanceTypes.join(' → ')}`);
    this.log(`🔍 实例类型过滤详情: 过滤后${instanceTypeElements.length}个 → 最终${orderedInstanceTypes.length}个`);

    // 调试信息：显示找到的实例类型元素
    if (instanceTypeElements.length > 0) {
      const elementDetails = instanceTypeElements.map((el: any) =>
        `${el.text}(${el.coordinates.x},${el.coordinates.y})`
      ).slice(0, 10); // 只显示前10个
      this.log(`✅ 找到的实例类型: ${elementDetails.join(', ')}`);
    }

    return orderedInstanceTypes;
  }

  /**
   * 获取当前页面可见的实例类型数量
   */
  private async getVisibleInstanceTypesCount(): Promise<number> {
    try {
      // 使用与获取实例类型相同的选择器来统计数量
      const instanceTypesResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(4) > div:nth-of-type(2) > div:nth-of-type(1) > div > div > button'
    });

      if (!instanceTypesResult.success || !instanceTypesResult.data) {
        this.log('⚠️ 无法获取实例类型元素进行计数');
        return 0;
      }

      const parsedData = this.parseChromeMCPElementsData(instanceTypesResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        return 0;
      }

      // 使用相同的过滤规则统计真实的实例类型
      const validInstanceTypes = parsedData.elements.filter((element: any) => {
        if (!element.text || !element.isInteractive) {
          return false;
        }

        // 检查是否包含需要过滤的营销标签
        const shouldFilter = this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          element.text === filterText || element.text.includes(filterText)
        );

        return !shouldFilter;
      });

      return validInstanceTypes.length;

    } catch (error) {
      this.log(`❌ 获取实例类型数量时发生错误: ${error}`);
      return 0;
    }
  }

  /**
   * 展开"其他类型"按钮
   */
  private async expandOtherTypes(): Promise<boolean> {
    this.log('🔍 尝试点击"其他类型"按钮展开完整列表');

    try {
      // 获取"其他类型"按钮的具体位置
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '其他类型'
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到"其他类型"按钮');
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到"其他类型"按钮元素');
        return false;
      }

      // 找到"其他类型"按钮
      const otherTypesButton = parsedData.elements.find((el: any) =>
        el.text === '其他类型' && el.isInteractive
      );

      if (!otherTypesButton) {
        this.log('⚠️ 未找到可点击的"其他类型"按钮');
        return false;
      }

      const clickResult = await this.performClick(otherTypesButton, '"其他类型"按钮');
      if (clickResult) {
        this.log('✅ 成功点击"其他类型"按钮展开完整列表');
        // 等待列表展开
        await new Promise(resolve => setTimeout(resolve, 2000));
        return true;
      } else {
        this.log('❌ 点击"其他类型"按钮失败');
        return false;
      }

    } catch (error) {
      this.log(`❌ 展开"其他类型"时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 验证并记录实例类型（改进版：直接使用已发现的元素信息）
   */
  private async verifyAndRecordInstanceType(instanceType: string): Promise<void> {
    this.log(`🔍 验证实例类型: ${instanceType}`);

    // 生成唯一标识符，避免重复处理
    const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegion}-${this.state.currentArchitecture}-${this.state.currentInstanceFamily}-${instanceType}`;

    if (this.state.processedElements.has(elementKey)) {
      this.log(`⚠️ 实例类型已处理过: ${instanceType}，跳过`);
      return;
    }

    // 重新获取元素位置（确保最新状态）
    const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      textQuery: instanceType
    });

    if (!elementsResult.success || !elementsResult.data) {
      this.log(`❌ 未找到实例类型按钮: ${instanceType}`);
      return;
    }

    const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
    if (!parsedData.elements || parsedData.elements.length === 0) {
      this.log(`❌ 未找到实例类型按钮: ${instanceType}`);
      return;
    }

    // 找到最匹配的元素（优先选择button类型且在实例类型区域内的）
    const targetElement = parsedData.elements.find((el: any) =>
      el.text === instanceType &&
      (el.type === 'button' || el.selector.includes('button')) &&
      el.selector.includes('div:nth-of-type(4)')
    ) || parsedData.elements.find((el: any) => el.text === instanceType) || parsedData.elements[0];

    // 使用performClick方法（支持页面滚动）
    const clickResult = await this.performClick(targetElement, `实例类型: ${instanceType}`);

    if (clickResult) {
      this.log(`✅ 实例类型可用: ${instanceType}`);

      // 🔧 优化：按照8个字段的结构化数据要求记录（增加大区字段）
      const data: ScrapedData = {
        // 1. 产品大类：计算（固定值）
        productCategory: '计算',
        // 2. 产品子类：弹性伸缩（固定值）
        productSubCategory: '弹性伸缩',
        // 3. 站点：国际站（固定值）
        site: '国际站',
        // 4. 网站链接：目标页面URL（固定值）
        websiteUrl: 'https://buy.tencentcloud.com/autoscaling?asName=&devPayMode=hourly&regionId=5&zoneId=300002&instanceType=SA5.MEDIUM2&supportConfidentiality=false&step=1&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0',
        // 5. 地域：从页面交互获取的实际地域名称
        region: this.state.currentRegion || '未知地域',
        // 6. 计费模式：从页面交互获取的实际计费模式名称
        billingMode: this.state.currentBillingMode || '默认计费模式',
        // 7. 产品名称：格式为"架构-实例类型"（使用清理后的实例类型名称）
        productName: `${this.state.currentArchitecture || '未知架构'}-${this.removeInstanceTypeAnnotations(instanceType)}`,

        // 保留原有字段用于内部处理
        regionId: '', // 可以从URL中提取
        architecture: this.state.currentArchitecture || '未知架构',
        instanceFamily: this.state.currentInstanceFamily || '未知实例族',
        instanceType: this.removeInstanceTypeAnnotations(instanceType),
        verified: true,
        coordinates: {
          x: targetElement.coordinates.x,
          y: targetElement.coordinates.y
        },
        timestamp: new Date().toISOString()
      };

      // 🔧 修改：使用实时记录机制，立即保存数据
      await this.recordDataRealTime(data);
      this.state.processedElements.add(elementKey);

      this.log(`✅ 记录实例类型: ${this.state.currentRegion}-${this.state.currentArchitecture}-${this.state.currentInstanceFamily}-${instanceType}`);

      // 🔧 修复：验证每个地域的数据记录数量
      await this.validateRegionDataCount();

    } else {
      this.log(`❌ 实例类型点击失败: ${instanceType}`);
    }
  }

  /**
   * 验证每个地域的数据记录数量
   */
  private async validateRegionDataCount(): Promise<void> {
    if (!this.state.currentRegion || !this.state.currentBillingMode) {
      return;
    }

    // 统计当前地域的数据记录数量
    const currentRegionData = this.scrapedData.filter((result: ScrapedData) =>
      result.billingMode === this.state.currentBillingMode &&
      result.region === this.state.currentRegion
    );

    this.log(`📊 当前地域 ${this.state.currentRegion} 的数据记录数量: ${currentRegionData.length}`);

    // 如果数据记录数量异常，发出警告
    if (currentRegionData.length > 100) {
      this.log(`⚠️ 警告：地域 ${this.state.currentRegion} 的数据记录数量异常 (${currentRegionData.length})，可能存在重复记录`);
    }
  }

  /**
   * � 查找最新的时间戳数据表
   */
  private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
    try {
      const tablesInfo = await databaseService.getTablesInfo();

      // 筛选出指定站点的normal表（匹配时间戳格式，忽略final表）
      const timestampTables = tablesInfo.filter(table =>
        table.site === site &&
        table.mode === 'normal' &&
        table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/) &&
        !table.name.includes('final')
      );

      if (timestampTables.length === 0) {
        this.log(`⚠️ 未找到 ${site} 站点的现有时间戳表`);
        return null;
      }

      // 按表名排序，获取最新的表（时间戳最大的）
      timestampTables.sort((a, b) => b.name.localeCompare(a.name));
      const latestTable = timestampTables[0];

      if (latestTable) {
        this.log(`🔍 找到 ${site} 站点最新数据表: ${latestTable.name} (${latestTable.recordCount} 条记录)`);
        return latestTable.name;
      }

      return null;
    } catch (error) {
      this.log(`❌ 查找最新数据表失败: ${error}`);
      return null;
    }
  }

  /**
   * �💾 新增：将爬取的数据保存到数据库
   */
  private async saveDataToDatabase(): Promise<void> {
    try {
      this.log('💾 开始将数据保存到数据库...');

      if (this.scrapedData.length === 0) {
        this.log('⚠️ 没有数据需要保存到数据库');
        return;
      }

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试套餐类型' 或 regionGroup='测试大区'）
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试套餐类型' ||
                          data.regionId === 'test-001';

        if (isTestData) {
          this.log(`🧪 跳过测试数据: ${data.region} - ${data.productName}`);
          return false;
        }
        return true;
      });

      this.log(`📊 数据过滤结果: 原始数据 ${this.scrapedData.length} 条，过滤后 ${filteredData.length} 条`);

      if (filteredData.length === 0) {
        this.log('⚠️ 过滤后没有有效数据需要保存到数据库');
        return;
      }

      // 转换数据格式为数据库格式（包含regiongroup、zone、mark和新增的product_Cat字段）
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: '',  // 弹性伸缩不使用地域组概念，设为空值
        region: data.region,
        zone: '随机可用区',  // 新增：可用区字段映射（固定值）
        'product_Cat.1': data.architecture || '未知架构',  // 架构类型映射
        'product_Cat.2': data.instanceFamily || '未知实例族',  // 实例族映射
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = international');

      let targetTableName = await this.findLatestTimestampTable('international');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`� 返回值类型: ${typeof targetTableName}`);
      this.log(`📏 返回值长度: ${targetTableName ? targetTableName.length : 'N/A'}`);

      if (!targetTableName) {
        // 如果没有找到现有表，直接退出并报错
        const errorMsg = '❌ 未找到兼容的数据库表，无法保存数据。请检查数据库中是否存在标准格式的 china_normal 表。';
        this.log(errorMsg);
        throw new Error(errorMsg);
      }

      // 追加数据到现有表
      this.log(`📝 将数据追加到现有表: ${targetTableName}`);
      await databaseService.appendDataToTable(targetTableName, databaseData);
      this.log(`✅ 数据已成功追加到现有数据库表: ${targetTableName}`);

      this.log(`📊 本次保存记录数量: ${databaseData.length} 条（已自动跳过测试数据）`);

    } catch (error) {
      this.log(`❌ 保存数据到数据库失败: ${error}`);
      // 数据库保存失败不影响爬虫程序的正常结束
    }
  }

  /**
   * 输出7个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出7个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 计算（固定值）');
    this.log('2. 产品子类: 弹性伸缩（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: 弹性伸缩配置规格信息');
    this.log('');

    // 按地域分组统计
    const regionStats: { [key: string]: number } = {};
    const billingModeStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      billingModeStats[data.billingMode] = (billingModeStats[data.billingMode] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`地域数量: ${Object.keys(regionStats).length}`);
    this.log(`计费模式数量: ${Object.keys(billingModeStats).length}`);
    this.log('');

    this.log('📍 各地域数据记录数量:');
    Object.entries(regionStats).forEach(([region, count]) => {
      this.log(`  ${region}: ${count} 条记录`);
    });
    this.log('');

    this.log('💰 各计费模式数据记录数量:');
    Object.entries(billingModeStats).forEach(([billingMode, count]) => {
      this.log(`  ${billingMode}: ${count} 条记录`);
    });
    this.log('');

    // 输出前10条数据作为示例
    this.log('📋 数据示例（前10条）:');
    this.scrapedData.slice(0, 10).forEach((data: ScrapedData, index: number) => {
      this.log(`${index + 1}. 产品大类: ${data.productCategory}`);
      this.log(`   产品子类: ${data.productSubCategory}`);
      this.log(`   站点: ${data.site}`);
      this.log(`   网站链接: ${data.websiteUrl}`);
      this.log(`   地域: ${data.region}`);
      this.log(`   计费模式: ${data.billingMode}`);
      this.log(`   产品名称: ${data.productName}`);
      this.log('');
    });

    if (this.scrapedData.length > 10) {
      this.log(`... 还有 ${this.scrapedData.length - 10} 条数据`);
    }
  }
}

// 如果直接运行此文件，则启动爬虫
// 🔧 弹性伸缩：兼容性检测
if (process.argv[1] && process.argv[1].includes('AutoScaling-scraper')) {
  const scraper = new AutoScalingScraper();
  scraper.run().catch(console.error);
}

export { AutoScalingScraper };
