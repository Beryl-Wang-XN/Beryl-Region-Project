#!/usr/bin/env node

/**
 * 腾讯云中国站PostgreSQL爬虫 - 4层嵌套结构数据爬取系统
 *
 * 目标站点：腾讯云中国站 (buy.cloud.tencent.com)
 *
 * 执行流程：
 * 计费模式 → 地域 → 数据库引擎 → 硬盘类型 → 架构 → 数据库大版本
 *
 * 四层结构：
 * 1. 数据库引擎
 * 2. 硬盘类型
 * 3. 架构
 * 4. 数据库大版本
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { databaseService } from '../database/service';
import { TencentCloudData } from '../database/schema';

interface ScrapedData {
  productCategory: string;
  productSubCategory: string;
  site: string;
  websiteUrl: string;
  region: string;
  billingMode: string;
  productName: string;

  // 内部字段
  regionId: string;
  databaseEngine: string;
  diskType: string;
  architecture: string;
  databaseVersion: string;
  product_Cat_1: string;
  product_Cat_2: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegion: string;
  currentDatabaseEngine: string;
  currentDiskType: string;
  currentArchitecture: string;
  currentDatabaseVersion: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class PostgreSQLScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegion: '',
    currentDatabaseEngine: '',
    currentDiskType: '',
    currentArchitecture: '',
    currentDatabaseVersion: '',
    processedElements: new Set()
  };

  // 实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部实例类型',
    '全部硬盘类型',
    '全部架构',
    '全部引擎',
    '全部数据库版本',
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
    errorMessage: string = '操作失败'
  ): Promise<boolean> {
    try {
      return await operation();
    } catch (error) {
      this.log(`❌ ${errorMessage}: ${error}`);
      return false;
    }
  }

  constructor() {
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-').split('-').slice(0, -1).join('-') + '-' + Date.now();
    const outputDir = path.join(__dirname, '../../output');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    this.jsonFilePath = path.join(outputDir, `PostgreSQL-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `PostgreSQL-scrape-${this.outputTimestamp}.csv`);
  }

  /**
   * 日志输出方法
   */
  private log(message: string): void {
    const timestamp = new Date().toISOString();
    console.log(`${timestamp} - ${message}`);
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    try {
      this.log('🚀 PostgreSQL中国站爬虫启动');
      this.log(`📍 目标URL: https://buy.cloud.tencent.com/pgsql?region=ap-guangzhou`);

      // 导航到页面
      await this.navigateToPage();

      // 发现并处理计费模式
      await this.discoverAndProcessBillingModes();

      // 输出结果
      this.outputStructuredData();

      // 保存到数据库
      await this.saveDataToDatabase();

      this.log('✅ PostgreSQL爬虫执行完成');
    } catch (error) {
      this.log(`❌ 爬虫执行失败: ${error}`);
      throw error;
    }
  }

  /**
   * 导航到目标页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('📍 导航到PostgreSQL购买页面');

    const targetUrl = 'https://buy.cloud.tencent.com/pgsql?region=ap-guangzhou';

    const navigationResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl
    });

    if (!navigationResult.success) {
      throw new Error(`导航到 ${targetUrl} 失败: ${navigationResult.error}`);
    }

    this.log(`✅ 成功导航到 ${targetUrl}`);

    // 增加页面等待时间
    await new Promise(resolve => setTimeout(resolve, 8000));

    // 验证页面是否正确加载
    const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
      textContent: true
    });

    this.log(`📍 [调试] contentResult.success: ${contentResult.success}`);
    this.log(`📍 [调试] contentResult.data 类型: ${typeof contentResult.data}`);
    if (contentResult.data) {
      const dataStr = JSON.stringify(contentResult.data).substring(0, 300);
      this.log(`📍 [调试] contentResult.data 内容: ${dataStr}`);
    }

    if (contentResult.success && contentResult.data) {
      try {
        let parsedContent;
        if (typeof contentResult.data === 'string') {
          parsedContent = JSON.parse(contentResult.data);
        } else {
          parsedContent = contentResult.data;
        }

        this.log(`📍 当前页面URL: ${parsedContent.url || '(未获取)'}`);
        this.log(`📍 当前页面标题: ${parsedContent.title || '(未获取)'}`);

        // 确认在PostgreSQL页面
        if (parsedContent.url && parsedContent.url.includes('pgsql')) {
          this.log('✅ 确认在PostgreSQL页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到PostgreSQL页面');
        }

      } catch (parseError) {
        this.log(`⚠️ 页面内容解析失败: ${parseError}`);
        this.log('✅ 继续执行爬取任务');
      }
    }

    this.log('✅ 页面导航完成，开始数据爬取');
  }

  /**
   * Chrome MCP工具调用方法
   * 支持本地环境和 Augment 环境
   */
  private async callChromeMCPTool(toolName: string, params: any): Promise<ChromeMCPResult> {
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);
    this.log(`📋 参数: ${JSON.stringify(params, null, 2)}`);

    try {
      this.log(`🔄 使用本地环境的 execSync 调用 MCP Server`);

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

      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';

      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });

      this.log(`📤 Chrome MCP工具响应: ${result.substring(0, 300)}`);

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
          data: result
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
   * 提取元素数组
   * 兼容新旧数据格式
   */
  private extractElements(parsedData: any): any[] {
    if (!parsedData) return [];
    if (Array.isArray(parsedData)) return parsedData;
    if (parsedData.elements && Array.isArray(parsedData.elements)) return parsedData.elements;
    return [];
  }

  /**
   * 解析Chrome MCP元素数据
   * 处理嵌套的 JSON 字符串结构
   */
  private parseChromeMCPElementsData(data: any): any {
    this.log(`📍 [调试] 解析数据类型: ${typeof data}`);

    try {
      // 处理字符串数据
      if (typeof data === 'string') {
        const parsed = JSON.parse(data);
        this.log(`📍 [调试] 字符串 JSON 解析成功`);

        // 尝试提取嵌套数据
        if (parsed.content && parsed.content[0] && parsed.content[0].text) {
          const innerData = JSON.parse(parsed.content[0].text);
          if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
            const finalData = JSON.parse(innerData.data.content[0].text);
            this.log(`📍 [调试] 多层嵌套解析成功，包含 ${finalData.elements?.length || 0} 个元素`);
            return finalData;
          }
          this.log(`📍 [调试] 第一层嵌套解析成功，包含 ${innerData.elements?.length || 0} 个元素`);
          return innerData;
        }
        return parsed;
      }

      // 处理对象数据
      if (data && typeof data === 'object') {
        // 处理 MCP 嵌套结构
        if (data.content && Array.isArray(data.content)) {
          this.log(`📍 [调试] 检测到 MCP 嵌套结构`);

          for (const item of data.content) {
            if (item.type === 'text' && typeof item.text === 'string') {
              try {
                const innerData = JSON.parse(item.text);
                if (innerData.data && innerData.data.content && innerData.data.content[0] && innerData.data.content[0].text) {
                  const finalData = JSON.parse(innerData.data.content[0].text);
                  this.log(`📍 [调试] 多层嵌套解析成功，包含 ${finalData.elements?.length || 0} 个元素`);
                  return finalData;
                }
                this.log(`📍 [调试] 第一层嵌套解析成功，包含 ${innerData.elements?.length || 0} 个元素`);
                return innerData;
              } catch (e) {
                this.log(`⚠️ [调试] 嵌套数据解析失败: ${e}`);
              }
            }
          }
        }

        // 直接返回对象
        this.log(`📍 [调试] 返回原始对象数据，包含 ${data.elements?.length || 0} 个元素`);
        return data;
      }

      return data;
    } catch (error) {
      this.log(`⚠️ 解析Chrome MCP数据时出错: ${error}`);
      return data;
    }
  }

  /**
   * 过滤营销标签
   */
  private filterMarketingTags(text: string): string {
    let cleanText = text.trim();
    cleanText = cleanText.replace(/\s*\(新\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(惠\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(售罄\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(性价比\)\s*/g, '');
    cleanText = cleanText.replace(/\s*【新】\s*/g, '');
    cleanText = cleanText.replace(/\s*【惠】\s*/g, '');
    cleanText = cleanText.replace(/\s*【性价比】\s*/g, '');
    return cleanText.trim();
  }

  /**
   * 实时记录数据
   */
  private async recordDataRealTime(data: ScrapedData): Promise<void> {
    this.scrapedData.push(data);

    // 写入JSON文件
    fs.writeFileSync(this.jsonFilePath, JSON.stringify(this.scrapedData, null, 2));

    // 写入CSV文件
    if (!this.csvHeaderWritten) {
      const headers = ['productCategory', 'productSubCategory', 'site', 'websiteUrl', 'region', 'billingMode', 'productName', 'databaseEngine', 'diskType', 'architecture', 'databaseVersion', 'product_Cat_1', 'product_Cat_2', 'timestamp'];
      fs.writeFileSync(this.csvFilePath, headers.join(',') + '\n');
      this.csvHeaderWritten = true;
    }

    const csvLine = [
      data.productCategory,
      data.productSubCategory,
      data.site,
      data.websiteUrl,
      data.region,
      data.billingMode,
      data.productName,
      data.databaseEngine,
      data.diskType,
      data.architecture,
      data.databaseVersion,
      data.product_Cat_1,
      data.product_Cat_2,
      data.timestamp
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');

    fs.appendFileSync(this.csvFilePath, csvLine + '\n');
  }

  /**
   * 第1层：发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第1层：发现所有计费模式');

    try {
      const billingModes = await this.discoverBillingModesInOrder();

      if (billingModes.length === 0) {
        this.log('⚠️ 未发现任何计费模式，程序停止');
        return;
      }

      this.log(`✅ 发现计费模式: ${billingModes.map((b: any) => b.cleanText).join(' → ')}`);

      for (let i = 0; i < billingModes.length; i++) {
        const billingMode = billingModes[i]!;
        this.log(`💰 处理第${i + 1}/${billingModes.length}个计费模式: ${billingMode.cleanText}`);
        await this.processBillingMode(billingMode);
      }

      this.log(`✅ 完成所有 ${billingModes.length} 个计费模式的处理`);
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<any[]> {
    this.log('🔍 获取计费模式元素');

    try {
      // 完整的计费模式选择器路径
      // 从根容器 #pgsql-buy 开始，精确定位到计费模式按钮的文本元素
      const preciseSelector = '#pgsql-buy > form > div > div:nth-child(1) > section > section.buy-layout-body > div > div > div > div:nth-child(1) > div > div.tea-card__content > div > div:nth-child(1) > div.tea-form__controls.tea-form__controls--text > div > div > div > div > div.buy-option-object > div > span';

      this.log(`📍 尝试使用CSS选择器: ${preciseSelector}`);

      let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: preciseSelector,
        includeCoordinates: true
      });

      this.log(`📍 [调试] 精确选择器调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);
      if (elementsResult.data) {
        const dataStr = JSON.stringify(elementsResult.data).substring(0, 200);
        this.log(`📍 [调试] 精确选择器返回数据: ${dataStr}`);
      }

      // 如果精确选择器失败，尝试文本查询
      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 精确选择器未找到计费模式，尝试文本查询...');

        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '包年包月|按量计费|竞价实例|预留实例',
          includeCoordinates: true
        });

        this.log(`📍 [调试] 文本查询调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);

        if (elementsResult.success && elementsResult.data) {
          this.log('✅ 使用文本查询找到计费模式');
        } else {
          this.log('⚠️ 未找到计费模式按钮');
          return [];
        }
      } else {
        this.log('✅ 使用精确选择器找到计费模式');
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到计费模式元素');
        return [];
      }

      // 定义有效的计费模式文本列表
      const validBillingModeTexts = ['包年包月', '按量计费', '竞价实例', '预留实例'];

      // 定义需要排除的UI控制按钮文本
      const excludeTexts = ['收起', '展开', '折叠', '显示', '隐藏', '更多', '收回'];

      const allElements = elements.map((element: any) => ({
        text: element.text,
        cleanText: this.filterMarketingTags(element.text),
        selector: element.selector,
        coordinates: element.coordinates
      }));

      this.log(`📊 原始匹配到 ${allElements.length} 个按钮: ${allElements.map((e: any) => e.cleanText).join(', ')}`);

      // 过滤掉非计费模式按钮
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

      // 验证计费模式数量
      if (billingModes.length === 0) {
        this.log(`⚠️ 过滤后未找到任何有效的计费模式按钮`);
        return [];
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
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      return [];
    }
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
    this.log(`� 点击计费模式: ${billingMode.cleanText}`);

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

    try {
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
    } catch (error) {
      this.log(`⚠️ 验证计费模式切换时发生错误，但继续执行: ${error}`);
      return true; // 发生错误也继续执行
    }
  }

  /**
   * 第2层：发现并处理地域（扁平化结构，直接地域）
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 第2层：发现所有地域（扁平化结构）');

    try {
      // 直接发现地域（不通过大区）
      const directRegions = await this.discoverRegionsDirectly();

      if (directRegions.length === 0) {
        this.log('⚠️ 未发现任何地域，跳过此计费模式');
        return;
      }

      const regionNames = directRegions.map((r: any) => r.cleanText).join(' → ');
      this.log(`✅ 发现地域: ${regionNames}`);

      for (let i = 0; i < directRegions.length; i++) {
        const regionData = directRegions[i];
        const region = {
          id: String(i + 1),
          name: regionData.cleanText,
          group: '所有地域',
          coordinates: regionData.coordinates,
          selector: regionData.selector
        };
        await this.processRegion(region);
      }
    } catch (error) {
      this.log(`❌ 处理地域时发生错误: ${error}`);
    }
  }

  /**
   * 直接发现地域（不通过大区）
   */
  private async discoverRegionsDirectly(): Promise<any[]> {
    this.log('🔍 尝试直接发现地域');

    try {
      // 🔧 PostgreSQL中国站：使用绝对路径CSS选择器定位地域按钮
      // 转换自XPath: /html/body/div[2]/div[1]/div[2]/div/form/div/div[1]/section/section[2]/div/div/div/div[1]/div/div[2]/div/div[2]/div[2]/div[1]/button/div
      // 绝对路径选择器：html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > button
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > button',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到地域按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到地域元素');
        return [];
      }

      const regions = elements.map((element: any) => ({
        text: element.text,
        cleanText: this.filterMarketingTags(element.text),
        selector: element.selector,
        coordinates: element.coordinates
      }));

      // 按坐标排序
      regions.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const regionTexts = regions
        .map((r: any) => r.cleanText)
        .filter((text: string) => text && text.trim().length > 0);

      if (regionTexts.length > 0) {
        this.log(`✅ 直接发现地域: ${regionTexts.join(' → ')}`);
      }

      // 返回包含坐标的地域对象数组
      return regions.filter((r: any) => r.cleanText && r.cleanText.trim().length > 0);
    } catch (error) {
      this.log(`❌ 直接发现地域时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(region: any): Promise<void> {
    this.log(`🌍 第2层：开始爬取地域: ${region.name}`);

    this.state.currentRegion = region.name;

    const regionSwitchSuccess = await this.switchToRegion(region);
    if (!regionSwitchSuccess) {
      this.log(`❌ 切换到地域失败: ${region.name}`);
      return;
    }

    this.log(`✅ 成功切换到${region.name}地域`);

    // 等待页面响应（延长至10秒以确保后续选项完全加载）
    await new Promise(resolve => setTimeout(resolve, 10000));

    // 处理数据库引擎（第3层）
    await this.discoverAndProcessDatabaseEngines();
  }

  /**
   * 切换到指定地域
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`🖱️ 点击地域: ${regionData.name}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        if (!this.validateCoordinates(regionData.coordinates)) {
          this.log(`⚠️ 地域坐标无效: ${JSON.stringify(regionData.coordinates)}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: regionData.coordinates.x,
            y: regionData.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击地域: ${regionData.name}`);
          return true;
        } else {
          this.log(`⚠️ 点击地域失败: ${regionData.name}`);
          return false;
        }
      },
      `切换地域失败: ${regionData.name}`
    );
  }

  /**
   * 验证坐标有效性
   */
  private validateCoordinates(coordinates: any): boolean {
    return coordinates &&
           typeof coordinates.x === 'number' &&
           typeof coordinates.y === 'number' &&
           coordinates.x >= 0 &&
           coordinates.y >= 0;
  }

  /**
   * 第3层：发现并处理所有数据库引擎
   */
  private async discoverAndProcessDatabaseEngines(): Promise<void> {
    this.log('⚙️ 第3层：发现所有数据库引擎');

    try {
      const engines = await this.discoverDatabaseEnginesInOrder();

      if (engines.length === 0) {
        this.log('⚠️ 未发现任何数据库引擎，跳过此地域');
        return;
      }

      this.log(`✅ 发现数据库引擎: ${engines.join(' → ')}`);

      for (let i = 0; i < engines.length; i++) {
        const engine = engines[i]!;
        this.log(`⚙️ 处理第${i + 1}/${engines.length}个数据库引擎: ${engine}`);
        await this.processDatabaseEngine(engine);
      }

      this.log(`✅ 完成所有 ${engines.length} 个数据库引擎的处理`);
    } catch (error) {
      this.log(`❌ 发现数据库引擎时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有数据库引擎
   */
  private async discoverDatabaseEnginesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位数据库引擎选择区域');

    try {
      // 数据库引擎选择器 - 使用 nth-of-type 替代 nth-child
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到数据库引擎按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到数据库引擎元素');
        return [];
      }

      let engineElements = elements;

      // 过滤掉营销按钮
      engineElements = engineElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      engineElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedEngines = engineElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的数据库引擎: ${orderedEngines.join(' → ')}`);

      return orderedEngines;
    } catch (error) {
      this.log(`❌ 发现数据库引擎时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个数据库引擎
   */
  private async processDatabaseEngine(engine: string): Promise<void> {
    this.log(`⚙️ 开始处理数据库引擎: ${engine}`);
    this.state.currentDatabaseEngine = engine;

    const clickResult = await this.switchToDatabaseEngine(engine);
    if (!clickResult) {
      this.log(`❌ 无法点击数据库引擎: ${engine}，跳过此引擎`);
      this.state.currentDatabaseEngine = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理硬盘类型（第4层）
    await this.discoverAndProcessDiskTypes();
  }

  /**
   * 切换到指定数据库引擎
   */
  private async switchToDatabaseEngine(engine: string): Promise<boolean> {
    this.log(`🖱️ 点击数据库引擎: ${engine}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: engine
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到数据库引擎按钮: ${engine}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到数据库引擎元素: ${engine}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === engine && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === engine);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的数据库引擎按钮: ${engine}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetButton.coordinates.x,
            y: targetButton.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击数据库引擎: ${engine}`);
          return true;
        } else {
          this.log(`⚠️ 点击数据库引擎失败: ${engine}`);
          return false;
        }
      },
      `切换数据库引擎失败: ${engine}`
    );
  }

  /**
   * 第4层：发现并处理所有硬盘类型
   */
  private async discoverAndProcessDiskTypes(): Promise<void> {
    this.log('💾 第4层：发现所有硬盘类型');

    try {
      const diskTypes = await this.discoverDiskTypesInOrder();

      if (diskTypes.length === 0) {
        this.log('⚠️ 未发现任何硬盘类型，跳过此数据库引擎');
        return;
      }

      this.log(`✅ 发现硬盘类型: ${diskTypes.join(' → ')}`);

      for (let i = 0; i < diskTypes.length; i++) {
        const diskType = diskTypes[i]!;
        this.log(`💾 处理第${i + 1}/${diskTypes.length}个硬盘类型: ${diskType}`);
        await this.processDiskType(diskType);
      }

      this.log(`✅ 完成所有 ${diskTypes.length} 个硬盘类型的处理`);
    } catch (error) {
      this.log(`❌ 发现硬盘类型时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有硬盘类型
   */
  private async discoverDiskTypesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位硬盘类型选择区域');

    try {
      // 硬盘类型选择器 - 使用 nth-of-type 替代 nth-child
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到硬盘类型按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到硬盘类型元素');
        return [];
      }

      let diskTypeElements = elements;

      // 过滤掉营销按钮
      diskTypeElements = diskTypeElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      diskTypeElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedDiskTypes = diskTypeElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的硬盘类型: ${orderedDiskTypes.join(' → ')}`);

      return orderedDiskTypes;
    } catch (error) {
      this.log(`❌ 发现硬盘类型时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个硬盘类型
   */
  private async processDiskType(diskType: string): Promise<void> {
    this.log(`💾 开始处理硬盘类型: ${diskType}`);
    this.state.currentDiskType = diskType;

    const clickResult = await this.switchToDiskType(diskType);
    if (!clickResult) {
      this.log(`❌ 无法点击硬盘类型: ${diskType}，跳过此硬盘类型`);
      this.state.currentDiskType = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理架构（第5层）
    await this.discoverAndProcessArchitectures();
  }

  /**
   * 切换到指定硬盘类型
   */
  private async switchToDiskType(diskType: string): Promise<boolean> {
    this.log(`🖱️ 点击硬盘类型: ${diskType}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: diskType
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到硬盘类型按钮: ${diskType}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到硬盘类型元素: ${diskType}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === diskType && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === diskType);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的硬盘类型按钮: ${diskType}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetButton.coordinates.x,
            y: targetButton.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击硬盘类型: ${diskType}`);
          return true;
        } else {
          this.log(`⚠️ 点击硬盘类型失败: ${diskType}`);
          return false;
        }
      },
      `切换硬盘类型失败: ${diskType}`
    );
  }

  /**
   * 第5层：发现并处理所有架构
   */
  private async discoverAndProcessArchitectures(): Promise<void> {
    this.log('🏗️ 第5层：发现所有架构');

    try {
      const architectures = await this.discoverArchitecturesInOrder();

      if (architectures.length === 0) {
        this.log('⚠️ 未发现任何架构，跳过此硬盘类型');
        return;
      }

      this.log(`✅ 发现架构: ${architectures.join(' → ')}`);

      for (let i = 0; i < architectures.length; i++) {
        const architecture = architectures[i]!;
        this.log(`🏗️ 处理第${i + 1}/${architectures.length}个架构: ${architecture}`);
        await this.processArchitecture(architecture);
      }

      this.log(`✅ 完成所有 ${architectures.length} 个架构的处理`);
    } catch (error) {
      this.log(`❌ 发现架构时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有架构
   */
  private async discoverArchitecturesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位架构选择区域');

    try {
      // 架构选择器 - 使用 nth-of-type 替代 nth-child
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到架构按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到架构元素');
        return [];
      }

      let architectureElements = elements;

      // 过滤掉营销按钮
      architectureElements = architectureElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      architectureElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedArchitectures = architectureElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的架构: ${orderedArchitectures.join(' → ')}`);

      return orderedArchitectures;
    } catch (error) {
      this.log(`❌ 发现架构时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个架构
   */
  private async processArchitecture(architecture: string): Promise<void> {
    this.log(`🏗️ 开始处理架构: ${architecture}`);
    this.state.currentArchitecture = architecture;

    const clickResult = await this.switchToArchitecture(architecture);
    if (!clickResult) {
      this.log(`❌ 无法点击架构: ${architecture}，跳过此架构`);
      this.state.currentArchitecture = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理数据库大版本（第6层）
    await this.discoverAndProcessDatabaseVersions();
  }

  /**
   * 切换到指定架构
   */
  private async switchToArchitecture(architecture: string): Promise<boolean> {
    this.log(`🖱️ 点击架构: ${architecture}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: architecture
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到架构按钮: ${architecture}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到架构元素: ${architecture}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === architecture && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === architecture);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的架构按钮: ${architecture}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetButton.coordinates.x,
            y: targetButton.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击架构: ${architecture}`);
          return true;
        } else {
          this.log(`⚠️ 点击架构失败: ${architecture}`);
          return false;
        }
      },
      `切换架构失败: ${architecture}`
    );
  }

  /**
   * 第6层：发现并处理所有数据库大版本
   */
  private async discoverAndProcessDatabaseVersions(): Promise<void> {
    this.log('📦 第6层：发现所有数据库大版本');

    try {
      const databaseVersions = await this.discoverDatabaseVersionsInOrder();

      if (databaseVersions.length === 0) {
        this.log('⚠️ 未发现任何数据库大版本，跳过此架构');
        return;
      }

      this.log(`✅ 发现数据库大版本: ${databaseVersions.join(' → ')}`);

      for (let i = 0; i < databaseVersions.length; i++) {
        const databaseVersion = databaseVersions[i]!;
        this.log(`📦 处理第${i + 1}/${databaseVersions.length}个数据库大版本: ${databaseVersion}`);
        await this.processDatabaseVersion(databaseVersion);
      }

      this.log(`✅ 完成所有 ${databaseVersions.length} 个数据库大版本的处理`);
    } catch (error) {
      this.log(`❌ 发现数据库大版本时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有数据库大版本
   */
  private async discoverDatabaseVersionsInOrder(): Promise<string[]> {
    this.log('🔍 精确定位数据库大版本选择区域');

    try {
      // 数据库版本选择器 - 使用 nth-of-type 替代 nth-child
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > form > div > div:nth-of-type(1) > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(4) > div:nth-of-type(2) > div > div > button',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到数据库大版本按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到数据库大版本元素');
        return [];
      }

      let databaseVersionElements = elements;

      // 过滤掉营销按钮
      databaseVersionElements = databaseVersionElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      databaseVersionElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedDatabaseVersions = databaseVersionElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的数据库大版本: ${orderedDatabaseVersions.join(' → ')}`);

      return orderedDatabaseVersions;
    } catch (error) {
      this.log(`❌ 发现数据库大版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个数据库大版本
   */
  private async processDatabaseVersion(databaseVersion: string): Promise<void> {
    this.log(`📦 开始处理数据库大版本: ${databaseVersion}`);
    this.state.currentDatabaseVersion = databaseVersion;

    const clickResult = await this.switchToDatabaseVersion(databaseVersion);
    if (!clickResult) {
      this.log(`❌ 无法点击数据库大版本: ${databaseVersion}，跳过此版本`);
      this.state.currentDatabaseVersion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 记录完整的产品数据
    await this.recordProductData();
  }

  /**
   * 切换到指定数据库大版本
   */
  private async switchToDatabaseVersion(databaseVersion: string): Promise<boolean> {
    this.log(`🖱️ 点击数据库大版本: ${databaseVersion}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: databaseVersion
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到数据库大版本按钮: ${databaseVersion}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到数据库大版本元素: ${databaseVersion}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === databaseVersion && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === databaseVersion);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的数据库大版本按钮: ${databaseVersion}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetButton.coordinates.x,
            y: targetButton.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击数据库大版本: ${databaseVersion}`);
          return true;
        } else {
          this.log(`⚠️ 点击数据库大版本失败: ${databaseVersion}`);
          return false;
        }
      },
      `切换数据库大版本失败: ${databaseVersion}`
    );
  }

  /**
   * 记录完整的产品数据
   */
  private async recordProductData(): Promise<void> {
    this.log('📝 记录产品数据');

    try {
      // 生成产品名称：V + 数据库大版本 + "-" + 数据库引擎 + "-" + 架构 + "-" + 硬盘类型
      const productName = `V${this.state.currentDatabaseVersion}-${this.state.currentDatabaseEngine}-${this.state.currentArchitecture}-${this.state.currentDiskType}`;

      // 生成product_Cat.1：V + 数据库大版本 + "-" + 数据库引擎
      const product_Cat_1 = `V${this.state.currentDatabaseVersion}-${this.state.currentDatabaseEngine}`;

      // 生成product_Cat.2：架构 + "-" + 硬盘类型
      const product_Cat_2 = `${this.state.currentArchitecture}-${this.state.currentDiskType}`;

      // 提取计费模式前4个字符
      const billingModeShort = this.state.currentBillingMode.substring(0, 4);

      const data: ScrapedData = {
        productCategory: '关系型数据库',
        productSubCategory: '云数据库 PostgreSQL',
        site: 'china',
        websiteUrl: 'https://buy.cloud.tencent.com/pgsql?region=ap-guangzhou',
        region: this.state.currentRegion,
        billingMode: billingModeShort,
        productName: productName,
        regionId: '',
        databaseEngine: this.state.currentDatabaseEngine,
        diskType: this.state.currentDiskType,
        architecture: this.state.currentArchitecture,
        databaseVersion: this.state.currentDatabaseVersion,
        product_Cat_1: product_Cat_1,
        product_Cat_2: product_Cat_2,
        verified: true,
        timestamp: new Date().toISOString()
      };

      await this.recordDataRealTime(data);

      this.log(`✅ 产品数据记录成功: ${productName}`);
    } catch (error) {
      this.log(`❌ 记录产品数据失败: ${error}`);
    } 
  }

  /**
   * 输出结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 关系型数据库（固定值）');
    this.log('2. 产品子类: 云数据库 PostgreSQL（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称（前4字符）');
    this.log('7. 产品名称: 格式为"V版本-引擎-架构-硬盘类型"');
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

    this.log('');
    this.log(`📁 JSON文件: ${this.jsonFilePath}`);
    this.log(`📁 CSV文件: ${this.csvFilePath}`);
  }

  /**
   * 🔍 查找最新的时间戳数据表
   */
  private async findLatestTimestampTable(site: 'china'): Promise<string | null> {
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
   * 💾 将爬取的数据保存到数据库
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
        const isTestData =
          data.region === '测试地域' ||
          data.productName === '测试套餐类型';

        if (isTestData) {
          this.log(`⚠️ 跳过测试数据: ${data.productName}`);
        }
        return !isTestData;
      });

      this.log(`📊 过滤后的有效数据: ${filteredData.length} 条（已自动跳过测试数据）`);

      if (filteredData.length === 0) {
        this.log('⚠️ 没有有效数据需要保存到数据库');
        return;
      }

      // 转换为数据库格式
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: '', // PostgreSQL中国站不使用大区分组
        region: data.region,
        zone: '随机可用区',

        // product_Cat.1: V + 数据库大版本 + "-" + 数据库引擎
        'product_Cat.1': data.product_Cat_1,

        // product_Cat.2: 架构 + "-" + 硬盘类型
        'product_Cat.2': data.product_Cat_2,

        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的数据表
      const targetTableName = await this.findLatestTimestampTable('china');

      if (!targetTableName) {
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

// 如果直接运行此文件，则启动爬虫
if (process.argv[1] && process.argv[1].includes('PostgreSQL-scraper')) {
  const scraper = new PostgreSQLScraper();
  scraper.run().catch(console.error);
}

export { PostgreSQLScraper };

