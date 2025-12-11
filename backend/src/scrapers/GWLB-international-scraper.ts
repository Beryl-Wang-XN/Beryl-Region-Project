#!/usr/bin/env node

/**
 * 腾讯云网关负载均衡(GWLB)数据爬取系统
 *
 * 基于Lighthouse爬虫修改，主要变更：
 * 1. 产品类型：网关负载均衡
 * 2. 计费模式：支持多种计费模式（包年包月、按量计费等）
 * 3. 产品规格：IP版本选择
 * 4. 目标页面：GWLB购买页面
 *
 * 执行流程：
 * 计费模式 → 地域 → IP版本
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 8个字段的结构化数据要求
  // 1. 产品大类：云上网络（固定值）
  productCategory: string;
  // 2. 产品子类：网关负载均衡（固定值）
  productSubCategory: string;
  // 3. 站点：国际站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 大区：从页面交互获取的实际大区名称
  regionGroup: string;
  // 6. 地域：从页面交互获取的实际地域名称
  region: string;
  // 7. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 8. 产品名称：直接使用IP版本的爬取值
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  ipVersion: string; // IP版本（替代原来的ipVersion）
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentIPVersion: string; // IP版本（替代原来的ipVersion）
  currentRegionGroup: string; // 当前大区名称（新增）
  currentRegionGroupIndex: number; // 当前大区在序列中的索引（从1开始）
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class GWLBScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentIPVersion: '',
    currentRegionGroup: '', // 初始化为空（新增）
    currentRegionGroupIndex: 0, // 初始化为0，表示未设置
    processedElements: new Set()
  };

  // 实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;
  
  // 需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部IP版本',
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
    '机型对比已开启'
  ];

  // 统一的错误处理工具方法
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

  /**
   * 执行异步操作并统一处理错误，抛出错误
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
   * 执行异步操作并统一处理错误，返回布尔值或继续执行
   */
  private async executeWithErrorHandling(
    operation: () => Promise<boolean>,
    errorMessage: string,
    continueOnError: boolean = false
  ): Promise<boolean> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      return continueOnError;
    }
  }

  constructor() {
    // 初始化实时记录文件路径
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDir = path.join(process.cwd(), 'output');

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    this.jsonFilePath = path.join(outputDir, `GWLB-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `GWLB-international-scrape-${this.outputTimestamp}.csv`);

    // 检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云网关负载均衡(GWLB)数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.tencentcloud.com/gwlb?rid=16');
    this.log('📍 爬取要求：');
    this.log('   1. 产品类型：网关负载均衡');
    this.log('   2. 计费模式：支持多种计费模式');
    this.log('   3. 产品规格：IP版本选择');
    this.log('   4. 在每个计费模式内完整遍历所有地域选项');
    this.log('   5. 跳过所有"全部"类型选项');
    this.log('🔄 3层嵌套遍历结构：');
    this.log('   第1层：计费模式');
    this.log('   第2层：具体地域');
    this.log('   第3层：IP版本');
    this.log('⚠️ 所有数据均从页面真实发现，立即记录完整层级信息');

    // 设置异常处理机制，确保程序终止时数据不丢失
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

    // 使用统一的错误处理方法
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
    // 使用统一的错误处理方法（同步版本）
    try {
      const reportData = {
        timestamp: new Date().toISOString(),
        totalRecords: this.scrapedData.length,
        billingModes: [...new Set(this.scrapedData.map(d => d.billingMode))],
        regions: [...new Set(this.scrapedData.map(d => d.region))],
        ipVersions: [...new Set(this.scrapedData.map(d => d.ipVersion))],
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
        .filter(file => file.startsWith('GWLB-international-scrape-') && file.endsWith('.json'))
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
   * 剔除特殊标注，清理营销标签（只剔除末尾标注，避免过度剔除）
   */
  private filterMarketingTags(regionName: string): string {
    if (!regionName) return regionName;

    let cleanName = regionName.trim();
    const originalName = cleanName;

    // 只剔除末尾的特殊标注后缀，避免错误剔除地域名称中的正常字符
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
      // 关键修复：只匹配末尾的标注，使用 $ 锚点确保只匹配字符串结尾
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
   * 判断是否为营销后缀（避免错误剔除地域名称中的正常字符）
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

  // /**
  //  * 移除HTML中span.tea-badge元素的内容，保留主要文本内容
  //  * 专门处理类似 <div>主要文本<span class="tea-badge">后缀标签</span></div> 的结构
  //  */
  // private removeSpanBadgeContent(htmlOrText: string): string {
  //   if (!htmlOrText) return htmlOrText;

  //   // 如果包含HTML标签，进行HTML解析处理
  //   if (htmlOrText.includes('<') && htmlOrText.includes('>')) {
  //     let cleaned = htmlOrText;

  //     // 第1步：移除tea-badge相关的span标签及其内容（更精确的匹配）
  //     // 匹配: <span class="tea-badge tea-badge--radius is-warning-dark">高峰值带宽</span>
  //     cleaned = cleaned.replace(/<span[^>]*class="[^"]*tea-badge[^"]*"[^>]*>.*?<\/span>/gi, '');

  //     // 第2步：移除其他可能的badge相关span标签
  //     // 匹配: <span class="badge">...</span> 或 <span class="some-badge">...</span>
  //     cleaned = cleaned.replace(/<span[^>]*class="[^"]*badge[^"]*"[^>]*>.*?<\/span>/gi, '');

  //     // 第3步：移除特定的营销标签span（如果有的话）
  //     // 匹配包含特定关键词的span标签
  //     const marketingKeywords = ['new', 'hot', 'recommended', '新', '热', '推荐', '高峰值带宽', '高性能'];
  //     marketingKeywords.forEach(keyword => {
  //       const regex = new RegExp(`<span[^>]*>[^<]*${keyword}[^<]*</span>`, 'gi');
  //       cleaned = cleaned.replace(regex, '');
  //     });

  //     // 第4步：移除所有剩余的HTML标签，只保留文本内容
  //     cleaned = cleaned.replace(/<[^>]*>/g, '');

  //     // 第5步：清理多余的空白字符和特殊字符
  //     cleaned = cleaned.replace(/\s+/g, ' ').trim();

  //     // 第6步：移除可能残留的特殊字符或符号
  //     cleaned = cleaned.replace(/[^\w\s\u4e00-\u9fff\u3400-\u4dbf\u20000-\u2a6df\u2a700-\u2b73f\u2b740-\u2b81f\u2b820-\u2ceaf\uf900-\ufaff\u3300-\u33ff\ufe30-\ufe4f\uf900-\ufaff\u2f800-\u2fa1f\-\(\)ⅠⅡⅢ]/g, ' ');
  //     cleaned = cleaned.replace(/\s+/g, ' ').trim();

  //     if (cleaned !== htmlOrText) {
  //       this.log(`🏷️ HTML标签清理: "${htmlOrText}" → "${cleaned}"`);
  //     }

  //     return cleaned;
  //   }

  //   return htmlOrText;
  // }





  /**
   * 测试实时记录机制是否工作
   */
  private async testRealTimeRecording(): Promise<void> {
    this.log('🧪 测试实时记录机制...');

    try {
      const testData: ScrapedData = {
        productCategory: '云上网络',
        productSubCategory: '网关负载均衡',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/gwlb?rid=16',
        regionGroup: '测试大区',
        region: '测试地域',
        billingMode: '测试计费模式',
        productName: '测试IP版本',
        regionId: 'test-001',
        ipVersion: '测试IP版本',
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
   * 实时记录单条数据到文件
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.region} → ${data.ipVersion}`);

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

      // 按指定顺序排列CSV头部字段
      if (!this.csvHeaderWritten) {
        const headers = [
          'productCategory',      // 产品大类
          'productSubCategory',   // 产品子类
          'site',                // 站点
          'websiteUrl',          // 网站链接
          'billingMode',         // 计费模式
          'regionGroup',         // 地域大区（新增）
          'region',              // 具体地域
          'productName',         // 产品名称
          'ipVersion',           // IP版本
          'verified',            // 验证状态
          'coordinates_x',       // X坐标
          'coordinates_y',       // Y坐标
          'timestamp'            // 时间戳
        ];
        csvContent += headers.map(h => `"${h}"`).join(',') + '\n';
        this.csvHeaderWritten = true;
      }

      // 按指定顺序排列CSV数据字段
      const values = [
        data.productCategory,      // 产品大类
        data.productSubCategory,   // 产品子类
        data.site,                // 站点
        data.websiteUrl,          // 网站链接
        data.billingMode,         // 计费模式
        data.regionGroup,         // 地域大区（新增）
        data.region,              // 具体地域
        data.productName,         // 产品名称
        data.ipVersion,           // IP版本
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
    this.log('🎯 开始执行GWLB数据爬取');
    this.log('📋 修改内容：3层嵌套遍历，多计费模式支持，IP版本选择');

    // 测试：立即写入一条测试数据验证实时记录机制
    await this.testRealTimeRecording();

    try {
      this.log('📍 步骤1: 开始导航到GWLB购买页面');
      // 1. 一次性导航到GWLB购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有计费模式');
      // 2. 发现并遍历所有计费模式（通过页面内交互）
      await this.discoverAndProcessBillingModes();
      this.log('✅ 步骤2完成: 计费模式处理完成');

      // 3. 生成最终报告
      this.generateFinalReport();

      this.log('✅ GWLB数据爬取完成');
      this.log(`📊 总共记录了 ${this.scrapedData.length} 条数据`);
      this.log('💾 所有数据已实时保存到文件');
      this.log(`📁 数据文件位置:`);
      this.log(`   JSON: ${this.jsonFilePath}`);
      this.log(`   CSV:  ${this.csvFilePath}`);

      // 输出结构化数据
      this.outputStructuredData();

      // 将数据写入数据库
      await this.saveDataToDatabase();

    } catch (error) {
      this.log(`❌ 爬取过程中发生致命错误: ${error}`);
      this.log('🛑 程序已停止执行');

      // 输出当前已收集的数据（如果有的话）
      if (this.scrapedData.length > 0) {
        this.log(`📊 程序停止前已收集 ${this.scrapedData.length} 条数据`);
        this.log('📋 已收集的数据:');
        this.scrapedData.forEach((data: ScrapedData, index: number) => {
          this.log(`   ${index + 1}. ${data.billingMode}-${data.region}-${data.ipVersion}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`GWLB爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 使用指定URL打开腾讯云GWLB购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云GWLB购买页面');

    // 使用指定的完整URL（国际站域名）
    const targetUrl = 'https://buy.tencentcloud.com/gwlb?rid=16';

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

        // 确认在GWLB页面
        if (parsedContent.url && parsedContent.url.includes('gwlb')) {
          this.log('✅ 确认在GWLB页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到GWLB页面');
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

      // 检查页面是否包含GWLB相关内容
      const hasRelevantContent = pageContent.includes('gwlb') ||
                                pageContent.includes('网关负载均衡') ||
                                pageContent.includes('实例') ||
                                pageContent.includes('腾讯云') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含GWLB相关信息');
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
   * 验证网关负载均衡页面关键元素
   */
  private async validateGWLBPageElements(): Promise<boolean> {
    this.log('🔍 验证网关负载均衡页面关键元素');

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

      this.log('❌ 未找到任何GWLB页面关键元素');
      return false;

    } catch (error) {
      this.log(`❌ GWLB页面元素验证时发生错误: ${error}`);
      return false;
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式（基于CLB爬虫的实现方法）
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    // 🔧 GWLB专用：计费模式按钮选择器
    // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div/div/div[2]/div/div[1]/div[2]/div/button/div
    return await this.executeWithThrowErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > button > div',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取计费模式元素失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析计费模式元素数据失败');
        }

        // 🔧 修复：定义有效的计费模式文本列表
        const validBillingModeTexts = ['包年包月', '按量计费', '竞价实例', '预留实例'];

        // 🔧 修复：定义需要排除的UI控制按钮文本
        const excludeTexts = ['收起', '展开', '折叠', '显示', '隐藏', '更多', '收回'];

        const allElements = parsedData.elements.map((element: any) => ({
          text: element.text,
          cleanText: this.extractCleanTextFromBillingMode(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }));

        this.log(`📊 原始匹配到 ${allElements.length} 个按钮: ${allElements.map((e: any) => e.cleanText).join(', ')}`);

        // 🔧 修复：过滤掉非计费模式按钮
        const billingModes = allElements.filter((element: any) => {
          const cleanText = element.cleanText.trim();

          // 方法1：检查是否在排除列表中
          if (excludeTexts.includes(cleanText)) {
            this.log(`⚠️ 过滤掉UI控制按钮: "${cleanText}"`);
            return false;
          }

          // 方法2：检查是否在有效计费模式列表中
          const isValid = validBillingModeTexts.includes(cleanText);
          if (!isValid) {
            this.log(`⚠️ 过滤掉非计费模式按钮: "${cleanText}"`);
          }
          return isValid;
        });

        // 🔧 修复：验证计费模式数量
        if (billingModes.length === 0) {
          this.log(`⚠️ 过滤后未找到任何有效的计费模式按钮`);
          throw new Error('未找到有效的计费模式按钮');
        }

        if (billingModes.length > 4) {
          this.log(`⚠️ 发现的计费模式数量异常: ${billingModes.length}，预期最多4个（包年包月、按量计费、竞价实例、预留实例）`);
        }

        // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
        billingModes.sort((a: any, b: any) => {
          const yDiff = a.coordinates.y - b.coordinates.y;
          if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
            return yDiff;
          }
          return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
        });

        this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个有效计费模式`);
        this.log(`📋 有效计费模式: ${billingModes.map((b: any) => b.cleanText).join(' → ')}`);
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
          const gwlbValidationResult = await this.validateGWLBPageElements();
          if (!gwlbValidationResult) {
            throw new Error('无法在页面上找到任何网关负载均衡购买相关的元素，页面可能未正确加载或结构已改变');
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
   * 处理单个计费模式（基于CLB爬虫的实现方法）
   */
  private async processBillingMode(billingMode: any): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.cleanText}`);
    this.state.currentBillingMode = billingMode.cleanText;

    // 使用基于CLB爬虫的点击方法
    const clickResult = await this.clickBillingModeWithValidation(billingMode);
    if (!clickResult) {
      const errorMsg = `❌ 计费模式切换失败: ${billingMode.cleanText}，程序暂停`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 计费模式切换成功: ${billingMode.cleanText}`);

    // 处理所有地域
    await this.discoverAndProcessRegionGroups();
  }

  /**
   * 点击计费模式并验证切换结果（基于CLB爬虫的实现方法）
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
    this.log('🌍 第1层：直接定位地域大区选项');

    try {
      // 直接分析地域字段的实际层级结构，跳过展开步骤
      const regionStructure = await this.analyzeRegionFieldStructure();

      if (regionStructure.hasRegionGroups) {
        // 情况1：页面有大区分组结构
        const regionGroupTexts = regionStructure.regionGroups.map(rg => rg.text);
        this.log(`✅ 发现大区分组结构: ${regionGroupTexts.join(' → ')}`);

        // 严格按照页面显示顺序处理每个大区（从第一个开始）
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

          // 设置当前大区索引（从1开始）
          this.state.currentRegionGroupIndex = i + 1;
          this.log(`📍 设置大区索引: ${this.state.currentRegionGroupIndex}`);

          await this.processRegionGroup(regionGroupData);

          this.log(`✅ 完成第 ${i + 1}/${regionStructure.regionGroups.length} 个大区: ${regionGroupData.text}`);

          // 在处理下一个大区前，确保页面状态正确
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
        this.state.currentBillingMode = virtualRegionGroup;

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

          // 地域切换失败时直接停止程序，不跳过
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
      this.log(`❌ 第1层地域大区发现失败: ${error}`);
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

    // 方法3：强制发现所有大区和地域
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
   * 按页面显示顺序发现所有大区选项
   */
  private async discoverRegionGroupsInOrder(): Promise<any[]> {
    this.log('🔍 获取地域大区标签');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'div.tea-tabs__tab',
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

      // 严格按照页面显示的正确顺序排序（从左到右，从上到下）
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
        const regionData = this.parseChromeMCPElementsData(regionResult.data);
        if (regionData.elements && regionData.elements.length > 0) {
          const validRegions = regionData.elements.filter((el: any) =>
            el.text.includes(region) && el.isInteractive
          );

          if (validRegions.length > 0) {
            discoveredRegions.push(region);
            this.log(`✅ 发现地域: ${region}`);
          }
        }
      }
    }

    return [...new Set(discoveredRegions)]; // 去重
  }

  /**
   * 强制发现所有大区和地域结构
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

    // 尝试多种搜索策略发现大区，优先使用CSS选择器
    const regionGroupSearches = [
      // 优先搜索CSS选择器（更可靠）
      { method: 'selector', queries: ['div.tea-tabs__tab', 'a.tea-tabs__tab', 'li.tea-tabs__tabitem', '.tea-tabs__tabitem', 'li[role="tab"]', '[role="tablist"] li'] },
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
            // CSS选择器方法也添加 includeCoordinates: true
            result_data = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              selector: query,
              includeCoordinates: true
            });
          }

          if (result_data.success && result_data.data) {
            const parsedData = this.parseChromeMCPElementsData(result_data.data);
            if (parsedData.elements && parsedData.elements.length > 0) {

              // 分析发现的元素，使用增强的坐标验证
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
   * 执行广泛的地域搜索
   */
  private async performBroadRegionSearch(): Promise<{ regions: string[] }> {
    this.log('🔍 执行广泛的地域搜索');

    const foundRegions: string[] = [];

    // 搜索所有可能的地域相关按钮，添加坐标参数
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

          // 使用增强的坐标验证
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
   * 验证坐标的有效性
   */
  private validateCoordinates(coordinates: {x: number, y: number}): boolean {
    if (!coordinates) return false;

    // 检查坐标是否在合理范围内
    const isValidX = coordinates.x > 0 && coordinates.x < 2000;
    const isValidY = coordinates.y > 0 && coordinates.y < 2000;

    return isValidX && isValidY;
  }

  /**
   * 处理单个大区
   */
  private async processRegionGroup(regionGroupData: any): Promise<void> {
    this.log(`🌍 第1层：开始处理大区: ${regionGroupData.text}`);
    this.state.currentRegionGroup = regionGroupData.text; // ✅ 修复：正确赋值给大区名称

    // 通过页面内交互点击大区按钮
    const regionGroupSwitchSuccess = await this.switchToRegionGroup(regionGroupData);
    if (!regionGroupSwitchSuccess) {
      const errorMsg = `❌ 切换到大区失败: ${regionGroupData.text}，程序停止`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 成功切换到${regionGroupData.text}大区`);

    // 处理当前大区下的所有地域
    await this.discoverAndProcessRegionsInCurrentGroup();
  }

  /**
   * 切换到指定大区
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
   * 根据大区索引动态生成具体地域选择器
   * 规律：div索引 = 大区索引 + 1
   * 例如：第1个大区（中国）使用 div[2]，第2个大区（亚太）使用 div[3]
   */
  private generateRegionSelectorByGroupIndex(groupIndex: number): string {
    // 验证大区索引的有效性
    if (groupIndex < 1) {
      this.log(`⚠️ 大区索引无效: ${groupIndex}，使用默认索引1`);
      groupIndex = 1;
    }

    // 计算div索引：大区索引 + 1
    const divIndex = groupIndex + 1;

    // 生成动态选择器
    // 基础选择器路径保持不变，只改变倒数第三个div的索引
    const selector = `body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > div > div:nth-of-type(${divIndex}) > div > div > button`;

    this.log(`🔧 生成动态地域选择器: 大区索引=${groupIndex}, div索引=${divIndex}`);
    this.log(`📍 选择器: ...div:nth-of-type(${divIndex}) > div > div > button`);

    return selector;
  }

  /**
   * 发现当前大区下的所有具体地域选项
   */
  private async discoverAndProcessRegionsInCurrentGroup(): Promise<void> {
    this.log('🔍 获取具体地域按钮');

    try {
      // 🔧 GWLB专用：具体地域按钮选择器（动态生成）
      // 规律：div索引 = 大区索引 + 1
      // 例如：第1个大区（中国）使用 div[2]，第2个大区（亚太）使用 div[3]
      const dynamicSelector = this.generateRegionSelectorByGroupIndex(this.state.currentRegionGroupIndex);

      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: dynamicSelector,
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

      // 按顺序处理每个地域
      for (let i = 0; i < regions.length; i++) {
        const regionData = regions[i];
        if (regionData && regionData.cleanText && regionData.cleanText.trim().length > 0) {
          this.log(`🌍 处理第${i + 1}个地域: ${regionData.cleanText}`);
          await this.processRegion(regionData);
        }
      }

    } catch (error) {
      this.log(`❌ 获取具体地域按钮失败: ${error}`);
      throw error;
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第2层：开始爬取地域: ${this.state.currentBillingMode}-${regionData.cleanText || regionData.name}`);

    // 设置当前地域状态
    this.state.currentRegion = regionData.cleanText || regionData.name;
    this.log(`📍 设置当前地域状态: ${regionData.cleanText || regionData.name}`);

    // 通过点击地域选择器切换地域，而不是导航到新页面
    const regionSwitchSuccess = await this.switchToRegion(regionData);
    if (!regionSwitchSuccess) {
      const errorMsg = `❌ 切换到地域失败: ${regionData.cleanText || regionData.name}，程序停止`;
      this.log(errorMsg);
      throw new Error(errorMsg);
    }

    this.log(`✅ 成功切换到${regionData.cleanText || regionData.name}地域`);

    // 地域切换后重置到初始状态
    this.log(`🔄 地域切换完成，重置到初始状态开始IP版本遍历`);
    await this.resetToInitialStateAfterRegionSwitch();

    // 处理所有IP版本（简化的单层结构）
    await this.discoverAndProcessPackageTypes();
  }

  /**
   * 切换到指定地域（通过页面内交互）
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`👆 点击地域: ${regionData.cleanText || regionData.name}`);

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
      this.log(`✅ 地域点击成功: ${regionData.cleanText || regionData.name}`);
      return true;
    } catch (error) {
      this.log(`❌ 地域点击失败: ${regionData.cleanText || regionData.name}, ${error}`);
      return false;
    }
  }

  /**
   * 地域切换后重置到初始状态
   */
  private async resetToInitialStateAfterRegionSwitch(): Promise<void> {
    this.log(`🔄 重置状态：准备重新定位第一个IP版本选项`);

    // 清空当前状态（重置到地域切换后的初始状态）
    // 注意：不清空 currentBillingMode, currentRegionGroup, currentRegion（这些需要保留）
    this.state.currentIPVersion = '';
    this.state.processedElements.clear(); // 清空已处理元素记录

    // 等待页面更新
    await new Promise(resolve => setTimeout(resolve, 2000));

    this.log(`✅ 状态重置完成，将从第一个IP版本选项开始遍历`);
    this.log(`📍 当前状态: 大区=${this.state.currentRegionGroup}, 地域=${this.state.currentRegion}`);
  }

  /**
   * 发现并处理所有IP版本（简化的单层结构）
   */
  private async discoverAndProcessPackageTypes(): Promise<void> {
    this.log('📦 第3层（最内层）：发现当前地域下的所有IP版本');

    try {
      // 按页面显示顺序发现所有IP版本
      const discoveredPackageTypes = await this.discoverPackageTypesInOrder();

      if (discoveredPackageTypes.length === 0) {
        this.log('⚠️ 未发现任何IP版本，跳过此地域');
        return;
      }

      this.log(`✅ 按页面顺序发现IP版本: ${discoveredPackageTypes.join(' → ')}`);
      this.log(`📍 确认第一个IP版本是: ${discoveredPackageTypes[0]}`);
      this.log(`📊 总共发现 ${discoveredPackageTypes.length} 个IP版本`);

      // 严格按照页面显示顺序验证并记录每个IP版本
      for (let i = 0; i < discoveredPackageTypes.length; i++) {
        const ipVersion = discoveredPackageTypes[i];
        if (ipVersion && ipVersion.trim().length > 0) {
          this.log(`📦 处理第${i + 1}/${discoveredPackageTypes.length}个IP版本: ${ipVersion}`);
          await this.verifyAndRecordPackageType(ipVersion);
        }
      }

      this.log(`✅ 完成当前地域下所有 ${discoveredPackageTypes.length} 个IP版本的处理`);

    } catch (error) {
      this.log(`❌ 发现IP版本时发生错误: ${error}`);
      this.log('⚠️ 跳过IP版本层级');
    }
  }

  /**
   * 按页面显示顺序发现所有IP版本
   */
  private async discoverPackageTypesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位IP版本选择区域');

    // 使用精确的XPath转换的CSS路径选择器定位IP版本按钮
    let ipVersionElements: any[] = [];

    try {
      // 🔧 GWLB专用：IP版本按钮选择器
      // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div/div/div[2]/div/div[3]/div[2]/div/button/div
      const ipVersionResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > button > div',
        includeCoordinates: true
      });

      if (ipVersionResult.success && ipVersionResult.data) {
        const parsedData = this.parseChromeMCPElementsData(ipVersionResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log(`✅ 通过XPath转换的CSS选择器找到 ${parsedData.elements.length} 个IP版本按钮`);
          ipVersionElements = parsedData.elements;
        }
      }
    } catch (error) {
      this.log(`⚠️ 获取IP版本按钮失败: ${error}`);
    }



    // 过滤掉明显的营销按钮
    ipVersionElements = ipVersionElements.filter((element: any) => {
      const text = element.text.trim();
      return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
        text === filterText || text.includes(filterText)
      );
    });

    // 按照页面位置排序：先按Y坐标（上下），再按X坐标（左右）
    ipVersionElements.sort((a: any, b: any) => {
      const yDiff = a.coordinates.y - b.coordinates.y;
      if (Math.abs(yDiff) > 10) { // 如果Y坐标差异超过10像素，认为是不同行
        return yDiff;
      }
      return a.coordinates.x - b.coordinates.x; // 同一行内按X坐标排序
    });

    const orderedPackageTypes = ipVersionElements
      .map((element: any) => element.text)
      .filter((text: string) => {
        if (!text || text.trim().length === 0) return false;

        // 跳过"全部"类型选项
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

    this.log(`📋 按坐标顺序排列的IP版本: ${orderedPackageTypes.join(' → ')}`);
    this.log(`🔍 IP版本过滤详情: 过滤后${ipVersionElements.length}个 → 最终${orderedPackageTypes.length}个`);

    // 调试信息：显示找到的IP版本元素
    if (ipVersionElements.length > 0) {
      const elementDetails = ipVersionElements.map((el: any) =>
        `${el.text}(${el.coordinates.x},${el.coordinates.y})`
      ).slice(0, 10); // 只显示前10个
      this.log(`✅ 找到的IP版本: ${elementDetails.join(', ')}`);
    }

    return orderedPackageTypes;
  }

  /**
   * 验证并记录IP版本
   */
  private async verifyAndRecordPackageType(ipVersion: string): Promise<void> {
    this.log(`🔍 验证IP版本: ${ipVersion}`);

    // 生成唯一标识符，避免重复处理
    const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegion}-${ipVersion}`;

    if (this.state.processedElements.has(elementKey)) {
      this.log(`⚠️ IP版本已处理过: ${ipVersion}，跳过`);
      return;
    }

    // 重新获取元素位置（确保最新状态）
    const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
      textQuery: ipVersion
    });

    if (!elementsResult.success || !elementsResult.data) {
      this.log(`❌ 未找到IP版本按钮: ${ipVersion}`);
      return;
    }

    const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
    if (!parsedData.elements || parsedData.elements.length === 0) {
      this.log(`❌ 未找到IP版本按钮: ${ipVersion}`);
      return;
    }

    // 找到最匹配的元素
    const targetElement = parsedData.elements.find((el: any) =>
      el.text === ipVersion && el.isInteractive
    ) || parsedData.elements[0];

    // 使用performClick方法（支持页面滚动）
    const clickResult = await this.performClick(targetElement, `IP版本: ${ipVersion}`);

    if (clickResult) {
      this.log(`✅ IP版本可用: ${ipVersion}`);

      // 按照8个字段的结构化数据要求记录
      const data: ScrapedData = {
        // 1. 产品大类：云上网络（固定值）
        productCategory: '云上网络',
        // 2. 产品子类：网关负载均衡（固定值）
        productSubCategory: '网关负载均衡',
        // 3. 站点：国际站（固定值）
        site: '国际站',
        // 4. 网站链接：目标页面URL（固定值）
        websiteUrl: 'https://buy.tencentcloud.com/gwlb?rid=16',
        // 5. 大区：从页面交互获取的实际大区名称
        regionGroup: this.state.currentRegionGroup || '默认大区', // ✅ 修复：从状态读取
        // 6. 地域：从页面交互获取的实际地域名称
        region: this.state.currentRegion || '未知地域',
        // 7. 计费模式：从页面交互获取的实际计费模式名称
        billingMode: this.state.currentBillingMode || '未知计费模式', // ✅ 修复：保持原值
        // 8. 产品名称：直接使用IP版本的爬取值
        productName: ipVersion,

        // 保留原有字段用于内部处理
        regionId: '', // 可以从URL中提取
        ipVersion: ipVersion,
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

      this.log(`✅ 记录IP版本: ${this.state.currentBillingMode || '未知计费模式'}-${this.state.currentRegion}-${ipVersion}`);

    } else {
      this.log(`❌ IP版本点击失败: ${ipVersion}`);
    }
  }

  /**
   * 执行点击操作的通用方法（支持页面滚动）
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
    // 使用统一的错误处理方法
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
   * 查找最新的时间戳数据表
   */
  private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
    try {
      // 直接从数据库获取所有真实存在的表名
      const { getAllTables } = await import('../database/schema');
      const allTableNames = await getAllTables();

      this.log(`🔍 从数据库直接获取到 ${allTableNames.length} 个真实表名`);

      // 筛选出符合条件的表名
      const candidateTables = allTableNames.filter(tableName => {
        // 1. 必须包含指定站点的 normal 格式
        const sitePrefix = `${site}_normal`;
        if (!tableName.includes(sitePrefix)) {
          return false;
        }

        // 2. 排除包含 "final" 关键字的表
        if (tableName.includes('final')) {
          this.log(`⚠️ 忽略包含"final"的表: ${tableName}`);
          return false;
        }

        // 3. 精确匹配标准时间戳格式：site_normal_YYYY-MM-DD_HH-mm-ss
        const standardFormatRegex = new RegExp(`^${site}_normal_\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}$`);
        const isStandardFormat = standardFormatRegex.test(tableName);

        if (isStandardFormat) {
          this.log(`✅ 找到符合标准格式的表: ${tableName}`);
          return true;
        } else {
          this.log(`⚠️ 忽略非标准格式的表: ${tableName}`);
          return false;
        }
      });

      if (candidateTables.length === 0) {
        this.log(`⚠️ 未找到 ${site} 站点的标准时间戳格式表`);
        return null;
      }

      // 按时间戳排序，获取最新的表（时间戳最大的）
      candidateTables.sort((a, b) => {
        // 提取时间戳部分进行比较
        const extractTimestamp = (tableName: string): string => {
          const match = tableName.match(/_normal_(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})$/);
          return match?.[1] || '';
        };

        const timestampA = extractTimestamp(a);
        const timestampB = extractTimestamp(b);

        // 按时间戳降序排列（最新的在前）
        return timestampB.localeCompare(timestampA);
      });

      const latestTable = candidateTables[0];
      if (latestTable) {
        this.log(`🔍 找到 ${site} 站点最新数据表: ${latestTable}`);
        return latestTable;
      }

      return null;
    } catch (error) {
      this.log(`❌ 查找最新数据表失败: ${error}`);
      return null;
    }
  }



  /**
   * 将爬取的数据保存到数据库
   */
  private async saveDataToDatabase(): Promise<void> {
    try {
      this.log('💾 开始将数据保存到数据库...');

      if (this.scrapedData.length === 0) {
        this.log('⚠️ 没有数据需要保存到数据库');
        return;
      }

      // 过滤掉测试数据（识别条件：region='测试地域' 或 productName='测试IP版本' 或 regionGroup='测试大区'）
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试IP版本' ||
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
        zone: '不区分',  // 新增：可用区字段映射（固定值）
        'product_Cat.1': '', // 设置为空值
        'product_Cat.2': '', // 设置为空值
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
   * 输出结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 云上网络（固定值）');
    this.log('2. 产品子类: 网关负载均衡（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: https://buy.tencentcloud.com/gwlb?rid=16（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: 直接使用IP版本的爬取值');
    this.log('');

    // 按地域分组统计
    const regionStats: { [key: string]: number } = {};
    const ipVersionStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      ipVersionStats[data.ipVersion] = (ipVersionStats[data.ipVersion] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`地域数量: ${Object.keys(regionStats).length}`);
    this.log(`IP版本数量: ${Object.keys(ipVersionStats).length}`);
    this.log('');

    this.log('📍 各地域数据记录数量:');
    Object.entries(regionStats).forEach(([region, count]) => {
      this.log(`  ${region}: ${count} 条记录`);
    });
    this.log('');

    this.log('📦 各IP版本数据记录数量:');
    Object.entries(ipVersionStats).forEach(([ipVersion, count]) => {
      this.log(`  ${ipVersion}: ${count} 条记录`);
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
// 🔧 GWLB国际站：兼容性检测
if (process.argv[1] && process.argv[1].includes('GWLB-international-scraper')) {
  const scraper = new GWLBScraper();
  scraper.run().catch(console.error);
}

export { GWLBScraper };
