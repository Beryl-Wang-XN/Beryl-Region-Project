#!/usr/bin/env node

/**
 * 腾讯云中国站MySQL爬虫 - 9层嵌套结构数据爬取系统
 *
 * 目标站点：腾讯云中国站 (buy.cloud.tencent.com)
 *
 * 执行流程：
 * 计费模式 → 地域大区 → 具体地域 → 数据库版本 → 引擎 → 架构 → 硬盘类型 → 可用区 → 实例类型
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
  regionGroup: string;
  region: string;
  billingMode: string;
  productName: string;

  // 内部字段
  regionId: string;
  databaseVersion: string;
  engine: string;
  architecture: string;
  diskType: string;
  availabilityZone: string;
  instanceType: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegionGroup: string;
  currentRegion: string;
  currentDatabaseVersion: string;
  currentEngine: string;
  currentArchitecture: string;
  currentDiskType: string;
  currentAvailabilityZone: string;
  currentInstanceType: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class MySQLScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
    currentRegion: '',
    currentDatabaseVersion: '',
    currentEngine: '',
    currentArchitecture: '',
    currentDiskType: '',
    currentAvailabilityZone: '',
    currentInstanceType: '',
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
    this.jsonFilePath = path.join(outputDir, `MySQL-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `MySQL-scrape-${this.outputTimestamp}.csv`);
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
      this.log('🚀 MySQL中国站爬虫启动');
      this.log(`📍 目标URL: https://buy.cloud.tencent.com/cdb`);

      // 导航到页面
      await this.navigateToPage();

      // 发现并处理计费模式
      await this.discoverAndProcessBillingModes();

      // 进行数据去重
      await this.deduplicateData();

      // 输出结果
      this.outputStructuredData();

      // 保存到数据库
      await this.saveDataToDatabase();

      this.log('✅ MySQL爬虫执行完成');
    } catch (error) {
      this.log(`❌ 爬虫执行失败: ${error}`);
      throw error;
    }
  }

  /**
   * 导航到目标页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('📍 导航到MySQL购买页面');

    // 🔧 修改：使用简洁URL替代预配置参数
    // 原因：预配置参数导致页面进入特定配置状态，计费模式选择器被隐藏
    // 参考：VectorDB爬虫使用简洁URL成功发现计费模式
    const targetUrl = 'https://buy.cloud.tencent.com/cdb';

    const navigationResult = await this.callChromeMCPTool('chrome_navigate', {
      url: targetUrl
    });

    if (!navigationResult.success) {
      throw new Error(`导航到 ${targetUrl} 失败: ${navigationResult.error}`);
    }

    this.log(`✅ 成功导航到 ${targetUrl}`);

    // 🔧 修改：增加页面等待时间到20秒
    // 原因：MySQL页面结构复杂（8层嵌套），需要更多时间加载所有动态内容
    // 参考：VectorDB使用5秒，但MySQL页面更复杂
    await new Promise(resolve => setTimeout(resolve, 20000));

    // 验证页面是否正确加载
    const contentResult = await this.callChromeMCPTool('chrome_get_web_content', {
      textContent: true
    });

    // 添加调试日志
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

        // 确认在MySQL页面
        if (parsedContent.url && parsedContent.url.includes('cdb')) {
          this.log('✅ 确认在MySQL页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到MySQL页面');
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
    // 添加调用日志
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);
    this.log(`📋 参数: ${JSON.stringify(params, null, 2)}`);

    try {
      // 使用 execSync 调用 MCP Server（本地环境）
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
   * 兼容新旧数据格式，包括嵌套的 data.content 结构
   */
  private extractElements(parsedData: any): any[] {
    if (!parsedData) return [];
    if (Array.isArray(parsedData)) return parsedData;
    if (parsedData.elements && Array.isArray(parsedData.elements)) return parsedData.elements;

    // 处理嵌套的 data.content 结构（Chrome MCP返回的格式）
    if (parsedData.data && parsedData.data.content && Array.isArray(parsedData.data.content)) {
      for (const item of parsedData.data.content) {
        if (item.type === 'text' && typeof item.text === 'string') {
          try {
            const innerData = JSON.parse(item.text);
            if (innerData.elements && Array.isArray(innerData.elements)) {
              return innerData.elements;
            }
          } catch (e) {
            continue;
          }
        }
      }
    }

    return [];
  }

  /**
   * 解析Chrome MCP元素数据
   * 处理嵌套的 JSON 字符串结构
   * 参考 VectorDB 爬虫的实现方式，返回原始数据而不是固定结构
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
    // 移除常见的营销标签
    cleanText = cleanText.replace(/\s*\(新\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(惠\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(售罄\)\s*/g, '');
    cleanText = cleanText.replace(/\s*\(性价比\)\s*/g, '');  // ✅ 移除 (性价比)
    cleanText = cleanText.replace(/\s*【新】\s*/g, '');
    cleanText = cleanText.replace(/\s*【惠】\s*/g, '');
    cleanText = cleanText.replace(/\s*【性价比】\s*/g, '');  // ✅ 移除 【性价比】

    // 🔧 修复：移除直接后缀形式的营销标签（不带括号或方括号）
    cleanText = cleanText.replace(/性价比\s*$/g, '');  // 移除末尾的"性价比"
    cleanText = cleanText.replace(/\s*新\s*$/g, '');   // 移除末尾的"新"
    cleanText = cleanText.replace(/\s*惠\s*$/g, '');   // 移除末尾的"惠"
    cleanText = cleanText.replace(/\s*售罄\s*$/g, ''); // 移除末尾的"售罄"

    return cleanText.trim();
  }

  /**
   * 移除实例类型注释
   */
  private removeInstanceTypeAnnotations(text: string): string {
    return this.filterMarketingTags(text);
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
      const headers = ['productCategory', 'productSubCategory', 'site', 'websiteUrl', 'regionGroup', 'region', 'billingMode', 'productName', 'databaseVersion', 'engine', 'architecture', 'diskType', 'instanceType', 'timestamp'];
      fs.writeFileSync(this.csvFilePath, headers.join(',') + '\n');
      this.csvHeaderWritten = true;
    }

    const csvLine = [
      data.productCategory,
      data.productSubCategory,
      data.site,
      data.websiteUrl,
      data.regionGroup,
      data.region,
      data.billingMode,
      data.productName,
      data.databaseVersion,
      data.engine,
      data.architecture,
      data.diskType,
      data.instanceType,
      data.timestamp
    ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');

    fs.appendFileSync(this.csvFilePath, csvLine + '\n');
  }

  /**
   * 数据去重处理
   * 根据以下7个字段的组合进行去重（不包括availabilityZone）：
   * 1. productCategory（产品大类）
   * 2. productSubCategory（产品子类）
   * 3. site（站点）
   * 4. billingMode（计费模式）
   * 5. regionGroup（地域大区）
   * 6. region（地域）
   * 7. productName（产品名称）
   */
  private async deduplicateData(): Promise<void> {
    try {
      const beforeCount = this.scrapedData.length;
      this.log(`📊 开始数据去重处理...`);
      this.log(`📊 去重前数据条数: ${beforeCount}`);

      // 使用 Map 来存储去重后的数据
      // key 为 7 个字段的组合，value 为第一次出现的记录
      const deduplicatedMap = new Map<string, ScrapedData>();

      for (const data of this.scrapedData) {
        // 生成去重 key（基于 7 个字段的组合）
        const deduplicationKey = `${data.productCategory}|${data.productSubCategory}|${data.site}|${data.billingMode}|${data.regionGroup}|${data.region}|${data.productName}`;

        // 如果 key 不存在，则添加此记录（保留第一次出现的记录）
        if (!deduplicatedMap.has(deduplicationKey)) {
          deduplicatedMap.set(deduplicationKey, data);
        }
      }

      // 将去重后的数据替换原数据
      this.scrapedData = Array.from(deduplicatedMap.values());

      const afterCount = this.scrapedData.length;
      const removedCount = beforeCount - afterCount;

      this.log(`📊 去重后数据条数: ${afterCount}`);
      this.log(`📊 去重前数据条数: ${beforeCount}，去重后数据条数: ${afterCount}`);

      if (removedCount > 0) {
        this.log(`🗑️ 已移除 ${removedCount} 条重复数据`);
      } else {
        this.log(`✅ 未发现重复数据`);
      }

      // 重新生成 CSV 和 JSON 文件（去重后的数据）
      this.log(`📝 重新生成去重后的 CSV 和 JSON 文件...`);
      this.regenerateOutputFiles();
      this.log(`✅ 输出文件已更新`);

    } catch (error) {
      this.log(`❌ 数据去重失败: ${error}`);
    }
  }

  /**
   * 重新生成输出文件（CSV 和 JSON）
   */
  private regenerateOutputFiles(): void {
    try {
      // 重新生成 JSON 文件
      fs.writeFileSync(this.jsonFilePath, JSON.stringify(this.scrapedData, null, 2));

      // 重新生成 CSV 文件
      const headers = ['productCategory', 'productSubCategory', 'site', 'websiteUrl', 'regionGroup', 'region', 'billingMode', 'productName', 'databaseVersion', 'engine', 'architecture', 'diskType', 'availabilityZone', 'instanceType', 'timestamp'];
      let csvContent = headers.join(',') + '\n';

      for (const data of this.scrapedData) {
        const csvLine = [
          data.productCategory,
          data.productSubCategory,
          data.site,
          data.websiteUrl,
          data.regionGroup,
          data.region,
          data.billingMode,
          data.productName,
          data.databaseVersion,
          data.engine,
          data.architecture,
          data.diskType,
          data.availabilityZone,
          data.instanceType,
          data.timestamp
        ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');

        csvContent += csvLine + '\n';
      }

      fs.writeFileSync(this.csvFilePath, csvContent);
    } catch (error) {
      this.log(`❌ 重新生成输出文件失败: ${error}`);
    }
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

      this.log(`✅ 发现计费模式: ${billingModes.map(bm => bm.text).join(' → ')}`);

      for (let i = 0; i < billingModes.length; i++) {
        const billingModeData = billingModes[i]!;
        this.log(`💰 处理第${i + 1}/${billingModes.length}个计费模式: ${billingModeData.text}`);
        await this.processBillingMode(billingModeData);
      }

      this.log(`✅ 完成所有 ${billingModes.length} 个计费模式的处理`);
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   * 返回包含原始文本和坐标的对象数组，以便后续点击时使用
   * 使用测试脚本中验证成功的精确XPath对应的CSS选择器
   */
  private async discoverBillingModesInOrder(): Promise<Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>> {
    this.log('🔍 获取计费模式按钮');

    try {
      // 使用测试脚本验证成功的精确XPath对应的CSS选择器
      // XPath: /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div[2]/div/form/div[1]/div/div/div[1]/div/div[2]/div[1]/div[2]/div[1]/div/div[1]/div/span
      const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div > span';

      this.log(`📍 尝试使用精确CSS选择器`);

      let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: preciseSelector,
        includeCoordinates: true
      });

      // 如果精确选择器失败，尝试备选选择器
      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 精确选择器未找到计费模式，尝试备选选择器...');

        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'div.buy-option',
          includeCoordinates: true
        });

        if (elementsResult.success && elementsResult.data) {
          this.log('✅ 使用备选选择器找到计费模式');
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

      const billingModes = elements.map((element: any) => ({
        text: element.text,
        cleanText: this.filterMarketingTags(element.text),
        coordinates: element.coordinates
      }));

      // 按坐标排序
      billingModes.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      this.log(`✅ 发现计费模式: ${billingModes.map(bm => bm.cleanText).join(' → ')}`);

      return billingModes;
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个计费模式
   */
  private async processBillingMode(billingModeData: {text: string; cleanText: string; coordinates: {x: number; y: number}}): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingModeData.cleanText}`);
    this.state.currentBillingMode = billingModeData.cleanText;

    const switchSuccess = await this.switchToBillingMode(billingModeData);
    if (!switchSuccess) {
      this.log(`❌ 切换到计费模式失败: ${billingModeData.cleanText}`);
      return;
    }

    this.log(`✅ 成功点击计费模式按钮: ${billingModeData.cleanText}`);

    // 等待页面响应和数据加载（增加等待时间以确保页面完全加载）
    this.log(`⏳ 等待页面加载...`);
    await new Promise(resolve => setTimeout(resolve, 3000));

    // 验证计费模式是否真的切换成功
    const verifyResult = await this.verifyBillingModeSwitch(billingModeData.cleanText);
    if (!verifyResult) {
      this.log(`⚠️ 计费模式切换验证失败: ${billingModeData.cleanText}，但继续处理...`);
    }

    // 处理地域大区
    await this.discoverAndProcessRegionGroups();
  }

  /**
   * 切换到指定计费模式
   * 采用"直接坐标点击"的策略，使用发现时保存的坐标信息
   */
  private async switchToBillingMode(billingModeData: {text: string; cleanText: string; coordinates: {x: number; y: number}}): Promise<boolean> {
    this.log(`🖱️ 点击计费模式: ${billingModeData.cleanText}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 使用发现时保存的坐标直接点击
        this.log(`📍 通过坐标点击计费模式按钮 (x: ${billingModeData.coordinates.x}, y: ${billingModeData.coordinates.y})`);

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: billingModeData.coordinates.x,
            y: billingModeData.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击计费模式: ${billingModeData.cleanText}`);
          return true;
        } else {
          this.log(`❌ 坐标点击失败: ${billingModeData.cleanText}`);
          return false;
        }
      },
      `切换计费模式失败: ${billingModeData.cleanText}`
    );
  }

  /**
   * 验证计费模式是否真的切换成功
   * 通过检查页面上是否显示了对应计费模式的内容
   * 使用测试脚本中验证成功的逻辑
   */
  private async verifyBillingModeSwitch(billingMode: string): Promise<boolean> {
    this.log(`🔍 验证计费模式切换: ${billingMode}`);

    try {
      // 等待页面响应
      await new Promise(resolve => setTimeout(resolve, 1000));

      // 使用测试脚本验证成功的精确XPath对应的CSS选择器
      // XPath: /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div[2]/div/form/div[1]/div/div/div[1]/div/div[2]/div[1]/div[2]/div[1]/div/div[1]/div/span
      const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div > span';

      let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: preciseSelector,
        includeCoordinates: false
      });

      // 如果精确选择器失败，尝试备选选择器
      if (!elementsResult.success || !elementsResult.data) {
        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'div.buy-option',
          includeCoordinates: false
        });
      }

      if (!elementsResult.success || !elementsResult.data) {
        this.log(`⚠️ 无法验证计费模式状态`);
        return false;
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);

      // 查找当前选中的计费模式
      for (const element of elements) {
        const text = element.text || '';
        const cleanedText = this.filterMarketingTags(text);

        // 检查多种激活状态指示，包括 type === 'selected'（测试中验证有效）
        const isActive = element.className?.includes('active') ||
                        element.className?.includes('selected') ||
                        element.className?.includes('current') ||
                        element.type === 'selected';

        if (cleanedText === billingMode && isActive) {
          this.log(`✅ 验证成功：计费模式已切换到 ${billingMode}`);
          return true;
        }
      }

      this.log(`⚠️ 验证失败：未找到激活的计费模式 ${billingMode}`);
      return false;
    } catch (error) {
      this.log(`⚠️ 验证计费模式时出错: ${error}`);
      return false;
    }
  }

  /**
   * 第2-3层：发现并处理地域大区和具体地域
   */
  private async discoverAndProcessRegionGroups(): Promise<void> {
    this.log('🌍 第2层：直接定位地域大区选项');

    try {
      // 分析地域字段的实际层级结构
      const regionStructure = await this.analyzeRegionFieldStructure();

      if (regionStructure.hasRegionGroups) {
        // 情况1：页面有大区分组结构
        const regionGroupTexts = regionStructure.regionGroups.map(rg => rg.text);
        this.log(`✅ 发现大区分组结构: ${regionGroupTexts.join(' → ')}`);

        for (let i = 0; i < regionStructure.regionGroups.length; i++) {
          const regionGroupData = regionStructure.regionGroups[i];
          await this.processRegionGroup(regionGroupData);
        }
      } else if (regionStructure.directRegions.length > 0) {
        // 情况2：页面直接显示地域选项，没有大区分组
        const regionNames = regionStructure.directRegions.map(r => r.cleanText).join(' → ');
        this.log(`✅ 发现直接地域结构: ${regionNames}`);

        const virtualRegionGroup = '所有地域';
        this.state.currentRegionGroup = virtualRegionGroup;

        for (let i = 0; i < regionStructure.directRegions.length; i++) {
          const regionData = regionStructure.directRegions[i];
          await this.processRegion(regionData);
        }
      }
    } catch (error) {
      this.log(`❌ 处理地域时发生错误: ${error}`);
    }
  }

  /**
   * 分析地域字段的实际层级结构
   */
  private async analyzeRegionFieldStructure(): Promise<{
    hasRegionGroups: boolean;
    regionGroups: any[];
    directRegions: Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>;
  }> {
    this.log('🔍 分析地域字段的实际层级结构');

    const result = {
      hasRegionGroups: false,
      regionGroups: [] as any[],
      directRegions: [] as Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>
    };

    // 方法1：尝试发现大区分组结构
    const regionGroupsData = await this.discoverRegionGroupsInOrder();
    if (regionGroupsData.length > 0) {
      const regionGroups = regionGroupsData.map(rg => rg.text);
      const isActualRegionGroups = regionGroups.some(group =>
        group.includes('中国') || group.includes('亚太') || group.includes('欧洲') ||
        group.includes('美洲') || group.includes('大区') || group.length <= 6
      );

      if (isActualRegionGroups) {
        result.hasRegionGroups = true;
        result.regionGroups = regionGroupsData;
        return result;
      }
    }

    // 方法2：直接发现地域
    const directRegions = await this.discoverRegionsDirectly();
    if (directRegions.length > 0) {
      result.directRegions = directRegions;
      return result;
    }

    // 方法3：强制发现所有地域结构
    const allRegionStructure = await this.forceDiscoverAllRegionStructure();
    if (allRegionStructure.hasRegionGroups) {
      result.hasRegionGroups = true;
      result.regionGroups = allRegionStructure.regionGroups;
    } else if (allRegionStructure.directRegions.length > 0) {
      result.directRegions = allRegionStructure.directRegions;
    }

    return result;
  }

  /**
   * 按页面显示顺序发现所有地域大区
   */
  private async discoverRegionGroupsInOrder(): Promise<any[]> {
    this.log('🔍 获取地域大区标签');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div:nth-of-type(1) > ul > li > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到地域大区标签');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到地域大区元素');
        return [];
      }

      // 过滤掉配置和镜像标签
      const regionGroups = elements.filter((element: any) =>
        !element.text.includes('配置') && !element.text.includes('镜像')
      ).map((element: any) => ({
        text: this.filterMarketingTags(element.text),  // ✅ 清理营销标签
        selector: element.selector,
        coordinates: element.coordinates
      }));

      // 按坐标排序
      regionGroups.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const regionGroupTexts = regionGroups.map((rg: any) => rg.text);
      this.log(`✅ 发现地域大区: ${regionGroupTexts.join(' → ')}`);

      return regionGroups;
    } catch (error) {
      this.log(`❌ 发现地域大区时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 直接发现地域（不通过大区）
   * 返回包含坐标信息的对象数组
   */
  private async discoverRegionsDirectly(): Promise<Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>> {
    this.log('🔍 尝试直接发现地域');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment:not(.fix-width) .tea-btn.tea-btn--weak',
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

      // 返回包含坐标的对象数组
      return regions.filter((r: any) => r.cleanText && r.cleanText.trim().length > 0);
    } catch (error) {
      this.log(`❌ 直接发现地域时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 强制发现所有地域结构
   */
  private async forceDiscoverAllRegionStructure(): Promise<{
    hasRegionGroups: boolean;
    regionGroups: any[];
    directRegions: Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>;
  }> {
    this.log('🔍 强制发现所有地域结构');

    const result = {
      hasRegionGroups: false,
      regionGroups: [] as any[],
      directRegions: [] as Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>
    };

    try {
      // 尝试广泛搜索
      const broadSearch = await this.performBroadRegionSearch();
      if (broadSearch.regionGroups.length > 0) {
        result.hasRegionGroups = true;
        result.regionGroups = broadSearch.regionGroups;
      } else if (broadSearch.directRegions.length > 0) {
        result.directRegions = broadSearch.directRegions;
      }
    } catch (error) {
      this.log(`⚠️ 强制发现地域结构时发生错误: ${error}`);
    }

    return result;
  }

  /**
   * 执行广泛的地域搜索
   */
  private async performBroadRegionSearch(): Promise<{
    regionGroups: any[];
    directRegions: Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>;
  }> {
    this.log('🔍 执行广泛的地域搜索');

    const result = {
      regionGroups: [] as any[],
      directRegions: [] as Array<{text: string; cleanText: string; coordinates: {x: number; y: number}}>
    };

    try {
      // 搜索所有可能的地域相关元素
      const allElements = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        textQuery: '地域',
        includeCoordinates: true
      });

      if (allElements.success && allElements.data) {
        const parsedData = this.parseChromeMCPElementsData(allElements.data);
        const elements = this.extractElements(parsedData);
        if (elements && elements.length > 0) {
          this.log(`✅ 广泛搜索找到 ${elements.length} 个地域相关元素`);
        }
      }
    } catch (error) {
      this.log(`⚠️ 广泛搜索时发生错误: ${error}`);
    }

    return result;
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
   * 处理单个地域大区
   */
  private async processRegionGroup(regionGroupData: any): Promise<void> {
    this.log(`🌍 第2层：开始处理大区: ${regionGroupData.text}`);
    this.state.currentRegionGroup = regionGroupData.text;

    const regionGroupSwitchSuccess = await this.switchToRegionGroup(regionGroupData);
    if (!regionGroupSwitchSuccess) {
      const errorMsg = `❌ 切换到大区失败: ${regionGroupData.text}`;
      this.log(errorMsg);
      return;
    }

    this.log(`✅ 成功切换到${regionGroupData.text}大区`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理当前大区下的所有地域
    await this.discoverAndProcessRegionsInCurrentGroup();
  }

  /**
   * 切换到指定地域大区
   */
  private async switchToRegionGroup(regionGroupData: any): Promise<boolean> {
    this.log(`🖱️ 点击地域大区: ${regionGroupData.text}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        if (!this.validateCoordinates(regionGroupData.coordinates)) {
          this.log(`⚠️ 大区坐标无效: ${JSON.stringify(regionGroupData.coordinates)}`);
          return false;
        }

        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: regionGroupData.coordinates.x,
            y: regionGroupData.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击大区: ${regionGroupData.text}`);
          return true;
        } else {
          this.log(`⚠️ 点击大区失败: ${regionGroupData.text}`);
          return false;
        }
      },
      `切换大区失败: ${regionGroupData.text}`
    );
  }

  /**
   * 第3层：发现并处理当前大区下的所有地域
   */
  private async discoverAndProcessRegionsInCurrentGroup(): Promise<void> {
    this.log('🔍 获取具体地域按钮');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment:not(.fix-width) .tea-btn.tea-btn--weak',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到地域按钮');
        return;
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到地域元素');
        return;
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

      this.log(`✅ 发现地域: ${regionTexts.join(' → ')}`);

      // 按顺序处理每个地域
      for (let i = 0; i < regions.length; i++) {
        const regionData = regions[i];
        if (regionData && regionData.cleanText && regionData.cleanText.trim().length > 0) {
          this.log(`🌍 处理第${i + 1}个地域: ${regionData.cleanText}`);
          await this.processRegion(regionData);
        }
      }
    } catch (error) {
      this.log(`❌ 发现地域时发生错误: ${error}`);
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(regionData: any): Promise<void> {
    this.log(`🌍 第3层：开始爬取地域: ${this.state.currentRegionGroup}-${regionData.cleanText || regionData.name}`);

    this.state.currentRegion = regionData.cleanText || regionData.name;

    const regionSwitchSuccess = await this.switchToRegion(regionData);
    if (!regionSwitchSuccess) {
      const errorMsg = `❌ 切换到地域失败: ${regionData.cleanText || regionData.name}`;
      this.log(errorMsg);
      return;
    }

    this.log(`✅ 成功切换到${regionData.cleanText || regionData.name}地域`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理数据库版本（第4层）
    await this.discoverAndProcessDatabaseVersions();
  }

  /**
   * 切换到指定地域
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`🖱️ 点击地域: ${regionData.cleanText || regionData.name}`);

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
          this.log(`✅ 成功点击地域: ${regionData.cleanText || regionData.name}`);
          return true;
        } else {
          this.log(`⚠️ 点击地域失败: ${regionData.cleanText || regionData.name}`);
          return false;
        }
      },
      `切换地域失败: ${regionData.cleanText || regionData.name}`
    );
  }

  /**
   * 第4层：发现并处理所有数据库版本
   */
  private async discoverAndProcessDatabaseVersions(): Promise<void> {
    this.log('📦 第4层：发现所有数据库版本');

    try {
      const databaseVersions = await this.discoverDatabaseVersionsInOrder();

      if (databaseVersions.length === 0) {
        this.log('⚠️ 未发现任何数据库版本，跳过此地域');
        return;
      }

      this.log(`✅ 发现数据库版本: ${databaseVersions.join(' → ')}`);

      for (let i = 0; i < databaseVersions.length; i++) {
        const databaseVersion = databaseVersions[i]!;

        // 🚫 跳过特定的数据库版本
        if (databaseVersion === 'MySQL5.7(TDSQL-C)') {
          this.log(`⏭️ 跳过数据库版本: ${databaseVersion}`);
          continue;
        }

        this.log(`📦 处理第${i + 1}/${databaseVersions.length}个数据库版本: ${databaseVersion}`);
        await this.processDatabaseVersion(databaseVersion);
      }

      this.log(`✅ 完成所有 ${databaseVersions.length} 个数据库版本的处理`);
    } catch (error) {
      this.log(`❌ 发现数据库版本时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有数据库版本
   */
  private async discoverDatabaseVersionsInOrder(): Promise<string[]> {
    this.log('🔍 精确定位数据库版本选择区域');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(3) > div:nth-of-type(2) > div:nth-of-type(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到数据库版本按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到数据库版本元素');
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
        .map((element: any) => this.filterMarketingTags(element.text))  // ✅ 清理营销标签
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的数据库版本: ${orderedDatabaseVersions.join(' → ')}`);

      return orderedDatabaseVersions;
    } catch (error) {
      this.log(`❌ 发现数据库版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个数据库版本
   */
  private async processDatabaseVersion(databaseVersion: string): Promise<void> {
    this.log(`📦 开始处理数据库版本: ${databaseVersion}`);
    this.state.currentDatabaseVersion = databaseVersion;

    const clickResult = await this.switchToDatabaseVersion(databaseVersion);
    if (!clickResult) {
      this.log(`❌ 无法点击数据库版本: ${databaseVersion}，跳过此版本`);
      this.state.currentDatabaseVersion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理引擎（第5层）
    await this.discoverAndProcessEngines();
  }

  /**
   * 切换到指定数据库版本
   */
  private async switchToDatabaseVersion(databaseVersion: string): Promise<boolean> {
    this.log(`🖱️ 点击数据库版本: ${databaseVersion}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: databaseVersion
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到数据库版本按钮: ${databaseVersion}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到数据库版本元素: ${databaseVersion}`);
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
          this.log(`⚠️ 未找到可点击的数据库版本按钮: ${databaseVersion}`);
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
          this.log(`✅ 成功点击数据库版本: ${databaseVersion}`);
          return true;
        } else {
          this.log(`⚠️ 点击数据库版本失败: ${databaseVersion}`);
          return false;
        }
      },
      `切换数据库版本失败: ${databaseVersion}`
    );
  }

  /**
   * 第5层：发现并处理所有引擎
   */
  private async discoverAndProcessEngines(): Promise<void> {
    this.log('⚙️ 第5层：发现所有引擎');

    try {
      const engines = await this.discoverEnginesInOrder();

      if (engines.length === 0) {
        this.log('⚠️ 未发现任何引擎，跳过此数据库版本');
        return;
      }

      this.log(`✅ 发现引擎: ${engines.join(' → ')}`);

      for (let i = 0; i < engines.length; i++) {
        const engine = engines[i]!;
        this.log(`⚙️ 处理第${i + 1}/${engines.length}个引擎: ${engine}`);
        await this.processEngine(engine);
      }

      this.log(`✅ 完成所有 ${engines.length} 个引擎的处理`);
    } catch (error) {
      this.log(`❌ 发现引擎时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有引擎
   */
  private async discoverEnginesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位引擎选择区域');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(4) > div:nth-of-type(2) > div:nth-of-type(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到引擎按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到引擎元素');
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
        .map((element: any) => this.filterMarketingTags(element.text))  // ✅ 清理营销标签
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的引擎: ${orderedEngines.join(' → ')}`);

      return orderedEngines;
    } catch (error) {
      this.log(`❌ 发现引擎时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个引擎
   */
  private async processEngine(engine: string): Promise<void> {
    this.log(`⚙️ 开始处理引擎: ${engine}`);
    this.state.currentEngine = engine;

    const clickResult = await this.switchToEngine(engine);
    if (!clickResult) {
      this.log(`❌ 无法点击引擎: ${engine}，跳过此引擎`);
      this.state.currentEngine = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理架构（第6层）
    await this.discoverAndProcessArchitectures();
  }

  /**
   * 切换到指定引擎
   */
  private async switchToEngine(engine: string): Promise<boolean> {
    this.log(`🖱️ 点击引擎: ${engine}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: engine
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到引擎按钮: ${engine}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到引擎元素: ${engine}`);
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
          this.log(`⚠️ 未找到可点击的引擎按钮: ${engine}`);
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
          this.log(`✅ 成功点击引擎: ${engine}`);
          return true;
        } else {
          this.log(`⚠️ 点击引擎失败: ${engine}`);
          return false;
        }
      },
      `切换引擎失败: ${engine}`
    );
  }

  /**
   * 第6层：发现并处理所有架构
   */
  private async discoverAndProcessArchitectures(): Promise<void> {
    this.log('🏗️ 第6层：发现所有架构');

    try {
      const architectures = await this.discoverArchitecturesInOrder();

      if (architectures.length === 0) {
        this.log('⚠️ 未发现任何架构，跳过此引擎');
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
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(5) > div:nth-of-type(2) > div:nth-of-type(1) > button > div',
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
        .map((element: any) => this.filterMarketingTags(element.text))  // ✅ 清理营销标签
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

    // 处理硬盘类型（第7层）
    await this.discoverAndProcessDiskTypes();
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

        // 🔧 修复：使用包含匹配而不是精确匹配，因为页面上的架构名称可能包含营销标签
        // 例如：页面上是 "云盘版(云盘)新"，但我们搜索的是 "云盘版(云盘)"
        let targetButton = elements.find((el: any) =>
          el.text.includes(architecture) && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          // 如果包含匹配失败，尝试精确匹配
          targetButton = elements.find((el: any) =>
            el.text === architecture && el.isInteractive &&
            (el.type === 'button' || el.selector.includes('button'))
          );
        }

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text.includes(architecture));
        }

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
   * 第7层：发现并处理所有硬盘类型
   */
  private async discoverAndProcessDiskTypes(): Promise<void> {
    this.log('💾 第7层：发现所有硬盘类型');

    try {
      const diskTypes = await this.discoverDiskTypesInOrder();

      if (diskTypes.length === 0) {
        this.log('⚠️ 未发现任何硬盘类型，跳过此架构');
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
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(1) > div > div:nth-of-type(2) > div:nth-of-type(6) > div:nth-of-type(2) > div > button > div',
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
        .map((element: any) => this.filterMarketingTags(element.text))  // ✅ 清理营销标签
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

    // 根据架构类型决定是否处理可用区层级
    const architecture = this.state.currentArchitecture || '';

    if (architecture === '云盘版(云盘)') {
      // 云盘版(云盘) 架构的特殊处理：跳过可用区层级，直接处理实例类型
      this.log(`⏭️ [云盘版(云盘)] 跳过可用区层级，直接处理实例类型`);
      // 直接处理实例类型（第8层，此时变回第8层）
      await this.discoverAndProcessInstanceTypes();
    } else {
      // 其他架构（双节点、三节点、单节点(云盘)等）：处理可用区（第8层）
      // 注意：单节点(云盘) 也会进入可用区层级，但在 processAvailabilityZone() 中有特殊处理
      await this.discoverAndProcessAvailabilityZones();
    }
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
   * 第8层：发现并处理所有可用区
   */
  private async discoverAndProcessAvailabilityZones(): Promise<void> {
    this.log('🏢 第8层：发现所有可用区');

    try {
      const availabilityZones = await this.discoverAvailabilityZonesInOrder();

      if (availabilityZones.length === 0) {
        this.log('⚠️ 未发现任何可用区，跳过此硬盘类型');
        return;
      }

      this.log(`✅ 发现可用区: ${availabilityZones.join(' → ')}`);

      for (let i = 0; i < availabilityZones.length; i++) {
        const availabilityZone = availabilityZones[i]!;
        this.log(`🏢 处理第${i + 1}/${availabilityZones.length}个可用区: ${availabilityZone}`);
        await this.processAvailabilityZone(availabilityZone);
      }

      this.log(`✅ 完成所有 ${availabilityZones.length} 个可用区的处理`);
    } catch (error) {
      this.log(`❌ 发现可用区时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有可用区
   */
  private async discoverAvailabilityZonesInOrder(): Promise<string[]> {
    const architecture = this.state.currentArchitecture || '';

    // 根据架构类型选择合适的选择器
    const cssSelector = '#cdb-buy > div > div > section > section.buy-layout-body > div > div > div > div > div:nth-child(2) > div > form > div:nth-child(1) > div > div > div:nth-child(1) > div > div.tea-card__content > div:nth-child(7) > div.tea-form__controls.tea-form__controls--text > div.tea-segment.fix-width.buy-segment-discount > button';

    if (architecture === '双节点' || architecture === '三节点') {
      this.log(`🏢 [双节点/三节点] 使用标准可用区选择器`);
    } else if (architecture === '单节点(云盘)') {
      this.log(`🏢 [单节点(云盘)] 使用标准可用区选择器，将记录基础版实例`);
    } else {
      this.log(`🔍 [${architecture}] 使用标准可用区选择器`);
    }

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: cssSelector,
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到可用区按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到可用区元素');
        return [];
      }

      let availabilityZoneElements = elements;

      // 过滤掉营销按钮
      availabilityZoneElements = availabilityZoneElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      availabilityZoneElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedAvailabilityZones = availabilityZoneElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的可用区: ${orderedAvailabilityZones.join(' → ')}`);

      return orderedAvailabilityZones;
    } catch (error) {
      this.log(`❌ 发现可用区时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个可用区
   */
  private async processAvailabilityZone(availabilityZone: string): Promise<void> {
    this.log(`🏢 开始处理可用区: ${availabilityZone}`);
    this.state.currentAvailabilityZone = availabilityZone;

    const clickResult = await this.switchToAvailabilityZone(availabilityZone);
    if (!clickResult) {
      this.log(`❌ 无法点击可用区: ${availabilityZone}，跳过此可用区`);
      this.state.currentAvailabilityZone = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 根据架构类型决定处理逻辑
    const architecture = this.state.currentArchitecture || '';
    if (architecture === '单节点(云盘)') {
      // 场景2：单节点(云盘) - 直接记录基础版实例数据
      this.log(`✅ [单节点(云盘)] 记录基础版实例数据`);
      await this.recordBasicInstanceForCloudDisk();
    } else {
      // 场景1：双节点/三节点 - 继续遍历实例类型（第9层）
      await this.discoverAndProcessInstanceTypes();
    }
  }

  /**
   * 切换到指定可用区
   */
  private async switchToAvailabilityZone(availabilityZone: string): Promise<boolean> {
    this.log(`🖱️ 点击可用区: ${availabilityZone}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: availabilityZone
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到可用区按钮: ${availabilityZone}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到可用区元素: ${availabilityZone}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === availabilityZone && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === availabilityZone);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的可用区按钮: ${availabilityZone}`);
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
          this.log(`✅ 成功点击可用区: ${availabilityZone}`);
          return true;
        } else {
          this.log(`⚠️ 点击可用区失败: ${availabilityZone}`);
          return false;
        }
      },
      `切换可用区失败: ${availabilityZone}`
    );
  }

  /**
   * 为单节点(云盘)架构记录基础版实例数据
   * 场景2特殊处理：不遍历实例类型层级，直接记录一条数据，instanceType固定为"基础版"
   */
  private async recordBasicInstanceForCloudDisk(): Promise<void> {
    try {
      this.log(`🏢 [单节点(云盘)] 为可用区 ${this.state.currentAvailabilityZone} 记录基础版实例`);

      // 🔧 修改 1：添加去重逻辑
      // 生成唯一标识符，避免重复处理（与 verifyAndRecordInstanceType() 中的逻辑一致）
      const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${this.state.currentDatabaseVersion}-${this.state.currentEngine}-${this.state.currentArchitecture}-${this.state.currentDiskType}-基础版`;

      if (this.state.processedElements.has(elementKey)) {
        this.log(`⚠️ [单节点(云盘)] 基础版实例已处理过，跳过`);
        return;
      }

      // 🔧 修改 1：过滤计费模式，只保留前 4 个字符
      const filteredBillingMode = (this.state.currentBillingMode || '默认计费模式').slice(0, 4);

      const data: ScrapedData = {
        // 1. 产品大类：关系型数据库（固定值）
        productCategory: '关系型数据库',
        // 2. 产品子类：云数据库 MySQL（固定值）
        productSubCategory: '云数据库 MySQL',
        // 3. 站点：中国站（固定值）
        site: '中国站',
        // 4. 网站链接：目标页面URL（固定值）
        websiteUrl: 'https://buy.cloud.tencent.com/cdb',
        // 5. 大区：从页面交互获取的实际大区名称
        regionGroup: this.state.currentRegionGroup || '未知大区',
        // 6. 地域：从页面交互获取的实际地域名称
        region: this.state.currentRegion || '未知地域',
        // 7. 计费模式：从页面交互获取的实际计费模式名称（已过滤，只保留前 4 个字符）
        billingMode: filteredBillingMode,
        // 8. 产品名称：格式为"数据库版本-引擎-架构-硬盘类型-基础版"（已移除可用区）
        productName: `${this.state.currentDatabaseVersion || '未知版本'}-${this.state.currentEngine || '未知引擎'}-${this.state.currentArchitecture || '未知架构'}-${this.state.currentDiskType || '未知硬盘类型'}-基础版`,

        // 保留原有字段用于内部处理
        regionId: '',
        databaseVersion: this.state.currentDatabaseVersion || '未知版本',
        engine: this.state.currentEngine || '未知引擎',
        architecture: this.state.currentArchitecture || '未知架构',
        diskType: this.state.currentDiskType || '未知硬盘类型',
        availabilityZone: this.state.currentAvailabilityZone || '未知可用区',
        instanceType: '基础版',
        verified: true,
        coordinates: {
          x: 0,
          y: 0
        },
        timestamp: new Date().toISOString()
      };

      // 实时记录数据
      await this.recordDataRealTime(data);

      // 🔧 修改 1：记录已处理的元素，防止重复
      this.state.processedElements.add(elementKey);

      this.log(`✅ [单节点(云盘)] 成功记录基础版实例: ${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${this.state.currentDatabaseVersion}-${this.state.currentEngine}-${this.state.currentArchitecture}-${this.state.currentDiskType}-${this.state.currentAvailabilityZone}-基础版`);
    } catch (error) {
      this.log(`❌ [单节点(云盘)] 记录基础版实例失败: ${error}`);
    }
  }

  /**
   * 第9层（最内层）：发现并处理所有实例类型
   */
  private async discoverAndProcessInstanceTypes(): Promise<void> {
    this.log('🎯 第9层（最内层）：发现当前可用区下的所有实例类型');

    try {
      const discoveredInstanceTypes = await this.discoverInstanceTypesInOrder();

      if (discoveredInstanceTypes.length === 0) {
        this.log('⚠️ 未发现任何实例类型，跳过此硬盘类型');
        return;
      }

      this.log(`✅ 按页面顺序发现实例类型: ${discoveredInstanceTypes.join(' → ')}`);
      this.log(`📊 总共发现 ${discoveredInstanceTypes.length} 个实例类型`);

      // 严格按照页面显示顺序验证并记录每个实例类型
      for (let i = 0; i < discoveredInstanceTypes.length; i++) {
        const instanceType = discoveredInstanceTypes[i];
        if (instanceType && instanceType.trim().length > 0) {
          this.log(`🎯 处理第${i + 1}/${discoveredInstanceTypes.length}个实例类型: ${instanceType}`);
          await this.verifyAndRecordInstanceType(instanceType);
        }
      }

      this.log(`✅ 完成当前硬盘类型下所有 ${discoveredInstanceTypes.length} 个实例类型的处理`);
    } catch (error) {
      this.log(`❌ 发现实例类型时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有实例类型
   */
  private async discoverInstanceTypesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位实例类型选择区域');

    try {
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div:nth-of-type(2) > div > form > div:nth-of-type(1) > div > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到实例类型按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到实例类型元素');
        return [];
      }

      let instanceTypeElements = elements;

      // 按坐标排序
      instanceTypeElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedInstanceTypes = instanceTypeElements
        .map((element: any) => this.filterMarketingTags(element.text))  // ✅ 清理营销标签
        .filter((text: string) => {
          if (!text || text.trim().length === 0) return false;

          // 🔧 修改：针对双节点/三节点架构的特殊处理
          // 对于双节点/三节点架构，不过滤"全部实例类型"选项
          const cleanText = text.trim();
          const isAllOption = this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
            cleanText === filterText || cleanText.includes(filterText)
          );

          if (isAllOption) {
            // 检查是否为双节点或三节点架构
            if (this.state.currentArchitecture === '双节点' || this.state.currentArchitecture === '三节点') {
              // 对于双节点/三节点，保留"全部实例类型"选项
              this.log(`✅ [双节点/三节点] 保留"全部实例类型"选项: ${cleanText}`);
              return true;
            } else {
              // 对于其他架构，继续跳过"全部"类型选项
              this.log(`⚠️ 跳过"全部"类型选项: ${cleanText}`);
              return false;
            }
          }

          return true;
        });

      this.log(`📋 按坐标顺序排列的实例类型: ${orderedInstanceTypes.join(' → ')}`);

      return orderedInstanceTypes;
    } catch (error) {
      this.log(`❌ 发现实例类型时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 验证并记录实例类型
   */
  private async verifyAndRecordInstanceType(instanceType: string): Promise<void> {
    this.log(`🔍 验证实例类型: ${instanceType}`);

    // 🔧 修改：针对双节点/三节点架构的"全部实例类型"映射
    // 将"全部实例类型"映射为"通用型"
    let mappedInstanceType = instanceType;
    if ((this.state.currentArchitecture === '双节点' || this.state.currentArchitecture === '三节点') &&
        instanceType === '全部实例类型') {
      mappedInstanceType = '通用型';
      this.log(`🔄 [双节点/三节点] 将"全部实例类型"映射为"通用型"`);
    }

    // 生成唯一标识符，避免重复处理
    const elementKey = `${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${this.state.currentDatabaseVersion}-${this.state.currentEngine}-${this.state.currentArchitecture}-${this.state.currentDiskType}-${mappedInstanceType}`;

    if (this.state.processedElements.has(elementKey)) {
      this.log(`⚠️ 实例类型已处理过: ${mappedInstanceType}，跳过`);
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
    const elements = this.extractElements(parsedData);
    if (!elements || elements.length === 0) {
      this.log(`❌ 未找到实例类型按钮: ${instanceType}`);
      return;
    }

    // 找到最匹配的元素
    const targetElement = elements.find((el: any) =>
      el.text === instanceType &&
      (el.type === 'button' || el.selector.includes('button'))
    ) || elements.find((el: any) => el.text === instanceType) || elements[0];

    // 点击实例类型
    const clickResult = await this.callChromeMCPTool('chrome_click_element', {
      coordinates: {
        x: targetElement.coordinates.x,
        y: targetElement.coordinates.y
      },
      waitForNavigation: false,
      timeout: 5000
    });

    if (clickResult.success) {
      this.log(`✅ 实例类型可用: ${instanceType}`);

      // 🔧 修改：使用映射后的实例类型记录数据
      // 记录MySQL数据
      await this.recordMySQLData(mappedInstanceType, targetElement);
      this.state.processedElements.add(elementKey);

      this.log(`✅ 记录实例类型: ${this.state.currentBillingMode}-${this.state.currentRegionGroup}-${this.state.currentRegion}-${this.state.currentDatabaseVersion}-${this.state.currentEngine}-${this.state.currentArchitecture}-${this.state.currentDiskType}-${mappedInstanceType}`);
    } else {
      this.log(`❌ 实例类型点击失败: ${instanceType}`);
    }
  }

  /**
   * 记录MySQL数据
   */
  private async recordMySQLData(instanceType: string, targetElement: any): Promise<void> {
    // 🔧 修改 1：过滤计费模式，只保留前 4 个字符
    const filteredBillingMode = (this.state.currentBillingMode || '默认计费模式').slice(0, 4);

    const data: ScrapedData = {
      // 1. 产品大类：关系型数据库（固定值）
      productCategory: '关系型数据库',
      // 2. 产品子类：云数据库 MySQL（固定值）
      productSubCategory: '云数据库 MySQL',
      // 3. 站点：中国站（固定值）
      site: '中国站',
      // 4. 网站链接：目标页面URL（固定值）
      websiteUrl: 'https://buy.cloud.tencent.com/cdb',
      // 5. 大区：从页面交互获取的实际大区名称
      regionGroup: this.state.currentRegionGroup || '未知大区',
      // 6. 地域：从页面交互获取的实际地域名称
      region: this.state.currentRegion || '未知地域',
      // 7. 计费模式：从页面交互获取的实际计费模式名称（已过滤，只保留前 4 个字符）
      billingMode: filteredBillingMode,
      // 8. 产品名称：格式为"数据库版本-引擎-架构-硬盘类型-实例类型"（已移除可用区）
      productName: `${this.state.currentDatabaseVersion || '未知版本'}-${this.state.currentEngine || '未知引擎'}-${this.state.currentArchitecture || '未知架构'}-${this.state.currentDiskType || '未知硬盘类型'}-${this.removeInstanceTypeAnnotations(instanceType)}`,

      // 保留原有字段用于内部处理
      regionId: '',
      databaseVersion: this.state.currentDatabaseVersion || '未知版本',
      engine: this.state.currentEngine || '未知引擎',
      architecture: this.state.currentArchitecture || '未知架构',
      diskType: this.state.currentDiskType || '未知硬盘类型',
      availabilityZone: this.state.currentAvailabilityZone || '未知可用区',
      instanceType: this.removeInstanceTypeAnnotations(instanceType),
      verified: true,
      coordinates: {
        x: targetElement.coordinates.x,
        y: targetElement.coordinates.y
      },
      timestamp: new Date().toISOString()
    };

    // 实时记录数据
    await this.recordDataRealTime(data);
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
          data.productName === '测试套餐类型' ||
          data.regionGroup === '测试大区';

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
        regiongroup: data.regionGroup || '',
        region: data.region,
        zone: '随机可用区',

        // product_Cat.1: 数据库版本 + 引擎（用 "-" 连接）
        'product_Cat.1': `${data.databaseVersion}-${data.engine}`,

        // product_Cat.2: 架构 + 硬盘类型（用 "-" 连接）
        'product_Cat.2': `${data.architecture}-${data.diskType}`,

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

  /**
   * 输出结构化数据
   */
  private outputStructuredData(): void {
    this.log('📋 输出结构化数据:');
    this.log('');
    this.log('字段说明:');
    this.log('1. 产品大类: 关系型数据库（固定值）');
    this.log('2. 产品子类: 云数据库 MySQL（固定值）');
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: 格式为"数据库版本-引擎-架构-硬盘类型-实例类型"');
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
if (process.argv[1] && process.argv[1].includes('MySQL-scraper')) {
  const scraper = new MySQLScraper();
  scraper.run().catch(console.error);
}

export { MySQLScraper };

