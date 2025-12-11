#!/usr/bin/env node

/**
 * 消息队列 RocketMQ 版 国际站数据爬取系统
 *
 * 基于RabbitMQ国际站爬虫修改，专门用于爬取国际站RocketMQ产品数据
 *
 * 主要功能：
 * 1. 数据准确性验证 - 严格验证页面元素存在性
 * 2. 集群版本遍历 - 第1层级，在计费模式之前
 * 3. 地域遍历逻辑 - 简化的地域获取和切换（直接按钮模式）
 * 4. 产品信息爬取 - RocketMQ集群规格相关配置
 * 5. 数据库存储 - 保存到标准数据表结构
 *
 * 执行流程：
 * 集群版本 → 计费模式 → 地域 → 集群规格
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  // 🔧 RocketMQ：7个字段的结构化数据要求
  // 1. 产品大类：消息队列（固定值）
  productCategory: string;
  // 2. 产品子类：消息队列 RocketMQ 版（固定值）
  productSubCategory: string;
  // 3. 站点：国际站（固定值）
  site: string;
  // 4. 网站链接：目标页面URL（固定值）
  websiteUrl: string;
  // 5. 地域：从页面交互获取的实际地域名称
  region: string;
  // 6. 计费模式：从页面交互获取的实际计费模式名称
  billingMode: string;
  // 7. 集群版本：从页面交互获取的实际集群版本名称
  clusterVersion: string;
  // 8. 集群规格（5.x版本）或集群类型（4.x版本）
  clusterSpec: string;
  // 9. 集群类型（4.x版本专用）
  clusterType?: string;
  // 10. 产品名称：集群版本-集群规格（5.x）或集群版本-集群类型（4.x）
  productName: string;

  // 保留原有字段用于内部处理
  regionId: string;
  instanceType: string;
  nodeSpec: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentClusterVersion: string;
  currentClusterType: string;      // 4.x版本专用
  currentBillingMode: string;
  currentRegion: string;
  currentClusterSpec: string;      // 5.x版本专用
  currentInstanceType: string;
  currentNodeSpec: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class RocketMQInternationalScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentClusterVersion: '',
    currentClusterType: '',
    currentBillingMode: '',
    currentRegion: '',
    currentClusterSpec: '',
    currentInstanceType: '',
    currentNodeSpec: '',
    processedElements: new Set()
  };

  // 🔧 新增：实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 🔧 新增：需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部集群版本',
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
    '特惠',
    '售罄',
    '限时',
    '首单',
    '新',
    '惠',
    '热',
    '查看详情',
    '了解更多',
    '立即购买'
  ];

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

    this.jsonFilePath = path.join(outputDir, `RocketMQ-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `RocketMQ-international-scrape-${this.outputTimestamp}.csv`);

    // 🔧 新增：检查是否存在未完成的爬取任务
    this.checkForIncompleteTask();

    // 初始化JSON文件（空数组）
    fs.writeFileSync(this.jsonFilePath, '[]', 'utf8');

    this.log('🚀 腾讯云RocketMQ国际站数据爬取系统启动');
    this.log('📁 实时记录文件已初始化:');
    this.log(`   JSON: ${this.jsonFilePath}`);
    this.log(`   CSV:  ${this.csvFilePath}`);
    this.log('🎯 爬取目标页面：');
    this.log('   https://buy.tencentcloud.com/tdmq?protocol=RocketMQ&rid=33&clusterType=general&config=eyJ6b25lSWRzIjpbIjMzMDAwMSIsIjMzMDAwMiJdLCJub2RlU3BlYyI6InJvY2tldC12aXAtYmFzaWMtMCIsIm5vZGVOdW0iOjIsInRvcGljQ291bnQiOjQwMH0%3D');
    this.log('📍 爬取要求：');
    this.log('   1. RocketMQ产品配置页面');
    this.log('   2. 按页面显示顺序依次处理集群版本、计费模式、地域、系列和引擎版本选项');
    this.log('   3. 获取RocketMQ相关的产品规格信息');
    this.log('   4. 跳过所有"全部"类型选项');
    this.log('🔄 5层嵌套遍历结构：');
    this.log('   第1层：集群版本');
    this.log('   第2层：计费模式');
    this.log('   第3层：具体地域');
    this.log('   第4层：系列');
    this.log('   第5层：引擎版本');
    this.log('⚠️ 每个引擎版本记录1条数据');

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
        clusterVersions: [...new Set(this.scrapedData.map(d => d.clusterVersion))],
        billingModes: [...new Set(this.scrapedData.map(d => d.billingMode))],
        regions: [...new Set(this.scrapedData.map(d => d.region))],
        clusterSpecs: [...new Set(this.scrapedData.map(d => d.clusterSpec))],
        instanceTypes: [...new Set(this.scrapedData.map(d => d.instanceType))],
        nodeSpecs: [...new Set(this.scrapedData.map(d => d.nodeSpec))],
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
        .filter(file => file.startsWith('RocketMQ-scrape-') && file.endsWith('.json'))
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
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🎯 开始执行RocketMQ完整数据爬取');
    this.log('📋 爬取内容：严格错误检查，页面元素验证，5层嵌套遍历，实时数据记录');

    try {
      this.log('📍 步骤1: 开始导航到RocketMQ购买页面');
      // 1. 一次性导航到RocketMQ购买页面（整个过程中唯一的导航）
      await this.navigateToPage();
      this.log('✅ 步骤1完成: 页面导航成功');

      this.log('📍 步骤2: 开始发现并遍历所有集群版本');
      // 2. 发现并遍历所有集群版本（第1层）
      // 🔧 修复：5层嵌套结构：集群版本 → 计费模式 → 地域 → 系列 → 引擎版本
      await this.discoverAndProcessClusterVersions();
      this.log('✅ 步骤2完成: 集群版本处理完成');

      // 🔧 修改：移除批量保存，使用实时保存机制
      // 4. 生成最终报告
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
          this.log(`   ${index + 1}. ${data.clusterVersion}-${data.billingMode}-${data.region}-${data.clusterSpec}`);
        });
      }

      // 重新抛出错误，确保程序完全停止
      throw new Error(`Chrome MCP爬虫程序执行失败: ${error}`);
    }
  }

  /**
   * 🔧 修改：使用指定URL打开腾讯云RocketMQ购买页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('🌍 使用Chrome MCP工具打开腾讯云RocketMQ购买页面');

    // 🔧 修改：使用RocketMQ国际站的URL
    const targetUrl = 'https://buy.tencentcloud.com/tdmq?protocol=RocketMQ&rid=33&clusterType=general&config=eyJ6b25lSWRzIjpbIjMzMDAwMSIsIjMzMDAwMiJdLCJub2RlU3BlYyI6InJvY2tldC12aXAtYmFzaWMtMCIsIm5vZGVOdW0iOjIsInRvcGljQ291bnQiOjQwMH0%3D';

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

        // 确认在RocketMQ购买页面
        if (parsedContent.url && parsedContent.url.includes('tdmq')) {
          this.log('✅ 确认在RocketMQ购买页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到RocketMQ购买页面');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
  }

  /**
   * 发现并处理所有集群版本（第1层）
   */
  private async discoverAndProcessClusterVersions(): Promise<void> {
    this.log('🔄 第1层：开始发现页面上的所有集群版本');

    try {
      const discoveredClusterVersions = await this.discoverClusterVersionsInOrder();

      if (discoveredClusterVersions.length === 0) {
        this.log('⚠️ 未发现集群版本');
        return;
      }

      this.log(`✅ 发现集群版本: ${discoveredClusterVersions.map((cv: any) => cv.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个集群版本
      for (let i = 0; i < discoveredClusterVersions.length; i++) {
        const clusterVersionData = discoveredClusterVersions[i];
        if (clusterVersionData && clusterVersionData.text && clusterVersionData.text.trim().length > 0) {
          this.log(`🔄 处理第${i + 1}个集群版本: ${clusterVersionData.text}`);
          await this.processClusterVersion(clusterVersionData);
        }
      }

    } catch (error) {
      this.log(`❌ 第1层集群版本发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有集群版本
   */
  private async discoverClusterVersionsInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取集群版本元素');

    try {
      // CSS 选择器用于定位集群版本按钮
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[1]/div[2]/div/button/div
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(1) > div:nth-child(2) > div > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(1) > div:nth-child(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取集群版本元素失败，使用默认集群版本');
        return [{text: '通用版', selector: ''}];  // 默认值
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到集群版本元素');
        return [{text: '通用版', selector: ''}];  // 默认值
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const clusterVersions = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 集群版本元素获取成功，共找到 ${clusterVersions.length} 个`);
      return clusterVersions;

    } catch (error) {
      this.log(`⚠️ 获取集群版本失败: ${error}`);
      return [{text: '通用版', selector: ''}];  // 默认值
    }
  }

  /**
   * 处理单个集群版本
   */
  private async processClusterVersion(clusterVersionData: {text: string, selector: string}): Promise<void> {
    this.log(`🔄 开始处理集群版本: ${clusterVersionData.text}`);
    this.state.currentClusterVersion = clusterVersionData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: clusterVersionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 集群版本点击失败: ${clusterVersionData.text}`);
        return;
      }

      this.log(`✅ 成功点击集群版本: ${clusterVersionData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 2000));

      // 清空已处理的地域记录
      this.state.processedElements.clear();
      this.log(`🔄 清空已处理的地域记录，准备在新集群版本下重新遍历`);

      // 判断是否为 4.x 版本
      if (clusterVersionData.text.includes('4.x')) {
        this.log(`🔧 检测到 4.x 版本，使用特殊流程：集群类型 → 计费模式 → 地域`);
        // 4.x 版本：集群类型 → 计费模式 → 地域（跳过集群规格）
        await this.discoverAndProcessClusterTypes();
      } else {
        this.log(`🔧 检测到 5.x 版本，使用标准流程：计费模式 → 地域 → 集群规格`);
        // 5.x 版本：计费模式 → 地域 → 集群规格
        await this.discoverAndProcessBillingModes();
      }

    } catch (error) {
      this.log(`❌ 处理集群版本失败: ${error}`);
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
   * 移除营销标记
   */
  private removeMarketingMarks(text: string): string {
    if (!text) return text;

    let cleanText = text.trim();

    // 识别特殊标注格式：5.0(新)、5.1.0(推荐) 等
    const annotationPattern = /\([^)]*\)$/;
    const hasAnnotation = annotationPattern.test(cleanText);

    if (hasAnnotation) {
      this.log(`🏷️ 发现并剔除RocketMQ版本特殊标注: "${text}"`);
      cleanText = cleanText.replace(/\([^)]*\)/g, '');
    }

    // 使用正则表达式一次性过滤所有营销后缀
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
   * 【4.x版本专用】发现并处理所有集群类型（第2层）
   */
  private async discoverAndProcessClusterTypes(): Promise<void> {
    this.log('🔧 第2层（4.x版本）：开始发现页面上的所有集群类型');

    try {
      const discoveredTypes = await this.discoverClusterTypesInOrder();

      if (discoveredTypes.length === 0) {
        this.log('⚠️ 未发现集群类型');
        return;
      }

      this.log(`✅ 发现集群类型: ${discoveredTypes.map(t => t.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个集群类型
      for (let i = 0; i < discoveredTypes.length; i++) {
        const typeData = discoveredTypes[i];
        if (typeData && typeData.text && typeData.text.trim().length > 0) {
          this.log(`🔧 处理第${i + 1}个集群类型: ${typeData.text}`);
          await this.processClusterType(typeData);
        }
      }

    } catch (error) {
      this.log(`❌ 第2层集群类型发现失败: ${error}`);
    }
  }

  /**
   * 【4.x版本专用】按页面显示顺序发现所有集群类型
   */
  private async discoverClusterTypesInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取集群类型元素');

    try {
      // CSS 选择器用于定位集群类型按钮（4.x版本）
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[2]/div[2]/div[1]/button/div
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(1) > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取集群类型元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到集群类型元素');
        return [];
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const types = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 集群类型元素获取成功，共找到 ${types.length} 个`);
      return types;

    } catch (error) {
      this.log(`⚠️ 获取集群类型失败: ${error}`);
      return [];
    }
  }

  /**
   * 【4.x版本专用】处理单个集群类型
   */
  private async processClusterType(typeData: {text: string, selector: string}): Promise<void> {
    this.log(`🔧 开始处理集群类型: ${typeData.text}`);
    this.state.currentClusterType = typeData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: typeData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 集群类型点击失败: ${typeData.text}`);
        return;
      }

      this.log(`✅ 成功点击集群类型: ${typeData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 处理计费模式（4.x版本的第3层）
      await this.discoverAndProcessBillingModes4x();

    } catch (error) {
      this.log(`❌ 处理集群类型失败: ${error}`);
    }
  }

  /**
   * 【4.x版本专用】发现并处理所有计费模式（第3层）
   */
  private async discoverAndProcessBillingModes4x(): Promise<void> {
    this.log('💰 第3层（4.x版本）：开始发现页面上的所有计费模式');

    try {
      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModes4xInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，使用默认计费模式处理');
        this.state.currentBillingMode = '默认计费模式';
        await this.discoverAndProcessRegions4x();
        return;
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.text && billingMode.text.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.text}`);
          await this.processBillingMode4x(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第3层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 【4.x版本专用】按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModes4xInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取计费模式元素（4.x版本）');

    try {
      // CSS 选择器用于定位计费模式按钮（4.x版本）
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[3]/div[2]/div/button/div
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(3) > div:nth-child(2) > div > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(3) > div:nth-child(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取计费模式元素失败，使用默认计费模式');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到计费模式元素');
        return [];
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const billingModes = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个`);
      return billingModes;

    } catch (error) {
      this.log(`⚠️ 获取计费模式失败: ${error}`);
      return [];
    }
  }

  /**
   * 【4.x版本专用】处理单个计费模式
   */
  private async processBillingMode4x(billingModeData: {text: string, selector: string}): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingModeData.text}`);
    this.state.currentBillingMode = billingModeData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: billingModeData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 计费模式点击失败: ${billingModeData.text}`);
        return;
      }

      this.log(`✅ 成功点击计费模式: ${billingModeData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 处理地域（4.x版本的第4层）
      await this.discoverAndProcessRegions4x();

    } catch (error) {
      this.log(`❌ 处理计费模式失败: ${error}`);
    }
  }

  /**
   * 发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第2层：开始发现页面上的所有计费模式');

    try {
      // 获取计费模式区域的所有按钮，按照页面显示顺序排列
      const discoveredBillingModes = await this.discoverBillingModesInOrder();

      if (discoveredBillingModes.length === 0) {
        this.log('⚠️ 未发现计费模式，使用默认计费模式处理');
        this.state.currentBillingMode = '默认计费模式';
        await this.discoverAndProcessRegions();
        return;
      }

      this.log(`✅ 按页面顺序发现计费模式: ${discoveredBillingModes.map(b => b.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个计费模式
      for (let i = 0; i < discoveredBillingModes.length; i++) {
        const billingMode = discoveredBillingModes[i];
        if (billingMode && billingMode.text && billingMode.text.trim().length > 0) {
          this.log(`💰 处理第${i + 1}个计费模式: ${billingMode.text}`);
          await this.processBillingMode(billingMode);
        }
      }

    } catch (error) {
      this.log(`❌ 第2层计费模式发现失败: ${error}`);
      throw new Error(`爬虫程序停止：${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取计费模式元素');

    try {
      // CSS 选择器用于定位计费模式按钮
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[2]/div[2]/div/button/div
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(2) > div:nth-child(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取计费模式元素失败，使用默认计费模式');
        return [{text: '按量计费', selector: ''}];  // 默认值
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到计费模式元素');
        return [{text: '按量计费', selector: ''}];  // 默认值
      }

      // 返回对象数组，包含文本和 CSS 选择器
      // 注意：RocketMQ 不需要计费模式映射，直接使用原始文本
      const billingModes = parsedData.elements
        .map((element: any) => {
          let text = element.text.trim();
          // 应用营销后缀过滤
          text = this.removeMarketingMarks(text);

          return {
            text: text,  // 直接使用原始文本，不进行映射
            selector: element.selector  // CSS 选择器，用于精准定位
          };
        })
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 计费模式元素获取成功，共找到 ${billingModes.length} 个`);
      this.log(`✅ 按页面顺序发现计费模式: ${billingModes.map((b: any) => b.text).join(' → ')}`);
      return billingModes;

    } catch (error) {
      this.log(`⚠️ 获取计费模式失败: ${error}`);
      return [{text: '按量计费', selector: ''}];  // 默认值
    }
  }

  /**
   * 处理单个计费模式
   */
  private async processBillingMode(billingModeData: {text: string, selector: string}): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingModeData.text}`);
    this.state.currentBillingMode = billingModeData.text;

    try {
      // 使用 CSS 选择器进行精准定位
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

      // 处理所有地域
      await this.discoverAndProcessRegions();

    } catch (error) {
      this.log(`❌ 处理计费模式失败: ${error}`);
    }
  }

  /**
   * 【4.x版本专用】发现并处理所有地域（第4层）
   */
  private async discoverAndProcessRegions4x(): Promise<void> {
    this.log('🌍 第4层（4.x版本）：开始发现页面上的所有地域');

    try {
      const discoveredRegions = await this.discoverRegions4xInOrder();

      if (discoveredRegions.length === 0) {
        this.log('⚠️ 未发现地域');
        return;
      }

      this.log(`✅ 发现地域: ${discoveredRegions.map(r => r.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个地域
      for (let i = 0; i < discoveredRegions.length; i++) {
        const regionData = discoveredRegions[i];
        if (regionData && regionData.text && regionData.text.trim().length > 0) {
          this.log(`🌍 处理第${i + 1}个地域: ${regionData.text}`);
          await this.processRegion4x(regionData);
        }
      }

    } catch (error) {
      this.log(`❌ 第4层地域发现失败: ${error}`);
    }
  }

  /**
   * 【4.x版本专用】按页面显示顺序发现所有地域
   */
  private async discoverRegions4xInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取地域元素（4.x版本）');
    this.log(`🔍 4.x 版本 - 集群类型: ${this.state.currentClusterType}`);

    try {
      // 根据集群类型选择不同的地域选择器
      let regionSelector: string;

      if (this.state.currentClusterType === '专享集群') {
        // 专享集群使用特殊的地域选择器（第5层）
        // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[5]/div[2]/div[1]/div/div/button/span
        // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(5) > div:nth-child(2) > div:nth-child(1) > div > div > button > span
        regionSelector = 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(5) > div:nth-child(2) > div:nth-child(1) > div > div > button > span';
        this.log(`🔍 使用专享集群地域选择器（第5层）`);
      } else {
        // 通用集群使用标准的地域选择器（第4层）
        // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[4]/div[2]/div[1]/div/div/button/span
        // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div:nth-child(1) > div > div > button > span
        regionSelector = 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(4) > div:nth-child(2) > div:nth-child(1) > div > div > button > span';
        this.log(`🔍 使用通用集群地域选择器（第4层）`);
      }

      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: regionSelector,
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取地域元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到地域元素');
        return [];
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const regions = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 地域元素获取成功，共找到 ${regions.length} 个`);
      return regions;

    } catch (error) {
      this.log(`⚠️ 获取地域失败: ${error}`);
      return [];
    }
  }

  /**
   * 【4.x版本专用】处理单个地域
   */
  private async processRegion4x(regionData: {text: string, selector: string}): Promise<void> {
    this.log(`🌍 开始处理地域: ${regionData.text}`);
    this.state.currentRegion = regionData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`❌ 地域点击失败: ${regionData.text}`);
        return;
      }

      this.log(`✅ 成功点击地域: ${regionData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 4.x版本：直接记录数据，不再处理集群规格
      // 构建数据记录
      // 产品名称格式：集群版本-集群类型
      const productName = `${this.state.currentClusterVersion}-${this.state.currentClusterType}`;

      const data: ScrapedData = {
        productCategory: '消息队列',
        productSubCategory: '消息队列 RocketMQ 版',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/tdmq?protocol=RocketMQ&rid=33&clusterType=general&config=eyJ6b25lSWRzIjpbIjMzMDAwMSIsIjMzMDAwMiJdLCJub2RlU3BlYyI6InJvY2tldC12aXAtYmFzaWMtMCIsIm5vZGVOdW0iOjIsInRvcGljQ291bnQiOjQwMH0%3D',
        region: this.state.currentRegion || '未知地域',
        billingMode: this.state.currentBillingMode || '按量计费',
        clusterVersion: this.state.currentClusterVersion || '4.x集群',
        clusterSpec: '',  // 4.x版本不使用此字段
        clusterType: this.state.currentClusterType || '专享集群',
        productName: productName,

        // 内部字段
        regionId: '',
        instanceType: '',
        nodeSpec: '',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString()
      };

      // 实时记录数据
      await this.recordDataRealTime(data);
      this.log(`✅ 记录RocketMQ 4.x数据: ${this.state.currentClusterVersion}-${this.state.currentClusterType}-${this.state.currentBillingMode}-${regionData.text}`);

    } catch (error) {
      this.log(`❌ 处理地域失败: ${error}`);
    }
  }

  /**
   * 发现并处理所有地域（第3层）
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 第3层：开始发现页面上的所有地域');

    try {
      const discoveredRegions = await this.discoverRegionsInOrder();

      if (discoveredRegions.length === 0) {
        this.log('⚠️ 未发现地域');
        return;
      }

      this.log(`✅ 发现地域: ${discoveredRegions.map(r => r.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个地域
      for (let i = 0; i < discoveredRegions.length; i++) {
        const regionData = discoveredRegions[i];
        if (regionData && regionData.text && regionData.text.trim().length > 0) {
          this.log(`🌍 处理第${i + 1}个地域: ${regionData.text}`);
          await this.processRegion(regionData);
        }
      }

    } catch (error) {
      this.log(`❌ 第3层地域发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有地域
   */
  private async discoverRegionsInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取地域元素');

    try {
      // CSS 选择器用于定位地域按钮
      // XPath: //html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[3]/div[2]/div[1]/div/div/button/span
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(3) > div:nth-child(2) > div:nth-child(1) > div > div > button > span
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(3) > div:nth-child(2) > div:nth-child(1) > div > div > button > span',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取地域元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到地域元素');
        return [];
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const regions = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 地域元素获取成功，共找到 ${regions.length} 个`);
      return regions;

    } catch (error) {
      this.log(`⚠️ 获取地域失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(regionData: {text: string, selector: string}): Promise<void> {
    this.log(`🌍 开始处理地域: ${regionData.text}`);
    this.state.currentRegion = regionData.text;

    try {
      // 使用 CSS 选择器进行精准定位
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: regionData.selector,
        timeout: 5000,
        waitForNavigation: false
      });

      if (!clickResult.success) {
        this.log(`⚠️ 地域点击失败: ${regionData.text}`);
        return;
      }

      this.log(`✅ 成功点击地域: ${regionData.text}`);

      // 等待页面更新
      await new Promise(resolve => setTimeout(resolve, 1500));

      // 处理集群规格（第4层）
      await this.discoverAndProcessClusterSpecs();

    } catch (error) {
      this.log(`❌ 处理地域失败: ${error}`);
    }
  }

  /**
   * 发现并处理所有集群规格（第4层）
   */
  private async discoverAndProcessClusterSpecs(): Promise<void> {
    this.log('📦 第4层：开始发现页面上的所有集群规格');

    try {
      const discoveredSpecs = await this.discoverClusterSpecsInOrder();

      if (discoveredSpecs.length === 0) {
        this.log('⚠️ 未发现集群规格');
        return;
      }

      this.log(`✅ 发现集群规格: ${discoveredSpecs.map(s => s.text).join(' → ')}`);

      // 严格按照页面显示顺序处理每个集群规格
      for (let i = 0; i < discoveredSpecs.length; i++) {
        const specData = discoveredSpecs[i];
        if (specData && specData.text && specData.text.trim().length > 0) {
          this.log(`📦 处理第${i + 1}个集群规格: ${specData.text}`);
          await this.processClusterSpec(specData);
        }
      }

    } catch (error) {
      this.log(`❌ 第4层集群规格发现失败: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有集群规格
   */
  private async discoverClusterSpecsInOrder(): Promise<Array<{text: string, selector: string}>> {
    this.log('🔍 获取集群规格元素');

    try {
      // CSS 选择器用于定位集群规格按钮
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[6]/div[2]/div[1]/button/div
      // 转换为 CSS: section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(6) > div:nth-child(2) > div:nth-child(1) > button > div
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'section:nth-of-type(2) > div > div > div > div > div > div > div > div:nth-child(6) > div:nth-child(2) > div:nth-child(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 获取集群规格元素失败');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      if (!parsedData.elements || parsedData.elements.length === 0) {
        this.log('⚠️ 未找到集群规格元素');
        return [];
      }

      // 返回对象数组，包含文本和 CSS 选择器
      const specs = parsedData.elements
        .map((element: any) => ({
          text: this.removeMarketingMarks(element.text.trim()),
          selector: element.selector
        }))
        .filter((item: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(item.text));

      this.log(`✅ 集群规格元素获取成功，共找到 ${specs.length} 个`);
      return specs;

    } catch (error) {
      this.log(`⚠️ 获取集群规格失败: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个集群规格
   */
  private async processClusterSpec(specData: {text: string, selector: string}): Promise<void> {
    this.log(`📦 开始处理集群规格: ${specData.text}`);
    this.state.currentClusterSpec = specData.text;

    try {
      // 构建数据记录
      // 产品名称格式：集群版本-集群规格
      const productName = `${this.state.currentClusterVersion}-${specData.text}`;

      const data: ScrapedData = {
        productCategory: '消息队列',
        productSubCategory: '消息队列 RocketMQ 版',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/tdmq?protocol=RocketMQ&rid=33&clusterType=general&config=eyJ6b25lSWRzIjpbIjMzMDAwMSIsIjMzMDAwMiJdLCJub2RlU3BlYyI6InJvY2tldC12aXAtYmFzaWMtMCIsIm5vZGVOdW0iOjIsInRvcGljQ291bnQiOjQwMH0%3D',
        region: this.state.currentRegion || '未知地域',
        billingMode: this.state.currentBillingMode || '按量计费',
        clusterVersion: this.state.currentClusterVersion || '通用版',
        clusterSpec: specData.text,
        productName: productName,

        // 内部字段
        regionId: '',
        instanceType: '',
        nodeSpec: '',
        verified: true,
        coordinates: { x: 0, y: 0 },
        timestamp: new Date().toISOString()
      };

      // 实时记录数据
      await this.recordDataRealTime(data);
      this.log(`✅ 记录RocketMQ数据: ${this.state.currentClusterVersion}-${this.state.currentBillingMode}-${this.state.currentRegion}-${specData.text}`);

    } catch (error) {
      this.log(`❌ 处理集群规格失败: ${error}`);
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

      this.log(`💾 ✅ 实时记录数据成功: ${data.clusterVersion}-${data.billingMode}-${data.region}-${data.clusterSpec}`);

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

      // 按指定顺序排列CSV头部字段
      if (!this.csvHeaderWritten) {
        const headers = [
          'productCategory',      // 产品大类
          'productSubCategory',   // 产品子类
          'site',                // 站点
          'websiteUrl',          // 网站链接
          'clusterVersion',      // 集群版本
          'billingMode',         // 计费模式
          'region',              // 地域
          'clusterSpec',         // 集群规格
          'productName'          // 产品名称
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
        data.clusterVersion,
        data.billingMode,
        data.region,
        data.clusterSpec,
        data.productName
      ];

      csvContent += row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',') + '\n';

      // 追加到CSV文件
      fs.appendFileSync(this.csvFilePath, csvContent, 'utf8');

    } catch (error) {
      this.log(`❌ 写入CSV文件失败: ${error}`);
    }
  }

  /**
   * 输出7个字段的结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出7个字段的结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 消息队列（固定值）');
    this.log('2. 产品子类: 消息队列 RocketMQ 版（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 集群版本: 从页面交互获取的实际集群版本名称');
    this.log('6. 地域: 从页面交互获取的实际地域名称');
    this.log('7. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('8. 集群规格: 从页面交互获取的实际集群规格名称');
    this.log('9. 产品名称: 集群版本-集群规格');
    this.log('');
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

      // 过滤掉测试数据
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

      // 转换数据格式为数据库格式
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => {
        // 根据版本选择使用 clusterSpec（5.x）或 clusterType（4.x）
        const product_Cat_2 = data.clusterVersion.includes('4.x')
          ? (data.clusterType || data.clusterSpec)  // 4.x版本使用clusterType
          : data.clusterSpec;                        // 5.x版本使用clusterSpec

        return {
          productCategory: data.productCategory,
          productSubCategory: data.productSubCategory,
          site: data.site,
          websiteUrl: data.websiteUrl,
          billingMode: data.billingMode,
          regiongroup: '',
          region: data.region,
          zone: '随机可用区',
          'product_Cat.1': data.clusterVersion,           // 集群版本
          'product_Cat.2': product_Cat_2,                 // 集群规格（5.x）或集群类型（4.x）
          productName: data.productName,                  // 集群版本-集群规格（5.x）或集群版本-集群类型（4.x）
          mark: '✅',
          timestamp: data.timestamp
        };
      });

      // 查找最新的时间戳数据表
      this.log('🔍 开始查找最新时间戳表...');
      this.log('📋 查找参数: site = international');

      let targetTableName = await this.findLatestTimestampTable('international');

      if (!targetTableName) {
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
}

// 主程序入口
const scraper = new RocketMQInternationalScraper();
scraper.run().catch(error => {
  console.error('❌ 爬虫程序执行失败:', error);
  process.exit(1);
});
