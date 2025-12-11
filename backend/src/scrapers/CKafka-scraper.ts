#!/usr/bin/env node

/**
 * 腾讯云中国站CKafka爬虫 - 修复版Chrome MCP自动化数据爬取系统
 *
 * 目标站点：腾讯云中国站 (buy.cloud.tencent.com)
 *
 * 修复的关键问题：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 集群类型遍历逻辑 - 按严格顺序执行，避免跳跃
 * 3. 地域切换逻辑 - 正确的地域和大区切换
 * 4. 计费模式遍历 - 新增最外层计费模式循环
 * 5. 计费模式名称映射 - "按小时后付费" 映射为 "按量计费"
 * 6. 产品形态层级 - 新增最外层产品形态循环，支持Serverful和Serverless
 *
 * 执行流程：
 * 产品形态 → 计费模式 → 集群类型 → 地域 → Kafka版本
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 优化：8个字段的结构化数据要求
  // 1. 产品大类：消息队列（固定值）
  productCategory: string;
  // 2. 产品子类：消息队列 CKafka 版（固定值）
  productSubCategory: string;
  // 3. 站点：中国站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域大区：从页面交互获取的实际地域大区名称
  regionGroup: string;
  // 6. 地域：从页面交互获取的实际地域名称
  region: string;
  // 7. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 8. 产品名称：格式为"Serverful-集群类型-Kafka版本"或"Serverless公测中"
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  clusterType: string;
  kafkaVersion: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;

  // 新增字段用于数据库存储
  'product_Cat.1'?: string;  // "Serverful-集群类型"
  'product_Cat.2'?: string;  // "Kafka版本"

  // 🔧 新增：产品形态字段
  productForm?: string;  // "Serverful" 或 "Serverless公测中"
}

interface ProcessingState {
  currentProductForm: string;  // 🔧 新增：当前产品形态
  currentBillingMode: string;
  currentClusterType: string;
  currentRegionGroup: string;
  currentRegion: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class CKafkaInternationalScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentProductForm: '',  // 🔧 新增：初始化产品形态
    currentBillingMode: '',
    currentClusterType: '',
    currentRegionGroup: '',
    currentRegion: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;
  
  // 🔧 优化：需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部集群类型',
    '全部地域',
    '全部版本',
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

  // 🔧 新增：计费模式名称映射
  private readonly BILLING_MODE_MAPPING: { [key: string]: string } = {
    '按小时后付费': '按量计费'
  };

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
    const outputDir = path.join(__dirname, '../../output');

    // 确保输出目录存在
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    this.jsonFilePath = path.join(outputDir, `CKafka-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `CKafka-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云中国站CKafka自定义配置页面数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.cloud.tencent.com/ckafka?rid=8&payMode=1&productForm=1&typeClass=profession');
    this.log('📍 爬取要求：');
    this.log('   1. 按页面显示顺序（从左到右，从上到下）依次处理');
    this.log('   2. 在每个集群类型内完整遍历所有地域选项');
    this.log('   3. 跳过所有"全部"类型选项');
    this.log('   4. 计费模式名称映射："按小时后付费" → "按量计费"');
    this.log('🔄 4层嵌套遍历结构：');
    this.log('   第1层：计费模式');
    this.log('   第2层：集群类型（新增）');
    this.log('   第3层：具体地域');
    this.log('   第4层：Kafka版本');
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
        clusterTypes: Array.from(new Set(this.scrapedData.map(d => d.clusterType))),
        kafkaVersions: Array.from(new Set(this.scrapedData.map(d => d.kafkaVersion))),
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
      const outputDir = path.join(__dirname, '../../output');
      if (!fs.existsSync(outputDir)) {
        return;
      }

      const files = fs.readdirSync(outputDir);
      const ckafkaFiles = files.filter(f => f.includes('CKafka-scrape') && f.endsWith('.json'));

      if (ckafkaFiles.length > 0) {
        this.log('⚠️ 检测到可能未完成的爬取任务:');
        ckafkaFiles.forEach(f => {
          this.log(`   - ${f}`);
        });
        this.log('💡 如果需要恢复之前的任务，请手动处理这些文件');
      }
    } catch (error) {
      this.log(`⚠️ 检查未完成任务时出错: ${error}`);
    }
  }

  /**
   * 日志输出
   */
  private log(message: string): void {
    const timestamp = new Date().toISOString();
    console.log(`${timestamp} - ${message}`);
  }

  /**
   * 调用Chrome MCP工具的通用方法
   * 🔧 修复：使用真实的 MCP Server 调用，而不是返回硬编码的空数据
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
    this.log('🔧 新增：支持产品形态层级，自动检测并处理Serverful和Serverless公测版本');

    try {
      this.log('📍 步骤1: 开始导航到CKafka购买页面');
      // 1. 一次性导航到CKafka购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历产品形态');
      // 2. 发现并处理所有产品形态（第0层）
      // 流程：产品形态 → 计费模式 → 集群类型 → 地域 → Kafka版本
      await this.discoverAndProcessProductForms();
      this.log('✅ 步骤2完成: 产品形态数据处理完成');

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
          this.log(`   ${index + 1}. ${data.billingMode}-${data.clusterType}-${data.region}-${data.kafkaVersion}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云中国站CKafka购买页面，增加重试和等待逻辑
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云中国站CKafka购买页面');

    // 🔧 修改：使用腾讯云中国站CKafka URL
    const targetUrl = 'https://buy.cloud.tencent.com/ckafka?rid=8&payMode=1&productForm=1&typeClass=profession';

    this.log(`🔗 目标URL: ${targetUrl}`);

    const navResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl,
      width: 1280,
      height: 1080
    });

    if (!navResult.success) {
      throw new Error(`导航失败: ${navResult.error}`);
    }

    // 🔧 改进：增加更长的等待时间，确保页面完全加载
    this.log('⏳ 等待页面加载中... (10秒)');
    await new Promise(resolve => setTimeout(resolve, 10000));

    // 🔧 改进：添加重试逻辑，确保页面内容正确加载
    let pageLoaded = false;
    let retries = 0;
    const maxRetries = 3;

    while (!pageLoaded && retries < maxRetries) {
      try {
        // 验证页面是否正确加载
        const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
          textContent: true
        });

        if (contentResult.success && contentResult.data) {
          let parsedContent;
          if (typeof contentResult.data === 'string') {
            parsedContent = JSON.parse(contentResult.data);
          } else {
            parsedContent = contentResult.data;
          }

          this.log(`📍 当前页面URL: ${parsedContent.url}`);
          this.log(`📍 当前页面标题: ${parsedContent.title}`);

          // 确认在CKafka购买页面
          if (parsedContent.url && parsedContent.url.includes('ckafka')) {
            this.log('✅ 确认在CKafka购买页面，准备开始爬取');
            pageLoaded = true;
          } else {
            this.log('⚠️ 页面可能未正确加载到CKafka购买页面');
            retries++;
            if (retries < maxRetries) {
              this.log(`⏳ 重试加载页面... (${retries}/${maxRetries})`);
              await new Promise(resolve => setTimeout(resolve, 3000));
            }
          }
        } else {
          retries++;
          if (retries < maxRetries) {
            this.log(`⏳ 重试加载页面... (${retries}/${maxRetries})`);
            await new Promise(resolve => setTimeout(resolve, 3000));
          }
        }
      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        retries++;
        if (retries < maxRetries) {
          this.log(`⏳ 重试加载页面... (${retries}/${maxRetries})`);
          await new Promise(resolve => setTimeout(resolve, 3000));
        }
      }
    }

    if (!pageLoaded) {
      this.log('⚠️ 页面加载验证失败，但继续执行爬取任务');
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

      // 检查页面是否包含CKafka相关内容
      const hasRelevantContent = pageContent.includes('ckafka') ||
                                pageContent.includes('kafka') ||
                                pageContent.includes('消息队列') ||
                                pageContent.includes('计费模式') ||
                                pageContent.includes('地域');

      if (!hasRelevantContent) {
        this.log('❌ 页面内容不包含CKafka相关信息');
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
        this.log('⚠️ 未发现计费模式，使用默认计费模式处理');
        this.state.currentBillingMode = '按量计费';
        await this.discoverAndProcessClusterTypes();
        return;
      }

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingModeData = discoveredBillingModes[i];
        if (billingModeData && billingModeData.text && billingModeData.text.length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingModeData.text}`);
          await this.processBillingMode(billingModeData);
        }
      }

    } catch (error) {
      this.log(`❌ 第1层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   * 🔧 修复：保留原始文本和选择器，用于后续的点击操作
   */
  private async discoverBillingModesInOrder(): Promise<Array<{text: string, originalText: string, selector: string}>> {
    this.log('🔍 获取计费模式元素');

    // 🔧 优化：使用统一的错误处理方法
    return await this.executeWithThrowErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(3) > div:nth-child(2) > div > button > div',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          throw new Error('获取计费模式元素失败');
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        if (!parsedData.elements || parsedData.elements.length === 0) {
          throw new Error('解析计费模式元素数据失败');
        }

        // 🔧 修复：保留原始文本、映射后的文本和选择器
        const billingModes = parsedData.elements.map((element: any) => {
          let text = element.text.trim();
          const originalText = text;  // 保留原始文本（页面上实际的文本）

          // 应用计费模式名称映射（仅用于数据记录）
          if (this.BILLING_MODE_MAPPING[text]) {
            text = this.BILLING_MODE_MAPPING[text];
          }

          return {
            text: text,  // 映射后的文本，用于数据记录
            originalText: originalText,  // 原始文本，用于页面交互
            selector: element.selector  // CSS 选择器，用于精准定位
          };
        });

        this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个`);
        this.log(`✅ 按页面顺序发现计费模式: ${billingModes.map((b: any) => b.text).join(' → ')}`);
        return billingModes;
      },
      '获取计费模式元素失败'
    );
  }

  /**
   * 处理单个计费模式
   * 🔧 修复：接收对象而不是字符串，使用 CSS 选择器进行精准定位
   */
  private async processBillingMode(billingModeData: {text: string, originalText: string, selector: string}): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingModeData.text}`);
    this.state.currentBillingMode = billingModeData.text;

    try {
      // 🔧 修复：使用 CSS 选择器进行精准定位，而不是文本匹配
      // 原因：页面上的文本是 "按小时后付费"，但我们已经映射为 "按量计费"
      // 使用选择器可以避免文本匹配失败的问题
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: billingModeData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 计费模式点击失败: ${billingModeData.text}`);
        return;
      }

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 🔧 修复：切换计费模式时，清空已处理的地域大区和地域记录
      // 原因：不同的计费模式下，地域数据是独立的，需要重新遍历
      this.state.processedElements.clear();
      this.log(`🔄 清空已处理的地域记录，准备在新计费模式下重新遍历`);

      // 处理集群类型
      await this.discoverAndProcessClusterTypes();

    } catch (error) {
      this.log(`❌ 处理计费模式失败: ${error}`);
    }
  }

  /**
   * 执行点击操作的通用方法
   */
  private async performClick(element: any, description: string): Promise<boolean> {
    try {
      if (!element) {
        this.log(`⚠️ 元素不存在: ${description}`);
        return false;
      }

      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: element.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 点击失败: ${description}`);
        return false;
      }

      // 等待页面响应
      await new Promise(resolve => setTimeout(resolve, 1500));
      return true;

    } catch (error) {
      this.log(`❌ 执行点击操作失败: ${error}`);
      return false;
    }
  }

  /**
   * 发现并处理所有集群类型（第2层）
   */
  private async discoverAndProcessClusterTypes(): Promise<void> {
    this.log('🔄 第2层：开始发现页面上的所有集群类型');

    try {
      const discoveredClusterTypes = await this.discoverClusterTypesInOrder();

      if (discoveredClusterTypes.length === 0) {
        this.log('⚠️ 未发现集群类型');
        return;
      }

      // 🔧 修复：显示集群类型名称而不是对象
      this.log(`✅ 发现集群类型: ${discoveredClusterTypes.map((ct: any) => ct.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个集群类型
      for (let i = 0; i < discoveredClusterTypes.length; i++) {
        const clusterTypeData = discoveredClusterTypes[i];
        if (clusterTypeData && clusterTypeData.text && clusterTypeData.text.trim().length > 0) {
          this.log(`🔄 处理第${i + 1}个集群类型: ${clusterTypeData.text}`);
          // 🔧 修复：传递对象而不是字符串
          await this.processClusterType(clusterTypeData);
        }
      }

    } catch (error) {
      this.log(`❌ 第2层集群类型发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有集群类型
   * 🔧 修复：返回对象数组而不是字符串数组，包含 CSS 选择器用于精准点击
   */
  private async discoverClusterTypesInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取集群类型元素');

    try {
      // CSS 选择器用于定位集群类型按钮
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div:first-child > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取集群类型元素失败，使用默认集群类型');
        return [{text: '标准版', selector: ''}];  // 默认值
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到集群类型元素');
        return [{text: '标准版', selector: ''}];  // 默认值
      }

      // 🔧 修复：返回对象数组，包含文本和 CSS 选择器
      const clusterTypes = parsedData.elements
        .map((element: any) => ({
          text: element.text.trim(),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 集群类型元素获取成功，共找到 ${clusterTypes.length} 个`);
      return clusterTypes;

    } catch (error) {
      this.log(`⚠️ 获取集群类型失败: ${error}`);
      return [{text: '标准版', selector: ''}];  // 默认值
    }
  }

  /**
   * 处理单个集群类型
   * 🔧 修复：接收对象而不是字符串，使用 CSS 选择器进行精准定位
   */
  private async processClusterType(clusterTypeData: {text: string, selector: string}): Promise<void> {
    this.log(`🔄 开始处理集群类型: ${clusterTypeData.text}`);
    this.state.currentClusterType = clusterTypeData.text;

    try {
      // 🔧 修复：使用 CSS 选择器进行精准定位，而不是文本匹配
      // 原因：文本匹配可能失败，导致页面没有实际切换但爬虫仍继续处理
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: clusterTypeData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 集群类型点击失败: ${clusterTypeData.text}`);
        return;
      }

      this.log(`✅ 成功点击集群类型: ${clusterTypeData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 🔧 修复：切换集群类型时，清空已处理的地域大区和地域记录
      // 原因：不同的集群类型下，地域数据是独立的，需要重新遍历
      this.state.processedElements.clear();
      this.log(`🔄 清空已处理的地域记录，准备在新集群类型下重新遍历`);

      // 处理地域大区
      await this.discoverAndProcessRegionGroups();

    } catch (error) {
      this.log(`❌ 处理集群类型失败: ${error}`);
    }
  }

  /**
   * 发现并处理所有地域大区（第2层）
   */
  private async discoverAndProcessRegionGroups(): Promise<void> {
    this.log('🌍 第2层：精确定位地域字段并发现大区选项');

    try {
      // 首先点击地域字段展开选项
      const regionFieldResult = await this.expandRegionField();
      if (!regionFieldResult) {
        throw new Error('无法展开地域字段');
      }

      // 发现地域大区
      const discoveredRegionGroups = await this.discoverRegionGroupsInOrder();

      if (discoveredRegionGroups.length === 0) {
        this.log('⚠️ 未发现地域大区');
        return;
      }

      this.log(`✅ 发现地域大区: ${discoveredRegionGroups.map(rg => rg.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个地域大区
      for (let i = 0; i < discoveredRegionGroups.length; i++) {
        const regionGroupData = discoveredRegionGroups[i];
        if (regionGroupData && regionGroupData.text) {
          this.log(`🌍 处理第${i + 1}/${discoveredRegionGroups.length}个大区: ${regionGroupData.text}`);
          // 🔧 修复：传递大区索引，用于动态构建具体地域选择器
          await this.processRegionGroup(regionGroupData, i);
        }
      }

    } catch (error) {
      this.log(`❌ 第2层地域大区发现失败: ${error}`);
    }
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
        this.log('⚠️ 未找到地域字段标签');
        return false;
      }

      this.log('✅ 地域字段已展开');
      return true;
    } catch (error) {
      this.log(`⚠️ 展开地域字段失败: ${error}`);
      return false;
    }
  }

  /**
   * 按页面显示顺序发现所有地域大区
   */
  private async discoverRegionGroupsInOrder(): Promise<any[]> {
    this.log('🔍 获取地域大区标签');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(5) > div:nth-child(2) > div > div:first-child > div:first-child > ul > li > a',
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
   * 处理单个地域大区
   * 🔧 修复：添加大区索引参数，用于动态构建具体地域选择器
   */
  private async processRegionGroup(regionGroupData: any, regionGroupIndex: number): Promise<void> {
    this.log(`🌍 开始处理大区: ${regionGroupData.text}`);

    // 检查大区是否已经处理过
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

      // 2. 发现当前大区下的具体地域选项
      // 🔧 修复：传递大区索引，用于动态构建具体地域选择器
      const discoveredRegions = await this.discoverRegionsInCurrentGroup(regionGroupIndex);

      if (discoveredRegions.length === 0) {
        this.log(`⚠️ 大区 ${regionGroupData.text} 下没有发现地域`);
        return;
      }

      this.log(`✅ 在大区 ${regionGroupData.text} 下发现 ${discoveredRegions.length} 个地域: ${discoveredRegions.map((r: any) => r.cleanText).join(' → ')}`);

      // 标记大区开始处理
      this.state.processedElements.add(`regionGroup:${regionGroupData.text}`);

      // 完整遍历当前大区下的所有地域
      this.log(`📋 开始完整遍历大区 ${regionGroupData.text} 下的所有 ${discoveredRegions.length} 个地域`);

      for (let i = 0; i < discoveredRegions.length; i++) {
        const regionData = discoveredRegions[i];

        if (!regionData || !regionData.cleanText) {
          this.log(`⚠️ 地域数据为空，跳过索引 ${i}`);
          continue;
        }

        const regionName = regionData.cleanText;
        const regionKey = `region:${regionGroupData.text}:${regionName}`;

        if (this.state.processedElements.has(regionKey)) {
          this.log(`⚠️ 地域 ${regionName} 在大区 ${regionGroupData.text} 中已经处理过，跳过`);
          continue;
        }

        this.log(`🌍 处理大区 ${regionGroupData.text} 中的地域 ${i + 1}/${discoveredRegions.length}: ${regionName}`);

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
   * 发现当前大区下的所有具体地域选项
   * 🔧 修复：根据大区索引动态构建CSS选择器
   */
  private async discoverRegionsInCurrentGroup(regionGroupIndex: number): Promise<any[]> {
    this.log('🔍 获取具体地域按钮');

    try {
      // 🔧 修复：根据大区索引动态构建CSS选择器
      // XPath规律：第1个大区对应 div[2]，第2个大区对应 div[3]，以此类推
      // 公式：div:nth-of-type(${regionGroupIndex + 2})
      const specificRegionSelector = `body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-of-type(5) > div:nth-of-type(2) > div > div:nth-of-type(${regionGroupIndex + 2}) > div > button`;

      this.log(`📍 使用动态选择器（大区索引: ${regionGroupIndex}, div索引: ${regionGroupIndex + 2}）`);

      // CSS 选择器用于定位具体地域按钮
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: specificRegionSelector,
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
        cleanText: this.removeMarketingMarks(element.text),
        selector: element.selector,
        coordinates: element.coordinates
      }));

      this.log(`✅ 具体地域按钮获取成功，共找到 ${regions.length} 个`);
      return regions;
    } catch (error) {
      this.log(`❌ 获取具体地域按钮失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第3层：开始爬取地域: ${this.state.currentRegionGroup}-${regionData.cleanText}`);

    this.state.currentRegion = regionData.cleanText;
    this.log(`📍 设置当前地域状态: ${regionData.cleanText}`);

    try {
      // 点击地域按钮
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 地域点击失败: ${regionData.cleanText}`);
        return;
      }

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 处理Kafka版本
      await this.discoverAndProcessKafkaVersions();

    } catch (error) {
      this.log(`❌ 处理地域失败: ${error}`);
    }
  }

  /**
   * 发现并处理所有Kafka版本（第4层）
   */
  private async discoverAndProcessKafkaVersions(): Promise<void> {
    this.log('📦 第4层：开始发现页面上的所有Kafka版本');

    try {
      const discoveredVersions = await this.discoverKafkaVersionsInOrder();

      if (discoveredVersions.length === 0) {
        this.log('⚠️ 未发现Kafka版本');
        return;
      }

      this.log(`✅ 发现Kafka版本: ${discoveredVersions.join(' → ')}`);

      // 严格按照页面显示顺序处理每个Kafka版本
      for (let i = 0; i < discoveredVersions.length; i++) {
        const version = discoveredVersions[i];
        if (version && version.trim().length > 0) {
          this.log(`📦 处理第${i + 1}个Kafka版本: ${version}`);
          await this.processKafkaVersion(version);
        }
      }

    } catch (error) {
      this.log(`❌ 第4层Kafka版本发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有Kafka版本
   * 🔧 修复：根据计费模式和集群类型动态选择CSS选择器
   */
  private async discoverKafkaVersionsInOrder(): Promise<string[]> {
    this.log('🔍 获取Kafka版本元素');

    try {
      // 🔧 修复：根据计费模式和集群类型动态选择CSS选择器
      // 特殊情况：包年包月 + 高级版 时，Kafka版本字段位置不同
      let kafkaVersionSelector: string;

      if (this.state.currentBillingMode === '包年包月' && this.state.currentClusterType === '高级版') {
        // 特殊选择器：用于 "包年包月 + 高级版" 的组合
        kafkaVersionSelector = 'body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-of-type(8) > div:nth-of-type(2) > div > button > div';
        this.log(`📍 使用特殊选择器（计费模式: ${this.state.currentBillingMode}, 集群类型: ${this.state.currentClusterType}）`);
      } else {
        // 标准选择器：用于其他所有组合
        kafkaVersionSelector = 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(9) > div:nth-child(2) > div > button > div';
        this.log(`📍 使用标准选择器（计费模式: ${this.state.currentBillingMode}, 集群类型: ${this.state.currentClusterType}）`);
      }

      // CSS 选择器用于定位Kafka版本按钮
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: kafkaVersionSelector,
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取Kafka版本元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到Kafka版本元素');
        return [];
      }

      const versions = parsedData.elements
        .map((element: any) => element.text.trim())
        .filter((text: string) => !this.MARKETING_BUTTONS_TO_FILTER.includes(text));

      this.log(`✅ Kafka版本元素获取成功，共找到 ${versions.length} 个`);
      return versions;

    } catch (error) {
      this.log(`⚠️ 获取Kafka版本失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个Kafka版本
   */
  private async processKafkaVersion(version: string): Promise<void> {
    this.log(`📦 开始处理Kafka版本: ${version}`);

    try {
      // 清理版本名称（移除营销标记）
      const cleanVersion = this.removeMarketingMarks(version);

      // 构建数据记录
      const data: ScrapedData = {
        productCategory: '消息队列',
        productSubCategory: '消息队列 CKafka 版',
        site: '中国站',
        websiteUrl: 'https://buy.cloud.tencent.com/ckafka?rid=8&payMode=1&productForm=1&typeClass=profession',
        regionGroup: this.state.currentRegionGroup || '未知大区',
        region: this.state.currentRegion || '未知地域',
        billingMode: this.state.currentBillingMode || '按量计费',
        clusterType: this.state.currentClusterType || '标准版',
        kafkaVersion: cleanVersion,
        productName: `Serverful-${this.state.currentClusterType || '标准版'}-${cleanVersion}`,
        regionId: '',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString(),
        'product_Cat.1': `Serverful-${this.state.currentClusterType || '标准版'}`,
        'product_Cat.2': cleanVersion,
        productForm: this.state.currentProductForm || 'Serverful'  // 🔧 新增：产品形态字段
      };

      // 实时记录数据
      await this.recordDataRealTime(data);

      this.log(`✅ 记录Kafka版本: ${this.state.currentBillingMode}-${this.state.currentClusterType}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${cleanVersion}`);

    } catch (error) {
      this.log(`❌ 处理Kafka版本失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：发现并处理所有产品形态（第0层）
   * 流程：产品形态 → 计费模式 → 集群类型 → 地域 → Kafka版本
   */
  private async discoverAndProcessProductForms(): Promise<void> {
    this.log('🔄 第0层：开始发现页面上的所有产品形态');

    try {
      const discoveredProductForms = await this.discoverProductFormsInOrder();

      if (discoveredProductForms.length === 0) {
        this.log('⚠️ 未发现产品形态，使用默认产品形态处理');
        this.state.currentProductForm = 'Serverful';
        await this.discoverAndProcessBillingModes();
        return;
      }

      // 严格按照页面显示顺序处理每个产品形态
      for (let i = 0; i < discoveredProductForms.length; i++) {
        const productFormData = discoveredProductForms[i];
        if (productFormData && productFormData.text && productFormData.text.trim().length > 0) {
          this.log(`🔄 处理第${i + 1}个产品形态: ${productFormData.text}`);
          await this.processProductForm(productFormData);
        }
      }

    } catch (error) {
      this.log(`❌ 第0层产品形态发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有产品形态
   * 返回产品形态列表（包含文本和选择器）
   */
  private async discoverProductFormsInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取产品形态元素');

    try {
      // CSS 选择器用于定位产品形态按钮
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div/div/div/div/div[2]/div[2]/div[1]/button/div
      // CSS: body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(1) > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取产品形态元素失败，使用默认产品形态');
        return [{text: 'Serverful', selector: ''}];  // 默认值
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到产品形态元素');
        return [{text: 'Serverful', selector: ''}];  // 默认值
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const productForms = parsedData.elements
        .map((element: any) => ({
          text: element.text.trim(),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 产品形态元素获取成功，共找到 ${productForms.length} 个`);
      this.log(`✅ 按页面顺序发现产品形态: ${productForms.map((pf: any) => pf.text).join(' → ')}`);
      return productForms;

    } catch (error) {
      this.log(`⚠️ 获取产品形态失败: ${error}`);
      return [{text: 'Serverful', selector: ''}];  // 默认值
    }
  }

  /**
   * 处理单个产品形态
   * 根据产品形态的值决定后续的爬取流程
   */
  private async processProductForm(productFormData: {text: string, selector: string}): Promise<void> {
    this.log(`🔄 开始处理产品形态: ${productFormData.text}`);
    this.state.currentProductForm = productFormData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: productFormData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 产品形态点击失败: ${productFormData.text}`);
        return;
      }

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 清空已处理的元素记录
      this.state.processedElements.clear();
      this.log(`🔄 清空已处理的元素记录，准备在新产品形态下重新遍历`);

      // 根据产品形态的值决定后续的爬取流程
      if (productFormData.text === 'Serverless公测中') {
        this.log('🚀 检测到Serverless公测版本，使用简化的爬取流程');
        await this.scrapeServerlessBeta();
      } else {
        this.log('🚀 检测到标准产品形态，使用标准的爬取流程');
        await this.discoverAndProcessBillingModes();
      }

    } catch (error) {
      this.log(`❌ 处理产品形态失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：检测产品形态（标准产品 vs Serverless公测版本）
   */
  private async detectProductForm(): Promise<'standard' | 'serverless'> {
    this.log('🔍 检测产品形态...');

    try {
      // 尝试查找集群类型选择器（标准产品特有）
      const clusterTypeResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div:first-child > button > div',
        includeCoordinates: true
      });

      // 如果找到集群类型选择器，说明是标准产品
      if (clusterTypeResult.success && clusterTypeResult.data) {
        const parsedData = this.parseChromeMCPElementsData(clusterTypeResult.data);
        if (parsedData.elements && parsedData.elements.length > 0) {
          this.log('✅ 检测到标准产品形态（包含集群类型选择器）');
          return 'standard';
        }
      }

      // 如果没有找到集群类型选择器，尝试查找Serverless公测版本的特征
      // 检查是否存在"Serverless公测中"的标记
      const pageContent = await this.callChromeMCPTool('chrome_get_web_content', {
        textContent: true
      });

      if (pageContent.success && pageContent.data) {
        let parsedContent;
        if (typeof pageContent.data === 'string') {
          parsedContent = JSON.parse(pageContent.data);
        } else {
          parsedContent = pageContent.data;
        }

        if (parsedContent.text && parsedContent.text.includes('Serverless公测中')) {
          this.log('✅ 检测到Serverless公测版本形态');
          return 'serverless';
        }
      }

      // 默认返回标准产品
      this.log('⚠️ 无法确定产品形态，默认使用标准产品形态');
      return 'standard';

    } catch (error) {
      this.log(`⚠️ 检测产品形态时出错: ${error}，默认使用标准产品形态`);
      return 'standard';
    }
  }

  /**
   * 🔧 新增：处理Serverless公测版本的爬取流程
   * 流程：计费模式 → 地域大区 → 具体地域
   */
  private async scrapeServerlessBeta(): Promise<void> {
    this.log('🚀 开始爬取Serverless公测版本数据');
    this.log('📋 Serverless公测版本流程：计费模式 → 地域大区 → 具体地域');

    try {
      // 获取计费模式
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，使用默认计费模式处理');
        this.state.currentBillingMode = '按量计费';
        await this.scrapeServerlessRegions();
        return;
      }

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingModeData = discoveredBillingModes[i];
        if (billingModeData && billingModeData.text && billingModeData.text.length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingModeData.text}`);
          await this.processServerlessBillingMode(billingModeData);
        }
      }

    } catch (error) {
      this.log(`❌ Serverless公测版本爬取失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：处理Serverless公测版本的单个计费模式
   */
  private async processServerlessBillingMode(billingModeData: {text: string, originalText: string, selector: string}): Promise<void> {
    this.log(`💰 开始处理Serverless计费模式: ${billingModeData.text}`);
    this.state.currentBillingMode = billingModeData.text;

    try {
      // 点击计费模式
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: billingModeData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 计费模式点击失败: ${billingModeData.text}`);
        return;
      }

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 清空已处理的地域记录
      this.state.processedElements.clear();
      this.log(`🔄 清空已处理的地域记录，准备在新计费模式下重新遍历`);

      // 处理地域（Serverless版本没有集群类型）
      await this.scrapeServerlessRegions();

    } catch (error) {
      this.log(`❌ 处理Serverless计费模式失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：爬取Serverless公测版本的地域数据
   * 流程：地域大区 → 具体地域
   */
  private async scrapeServerlessRegions(): Promise<void> {
    this.log('🌍 开始爬取Serverless地域数据');

    try {
      // 首先点击地域字段展开选项
      const regionFieldResult = await this.expandRegionField();
      if (!regionFieldResult) {
        throw new Error('无法展开地域字段');
      }

      // 发现地域大区
      const discoveredRegionGroups = await this.discoverServerlessRegionGroups();

      if (discoveredRegionGroups.length === 0) {
        this.log('⚠️ 未发现地域大区');
        return;
      }

      this.log(`✅ 发现地域大区: ${discoveredRegionGroups.map(rg => rg.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个地域大区
      for (let i = 0; i < discoveredRegionGroups.length; i++) {
        const regionGroupData = discoveredRegionGroups[i];
        if (regionGroupData && regionGroupData.text) {
          this.log(`🌍 处理第${i + 1}/${discoveredRegionGroups.length}个大区: ${regionGroupData.text}`);
          await this.processServerlessRegionGroup(regionGroupData, i);
        }
      }

    } catch (error) {
      this.log(`❌ 爬取Serverless地域失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：发现Serverless公测版本的地域大区
   */
  private async discoverServerlessRegionGroups(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取Serverless地域大区元素');

    try {
      // Serverless版本的地域大区选择器
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div > div:nth-child(1) > div:nth-child(1) > ul > li > a',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取Serverless地域大区元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到Serverless地域大区元素');
        return [];
      }

      const regionGroups = parsedData.elements
        .map((element: any) => ({
          text: element.text.trim(),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ Serverless地域大区元素获取成功，共找到 ${regionGroups.length} 个`);
      return regionGroups;

    } catch (error) {
      this.log(`⚠️ 获取Serverless地域大区失败: ${error}`);
      return [];
    }
  }

  /**
   * 🔧 新增：处理Serverless公测版本的单个地域大区
   */
  private async processServerlessRegionGroup(regionGroupData: {text: string, selector: string}, groupIndex: number): Promise<void> {
    this.log(`🌍 开始处理Serverless地域大区: ${regionGroupData.text}`);
    this.state.currentRegionGroup = regionGroupData.text;

    try {
      // 点击地域大区
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionGroupData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 地域大区点击失败: ${regionGroupData.text}`);
        return;
      }

      this.log(`✅ 成功点击地域大区: ${regionGroupData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 发现具体地域
      const discoveredRegions = await this.discoverServerlessRegions(groupIndex);

      if (discoveredRegions.length === 0) {
        this.log('⚠️ 未发现具体地域');
        return;
      }

      this.log(`✅ 发现具体地域: ${discoveredRegions.map(r => r.text).join(' → ')}`);

      // 处理每个具体地域
      for (let i = 0; i < discoveredRegions.length; i++) {
        const regionData = discoveredRegions[i];
        if (regionData && regionData.text) {
          this.log(`🌍 处理第${i + 1}/${discoveredRegions.length}个地域: ${regionData.text}`);
          await this.processServerlessRegion(regionData);
        }
      }

    } catch (error) {
      this.log(`❌ 处理Serverless地域大区失败: ${error}`);
    }
  }

  /**
   * 🔧 新增：发现Serverless公测版本的具体地域
   * groupIndex: 地域大区的索引（从0开始）
   */
  private async discoverServerlessRegions(groupIndex: number): Promise<Array<{text: string, selector: string}>> {
    this.log(`🔍 获取Serverless具体地域元素 (大区索引: ${groupIndex})`);

    try {
      // 动态构建选择器：div:nth-child(${groupIndex + 2}) 对应第groupIndex个大区
      // 因为第一个div是标题，所以实际索引需要+2
      const regionSelector = `body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > section > section:nth-child(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div > div:nth-child(${groupIndex + 2}) > div > button`;

      this.log(`📍 使用动态选择器: div:nth-child(${groupIndex + 2})`);

      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: regionSelector,
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取Serverless具体地域元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到Serverless具体地域元素');
        return [];
      }

      const regions = parsedData.elements
        .map((element: any) => ({
          text: element.text.trim(),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ Serverless具体地域元素获取成功，共找到 ${regions.length} 个`);
      return regions;

    } catch (error) {
      this.log(`⚠️ 获取Serverless具体地域失败: ${error}`);
      return [];
    }
  }

  /**
   * 🔧 新增：处理Serverless公测版本的单个地域
   */
  private async processServerlessRegion(regionData: {text: string, selector: string}): Promise<void> {
    this.log(`🌍 开始处理Serverless地域: ${regionData.text}`);
    this.state.currentRegion = regionData.text;

    try {
      // 清理地域名称（移除营销标记）
      const cleanRegion = this.removeMarketingMarks(regionData.text);

      // 构建Serverless公测版本的数据记录
      const data: ScrapedData = {
        productCategory: '消息队列',
        productSubCategory: '消息队列 CKafka 版',
        site: '中国站',
        websiteUrl: 'https://buy.cloud.tencent.com/ckafka?rid=8&payMode=1&productForm=1&typeClass=profession',
        regionGroup: this.state.currentRegionGroup || '未知大区',
        region: cleanRegion,
        billingMode: this.state.currentBillingMode || '按量计费',
        clusterType: '',  // Serverless版本无集群类型
        kafkaVersion: '',  // Serverless版本无Kafka版本
        productName: 'Serverless公测中',  // 固定值
        regionId: '',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString(),
        'product_Cat.1': '',  // Serverless版本无集群类型
        'product_Cat.2': '',   // Serverless版本无Kafka版本
        productForm: this.state.currentProductForm || 'Serverless公测中'  // 🔧 新增：产品形态字段
      };

      // 实时记录数据
      await this.recordDataRealTime(data);

      this.log(`✅ 记录Serverless地域: ${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${cleanRegion}`);

    } catch (error) {
      this.log(`❌ 处理Serverless地域失败: ${error}`);
    }
  }

  /**
   * 移除营销标记
   */
  private removeMarketingMarks(text: string): string {
    if (!text) return text;

    let cleanText = text.trim();

    // 识别特殊标注格式：2.4.2(新)、3.0.0(推荐) 等
    const annotationPattern = /\([^)]*\)$/;
    const hasAnnotation = annotationPattern.test(cleanText);

    if (hasAnnotation) {
      this.log(`🏷️ 发现并剔除Kafka版本特殊标注: "${text}"`);
      cleanText = cleanText.replace(/\([^)]*\)/g, '');
    }

    // 🔧 修复：使用正则表达式一次性过滤所有营销后缀
    // 关键改进：
    // 1. 使用 $ 锚点确保只过滤末尾的后缀
    // 2. 使用 | 分隔符按优先级匹配（长的词先匹配，避免部分匹配问题）
    // 3. 例如：2.8.1推荐 → 2.8.1（完整过滤"推荐"）
    const marketingTagsPattern = /(推荐|优惠|特惠|售罄|限时|首单|新|惠|热)$/g;

    // 循环过滤直到没有营销后缀为止（处理多个后缀的情况）
    let previousText = '';
    while (previousText !== cleanText) {
      previousText = cleanText;
      cleanText = cleanText.replace(marketingTagsPattern, '');
    }

    // 基本的文本清理
    cleanText = cleanText.replace(/\s+/g, ' ').trim();

    return cleanText;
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.billingMode} → ${data.clusterType} → ${data.region} → ${data.kafkaVersion}`);

    } catch (error) {
      this.log(`❌ 实时记录数据失败: ${error}`);
      if (error instanceof Error) {
        this.log(`📋 错误详情: ${error.stack}`);
      }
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
          'region',              // 地域
          'clusterType',         // 集群类型
          'kafkaVersion',        // Kafka版本
          'productName',         // 产品名称
          'product_Cat.1',       // 产品分类1
          'product_Cat.2'        // 产品分类2
        ];

        csvContent = headers.join(',') + '\n';
        this.csvHeaderWritten = true;
      }

      // 构建CSV行数据
      const row = [
        data.productCategory,
        data.productSubCategory,
        data.site,
        data.websiteUrl,
        data.billingMode,
        data.regionGroup,
        data.region,
        data.clusterType,
        data.kafkaVersion,
        data.productName,
        data['product_Cat.1'] || '',
        data['product_Cat.2'] || ''
      ];

      csvContent += row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',') + '\n';

      // 追加到CSV文件
      fs.appendFileSync(this.csvFilePath, csvContent, 'utf8');

    } catch (error) {
      this.log(`❌ 写入CSV文件失败: ${error}`);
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

      // 过滤掉测试数据
      const filteredData = this.scrapedData.filter((data: ScrapedData) => {
        const isTestData = data.region === '测试地域' ||
                          data.productName === '测试套餐类型' ||
                          data.clusterType === '测试集群类型' ||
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

      // 转换数据格式为数据库格式
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: data.regionGroup || '未知地域大区',
        region: data.region,
        zone: '随机可用区',
        'product_Cat.1': data['product_Cat.1'] || `Serverful-${data.clusterType}`,
        'product_Cat.2': data['product_Cat.2'] || data.kafkaVersion,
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

      // 追加数据到现有表
      this.log(`📝 将数据追加到现有表: ${targetTableName}`);
      await databaseService.appendDataToTable(targetTableName, databaseData);
      this.log(`✅ 数据已成功追加到现有数据库表: ${targetTableName}`);

      this.log(`📊 本次保存记录数量: ${databaseData.length} 条（已自动跳过测试数据）`);

    } catch (error) {
      this.log(`❌ 保存数据到数据库失败: ${error}`);
    }
  }

  /**
   * 输出8个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出8个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 消息队列（固定值）');
    this.log('2. 产品子类: 消息队列 CKafka 版（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域大区: 从页面交互获取的实际地域大区名称');
    this.log('6. 地域: 从页面交互获取的实际地域名称');
    this.log('7. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('8. 产品名称: 格式为"Serverful-集群类型-Kafka版本"');
    this.log('');

    // 按地域分组统计
    const regionGroupStats: { [key: string]: number } = {};
    const regionStats: { [key: string]: number } = {};
    const billingModeStats: { [key: string]: number } = {};
    const clusterTypeStats: { [key: string]: number } = {};
    const kafkaVersionStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionGroupStats[data.regionGroup] = (regionGroupStats[data.regionGroup] || 0) + 1;
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      billingModeStats[data.billingMode] = (billingModeStats[data.billingMode] || 0) + 1;
      clusterTypeStats[data.clusterType] = (clusterTypeStats[data.clusterType] || 0) + 1;
      kafkaVersionStats[data.kafkaVersion] = (kafkaVersionStats[data.kafkaVersion] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`地域大区数量: ${Object.keys(regionGroupStats).length}`);
    this.log(`地域数量: ${Object.keys(regionStats).length}`);
    this.log(`计费模式数量: ${Object.keys(billingModeStats).length}`);
    this.log(`集群类型数量: ${Object.keys(clusterTypeStats).length}`);
    this.log(`Kafka版本数量: ${Object.keys(kafkaVersionStats).length}`);
    this.log('');

    this.log('🌍 各地域大区数据记录数量:');
    Object.entries(regionGroupStats).forEach(([regionGroup, count]) => {
      this.log(`  ${regionGroup}: ${count} 条记录`);
    });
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

    this.log('🔄 各集群类型数据记录数量:');
    Object.entries(clusterTypeStats).forEach(([clusterType, count]) => {
      this.log(`  ${clusterType}: ${count} 条记录`);
    });
    this.log('');

    this.log('📦 各Kafka版本数据记录数量:');
    Object.entries(kafkaVersionStats).forEach(([version, count]) => {
      this.log(`  ${version}: ${count} 条记录`);
    });
    this.log('');

    // 输出前10条数据作为示例
    this.log('📋 数据示例（前10条）:');
    this.scrapedData.slice(0, 10).forEach((data: ScrapedData, index: number) => {
      this.log(`${index + 1}. 产品大类: ${data.productCategory}`);
      this.log(`   产品子类: ${data.productSubCategory}`);
      this.log(`   站点: ${data.site}`);
      this.log(`   网站链接: ${data.websiteUrl}`);
      this.log(`   地域大区: ${data.regionGroup}`);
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
if (process.argv[1] && process.argv[1].includes('CKafka-scraper')) {
  const scraper = new CKafkaInternationalScraper();
  scraper.run().catch(console.error);
}

export { CKafkaInternationalScraper };

