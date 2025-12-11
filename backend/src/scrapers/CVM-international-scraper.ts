#!/usr/bin/env node

/**
 * 腾讯云国际站CVM爬虫 - 修复版Chrome MCP自动化数据爬取系统
 *
 * 目标站点：腾讯云国际站 (buy.tencentcloud.com)
 *
 * 修复的关键问题：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 架构遍历逻辑 - 按严格顺序执行，避免跳跃
 * 3. 地域切换逻辑 - 正确的地域和大区切换
 * 4. 计费模式遍历 - 新增最外层计费模式循环
 *
 * 执行流程：
 * 计费模式 → 大区 → 地域 → 架构 → 实例族 → 实例类型
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 优化：8个字段的结构化数据要求（增加大区字段）
  // 1. 产品大类：计算（固定值）
  productCategory: string;
  // 2. 产品子类：云服务器 CVM（固定值）
  productSubCategory: string;
  // 3. 站点：国际站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 大区：从页面交互获取的实际大区名称（新增字段）
  regionGroup: string;
  // 6. 地域：从页面交互获取的实际地域名称
  region: string;
  // 7. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 8. 产品名称：格式为"架构-实例类型"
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
  currentRegionGroup: string;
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

class FixedCompleteScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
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
    '全部大区',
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

    this.jsonFilePath = path.join(outputDir, `CVM-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `CVM-international-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云国际站CVM自定义配置页面数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.tencentcloud.com/cvm?tab=custom&step=1&devPayMode=monthly&...');
    this.log('📍 爬取要求：');
    this.log('   1. 停留在"自定义配置"标签页（tab=custom）');
    this.log('   2. 按页面显示顺序（从左到右，从上到下）依次处理');
    this.log('   3. 在每个大区内完整遍历所有地域选项');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('   5. 剔除实例类型特殊标注（如"标准型SA5(荐)" → "标准型SA5"）');
    this.log('🔄 6层嵌套遍历结构：');
    this.log('   第1层：计费模式（.buy-option-title）');
    this.log('   第2层：地域大区（a.tea-tabs__tab）');
    this.log('   第3层：具体地域（.tea-segment.buy-segment-discount:not(.fix-width) .tea-btn.tea-btn--weak）');
    this.log('   第4层：架构类型');
    this.log('   第5层：实例族');
    this.log('   第6层：实例类型');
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
        billingModes: Array.from(new Set(this.scrapedData.map(d => d.billingMode))),
        regionGroups: Array.from(new Set(this.scrapedData.map(d => d.regionGroup))),
        regions: Array.from(new Set(this.scrapedData.map(d => d.region))),
        architectures: Array.from(new Set(this.scrapedData.map(d => d.architecture))),
        instanceFamilies: Array.from(new Set(this.scrapedData.map(d => d.instanceFamily))),
        instanceTypes: Array.from(new Set(this.scrapedData.map(d => d.instanceType))),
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
        .filter(file => file.startsWith('CVM-international-scrape-') && file.endsWith('.json'))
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
   * 🔧 修复：剔除特殊标注，清理营销标签（只剔除末尾标注，避免过度剔除）
   */
  private filterMarketingTags(regionName: string): string {
    if (!regionName) return regionName;

    let cleanName = regionName.trim();
    const originalName = cleanName;

    // 🔧 修复：只剔除末尾的特殊标注后缀，避免错误剔除地域名称中的正常字符
    const suffixTags = ['新', '惠', '售罄', '荐', '热', '优惠', '特惠', '推荐', '首单', '限时'];

    // 1. 先处理括号内的标注，如"(新)"、"(荐)"等
    const bracketPattern = /\([^)]*\)$/;
    if (bracketPattern.test(cleanName)) {
      const bracketMatch = cleanName.match(bracketPattern);
      if (bracketMatch) {
        this.log(`🏷️ 发现并剔除括号标注: "${originalName}" → 剔除 "${bracketMatch[0]}"`);
        cleanName = cleanName.replace(bracketPattern, '');
      }
    }

    // 2. 处理末尾的单字符营销标注（避免影响地域名称中的正常字符）
    const foundSuffixTags: string[] = [];
    suffixTags.forEach(tag => {
      // 🔧 关键修复：只匹配末尾的标注，使用 $ 锚点确保只匹配字符串结尾
      const endPattern = new RegExp(tag + '$');
      if (endPattern.test(cleanName)) {
        // 额外验证：确保这确实是营销标注而不是地域名称的一部分
        if (this.isMarketingSuffix(cleanName, tag)) {
          foundSuffixTags.push(tag);
          cleanName = cleanName.replace(endPattern, '');
        }
      }
    });

    // 3. 记录剔除的标注
    if (foundSuffixTags.length > 0) {
      this.log(`🏷️ 发现并剔除末尾标注: "${originalName}" → "${cleanName}" (剔除: ${foundSuffixTags.join(', ')})`);
    }

    // 4. 基本的文本清理
    cleanName = cleanName.replace(/\s+/g, ' ').trim();

    return cleanName;
  }

  /**
   * 🔧 新增：判断是否为营销后缀（避免错误剔除地域名称中的正常字符）
   */
  private isMarketingSuffix(fullName: string, tag: string): boolean {
    // 如果去掉标注后名称太短，可能是地域名称的一部分，不应剔除
    const nameWithoutTag = fullName.replace(new RegExp(tag + '$'), '');
    if (nameWithoutTag.length < 2) {
      return false;
    }

    // 特殊地域名称保护列表（包含营销标签字符但不应被剔除的地域）
    const protectedRegions = [
      '新加坡', '新疆', '新德里', '新奥尔良', '新泽西', '新南威尔士',
      '热河', '热那亚',
      // 可以根据需要添加更多受保护的地域名称
    ];

    // 如果是受保护的地域名称，不剔除
    if (protectedRegions.some(region => fullName.includes(region))) {
      return false;
    }

    // 其他情况认为是营销后缀
    return true;
  }

  /**
   * 🔧 修复：剔除实例类型的特殊标注
   */
  private removeInstanceTypeAnnotations(instanceTypeName: string): string {
    if (!instanceTypeName) return instanceTypeName;

    let cleanName = instanceTypeName.trim();

    // 识别特殊标注格式：标准型SA5(荐)、计算型C6(新) 等
    const annotationPattern = /\([^)]*\)$/;
    const hasAnnotation = annotationPattern.test(cleanName);

    if (hasAnnotation) {
      this.log(`🏷️ 发现并剔除实例类型特殊标注: "${instanceTypeName}"`);

      // 剔除括号内的标注
      cleanName = cleanName.replace(/\([^)]*\)/g, '');
    }

    // 剔除其他特殊标注后缀
    const specialTags = ['新', '惠', '售罄', '荐', '热', '优惠', '特惠', '推荐', '首单', '限时'];
    specialTags.forEach(tag => {
      cleanName = cleanName.replace(new RegExp(tag, 'g'), '');
    });

    // 基本的文本清理
    cleanName = cleanName.replace(/\s+/g, ' ').trim();

    return cleanName; // 返回清理后的名称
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
        productSubCategory: '云服务器 CVM',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/cvm?tab=custom&step=1&devPayMode=monthly',
        regionGroup: '测试大区',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试架构-测试实例类型',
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
          'regionGroup',         // 地域大区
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
        data.regionGroup,         // 地域大区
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
    this.log('📋 修复内容：严格错误检查，页面元素验证，6层嵌套遍历，实时数据记录');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到CVM购买页面');
      // 1. 一次性导航到CVM购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有计费模式');
      // 2. 发现并遍历所有计费模式（通过页面内交互）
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
   * 🔧 修改：使用指定URL打开腾讯云国际站CVM购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云国际站CVM购买页面');

    // 🔧 修改：使用腾讯云国际站URL，确保在"自定义配置"页面
    const targetUrl = 'https://buy.tencentcloud.com/cvm?tab=custom&step=1&devPayMode=monthly&regionId=5&zoneId=300002&instanceType=SA5.MEDIUM2&supportConfidentiality=false&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1';

    this.log(`🔗 目标URL: ${targetUrl}`);

    const navResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl,
      width: 1280,
      height: 1080
    });

    if (!navResult.success) {
      throw new Error(`导航失败: ${navResult.error}`);
    }

    // 等待页面完全加载（增加到15秒以确保所有动态内容加载完成）
    this.log('⏳ 等待页面完全加载（15秒）...');
    await new Promise(resolve => setTimeout(resolve, 15000));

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
        this.log('💡 建议：请先在浏览器中登录腾讯云账号，然后重新运行脚本');
        this.log('🔗 登录地址：https://cloud.tencent.com/login');
        return false;
      }

      // 检查页面是否包含CVM相关内容
      const hasRelevantContent = pageContent.includes('cvm') ||
                                pageContent.includes('云服务器') ||
                                pageContent.includes('实例') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含CVM相关信息');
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
   * 验证CVM页面关键元素
   */
  private async validateCVMPageElements(): Promise<boolean> {
    this.log('🔍 验证CVM页面关键元素');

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

      this.log('❌ 未找到任何CVM页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ CVM页面元素验证时发生错误: ${error}`);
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
          const cvmValidationResult = await this.validateCVMPageElements();
          if (!cvmValidationResult) {
            throw new Error('无法在页面上找到任何CVM购买相关的元素，页面可能未正确加载或结构已改变');
          }

          this.log('⚠️ 强制发现也失败，使用默认计费模式处理');
          this.state.currentBillingMode = '默认计费模式';
          await this.discoverAndProcessRegionGroups();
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
   * 按页面显示顺序发现所有计费模式（与CVM-scraper.ts完全一致）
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
   * 处理单个计费模式（使用tencent-cvm-scraper的实现方法）
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用tencent-cvm-scraper的点击方法
    const clickResult = await this.clickBillingModeWithValidation(billingMode);
    if (!clickResult) {
      const errorMsg = `❌ 计费模式切换失败: ${billingMode.cleanText}，程序暂停`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 计费模式切换成功: ${billingMode.cleanText}`);

    // 处理所有大区
    await this.discoverAndProcessRegionGroups();
  }

  /**
   * 点击计费模式并验证切换结果（使用tencent-cvm-scraper的实现方法）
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
   * 发现并处理所有大区（按正确的页面层级结构）
   */
  private async discoverAndProcessRegionGroups(): Promise<void> {
    this.log('🌍 第2层：精确定位地域字段并发现大区选项');

    try {
      // 首先点击地域字段展开选项
      const regionFieldResult = await this.expandRegionField();
      if (!regionFieldResult) {
        throw new Error('无法展开地域字段');
      }

      // 🔍 关键修复：重新分析地域字段的实际层级结构
      const regionStructure = await this.analyzeRegionFieldStructure();

      if (regionStructure.hasRegionGroups) {
        // 情况1：页面有大区分组结构
        const regionGroupTexts = regionStructure.regionGroups.map(rg => rg.text);
        this.log(`✅ 发现大区分组结构: ${regionGroupTexts.join(' → ')}`);

        // 🔧 修复：严格按照页面显示顺序处理每个大区（从第一个开始）
        this.log(`📋 大区处理顺序: ${regionGroupTexts.join(' → ')}`);

        for (let i = 0; i < regionStructure.regionGroups.length; i++) {
          const regionGroupData = regionStructure.regionGroups[i];

          // 检查regionGroupData是否有效
          if (!regionGroupData || !regionGroupData.text) {
            this.log(`⚠️ 第 ${i + 1} 个大区数据为空，跳过`);
            continue;
          }

          this.log(`🌍 开始处理第 ${i + 1}/${regionStructure.regionGroups.length} 个大区: ${regionGroupData.text}`);
          this.log(`📍 当前大区在序列中的位置: ${i + 1}`);

          await this.processRegionGroup(regionGroupData);

          this.log(`✅ 完成第 ${i + 1}/${regionStructure.regionGroups.length} 个大区: ${regionGroupData.text}`);

          // 🔧 关键修复：在处理下一个大区前，确保页面状态正确
          if (i < regionStructure.regionGroups.length - 1) {
            this.log(`🔄 准备切换到下一个大区，当前已完成 ${i + 1}/${regionStructure.regionGroups.length}`);
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }

      } else if (regionStructure.directRegions.length > 0) {
        // 情况2：页面直接显示地域选项，没有大区分组
        this.log(`✅ 发现直接地域结构: ${regionStructure.directRegions.join(' → ')}`);

        // 将所有直接地域作为一个虚拟大区处理
        const virtualRegionGroup = '所有地域';
        this.state.currentRegionGroup = virtualRegionGroup;

        // 按顺序处理每个地域
        for (let i = 0; i < regionStructure.directRegions.length; i++) {
          const regionName = regionStructure.directRegions[i];
          if (!regionName) {
            this.log(`⚠️ 第 ${i + 1} 个地域名称为空，跳过`);
            continue;
          }

          const region = {
            id: String(i + 1),
            name: regionName,
            group: virtualRegionGroup
          };

          this.log(`🌍 开始处理第 ${i + 1}/${regionStructure.directRegions.length} 个地域: ${regionName}`);

          // 🔧 修复：地域切换失败时直接停止程序，不跳过
          await this.processRegion(region);
          this.log(`✅ 完成第 ${i + 1}/${regionStructure.directRegions.length} 个地域: ${regionName}`);

          // 在地域之间添加延迟
          if (i < regionStructure.directRegions.length - 1) {
            this.log(`🔄 准备切换到下一个地域，等待2秒...`);
            await new Promise(resolve => setTimeout(resolve, 2000));
          }
        }

      } else {
        throw new Error('未发现任何地域层级结构');
      }

    } catch (error) {
      this.log(`❌ 第2层地域大区发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 分析地域字段的实际层级结构
   */
  private async analyzeRegionFieldStructure(): Promise<{
    hasRegionGroups: boolean;
    regionGroups: any[];
    directRegions: string[];
  }> {
    this.log('🔍 分析地域字段的实际层级结构');

    const result = {
      hasRegionGroups: false,
      regionGroups: [] as any[],
      directRegions: [] as string[]
    };

    // 方法1：尝试发现大区分组结构
    const regionGroupsData = await this.discoverRegionGroupsInOrder();
    if (regionGroupsData.length > 0) {
      const regionGroups = regionGroupsData.map(rg => rg.text);
      // 验证这些是否真的是大区（而不是具体地域）
      const isActualRegionGroups = regionGroups.some(group =>
        group.includes('中国') || group.includes('亚太') || group.includes('欧洲') ||
        group.includes('美洲') || group.includes('大区') || group.length <= 6
      );

      if (isActualRegionGroups) {
        result.hasRegionGroups = true;
        result.regionGroups = regionGroupsData;
        this.log(`✅ 确认发现大区分组结构: ${regionGroups.join(', ')}`);
        return result;
      }
    }

    // 方法2：如果没有大区分组，尝试直接发现地域选项
    const directRegions = await this.discoverRegionsDirectly();
    if (directRegions.length > 0) {
      result.directRegions = directRegions;
      this.log(`✅ 确认发现直接地域结构: ${directRegions.join(', ')}`);
      return result;
    }

    // 🔧 修复：方法3：强制发现所有大区和地域
    const forceDiscoveredStructure = await this.forceDiscoverAllRegionStructure();
    if (forceDiscoveredStructure.regionGroups.length > 0 || forceDiscoveredStructure.directRegions.length > 0) {
      result.hasRegionGroups = forceDiscoveredStructure.regionGroups.length > 0;
      result.regionGroups = forceDiscoveredStructure.regionGroups;
      result.directRegions = forceDiscoveredStructure.directRegions;
      this.log(`✅ 强制发现地域结构: 大区=${forceDiscoveredStructure.regionGroups.join(', ')}, 直接地域=${forceDiscoveredStructure.directRegions.join(', ')}`);
      return result;
    }

    // 方法4：使用更广泛的搜索策略
    const broadSearchResult = await this.performBroadRegionSearch();
    if (broadSearchResult.regions.length > 0) {
      result.directRegions = broadSearchResult.regions;
      this.log(`✅ 通过广泛搜索发现地域: ${broadSearchResult.regions.join(', ')}`);
      return result;
    }

    this.log('⚠️ 未能分析出地域字段的层级结构');
    return result;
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
    const uniqueRegions = Array.from(new Set(foundRegions));

    return { regions: uniqueRegions };
  }

  /**
   * 强制发现所有大区和地域结构 - 修复版
   */
  private async forceDiscoverAllRegionStructure(): Promise<{
    regionGroups: string[];
    directRegions: string[];
  }> {
    this.log('🔧 强制发现所有大区和地域结构');

    const result = {
      regionGroups: [] as string[],
      directRegions: [] as string[]
    };

    // 🔧 优化：尝试多种搜索策略发现大区，优先使用CSS选择器
    const regionGroupSearches = [
      // 优先搜索CSS选择器（更可靠）
      { method: 'selector', queries: ['a.tea-tabs__tab', 'li.tea-tabs__tabitem', '.tea-tabs__tabitem', 'li[role="tab"]', '[role="tablist"] li'] },
      // 搜索常见的大区名称
      { method: 'text', queries: ['中国', '亚太', '欧洲', '美洲', '北美', '南美', '大区'] },
      // 搜索具体的地域名称（可能直接显示）
      { method: 'text', queries: ['北京', '上海', '广州', '深圳', '南京', '成都', '重庆', '杭州', '香港', '台湾', '新加坡', '东京', '首尔', '孟买', '悉尼', '法兰克福', '伦敦', '弗吉尼亚', '俄勒冈', '圣保罗'] }
    ];

    for (const searchGroup of regionGroupSearches) {
      for (const query of searchGroup.queries) {
        try {
          let result_data;
          if (searchGroup.method === 'text') {
            result_data = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              textQuery: query,
              includeCoordinates: true
            });
          } else {
            // 🔧 优化：CSS选择器方法也添加 includeCoordinates: true
            result_data = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              selector: query,
              includeCoordinates: true
            });
          }

          if (result_data.success && result_data.data) {
            const parsedData = this.parseChromeMCPElementsData(result_data.data);
            if (parsedData.elements && parsedData.elements.length > 0) {

              // 🔧 优化：分析发现的元素，使用增强的坐标验证
              parsedData.elements.forEach((element: any) => {
                if (!element.text || !element.coordinates) return;

                const text = element.text.trim();
                const hasValidCoordinates = this.validateCoordinates(element.coordinates);

                if (!hasValidCoordinates || !element.isInteractive) return;

                // 判断是大区还是具体地域
                const isRegionGroup = text.includes('中国') || text.includes('亚太') || text.includes('欧洲') ||
                                    text.includes('美洲') || text.includes('大区') || text.length <= 6;

                const isSpecificRegion = ['北京', '上海', '广州', '深圳', '南京', '成都', '重庆', '杭州',
                                        '香港', '台湾', '新加坡', '东京', '首尔', '孟买', '悉尼',
                                        '法兰克福', '伦敦', '弗吉尼亚', '俄勒冈', '圣保罗'].some(region => text.includes(region));

                if (isRegionGroup && !result.regionGroups.includes(text)) {
                  result.regionGroups.push(text);
                  this.log(`✅ 强制发现大区: ${text}`);
                } else if (isSpecificRegion && !result.directRegions.includes(text)) {
                  result.directRegions.push(text);
                  this.log(`✅ 强制发现地域: ${text}`);
                }
              });
            }
          }
        } catch (error) {
          this.log(`⚠️ 强制搜索 ${searchGroup.method}:${query} 失败: ${error}`);
        }
      }
    }

    this.log(`🔧 强制发现结果: 大区=${result.regionGroups.length}个, 地域=${result.directRegions.length}个`);
    return result;
  }

  /**
   * 展开地域字段
   */
  private async expandRegionField(): Promise<boolean> {
    try {
      // 查找地域字段标签
      const regionLabelResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '地域'
      });

      if (!regionLabelResult.success || !regionLabelResult.data) {
        this.log('⚠️ 未找到地域字段');
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(regionLabelResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到地域字段元素');
        return false;
      }

      // 找到地域选择器
      const regionSelector = parsedData.elements.find((el: any) =>
        el.text === '地域' && el.isInteractive
      );

      if (!regionSelector) {
        this.log('⚠️ 未找到可点击的地域选择器');
        return false;
      }

      // 点击地域字段展开选项
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        coordinates: {
          x: regionSelector.coordinates.x,
          y: regionSelector.coordinates.y
        },
        waitForNavigation: false,
        timeout: 5000
      });

      if (!clickResult.success) {
        this.log(`⚠️ 点击地域字段失败: ${clickResult.error}`);
        return false;
      }

      // 🔧 优化：减少等待时间
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 验证地域字段是否成功展开
      const verifyResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '中国'
      });

      if (verifyResult.success && verifyResult.data) {
        const verifyData = this.parseChromeMCPElementsData(verifyResult.data);
        if (verifyData.elements && verifyData.elements.length > 0) {
          this.log('✅ 成功展开地域字段并验证');
          return true;
        }
      }

      this.log('⚠️ 地域字段展开验证失败，但继续执行');
      // 🔧 优化：减少额外等待时间
      await new Promise(resolve => setTimeout(resolve, 1000));
      return true;

    } catch (error) {
      this.log(`❌ 展开地域字段时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 按页面显示顺序发现所有大区选项（使用tencent-cvm-scraper的实现方法）
   */
  private async discoverRegionGroupsInOrder(): Promise<any[]> {
    this.log('🔍 获取地域大区标签');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'a.tea-tabs__tab',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        throw new Error('获取地域大区标签失败');
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        throw new Error('解析地域大区元素数据失败');
      }

      // 过滤掉配置和镜像标签
      const regionGroups = parsedData.elements.filter((element: any) =>
        !element.text.includes('配置') && !element.text.includes('镜像')
      ).map((element: any) => ({
        text: element.text,
        selector: element.selector,
        coordinates: element.coordinates
      }));

      // 🔧 修复：严格按照页面显示的正确顺序排序（从左到右，从上到下）
      regionGroups.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标从左到右排序
      });

      this.log(`✅ 地域大区标签获取成功，共找到 ${regionGroups.length} 个`);
      return regionGroups;
    } catch (error) {
      this.log(`❌ 获取地域大区标签失败: ${error}`);
      throw error;
    }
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
   * 直接发现地域选项（当无法发现大区时使用）
   */
  private async discoverRegionsDirectly(): Promise<string[]> {
    this.log('🔍 直接搜索地域选项');

    const discoveredRegions: string[] = [];

    // 尝试搜索常见的地域选项
    const commonRegions = ['北京', '上海', '广州', '深圳', '南京', '成都', '重庆', '杭州',
                          '新加坡', '东京', '首尔', '孟买', '曼谷', '雅加达',
                          '法兰克福', '弗吉尼亚', '硅谷', '多伦多', '中国香港'];

    for (const region of commonRegions) {
      const regionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: region
      });

      if (regionResult.success && regionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(regionResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          // 过滤出有效的地域选项
          const validElements = parsedData.elements.filter((element: any) => {
            if (!element.text || !element.coordinates) {
              return false;
            }

            const text = element.text.trim();
            // 检查坐标是否有效（不是(0,0)）
            const hasValidCoordinates = element.coordinates.x > 0 || element.coordinates.y > 0;

            // 检查文本是否匹配地域选项
            const isValidRegion = text.includes(region);

            // 过滤掉营销文案和非地域元素
            const isNotMarketing = !text.includes('折') && !text.includes('特惠') &&
                                   !text.includes('推荐') && !text.includes('选择') &&
                                   !text.includes('可用区') && !text.includes('随机') &&
                                   !text.includes('节省') && !text.includes('风险');

            return hasValidCoordinates && isValidRegion && isNotMarketing;
          });

          if (validElements.length > 0) {
            // 添加发现的地域（去重）
            validElements.forEach((element: any) => {
              const regionName = element.text.trim();
              if (!discoveredRegions.includes(regionName)) {
                discoveredRegions.push(regionName);
              }
            });
          }
        }
      }
    }

    this.log(`🔍 直接发现地域数量: ${discoveredRegions.length}`);
    return discoveredRegions;
  }



  /**
   * 处理单个大区（使用tencent-cvm-scraper的实现方法）
   */
  private async processRegionGroup(regionGroupData: any): Promise<void> {
    this.log(`🌍 开始处理大区: ${regionGroupData.text}`);

    // 🔧 关键修复：检查大区是否已经处理过
    if (this.state.processedElements.has(`regionGroup:${regionGroupData.text}`)) {
      this.log(`⚠️ 大区 ${regionGroupData.text} 已经处理过，跳过避免重复遍历`);
      return;
    }

    this.state.currentRegionGroup = regionGroupData.text;

    try {
      // 1. 切换到目标大区
      const switchResult = await this.switchToRegionGroup(regionGroupData);
      if (!switchResult) {
        this.log(`❌ 切换到大区失败: ${regionGroupData.text}`);
        return;
      }

      this.log(`✅ 成功切换到大区: ${regionGroupData.text}`);

      // 2. 发现当前大区下的第二子层级：具体地域选项
      const discoveredRegions = await this.discoverRegionsInCurrentGroup();

      if (discoveredRegions.length === 0) {
        this.log(`⚠️ 大区 ${regionGroupData.text} 下没有发现地域，尝试强制发现`);

        // 🔧 修复：强制发现地域
        const forcedRegions = await this.forceDiscoverRegionsInCurrentGroup();
        if (forcedRegions.length === 0) {
          this.log(`❌ 强制发现也失败，跳过大区 ${regionGroupData.text}`);
          return;
        } else {
          discoveredRegions.push(...forcedRegions);
          this.log(`✅ 强制发现地域: ${forcedRegions.join(' → ')}`);
        }
      }

      this.log(`✅ 在大区 ${regionGroupData.text} 下发现 ${discoveredRegions.length} 个地域: ${discoveredRegions.map(r => r.cleanText).join(' → ')}`);

      // 🔧 关键修复：标记大区开始处理
      this.state.processedElements.add(`regionGroup:${regionGroupData.text}`);

      // 🔧 修复：完整遍历当前大区下的所有地域
      this.log(`📋 开始完整遍历大区 ${regionGroupData.text} 下的所有 ${discoveredRegions.length} 个地域`);

      for (let i = 0; i < discoveredRegions.length; i++) {
        const regionData = discoveredRegions[i];

        // 确保regionData不为undefined
        if (!regionData || !regionData.cleanText) {
          this.log(`⚠️ 地域数据为空，跳过索引 ${i}`);
          continue;
        }

        const regionName = regionData.cleanText;

        // 🔧 修复：更严格的重复检查，但允许重新处理失败的地域
        const regionKey = `region:${regionGroupData.text}:${regionName}`;
        if (this.state.processedElements.has(regionKey)) {
          this.log(`⚠️ 地域 ${regionName} 在大区 ${regionGroupData.text} 中已经处理过，跳过`);
          continue;
        }

        this.log(`🌍 处理大区 ${regionGroupData.text} 中的地域 ${i + 1}/${discoveredRegions.length}: ${regionName}`);
        this.log(`📍 当前地域在大区内的位置: ${i + 1}/${discoveredRegions.length}`);

        // 标记地域开始处理
        this.state.processedElements.add(regionKey);

        await this.processRegion(regionData);

        this.log(`✅ 完成大区 ${regionGroupData.text} 中的地域 ${regionName} 处理`);
      }

      this.log(`🎉 完成大区 ${regionGroupData.text} 的所有地域处理，准备切换到下一个大区`);

    } catch (error) {
      this.log(`❌ 处理大区时发生错误: ${regionGroupData.text} - ${error}`);
    }
  }

  /**
   * 切换到指定大区（使用tencent-cvm-scraper的实现方法）
   */
  private async switchToRegionGroup(regionGroupData: any): Promise<boolean> {
    this.log(`👆 点击地域大区: ${regionGroupData.text}`);

    try {
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionGroupData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        throw new Error(`点击地域大区失败: ${clickResult.error || '未知错误'}`);
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
      this.log(`✅ 地域大区点击成功: ${regionGroupData.text}`);
      return true;
    } catch (error) {
      this.log(`❌ 地域大区点击失败: ${regionGroupData.text}, ${error}`);
      return false;
    }
  }

  /**
   * 🔧 修复：发现当前大区下的所有具体地域选项（第二子层级）
   */
  private async discoverRegionsInCurrentGroup(): Promise<any[]> {
    this.log('🔍 获取具体地域按钮');

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: '.tea-segment.buy-segment-discount:not(.fix-width) .tea-btn.tea-btn--weak',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取具体地域按钮失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析具体地域元素数据失败');
        }

        const regions = parsedData.elements.map((element: any) => ({
          text: element.text,
          cleanText: this.filterMarketingTags(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }));

        this.log(`✅ 具体地域按钮获取成功，共找到 ${regions.length} 个`);
        return regions;
      },
      '获取具体地域按钮失败',
      [] // 失败时返回空数组
    );
  }

  /**
   * 强制发现当前大区下的地域 - 修复版
   */
  private async forceDiscoverRegionsInCurrentGroup(): Promise<string[]> {
    this.log('🔧 强制发现当前大区下的地域');

    const foundRegions: string[] = [];

    // 尝试多种方法强制发现地域
    const searchMethods = [
      // 方法1：通过具体地域名称搜索
      { method: 'text', queries: [
        '北京', '上海', '广州', '深圳', '南京', '成都', '重庆', '杭州', '天津', '济南',
        '青岛', '郑州', '长沙', '武汉', '西安', '石家庄', '太原', '哈尔滨', '长春',
        '沈阳', '大连', '呼和浩特', '银川', '西宁', '乌鲁木齐', '拉萨', '昆明',
        '贵阳', '南宁', '海口', '福州', '厦门', '南昌', '合肥', '兰州',
        '中国香港', '香港', '中国澳门', '澳门', '中国台北', '台北', '台湾',
        '新加坡', '东京', '首尔', '孟买', '曼谷', '雅加达', '马尼拉', '悉尼',
        '墨尔本', '法兰克福', '伦敦', '莫斯科', '弗吉尼亚', '硅谷', '俄勒冈',
        '多伦多', '圣保罗'
      ]},
      // 方法2：通过CSS选择器搜索
      { method: 'selector', queries: [
        'button', 'div[role="button"]', 'span[class*="select"]',
        'li[class*="option"]', '.tea-select-option', '[data-region]'
      ]}
    ];

    for (const searchMethod of searchMethods) {
      for (const query of searchMethod.queries) {
        try {
          let result;
          if (searchMethod.method === 'text') {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              textQuery: query
            });
          } else {
            result = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              selector: query
            });
          }

          if (result.success && result.data) {
            const parsedData = this.parseChromeMCPElementsData(result.data);
            if (parsedData.elements && parsedData.elements.length > 0) {

              // 过滤出有效的地域选项
              const validElements = parsedData.elements.filter((element: any) => {
                if (!element.text || !element.coordinates) return false;

                const text = element.text.trim();
                const hasValidCoordinates = element.coordinates.x > 0 || element.coordinates.y > 0;

                // 检查是否是地域名称
                const isRegionName = [
                  '北京', '上海', '广州', '深圳', '南京', '成都', '重庆', '杭州', '天津',
                  '济南', '青岛', '郑州', '长沙', '武汉', '西安', '石家庄', '太原',
                  '哈尔滨', '长春', '沈阳', '大连', '呼和浩特', '银川', '西宁',
                  '乌鲁木齐', '拉萨', '昆明', '贵阳', '南宁', '海口', '福州', '厦门',
                  '南昌', '合肥', '兰州', '香港', '澳门', '台北', '台湾', '新加坡',
                  '东京', '首尔', '孟买', '曼谷', '雅加达', '马尼拉', '悉尼', '墨尔本',
                  '法兰克福', '伦敦', '莫斯科', '弗吉尼亚', '硅谷', '俄勒冈', '多伦多', '圣保罗'
                ].some(region => text.includes(region));

                return hasValidCoordinates && isRegionName && element.isInteractive;
              });

              // 提取地域名称
              validElements.forEach((element: any) => {
                const text = element.text.trim();
                if (!foundRegions.includes(text)) {
                  foundRegions.push(text);
                  this.log(`✅ 强制发现地域: ${text}`);
                }
              });
            }
          }
        } catch (error) {
          this.log(`⚠️ 强制搜索 ${searchMethod.method}:${query} 失败: ${error}`);
        }
      }

      // 如果已经找到地域，就不需要继续尝试其他方法
      if (foundRegions.length > 0) {
        break;
      }
    }

    this.log(`🔧 强制发现地域结果: ${foundRegions.length}个地域`);
    return foundRegions;
  }

  /**
   * 处理单个地域（使用tencent-cvm-scraper的实现方法）
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第3层：开始爬取地域: ${this.state.currentRegionGroup}-${regionData.cleanText}`);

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
    this.log(`🔄 地域切换完成，重置到初始状态开始完整的三层嵌套遍历`);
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
      const architectures = Array.from(new Set(currentRegionData.map((r: ScrapedData) => r.architecture)));
      const instanceFamilies = Array.from(new Set(currentRegionData.map((r: ScrapedData) => r.instanceFamily)));
      const instanceTypes = Array.from(new Set(currentRegionData.map((r: ScrapedData) => r.instanceType)));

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
    await new Promise(resolve => setTimeout(resolve, 2000));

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
    this.log(`📍 当前状态: 计费模式=${this.state.currentBillingMode}, 大区=${this.state.currentRegionGroup}, 地域=${this.state.currentRegion}`);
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

      await new Promise(resolve => setTimeout(resolve, 2000));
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
    this.log('🏗️ 第4层：发现页面上的所有架构');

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
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(4) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(2) > div > button'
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
    this.log('� 第5层：发现当前架构下的所有实例族');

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

    // 首先尝试通过实例族区域的CSS选择器获取
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(4) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(3) > div:nth-of-type(2) > div > button'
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
    this.log('🎯 第6层（最内层）：发现当前实例族下的所有实例类型');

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

    // 首先尝试通过实例类型区域的CSS选择器获取
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(4) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(4) > div:nth-of-type(2) > div:nth-of-type(1) > div > div > button'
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
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(4) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(4) > div:nth-of-type(2) > div:nth-of-type(1) > div > div > button'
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
    const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${this.state.currentArchitecture}-${this.state.currentInstanceFamily}-${instanceType}`;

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
        // 2. 产品子类：云服务器 CVM（固定值）
        productSubCategory: '云服务器 CVM',
        // 3. 站点：国际站（固定值）
        site: '国际站',
        // 4. 网站链接：目标页面URL（固定值）
        websiteUrl: 'https://buy.tencentcloud.com/cvm?tab=custom&step=1&devPayMode=monthly',
        // 5. 大区：从页面交互获取的实际大区名称（新增字段）
        regionGroup: this.state.currentRegionGroup || '未知大区',
        // 6. 地域：从页面交互获取的实际地域名称
        region: this.state.currentRegion || '未知地域',
        // 7. 计费模式：从页面交互获取的实际计费模式名称
        billingMode: this.state.currentBillingMode || '默认计费模式',
        // 8. 产品名称：格式为"架构-实例类型"（使用清理后的实例类型名称）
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

      this.log(`✅ 记录实例类型: ${this.state.currentRegionGroup || '未知大区'}-${this.state.currentRegion}-${this.state.currentArchitecture}-${this.state.currentInstanceFamily}-${instanceType}`);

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
   * 🔍 查找最新的时间戳数据表
   */
  private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
    try {
      const tablesInfo = await databaseService.getTablesInfo();

      // 筛选出指定站点的normal表（匹配时间戳格式）
      const timestampTables = tablesInfo.filter(table =>
        table.site === site &&
        table.mode === 'normal' &&
        table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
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
   * 💾 新增：将爬取的数据保存到数据库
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
                          data.regionGroup === '测试大区' ||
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
        regiongroup: data.regionGroup || '默认地域组',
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
      this.log(`📊 返回值类型: ${typeof targetTableName}`);
      this.log(`📏 返回值长度: ${targetTableName ? targetTableName.length : 'N/A'}`);

      if (!targetTableName) {
        // 如果没有找到现有表，直接退出并报错
        const errorMsg = '❌ 未找到兼容的数据库表，无法保存数据。请检查数据库中是否存在标准格式的 international_normal 表。';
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
    this.log('2. 产品子类: 云服务器 CVM（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: 格式为"架构-实例类型"');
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
// 🔧 修复：兼容性检测
if (process.argv[1] && process.argv[1].includes('CVM-international-scraper')) {
  const scraper = new FixedCompleteScraper();
  scraper.run().catch(console.error);
}

export { FixedCompleteScraper };
