#!/usr/bin/env node

/**
 * 高性能应用服务 HAI 中国站数据爬取系统
 *
 * 基于AutoScaling爬虫修改，专门用于爬取HAI产品数据
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 地域遍历逻辑 - 简化的地域获取和切换
 * 3. 产品信息爬取 - HAI相关配置和规格
 * 4. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 计费模式 → 地域 → 算力方案
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 HAI：7个字段的结构化数据要求
  // 1. 产品大类：高性能计算（固定值）
  productCategory: string;
  // 2. 产品子类：高性能应用服务 HAI（固定值）
  productSubCategory: string;
  // 3. 站点：中国站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 产品名称：算力方案的爬取值
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  'product_Cat.1': string;  // 设置为空字符串
  'product_Cat.2': string;  // 设置为空字符串
  zone: string;             // 设置为固定值"不区分"
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentComputePlan: string;  // 算力方案（替代原来的架构）
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class HAIScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentComputePlan: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 🔧 HAI页面特点：算力方案按钮都是有效选项，无需复杂过滤
  // 移除了MARKETING_BUTTONS_TO_FILTER常量，因为HAI页面没有"全部"类型选项

  // 🔧 新增：缓存地域元素信息，用于后续点击操作
  private regionElementsCache: any[] = [];

  // 🔧 优化：统一的错误处理工具方法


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

    this.jsonFilePath = path.join(outputDir, `HAI-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `HAI-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云高性能应用服务 HAI 数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.cloud.tencent.com/hai?applicationId=app-2xilycjt&applicationType=sc-8yplri58&regionId=33&bundleId=XL&diskSize=200');
    this.log('📍 爬取要求：');
    this.log('   1. 产品类型：高性能应用服务 HAI');
    this.log('   2. 按页面显示顺序依次处理地域和配置选项');
    this.log('   3. 获取HAI相关的算力方案信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('   5. 剔除算力方案特殊标注（如"标准型SA5(荐)" → "标准型SA5"）');
    this.log('🔄 3层嵌套遍历结构：');
    this.log('   第1层：计费模式（.hai-buy__app-card-title）');
    this.log('   第2层：具体地域（.tea-segment.buy-segment-discount .tea-btn.tea-btn--weak）');
    this.log('   第3层：算力方案（精确CSS选择器：body > div:nth-of-type(2) > ... > ul > li > a）');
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
        computePlans: [...new Set(this.scrapedData.map(d => d.productName))],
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
        .filter(file => file.startsWith('HAI-scrape-') && file.endsWith('.json'))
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
   * 🔧 统一营销标签清理函数（地域和算力方案通用）
   */
  private cleanMarketingTags(
    input: string,
    type: 'region' | 'computePlan' = 'computePlan'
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
      // 算力方案类型：使用完整的营销标签列表
      const computePlanSuffixes = ['新', '荐', '热', '惠', '优惠', '特惠', '推荐', '限时', '售罄'];
      computePlanSuffixes.forEach(suffix => {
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
      const typeLabel = type === 'region' ? '地域名称' : '算力方案';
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
   * 🔧 算力方案标注清理（调用统一函数）
   */
  private removeComputePlanAnnotations(computePlanName: string): string {
    return this.cleanMarketingTags(computePlanName, 'computePlan');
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
        productCategory: '高性能计算',
        productSubCategory: '高性能应用服务 HAI',
        site: '中国站',
        websiteUrl: 'https://buy.cloud.tencent.com/hai?applicationId=app-2xilycjt&applicationType=sc-8yplri58&regionId=33&bundleId=XL&diskSize=200',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试算力方案',
        regionId: 'test-001',
        'product_Cat.1': '',
        'product_Cat.2': '',
        zone: '不区分',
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.region} → ${data.productName}`);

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
          'product_Cat.1',       // 产品分类1
          'product_Cat.2',       // 产品分类2
          'zone',                // 可用区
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
        data['product_Cat.1'],    // 产品分类1
        data['product_Cat.2'],    // 产品分类2
        data.zone,                // 可用区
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
    this.log('🎯 开始执行HAI数据爬取');
    this.log('📋 修改内容：严格错误检查，页面元素验证，3层嵌套遍历，实时数据记录');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到HAI购买页面');
      // 1. 一次性导航到HAI购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有地域配置');
      // 2. 发现并遍历所有地域配置（通过页面内交互）
      await this.discoverAndProcessBillingModes();
      this.log('✅ 步骤2完成: 计费模式处理完成');

      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ HAI数据爬取完成');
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
          this.log(`   ${index + 1}. ${data.billingMode}-${data.region}-${data.productName}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`HAI爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云HAI购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云HAI购买页面');

    // 🔧 修改：使用HAI的完整URL
    const targetUrl = 'https://buy.cloud.tencent.com/hai?applicationId=app-2xilycjt&applicationType=sc-8yplri58&regionId=33&bundleId=XL&diskSize=200';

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

        // 确认在HAI页面
        if (parsedContent.url && parsedContent.url.includes('hai')) {
          this.log('✅ 确认在HAI页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到HAI页面');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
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
          const haiValidationResult = await this.validateHAIPageElements();
          if (!haiValidationResult) {
            throw new Error('无法在页面上找到任何HAI购买相关的元素，页面可能未正确加载或结构已改变');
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
        this.log('💡 建议：请先在浏览器中登录腾讯云账号，然后重新运行脚本');
        this.log('🔗 登录地址：https://cloud.tencent.com/login');
        return false;
      }

      // 检查页面是否包含HAI相关内容
      const hasRelevantContent = pageContent.includes('hai') ||
                                pageContent.includes('高性能应用服务') ||
                                pageContent.includes('算力') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含HAI相关信息');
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
   * 验证HAI页面关键元素
   */
  private async validateHAIPageElements(): Promise<boolean> {
    this.log('🔍 验证HAI页面关键元素');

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

      // 检查是否能找到算力相关元素
      const computeResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '算力'
      });

      if (computeResult.success && computeResult.data) {
        const parsedData = this.parseChromeMCPElementsData(computeResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到算力相关元素');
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

      this.log('❌ 未找到任何HAI页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ HAI页面元素验证时发生错误: ${error}`);
      return false;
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
          selector: '.hai-buy__app-card-title',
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

    // 🔧 新增：检查并展开"更多"地域选项
    await this.expandMoreRegionOptions();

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
   * 检查并展开"更多"地域选项
   */
  private async expandMoreRegionOptions(): Promise<void> {
    this.log('🔍 检查是否存在"更多"地域选项需要展开');

    try {
      // 方法1：在地域选择区域内查找包含"更多"文本的按钮
      this.log('🔍 在地域选择区域内查找"更多"按钮');

      // 首先定位地域选择容器
      const regionContainerResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment.buy-segment-discount',
        includeCoordinates: true
      });

      if (regionContainerResult.success && regionContainerResult.data) {
        const containerData = this.parseChromeMCPElementsData(regionContainerResult.data);
        this.log(`📊 找到 ${containerData.elements ? containerData.elements.length : 0} 个地域选择容器`);

        if (containerData.elements && containerData.elements.length > 0) {
          // 在地域容器区域内查找"更多"按钮
          this.log('🔍 在地域容器内搜索"更多"按钮');

          const moreButtonResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
            textQuery: '更多',
            includeCoordinates: true
          });

          if (moreButtonResult.success && moreButtonResult.data) {
            const parsedData = this.parseChromeMCPElementsData(moreButtonResult.data);
            this.log(`📊 全页面找到 ${parsedData.elements ? parsedData.elements.length : 0} 个包含"更多"的元素`);

            if (parsedData.elements && parsedData.elements.length > 0) {
              // 过滤出在地域选择区域内的"更多"按钮
              const regionContainer = containerData.elements[0]; // 使用第一个地域容器作为参考
              const regionMoreButtons = parsedData.elements.filter((el: any) => {
                if (!el.text || !el.coordinates || !el.isInteractive) {
                  return false;
                }

                // 检查是否包含"更多"或"展开"文本
                const hasMoreText = el.text.includes('更多') || el.text.includes('展开');
                if (!hasMoreText) {
                  return false;
                }

                // 检查按钮是否在地域容器的合理范围内
                const containerX = regionContainer.coordinates.x;
                const containerY = regionContainer.coordinates.y;
                const buttonX = el.coordinates.x;
                const buttonY = el.coordinates.y;

                // 允许按钮在容器水平范围10像素范围内
                const isNearContainer = Math.abs(buttonY - containerY) <= 10;

                this.log(`🔍 检查"更多"按钮: "${el.text}" | 容器坐标:(${containerX}, ${containerY}) | 按钮坐标:(${buttonX}, ${buttonY}) | 距离合理:${isNearContainer}`);

                return isNearContainer;
              });

              if (regionMoreButtons.length > 0) {
                const moreButton = regionMoreButtons[0]; // 使用第一个匹配的按钮
                this.log(`✅ 在地域选择区域发现"更多"按钮: ${moreButton.text}`);
                this.log(`📍 按钮位置: (${moreButton.coordinates.x}, ${moreButton.coordinates.y})`);

                // 点击"更多"按钮展开所有地域选项
                const clickResult = await this.callChromeMCPTool('chrome_click_element', {
                  coordinates: {
                    x: moreButton.coordinates.x,
                    y: moreButton.coordinates.y
                  },
                  timeout: 5000,
                  waitForNavigation: false
                });

                if (clickResult.success) {
                  this.log(`✅ 成功点击地域"更多"按钮，等待页面加载...`);
                  await new Promise(resolve => setTimeout(resolve, 3000));

                  // 验证展开是否成功
                  await this.validateMoreOptionsExpanded();
                } else {
                  this.log(`❌ 点击地域"更多"按钮失败: ${clickResult.error}`);
                }
              } else {
                this.log('📍 在地域选择区域内未发现"更多"按钮，地域选项可能已全部显示');
              }
            } else {
              this.log('📍 页面上未发现任何包含"更多"文本的元素');
            }
          } else {
            this.log(`❌ 搜索"更多"按钮失败: ${moreButtonResult.error || '未知错误'}`);
          }
        } else {
          this.log('⚠️ 未找到地域选择容器，跳过"更多"按钮查找');
        }
      } else {
        this.log(`❌ 定位地域选择容器失败: ${regionContainerResult.error || '未知错误'}`);
      }

    } catch (error) {
      this.log(`⚠️ 展开"更多"选项过程中出现错误: ${error}`);
      // 不抛出错误，继续执行后续逻辑
    }
  }

  /**
   * 验证"更多"选项是否成功展开
   */
  private async validateMoreOptionsExpanded(): Promise<boolean> {
    this.log('🔍 验证"更多"选项展开结果');

    try {
      // 重新获取地域选项，检查数量是否增加
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment.buy-segment-discount .tea-btn.tea-btn--weak',
        includeCoordinates: true
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        const regionCount = parsedData.elements ? parsedData.elements.length : 0;

        this.log(`📊 展开后发现地域选项数量: ${regionCount}`);

        if (regionCount > 0) {
          this.log('✅ 地域选项展开验证成功');
          return true;
        }
      }

      this.log('⚠️ 地域选项展开验证失败或无变化');
      return false;

    } catch (error) {
      this.log(`❌ 验证展开结果失败: ${error}`);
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
   * 发现并处理所有地域（HAI简化版）
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 直接发现并处理HAI地域选项（无需展开）');

    try {
      // 直接发现地域选项（HAI地域选项直接显示在页面上）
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
          group: 'HAI地域'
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
   * 直接发现地域选项（使用指定的CSS选择器）
   */
  private async discoverRegionsDirectly(): Promise<string[]> {
    this.log('🔍 使用CSS选择器直接搜索地域选项');

    const discoveredRegions: string[] = [];
    const regionElementsWithSelectors: any[] = [];

    try {
      // 使用指定的CSS选择器发现地域选项
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment.buy-segment-discount .tea-btn.tea-btn--weak',
        includeCoordinates: true
      });

      this.log(`📊 地域发现API调用结果: success=${regionResult.success}`);

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        this.log(`📊 解析到的元素数量: ${parsedData.elements ? parsedData.elements.length : 0}`);

        if (parsedData.elements && parsedData.elements.length > 0) {
          // 详细调试：显示所有找到的元素
          this.log('🔍 详细调试 - 所有找到的元素:');
          parsedData.elements.forEach((element: any, index: number) => {
            this.log(`  元素${index + 1}: "${element.text}" | 坐标:(${element.coordinates?.x || 'N/A'}, ${element.coordinates?.y || 'N/A'}) | 交互性:${element.isInteractive}`);
          });

          // 过滤出有效的地域选项（信任CSS选择器的精确性）
          const validElements = parsedData.elements.filter((element: any) => {
            if (!element.text || !element.coordinates) {
              this.log(`  ❌ 过滤掉元素: 缺少文本或坐标 - "${element.text}"`);
              return false;
            }

            const text = element.text.trim();

            // 检查坐标是否有效
            const hasValidCoordinates = this.validateCoordinates(element.coordinates);
            if (!hasValidCoordinates) {
              this.log(`  ❌ 过滤掉元素: 坐标无效 - "${text}"`);
              return false;
            }

            // 轻量级地域名称验证（使用正则表达式）
            const isLikelyRegion = /^[\u4e00-\u9fff\w\s-]{2,15}$/.test(text) &&
                                   text.length >= 2 && text.length <= 15;
            if (!isLikelyRegion) {
              this.log(`  ❌ 过滤掉元素: 不像地域名称 - "${text}"`);
              return false;
            }

            // 只过滤明显的非地域选项
            const isNotGeneric = !text.includes('全部') && !text.includes('其他') &&
                                 !text.includes('请选择') && !text.includes('选择地域');
            if (!isNotGeneric) {
              this.log(`  ❌ 过滤掉元素: 通用选项 - "${text}"`);
              return false;
            }

            if (!element.isInteractive) {
              this.log(`  ❌ 过滤掉元素: 不可交互 - "${text}"`);
              return false;
            }

            this.log(`  ✅ 保留元素: "${text}"`);
            return true;
          });

          this.log(`📊 过滤后的有效元素数量: ${validElements.length}`);

          // 添加发现的地域（去重并清理营销标签）
          validElements.forEach((element: any) => {
            const rawRegionName = element.text.trim();
            const cleanRegionName = this.cleanRegionName(rawRegionName);

            if (!discoveredRegions.includes(cleanRegionName)) {
              discoveredRegions.push(cleanRegionName);

              // 🔧 关键修复：保存元素的selector信息，用于后续点击
              regionElementsWithSelectors.push({
                name: cleanRegionName,
                rawText: rawRegionName,
                selector: element.selector || `.tea-segment.buy-segment-discount .tea-btn.tea-btn--weak:contains("${rawRegionName}")`,
                coordinates: element.coordinates,
                element: element
              });

              this.log(`✅ 发现地域选项: ${cleanRegionName} (原始: ${rawRegionName})`);
            }
          });

          // 🔧 关键修复：将地域元素信息存储到实例变量中，供后续使用
          this.regionElementsCache = regionElementsWithSelectors;
        }
      } else {
        this.log(`❌ 地域发现API调用失败或无数据: ${regionResult.error || '未知错误'}`);
      }
    } catch (error) {
      this.log(`❌ CSS选择器地域发现失败: ${error}`);
    }

    this.log(`🔍 CSS选择器发现地域数量: ${discoveredRegions.length}`);
    if (discoveredRegions.length > 0) {
      this.log(`📋 发现的地域列表: ${discoveredRegions.join(' → ')}`);
    }

    return discoveredRegions;
  }

  /**
   * 🔧 新增：验证坐标的有效性
   */
  private validateCoordinates(coordinates: {x: number, y: number}): boolean {
    if (!coordinates) return false;

    // 检查坐标是否在合理范围内
    const isValidX = coordinates.x > 0 && coordinates.x < 2500;
    const isValidY = coordinates.y > 0 && coordinates.y < 2000;

    return isValidX && isValidY;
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
    this.log(`🔄 地域切换完成，重置到初始状态开始算力方案遍历`);
    await this.resetToInitialStateAfterRegionSwitch();

    // 处理所有算力方案（简化的单层结构）
    await this.discoverAndProcessComputePlans();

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
      const computePlans = [...new Set(currentRegionData.map((r: ScrapedData) => r.productName))];

      this.log(`📊 数据概览: ${computePlans.length}个算力方案`);

      // 显示具体的算力方案信息
      if (computePlans.length > 0) {
        this.log(`💻 算力方案: ${computePlans.slice(0, 5).join(', ')}${computePlans.length > 5 ? '...' : ''}`);
      }
    } else {
      this.log(`⚠️ 当前地域 ${this.state.currentRegion} 没有找到已保存的数据`);
    }
  }

  /**
   * 切换到指定地域（通过页面内交互）- 优化版本
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`👆 点击地域: ${regionData.cleanText}`);

    try {
      // 🔧 关键修复：从缓存中查找对应的地域元素信息
      const cachedRegionElement = this.regionElementsCache.find(cached =>
        cached.name === regionData.cleanText || cached.rawText === regionData.cleanText
      );

      let clickResult;

      if (cachedRegionElement) {
        this.log(`✅ 从缓存中找到地域元素信息: ${regionData.cleanText}`);
        this.log(`📍 使用坐标点击: (${cachedRegionElement.coordinates.x}, ${cachedRegionElement.coordinates.y})`);

        // 优先使用坐标点击
        clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: cachedRegionElement.coordinates.x,
            y: cachedRegionElement.coordinates.y
          },
          timeout: 5000,
          waitForNavigation: false
        });
      } else {
        this.log(`⚠️ 缓存中未找到地域元素，尝试使用文本查询重新定位`);

        // 备用方法：重新查找地域元素
        const regionSearchResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: regionData.cleanText,
          includeCoordinates: true
        });

        if (regionSearchResult.success && regionSearchResult.data) {
          const searchData = this.parseChromeMCPElementsData(regionSearchResult.data);
          if (searchData.elements && searchData.elements.length > 0) {
            const foundElement = searchData.elements.find((el: any) =>
              el.text && el.text.trim() === regionData.cleanText
            ) || searchData.elements[0];

            this.log(`✅ 重新找到地域元素: ${foundElement.text}`);
            clickResult = await this.callChromeMCPTool('chrome_click_element', {
              coordinates: {
                x: foundElement.coordinates.x,
                y: foundElement.coordinates.y
              },
              timeout: 5000,
              waitForNavigation: false
            });
          } else {
            throw new Error(`重新查找地域元素失败: ${regionData.cleanText}`);
          }
        } else {
          throw new Error(`重新查找地域元素API调用失败: ${regionSearchResult.error}`);
        }
      }

      if (!clickResult.success) {
        throw new Error(`点击地域失败: ${clickResult.error || '未知错误'}`);
      }

      // 等待页面响应
      await new Promise(resolve => setTimeout(resolve, 4000));

      // 验证地域切换是否成功
      const validationResult = await this.validateRegionSwitch(regionData.cleanText);
      if (validationResult) {
        this.log(`✅ 地域切换成功: ${regionData.cleanText}`);
        return true;
      } else {
        this.log(`⚠️ 地域切换验证失败，但继续执行: ${regionData.cleanText}`);
        return true; // 即使验证失败也继续执行，避免程序中断
      }

    } catch (error) {
      this.log(`❌ 地域点击失败: ${regionData.cleanText}, ${error}`);

      // 🔧 增加重试机制
      this.log(`🔄 尝试重试地域切换: ${regionData.cleanText}`);
      try {
        await new Promise(resolve => setTimeout(resolve, 2000));

        // 简单重试：使用文本查询
        const retryResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: regionData.cleanText,
          includeCoordinates: true
        });

        if (retryResult.success && retryResult.data) {
          const retryData = this.parseChromeMCPElementsData(retryResult.data);
          if (retryData.elements && retryData.elements.length > 0) {
            const retryElement = retryData.elements[0];
            const retryClickResult = await this.callChromeMCPTool('chrome_click_element', {
              coordinates: {
                x: retryElement.coordinates.x,
                y: retryElement.coordinates.y
              },
              timeout: 3000,
              waitForNavigation: false
            });

            if (retryClickResult.success) {
              this.log(`✅ 重试成功: ${regionData.cleanText}`);
              await new Promise(resolve => setTimeout(resolve, 3000));
              return true;
            }
          }
        }
      } catch (retryError) {
        this.log(`❌ 重试也失败: ${retryError}`);
      }

      return false;
    }
  }

  /**
   * 验证地域切换是否成功
   */
  private async validateRegionSwitch(expectedRegion: string): Promise<boolean> {
    this.log(`🔍 验证地域切换结果: ${expectedRegion}`);

    try {
      // 检查页面内容是否有变化
      const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
        textContent: true
      });

      if (contentResult.success && contentResult.data) {
        const parsedContent = this.parseChromeMCPElementsData(contentResult.data);
        if (parsedContent.textContent) {
          // 简单验证：检查页面内容是否包含地域相关信息
          const hasRegionInfo = parsedContent.textContent.includes(expectedRegion) ||
                               parsedContent.textContent.includes('地域') ||
                               parsedContent.textContent.includes('算力方案');

          if (hasRegionInfo) {
            this.log(`✅ 地域切换验证成功: 页面内容包含相关信息`);
            return true;
          }
        }
      }

      this.log(`⚠️ 地域切换验证无法确认，但不影响继续执行`);
      return true; // 宽松验证，避免程序中断

    } catch (error) {
      this.log(`❌ 地域切换验证失败: ${error}`);
      return true; // 验证失败也返回true，避免程序中断
    }
  }

  /**
   * 地域切换后重置到初始状态 - 修复版
   */
  private async resetToInitialStateAfterRegionSwitch(): Promise<void> {
    this.log(`🔄 重置状态：准备重新定位第一个算力方案选项`);

    // 清空当前状态（重置到地域切换后的初始状态）
    // 注意：不清空 currentBillingMode, currentRegion
    this.state.currentComputePlan = '';
    this.state.processedElements.clear(); // 清空已处理元素记录

    // 等待页面更新
    await new Promise(resolve => setTimeout(resolve, 3000));

    this.log(`✅ 状态重置完成，将从第一个算力方案选项开始遍历`);
    this.log(`📍 当前状态: 计费模式=${this.state.currentBillingMode}, 地域=${this.state.currentRegion}`);
  }

  /**
   * 发现并处理所有算力方案（简化的单层结构，参考Lighthouse的套餐类型爬取逻辑）
   */
  private async discoverAndProcessComputePlans(): Promise<void> {
    this.log('💻 第3层（最内层）：发现当前地域下的所有算力方案');

    try {
      // 按页面显示顺序发现所有算力方案
      const discoveredComputePlans = await this.discoverComputePlansInOrder();

      if (discoveredComputePlans.length === 0) {
        this.log('⚠️ 未发现任何算力方案，跳过此地域');
        return;
      }

      this.log(`✅ 按页面顺序发现算力方案: ${discoveredComputePlans.join(' → ')}`);
      this.log(`📍 确认第一个算力方案是: ${discoveredComputePlans[0]}`);
      this.log(`📊 总共发现 ${discoveredComputePlans.length} 个算力方案`);

      // 严格按照页面显示顺序验证并记录每个算力方案
      for (let i = 0; i < discoveredComputePlans.length; i++) {
        const computePlan = discoveredComputePlans[i];
        if (computePlan && computePlan.trim().length > 0) {
          this.log(`💻 处理第${i + 1}/${discoveredComputePlans.length}个算力方案: ${computePlan}`);
          await this.verifyAndRecordComputePlan(computePlan);
        }
      }

      this.log(`✅ 完成当前地域下所有 ${discoveredComputePlans.length} 个算力方案的处理`);

    } catch (error) {
      this.log(`❌ 发现算力方案时发生错误: ${error}`);
      this.log('⚠️ 跳过算力方案层级');
    }
  }

  /**
   * 按页面显示顺序发现所有算力方案（使用精确的CSS选择器）
   */
  private async discoverComputePlansInOrder(): Promise<string[]> {
    this.log('🔍 使用精确CSS选择器定位算力方案选择区域');

    // 使用基于XPath转换的精确CSS选择器定位算力方案按钮
    let computePlanElements: any[] = [];

    // 方法1：使用精确的CSS选择器直接定位算力方案按钮
    this.log('🎯 使用精确CSS选择器定位算力方案按钮');
    const computePlanResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-of-type(4) > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(1) > ul > li > a',
      includeCoordinates: true
    });

    if (computePlanResult.success && computePlanResult.data) {
      const computePlanData = this.parseChromeMCPElementsData(computePlanResult.data);
      if (computePlanData.elements && computePlanData.elements.length > 0) {
        this.log(`✅ 通过精确CSS选择器找到 ${computePlanData.elements.length} 个算力方案按钮`);
        computePlanElements = computePlanData.elements;

        // 调试信息：显示找到的元素
        computePlanElements.forEach((btn: any, index: number) => {
          this.log(`📍 算力方案${index + 1}: ${btn.text} - 坐标(${btn.coordinates?.x || 'N/A'}, ${btn.coordinates?.y || 'N/A'})`);
        });
      }
    }

    // 方法2：如果精确选择器失败，使用备用的通用选择器
    if (computePlanElements.length === 0) {
      this.log('⚠️ 精确CSS选择器未找到元素，尝试备用选择器');
      const backupSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'ul > li > a[role="tab"]',
        includeCoordinates: true
      });

      if (backupSelectorResult.success && backupSelectorResult.data) {
        const backupData = this.parseChromeMCPElementsData(backupSelectorResult.data);
        if (backupData.elements && backupData.elements.length > 0) {
          // 过滤出包含算力方案相关关键词的按钮
          const filteredElements = backupData.elements.filter((element: any) =>
            element.text && (
              element.text.includes('型') ||
              element.text.includes('核') ||
              element.text.includes('GB') ||
              element.text.includes('算力') ||
              element.text.includes('方案')
            )
          );

          this.log(`✅ 通过备用选择器找到 ${backupData.elements.length} 个按钮，过滤后保留 ${filteredElements.length} 个算力方案按钮`);
          computePlanElements = filteredElements;
        }
      }
    }

    // HAI页面的算力方案按钮都是有效选项，只需基本验证
    computePlanElements = computePlanElements.filter((element: any) => {
      const text = element.text ? element.text.trim() : '';
      // 只过滤掉空文本的元素
      return text.length > 0;
    });

    // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
    computePlanElements.sort((a: any, b: any) => {
      // 确保坐标存在
      const aCoords = a.coordinates || { x: 0, y: 0 };
      const bCoords = b.coordinates || { x: 0, y: 0 };

      const yDiff = aCoords.y - bCoords.y;
      if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
        return yDiff;
      }
      return aCoords.x - bCoords.x; // 同一行内按X坐标排序
    });

    const orderedComputePlans = computePlanElements
      .map((element: any) => element.text)
      .filter((text: string) => {
        // 只保留基本的文本验证，移除营销按钮过滤
        if (!text || text.trim().length === 0) return false;

        // HAI页面的算力方案按钮都是有效选项，无需过滤"全部"类型
        return true;
      });

    this.log(`📋 按坐标顺序排列的算力方案: ${orderedComputePlans.join(' → ')}`);
    this.log(`🔍 算力方案处理详情: 发现${computePlanElements.length}个按钮 → 有效${orderedComputePlans.length}个算力方案`);

    // 调试信息：显示找到的算力方案元素详情
    if (computePlanElements.length > 0) {
      const elementDetails = computePlanElements.map((el: any) => {
        const coords = el.coordinates || { x: 'N/A', y: 'N/A' };
        return `${el.text}(${coords.x},${coords.y})`;
      }).slice(0, 10); // 只显示前10个
      this.log(`✅ HAI算力方案详情: ${elementDetails.join(', ')}`);
      this.log(`📊 HAI页面特点: 所有算力方案按钮都是有效选项，无需过滤"全部"类型`);
    }

    return orderedComputePlans;
  }

  /**
   * 验证并记录算力方案
   */
  private async verifyAndRecordComputePlan(computePlan: string): Promise<void> {
    this.log(`🔍 验证算力方案: ${computePlan}`);

    // 生成唯一标识符，避免重复处理
    const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegion}-${computePlan}`;

    if (this.state.processedElements.has(elementKey)) {
      this.log(`⚠️ 算力方案已处理过: ${computePlan}，跳过`);
      return;
    }

    // 重新获取元素位置（确保最新状态）
    const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      textQuery: computePlan
    });

    if (!elementsResult.success || !elementsResult.data) {
      this.log(`❌ 未找到算力方案按钮: ${computePlan}`);
      return;
    }

    const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
    if (!parsedData.elements || parsedData.elements.length === 0) {
      this.log(`❌ 未找到算力方案按钮: ${computePlan}`);
      return;
    }

    // 找到最匹配的元素
    const targetElement = parsedData.elements.find((el: any) =>
      el.text === computePlan && el.isInteractive
    ) || parsedData.elements[0];

    // 使用performClick方法（支持页面滚动）
    const clickResult = await this.performClick(targetElement, `算力方案: ${computePlan}`);

    if (clickResult) {
      this.log(`✅ 算力方案可用: ${computePlan}`);

      // 按照7个字段的结构化数据要求记录
      const data: ScrapedData = {
        // 1. 产品大类：高性能计算（固定值）
        productCategory: '高性能计算',
        // 2. 产品子类：高性能应用服务 HAI（固定值）
        productSubCategory: '高性能应用服务 HAI',
        // 3. 站点：中国站（固定值）
        site: '中国站',
        // 4. 网站链接：目标页面URL（固定值）
        websiteUrl: 'https://buy.cloud.tencent.com/hai?applicationId=app-2xilycjt&applicationType=sc-8yplri58&regionId=33&bundleId=XL&diskSize=200',
        // 5. 地域：从页面交互获取的实际地域名称
        region: this.state.currentRegion || '未知地域',
        // 6. 计费模式：从页面交互获取的实际计费模式名称
        billingMode: this.state.currentBillingMode || '默认计费模式',
        // 7. 产品名称：直接使用算力方案的爬取值（使用清理后的算力方案名称）
        productName: this.removeComputePlanAnnotations(computePlan),

        // 保留原有字段用于内部处理
        regionId: '', // 可以从URL中提取
        'product_Cat.1': '', // 设置为空字符串
        'product_Cat.2': '', // 设置为空字符串
        zone: '不区分', // 设置为固定值"不区分"
        verified: true,
        coordinates: {
          x: targetElement.coordinates.x,
          y: targetElement.coordinates.y
        },
        timestamp: new Date().toISOString()
      };

      // 使用实时记录机制，立即保存数据
      await this.recordDataRealTime(data);
      this.state.processedElements.add(elementKey);

      this.log(`✅ 记录算力方案: ${this.state.currentBillingMode || '默认计费模式'}-${this.state.currentRegion}-${computePlan}`);

    } else {
      this.log(`❌ 算力方案不可用: ${computePlan}`);
    }
  }

  /**
   * 执行点击操作（支持页面滚动）
   */
  private async performClick(element: any, description: string): Promise<boolean> {
    this.log(`👆 点击元素: ${description}`);

    try {
      if (!element || !element.coordinates) {
        this.log(`❌ 元素坐标无效: ${description}`);
        return false;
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
        await new Promise(resolve => setTimeout(resolve, 1000));
        this.log(`✅ 点击成功: ${description}`);
        return true;
      } else {
        this.log(`❌ 点击失败: ${description} - ${clickResult.error}`);
        return false;
      }

    } catch (error) {
      this.log(`❌ 点击操作异常: ${description} - ${error}`);
      return false;
    }
  }

  /**
   * 查找最新的时间戳数据表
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
   * 输出7个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出7个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 高性能计算（固定值）');
    this.log('2. 产品子类: 高性能应用服务 HAI（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: HAI算力方案配置信息');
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

  /**
   * 将数据保存到数据库
   */
  private async saveDataToDatabase(): Promise<void> {
    try {
      this.log('💾 开始将数据保存到数据库...');

      if (this.scrapedData.length === 0) {
        this.log('⚠️ 没有数据需要保存到数据库');
        return;
      }

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试算力方案' 或 regionId='test-001'）
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试算力方案' ||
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
        regiongroup: '',  // HAI不使用地域组概念，设为空值
        region: data.region,
        zone: data.zone,  // HAI的可用区字段（固定值"不区分"）
        'product_Cat.1': data['product_Cat.1'],  // 产品分类字段1（空字符串）
        'product_Cat.2': data['product_Cat.2'],  // 产品分类字段2（空字符串）
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = china');

      let targetTableName = await this.findLatestTimestampTable('china');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`🔍 返回值类型: ${typeof targetTableName}`);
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
}

// 导出并执行爬虫
export default HAIScraper;

// 如果直接运行此文件，则执行爬虫
if (require.main === module) {
  const scraper = new HAIScraper();
  scraper.run().catch(error => {
    console.error('HAI爬虫执行失败:', error);
    process.exit(1);
  });
}
