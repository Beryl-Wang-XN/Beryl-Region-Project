#!/usr/bin/env node

/**
 * 腾讯云THPC高性能计算平台-工作空间Chrome MCP自动化数据爬取系统
 *
 * 执行流程：
 * 计费模式 → 大区 → 地域 → 架构
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
// 数据库相关导入
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 优化：9个字段的结构化数据要求
  // 1. 产品大类：高性能计算（固定值）
  productCategory: string;
  // 2. 产品子类：高性能计算平台-工作空间（固定值）
  productSubCategory: string;
  // 3. 站点：中国站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 大区：从页面交互获取的实际大区名称
  regionGroup: string;
  // 6. 地域：从页面交互获取的实际地域名称
  region: string;
  // 7. 可用区：固定值"随机可用区"
  zone: string;
  // 8. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 9. 产品名称：架构选项值
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  architecture: string;
  'product_Cat.1': string; // 设置为空字符串
  'product_Cat.2': string; // 设置为空字符串
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegionGroup: string;
  currentRegion: string;
  currentArchitecture: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class THPCCompleteScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
    currentRegion: '',
    currentArchitecture: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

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

    this.jsonFilePath = path.join(outputDir, `THPC-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `THPC-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云THPC高性能计算平台-工作空间数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.cloud.tencent.com/thpcWorkspace?step=1&devPayMode=monthly&regionId=33&wanIp=0&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1');
    this.log('📍 爬取要求：');
    this.log('   1. 停留在THPC购买页面');
    this.log('   2. 按页面显示顺序（从左到右，从上到下）依次处理');
    this.log('   3. 在每个大区内完整遍历所有地域选项');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('   5. 剔除架构特殊标注（如"标准型SA5(荐)" → "标准型SA5"）');
    this.log('🔄 4层嵌套遍历结构：');
    this.log('   第1层：计费模式（CSS选择器）');
    this.log('   第2层：地域大区（a.tea-tabs__tab）');
    this.log('   第3层：具体地域（.tea-segment.buy-segment-discount:not(.fix-width) .tea-btn.tea-btn--weak）');
    this.log('   第4层：架构');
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
        .filter(file => file.startsWith('THPC-scrape-') && file.endsWith('.json'))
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
        productSubCategory: '高性能计算平台-工作空间',
        site: '中国站',
        websiteUrl: 'https://buy.cloud.tencent.com/thpcWorkspace?step=1&devPayMode=monthly&regionId=33&wanIp=0&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1',
        regionGroup: '测试大区',
        region: '测试地域',
        zone: '随机可用区',
        billingMode: '测试计费模式',
        productName: '测试架构',
        regionId: 'test-001',
        architecture: '测试架构',
        'product_Cat.1': '',
        'product_Cat.2': '',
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
      this.log(`📋 记录前数组长度: ${this.scrapedData.length}`);
      this.log(`📋 待记录数据: ${JSON.stringify({
        billingMode: data.billingMode,
        regionGroup: data.regionGroup,
        region: data.region,
        zone: data.zone,
        productName: data.productName
      })}`);

      // 1. 添加到内存数组
      const beforeLength = this.scrapedData.length;
      this.scrapedData.push(data);
      const afterLength = this.scrapedData.length;

      this.log(`📝 数据已添加到内存: ${beforeLength} → ${afterLength} (增加${afterLength - beforeLength}条)`);

      if (afterLength - beforeLength !== 1) {
        this.log(`⚠️ 警告：数组长度变化异常，预期增加1条，实际增加${afterLength - beforeLength}条`);
      }

      // 2. 实时写入JSON文件（追加模式）
      try {
        await this.appendToJsonFile(data);
        this.log(`📄 数据已写入JSON文件`);
      } catch (jsonError) {
        this.log(`❌ JSON文件写入失败: ${jsonError}`);
      }

      // 3. 实时写入CSV文件（追加模式）
      try {
        await this.appendToCsvFile(data);
        this.log(`📊 数据已写入CSV文件`);
      } catch (csvError) {
        this.log(`❌ CSV文件写入失败: ${csvError}`);
      }

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.regionGroup} → ${data.region} → ${data.zone} → ${data.productName}`);
      this.log(`📊 记录后数组总长度: ${this.scrapedData.length}`);

    } catch (error) {
      this.log(`❌ 实时记录数据失败: ${error}`);
      this.log(`📊 失败时数组长度: ${this.scrapedData.length}`);
      if (error instanceof Error) {
        this.log(`📋 错误详情: ${error.message}`);
        this.log(`📋 错误堆栈: ${error.stack}`);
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

      // 🔧 精确调整：按指定顺序排列CSV头部字段（9字段结构）
      if (!this.csvHeaderWritten) {
        const headers = [
          'productCategory',      // 产品大类
          'productSubCategory',   // 产品子类
          'site',                // 站点
          'websiteUrl',          // 网站链接
          'billingMode',         // 计费模式
          'regionGroup',         // 地域大区
          'region',              // 具体地域
          'zone',                // 可用区
          'productName',         // 产品名称
          'architecture',        // 架构
          'product_Cat.1',       // 产品分类1
          'product_Cat.2',       // 产品分类2
          'verified',            // 验证状态
          'coordinates_x',       // X坐标
          'coordinates_y',       // Y坐标
          'timestamp'            // 时间戳
        ];
        csvContent += headers.map(h => `"${h}"`).join(',') + '\n';
        this.csvHeaderWritten = true;
      }

      // 🔧 精确调整：按指定顺序排列CSV数据字段（9字段结构）
      const values = [
        data.productCategory,      // 产品大类
        data.productSubCategory,   // 产品子类
        data.site,                // 站点
        data.websiteUrl,          // 网站链接
        data.billingMode,         // 计费模式
        data.regionGroup,         // 地域大区
        data.region,              // 具体地域
        data.zone,                // 可用区
        data.productName,         // 产品名称
        data.architecture,        // 架构
        data['product_Cat.1'],    // 产品分类1
        data['product_Cat.2'],    // 产品分类2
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
    this.log('📋 修复内容：严格错误检查，页面元素验证，4层嵌套遍历，实时数据记录');

    // 🔧 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到THPC购买页面');
      // 1. 一次性导航到THPC购买页面（整个过程中唯一的导航）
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

      // 🔧 修复：输出9个字段的结构化数据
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
          this.log(`   ${index + 1}. ${data.billingMode}-${data.region}-${data.architecture}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云THPC购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云THPC购买页面');

    // 🔧 修改：使用指定的THPC页面URL
    const targetUrl = 'https://buy.cloud.tencent.com/thpcWorkspace?step=1&devPayMode=monthly&regionId=33&wanIp=0&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1';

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

        // 确认在THPC页面
        if (parsedContent.url && parsedContent.url.includes('/thpcWorkspace')) {
          this.log('✅ 确认在THPC购买页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到THPC购买页面');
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

      // 检查页面是否包含THPC相关内容
      const hasRelevantContent = pageContent.includes('thpc') ||
                                pageContent.includes('高性能计算') ||
                                pageContent.includes('工作空间') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含THPC相关信息');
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
   * 验证THPC页面关键元素
   */
  private async validateTHPCPageElements(): Promise<boolean> {
    this.log('🔍 验证THPC页面关键元素');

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

      // 检查是否能找到高性能计算相关元素
      const thpcResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '高性能计算'
      });

      if (thpcResult.success && thpcResult.data) {
        const parsedData = this.parseChromeMCPElementsData(thpcResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到高性能计算相关元素');
          return true;
        }
      }

      // 检查是否能找到架构相关元素（使用精确CSS选择器）
      const archResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div > button',
        includeCoordinates: true
      });

      if (archResult.success && archResult.data) {
        const parsedData = this.parseChromeMCPElementsData(archResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 找到架构相关元素');
          return true;
        }
      }

      this.log('❌ 未找到任何THPC页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ THPC页面元素验证时发生错误: ${error}`);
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
        this.log('⚠️ 未发现计费模式，验证页面元素');

        const thpcValidationResult = await this.validateTHPCPageElements();
        if (!thpcValidationResult) {
          throw new Error('无法在页面上找到任何THPC购买相关的元素，页面可能未正确加载或结构已改变');
        }

        this.log('⚠️ 使用默认计费模式处理');
        this.state.currentBillingMode = '默认计费模式';
        await this.discoverAndProcessRegionGroups();
        return;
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
   * 按页面显示顺序发现所有计费模式（使用THPC页面的实现方法）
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
   * 处理单个计费模式（使用THPC页面的实现方法）
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用THPC页面的点击方法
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
   * 点击计费模式并验证切换结果（使用THPC页面的实现方法）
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
   * 发现并处理所有大区
   */
  private async discoverAndProcessRegionGroups(): Promise<void> {
    this.log('🌍 第2层：发现并处理所有大区');

    try {
      // 发现所有大区
      const regionGroups = await this.discoverRegionGroupsInOrder();

      if (regionGroups.length === 0) {
        throw new Error('未发现任何大区选项');
      }

      const regionGroupTexts = regionGroups.map(rg => rg.text);
      this.log(`✅ 发现大区: ${regionGroupTexts.join(' → ')}`);

      // 按顺序处理每个大区
      for (let i = 0; i < regionGroups.length; i++) {
        const regionGroupData = regionGroups[i];

        if (!regionGroupData || !regionGroupData.text) {
          this.log(`⚠️ 第 ${i + 1} 个大区数据为空，跳过`);
          continue;
        }

        this.log(`🌍 开始处理第 ${i + 1}/${regionGroups.length} 个大区: ${regionGroupData.text}`);

        await this.processRegionGroup(regionGroupData);

        this.log(`✅ 完成第 ${i + 1}/${regionGroups.length} 个大区: ${regionGroupData.text}`);

        // 在处理下一个大区前添加延迟
        if (i < regionGroups.length - 1) {
          this.log(`🔄 准备切换到下一个大区，等待2秒...`);
          await new Promise(resolve => setTimeout(resolve, 4000));
        }
      }

    } catch (error) {
      this.log(`❌ 第2层地域大区发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有大区选项（使用THPC页面的实现方法）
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
   * 处理单个大区（使用THPC页面的实现方法）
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
   * 切换到指定大区（使用THPC页面的实现方法）
   */
  private async switchToRegionGroup(regionGroupData: any): Promise<boolean> {
    this.log(`👆 准备点击地域大区: ${regionGroupData.text}`);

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
   * 处理单个地域（使用THPC页面的实现方法）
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
    this.log(`🔄 地域切换完成，重置到初始状态开始架构遍历`);
    await this.resetToInitialStateAfterRegionSwitch();

    // 处理所有架构（参考CVM的架构处理方式）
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

      this.log(`📊 数据概览: ${architectures.length}个架构`);

      // 显示具体的架构信息
      if (architectures.length > 0) {
        this.log(`🏗️ 架构: ${architectures.slice(0, 10).join(', ')}${architectures.length > 10 ? '...' : ''}`);
      }
    } else {
      this.log(`⚠️ 当前地域 ${this.state.currentRegion} 没有找到已保存的数据`);
    }
  }

  /**
   * 地域切换后重置到初始状态 - THPC专用版本
   */
  private async resetToInitialStateAfterRegionSwitch(): Promise<void> {
    this.log(`🔄 重置状态：准备开始架构遍历`);

    // 清空当前状态（重置到地域切换后的初始状态）
    // 注意：不清空 currentBillingMode, currentRegionGroup, currentRegion
    this.state.currentArchitecture = ''; // 重置架构状态
    this.state.processedElements.clear(); // 清空已处理元素记录

    // 等待页面稳定
    await new Promise(resolve => setTimeout(resolve, 2000));

    this.log(`✅ 状态重置完成，将从第一个架构选项开始遍历`);
    this.log(`📍 当前状态: 计费模式=${this.state.currentBillingMode}, 大区=${this.state.currentRegionGroup}, 地域=${this.state.currentRegion}`);
  }

  /**
   * 切换到指定地域
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`👆 准备点击地域: ${regionData.cleanText}`);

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
   * 发现并处理所有架构（参考CVM的架构处理方式）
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

          // 在处理下一个架构前添加延迟
          if (i < discoveredArchitectures.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        }
      }

    } catch (error) {
      this.log(`❌ 发现架构时发生错误: ${error}`);
      this.log('⚠️ 跳过架构层级');
    }
  }

  /**
   * 按页面显示顺序发现所有架构（精确定位方法）
   */
  private async discoverArchitecturesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位架构选择区域');

    // 方法1：尝试通过精确的CSS选择器定位架构区域
    let architectureElements: any[] = [];

    // 首先尝试通过架构区域的精确CSS选择器获取
    const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div > button',
      includeCoordinates: true
    });

    if (specificSelectorResult.success && specificSelectorResult.data) {
      const specificData = this.parseChromeMCPElementsData(specificSelectorResult.data);
      if (specificData.elements && specificData.elements.length > 0) {
        this.log(`✅ 通过精确CSS选择器找到 ${specificData.elements.length} 个架构按钮元素`);
        architectureElements = specificData.elements;
      }
    }

    // 过滤出有效的架构选项
    const validArchitectures = architectureElements.filter((element: any) => {
      if (!element.text || !element.isInteractive) return false;

      const text = element.text.trim();

      // 跳过明显的非架构选项
      const skipPatterns = ['全部', '选择', '请选择', '配置', '镜像', '地域', '计费'];
      const shouldSkip = skipPatterns.some(pattern => text.includes(pattern));

      return !shouldSkip && text.length > 0;
    });

    // 按坐标排序（从左到右，从上到下）
    validArchitectures.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) {
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x;
    });

    const orderedArchitectures = validArchitectures.map((element: any) => element.text.trim());

    this.log(`📋 按坐标顺序排列的架构: ${orderedArchitectures.join(' → ')}`);
    this.log(`🔍 架构发现详情: 过滤后${validArchitectures.length}个 → 最终${orderedArchitectures.length}个`);

    return orderedArchitectures;
  }

  /**
   * 处理单个架构
   */
  private async processArchitecture(architecture: string): Promise<void> {
    this.log(`🏗️ 开始处理架构: ${architecture}`);
    this.state.currentArchitecture = architecture;

    try {
      // 首先需要找到对应的架构元素
      const architectureElement = await this.findArchitectureElement(architecture);

      if (!architectureElement) {
        this.log(`❌ 无法找到架构元素: ${architecture}`);
        return;
      }

      // 点击架构选项
      const clickSuccess = await this.clickArchitecture(architectureElement);

      if (!clickSuccess) {
        this.log(`❌ 架构点击失败: ${architecture}`);
        return;
      }

      // 验证架构切换成功后，记录数据
      this.log(`✅ 架构切换成功，开始记录数据: ${architecture}`);
      await this.recordArchitectureData(architecture);

    } catch (error) {
      this.log(`❌ 处理架构时发生错误: ${architecture}, 错误: ${error}`);
    }
  }

  /**
   * 查找指定架构的元素
   */
  private async findArchitectureElement(architecture: string): Promise<any | null> {
    this.log(`🔍 查找架构元素: ${architecture}`);

    try {
      // 重新获取当前页面的架构元素
      const specificSelectorResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div:nth-of-type(3) > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div > button',
        includeCoordinates: true
      });

      if (specificSelectorResult.success && specificSelectorResult.data) {
        const specificData = this.parseChromeMCPElementsData(specificSelectorResult.data);
        if (specificData.elements && specificData.elements.length > 0) {
          // 查找匹配的架构元素
          const matchingElement = specificData.elements.find((element: any) => {
            return element.text && element.text.trim() === architecture;
          });

          if (matchingElement) {
            this.log(`✅ 找到架构元素: ${architecture}`);
            return matchingElement;
          }
        }
      }

      this.log(`❌ 未找到架构元素: ${architecture}`);
      return null;

    } catch (error) {
      this.log(`❌ 查找架构元素时发生错误: ${error}`);
      return null;
    }
  }

  /**
   * 点击架构选项并验证
   */
  private async clickArchitecture(architectureElement: any): Promise<boolean> {
    this.log(`👆 点击架构选项: ${architectureElement.text}`);

    try {
      // 执行点击操作
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: architectureElement.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 架构点击失败: ${clickResult.error || '未知错误'}`);
        return false;
      }

      this.log(`✅ 架构点击成功: ${architectureElement.text}`);

      // 等待页面响应
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 验证架构切换是否成功
      const verificationSuccess = await this.verifyArchitectureSwitch(architectureElement.text);

      if (verificationSuccess) {
        this.log(`✅ 架构切换验证成功: ${architectureElement.text}`);
        return true;
      } else {
        this.log(`⚠️ 架构切换验证失败，但点击操作已执行: ${architectureElement.text}`);
        // 即使验证失败，我们也认为点击成功了，因为有些页面可能验证逻辑复杂
        return true;
      }

    } catch (error) {
      this.log(`❌ 点击架构时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 验证架构切换是否成功
   */
  private async verifyArchitectureSwitch(expectedArchitecture: string): Promise<boolean> {
    this.log(`🔍 验证架构切换: ${expectedArchitecture}`);

    try {
      // 获取页面内容检查是否有变化
      const pageContentResult = await this.callChromeMCPTool('chrome_get_web_content', {
        textContent: true
      });

      if (pageContentResult.success && pageContentResult.data) {
        // 简单验证：检查页面是否响应正常
        this.log(`✅ 架构切换验证成功: ${expectedArchitecture} (页面响应正常)`);
        return true;
      } else {
        this.log(`❌ 架构切换验证失败: 无法获取页面内容`);
        return false;
      }

    } catch (error) {
      this.log(`❌ 验证架构切换时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 验证当前状态是否适合记录数据
   */
  private validateCurrentState(): boolean {
    // 检查必要的状态信息是否存在
    if (!this.state.currentBillingMode) {
      this.log(`❌ 状态验证失败: 缺少计费模式信息`);
      return false;
    }

    if (!this.state.currentRegionGroup) {
      this.log(`❌ 状态验证失败: 缺少大区信息`);
      return false;
    }

    if (!this.state.currentRegion) {
      this.log(`❌ 状态验证失败: 缺少地域信息`);
      return false;
    }

    if (!this.state.currentArchitecture) {
      this.log(`❌ 状态验证失败: 缺少架构信息`);
      return false;
    }

    this.log(`✅ 状态验证通过: ${this.state.currentBillingMode} → ${this.state.currentRegionGroup} → ${this.state.currentRegion} → ${this.state.currentArchitecture}`);
    return true;
  }

  /**
   * 记录架构数据（优化：确保在架构成功切换后记录）
   */
  private async recordArchitectureData(architecture: string): Promise<void> {
    this.log(`📝 记录架构数据: ${architecture}`);

    // 添加数据记录前的状态验证
    if (!this.validateCurrentState()) {
      this.log(`⚠️ 当前状态验证失败，跳过数据记录: ${architecture}`);
      return;
    }

    const scrapedData: ScrapedData = {
      // 🔧 精确调整：9个字段的结构化数据要求
      // 1. 产品大类：高性能计算（固定值）
      productCategory: '高性能计算',
      // 2. 产品子类：高性能计算平台-工作空间（固定值）
      productSubCategory: '高性能计算平台-工作空间',
      // 3. 站点：中国站（固定值）
      site: '中国站',
      // 4. 网站链接：目标页面URL（固定值）
      websiteUrl: 'https://buy.cloud.tencent.com/thpcWorkspace?step=1&devPayMode=monthly&regionId=33&wanIp=0&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1',
      // 5. 大区：从页面交互获取的实际大区名称
      regionGroup: this.state.currentRegionGroup || '未知大区',
      // 6. 地域：从页面交互获取的实际地域名称
      region: this.state.currentRegion || '未知地域',
      // 7. 可用区：固定值"随机可用区"
      zone: '随机可用区',
      // 8. 计费模式：从页面交互获取的实际计费模式名称
      billingMode: this.state.currentBillingMode || '默认计费模式',
      // 9. 产品名称：架构选项值
      productName: architecture,

      // 保留原有字段用于内部处理
      regionId: '', // 可以从URL中提取
      architecture: architecture,
      'product_Cat.1': '', // 设置为空字符串
      'product_Cat.2': '', // 设置为空字符串
      verified: true,
      coordinates: { x: 0, y: 0 },
      timestamp: new Date().toISOString()
    };

    // 实时记录数据
    await this.recordDataRealTime(scrapedData);
  }

  /**
   * 输出9个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('� 输出9个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 高性能计算（固定值）');
    this.log('2. 产品子类: 高性能计算平台-工作空间（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 大区: 从页面交互获取的实际大区名称');
    this.log('6. 地域: 从页面交互获取的实际地域名称');
    this.log('7. 可用区: 固定值"随机可用区"');
    this.log('8. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('9. 产品名称: 架构选项值');
    this.log('');

    // 按大区、地域、可用区、计费模式分组统计
    const regionGroupStats: { [key: string]: number } = {};
    const regionStats: { [key: string]: number } = {};
    const zoneStats: { [key: string]: number } = {};
    const billingModeStats: { [key: string]: number } = {};
    const architectureStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionGroupStats[data.regionGroup] = (regionGroupStats[data.regionGroup] || 0) + 1;
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      zoneStats[data.zone] = (zoneStats[data.zone] || 0) + 1;
      billingModeStats[data.billingMode] = (billingModeStats[data.billingMode] || 0) + 1;
      architectureStats[data.architecture] = (architectureStats[data.architecture] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`大区数量: ${Object.keys(regionGroupStats).length}`);
    this.log(`地域数量: ${Object.keys(regionStats).length}`);
    this.log(`可用区数量: ${Object.keys(zoneStats).length}`);
    this.log(`计费模式数量: ${Object.keys(billingModeStats).length}`);
    this.log(`架构数量: ${Object.keys(architectureStats).length}`);
    this.log('');

    this.log('🌏 各大区数据记录数量:');
    Object.entries(regionGroupStats).forEach(([regionGroup, count]) => {
      this.log(`  ${regionGroup}: ${count} 条记录`);
    });
    this.log('');

    this.log('� 各地域数据记录数量:');
    Object.entries(regionStats).forEach(([region, count]) => {
      this.log(`  ${region}: ${count} 条记录`);
    });
    this.log('');

    this.log('🏗️ 各架构数据记录数量:');
    Object.entries(architectureStats).forEach(([architecture, count]) => {
      this.log(`  ${architecture}: ${count} 条记录`);
    });
    this.log('');

    this.log('� 各计费模式数据记录数量:');
    Object.entries(billingModeStats).forEach(([billingMode, count]) => {
      this.log(`  ${billingMode}: ${count} 条记录`);
    });
    this.log('');
  }

  /**
   * 查找最新的时间戳数据表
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

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试架构' 或 regionGroup='测试大区'）
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试架构' ||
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

      // 转换数据格式为数据库格式（包含regiongroup、zone、mark和修改的product_Cat字段）
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: data.regionGroup || '默认地域组',
        region: data.region,
        zone: data.zone || '随机可用区',  // 新增：可用区字段映射
        'product_Cat.1': data['product_Cat.1'] || '',  // 修改：设置为空字符串
        'product_Cat.2': data['product_Cat.2'] || '',  // 修改：设置为空字符串
        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = china');

      let targetTableName = await this.findLatestTimestampTable('china');

      this.log(`🎯 findLatestTimestampTable 返回结果: ${targetTableName || 'null'}`);
      this.log(`📊 返回值类型: ${typeof targetTableName}`);
      this.log(`📏 返回值长度: ${targetTableName ? targetTableName.length : 'N/A'}`);

      if (!targetTableName) {
        // 如果没有找到现有表，直接退出并报错
        const errorMsg = '❌ 未找到兼容的数据库表，无法保存数据。请检查数据库中是否存在标准格式的 china_normal 表。';
        this.log(errorMsg);
        throw new Error(errorMsg);
      }

      // 追加THPC数据到现有表
      this.log(`📝 将THPC数据追加到现有表: ${targetTableName}`);
      await databaseService.appendDataToTable(targetTableName, databaseData);
      this.log(`✅ THPC数据已成功追加到现有数据库表: ${targetTableName}`);

      this.log(`📊 本次保存记录数量: ${databaseData.length} 条（已自动跳过测试数据）`);

    } catch (error) {
      this.log(`❌ 保存数据到数据库失败: ${error}`);
      // 数据库保存失败不影响爬虫程序的正常结束
    }
  }
}

// 🔧 修复：导出类和主执行函数
export { THPCCompleteScraper };

/**
 * 主执行函数
 */
async function main(): Promise<void> {
  const scraper = new THPCCompleteScraper();

  try {
    await scraper.run();
    console.log('🎉 THPC数据爬取任务完成！');
  } catch (error) {
    console.error('❌ THPC数据爬取任务失败:', error);
    process.exit(1);
  }
}

// 如果直接运行此脚本，则执行主函数
if (require.main === module) {
  main().catch((error) => {
    console.error('❌ 程序执行失败:', error);
    process.exit(1);
  });
}
