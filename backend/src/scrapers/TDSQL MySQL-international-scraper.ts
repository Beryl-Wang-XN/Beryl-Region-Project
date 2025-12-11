#!/usr/bin/env node

/**
 * 腾讯云国际站TDSQL MySQL爬虫 - 单层结构数据爬取系统
 *
 * 目标站点：腾讯云国际站 (buy.tencentcloud.com/dcdb)
 *
 * 执行流程：
 * 计费模式 → 地域大区 → 具体地域 → 内核版本
 * 
 * 单层结构：
 * 1. 内核版本 (Kernel Version)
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
  kernelVersion: string;
  product_Cat_1: string;
  product_Cat_2: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentBillingMode: string;
  currentRegionGroup: string;
  currentRegion: string;
  currentKernelVersion: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class TDSQLMySQLScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
    currentRegion: '',
    currentKernelVersion: '',
    processedElements: new Set()
  };

  // 实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部内核版本',
    '全部架构',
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

  constructor() {
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-').split('-').slice(0, -1).join('-') + '-' + Date.now();
    // 🔧 修改：使用与 MySQL 爬虫相同的输出目录路径
    // 原因：保持所有爬虫的输出文件位置一致
    const outputDir = path.join(__dirname, '../../output');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    // 🔧 修改：文件命名规范改为 TDSQL MySQL-international-scrape-{timestamp}
    // 原因：与国际站爬虫保持一致的命名规范，明确标识国际站数据
    this.jsonFilePath = path.join(outputDir, `TDSQL MySQL-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `TDSQL MySQL-international-scrape-${this.outputTimestamp}.csv`);
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🚀 开始腾讯云国际站 TDSQL MySQL 爬虫');
    this.log('📍 目标页面: https://buy.tencentcloud.com/dcdb');

    try {
      // 导航到页面
      await this.navigateToPage();

      // 发现并处理所有计费模式
      await this.discoverAndProcessBillingModes();

      // 输出最终结果
      this.outputStructuredData();

      // 保存到数据库
      await this.saveDataToDatabase();

      this.log('✅ 爬虫执行完成！');
    } catch (error) {
      this.log(`❌ 爬虫执行失败: ${error}`);
      throw error;
    }
  }

  /**
   * 导航到目标页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('📄 导航到 TDSQL MySQL 购买页面...');

    const navigateResult = await this.callChromeMCPTool('chrome_navigate', {
      url: 'https://buy.tencentcloud.com/dcdb'
    });

    if (!navigateResult.success) {
      throw new Error('无法导航到 TDSQL MySQL 购买页面');
    }

    // 等待页面加载（增加到 5 秒）
    await new Promise(resolve => setTimeout(resolve, 5000));

    // 验证页面（更宽松的验证）
    const pageContent = await this.callChromeMCPTool('chrome_get_web_content', {
      textContent: true
    });

    if (!pageContent.success) {
      this.log('⚠️ 页面内容获取失败，但继续执行');
    } else if (pageContent.data) {
      try {
        // 将数据转换为字符串
        let contentStr = typeof pageContent.data === 'string' ? pageContent.data : JSON.stringify(pageContent.data);

        // 检查是否包含 TDSQL MySQL 相关内容
        const hasContent = contentStr.toLowerCase().includes('mysql') ||
                          contentStr.toLowerCase().includes('dcdb') ||
                          contentStr.includes('TDSQL');
        if (hasContent) {
          this.log('✅ 页面内容验证成功');
        } else {
          this.log('⚠️ 页面内容验证失败，但继续执行');
        }
      } catch (error) {
        this.log('⚠️ 页面内容验证异常，但继续执行');
      }
    }

    this.log('✅ 成功导航到 TDSQL MySQL 购买页面');
  }

  /**
   * 发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第1层：发现所有计费模式');

    try {
      const billingModes = await this.discoverBillingModesInOrder();

      if (billingModes.length === 0) {
        this.log('⚠️ 未发现任何计费模式');
        return;
      }

      this.log(`✅ 发现计费模式: ${billingModes.map(bm => bm.name).join(' → ')}`);

      for (let i = 0; i < billingModes.length; i++) {
        const billingMode = billingModes[i]!;
        this.log(`💰 处理第${i + 1}/${billingModes.length}个计费模式: ${billingMode.name}`);
        await this.processBillingMode(billingMode);
      }

      this.log(`✅ 完成所有 ${billingModes.length} 个计费模式的处理`);
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<Array<{ name: string; selector: string; coordinates: any }>> {
    this.log('🔍 精确定位计费模式选择区域');

    try {
      // 注意：此选择器已根据 TDSQL MySQL 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > form > div > div:nth-child(1) > section > section:nth-child(2) > div > div > div > div:nth-child(2) > div > div:nth-child(2) > div > div:nth-child(2) > div:nth-child(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到计费模式按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);

      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到计费模式元素');
        return [];
      }

      // �️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的计费模式: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的计费模式: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的计费模式: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的计费模式: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用计费模式: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的计费模式（所有元素都是 disabled）');
        return [];
      }

      // �🔧 修改：返回包含完整信息的对象数组
      const billingModes = clickableElements.map((element: any) => ({
        name: this.filterMarketingTags(element.text),
        selector: element.selector,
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

      this.log(`✅ 发现计费模式: ${billingModes.map(bm => bm.name).join(' → ')}`);

      return billingModes;
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个计费模式
   * 🔧 修改：接收计费模式对象而不是字符串，包含 name、selector、coordinates
   */
  private async processBillingMode(billingMode: { name: string; selector: string; coordinates: any }): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode.name}`);
    this.state.currentBillingMode = billingMode.name;

    const switchSuccess = await this.switchToBillingMode(billingMode);
    if (!switchSuccess) {
      this.log(`❌ 切换到计费模式失败: ${billingMode.name}`);
      return;
    }

    this.log(`✅ 成功切换到计费模式: ${billingMode.name}`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理地域大区和具体地域
    await this.discoverAndProcessRegionGroups();
  }

  /**
   * 切换到指定计费模式
   * 🔧 修改：使用 CSS 选择器进行精确定位，避免模糊匹配导致的错误
   */
  private async switchToBillingMode(billingMode: { name: string; selector: string; coordinates: any }): Promise<boolean> {
    this.log(`🖱️ 点击计费模式: ${billingMode.name}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 🔧 优先使用 CSS 选择器进行精确定位
        if (billingMode.selector) {
          this.log(`📍 [主方式] 尝试通过CSS选择器点击计费模式: ${billingMode.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: billingMode.selector,
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [主方式成功] 通过CSS选择器成功点击计费模式: ${billingMode.name}`);
            return true;
          } else {
            this.log(`⚠️ [主方式失败] 通过CSS选择器点击失败，尝试备用方式`);
          }
        }

        // 🔧 备用方案：使用坐标进行点击
        if (billingMode.coordinates && this.validateCoordinates(billingMode.coordinates)) {
          this.log(`📍 [备用方式] 尝试通过坐标点击计费模式: ${billingMode.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: {
              x: billingMode.coordinates.x,
              y: billingMode.coordinates.y
            },
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [备用方式成功] 通过坐标成功点击计费模式: ${billingMode.name}`);
            return true;
          } else {
            this.log(`⚠️ [备用方式失败] 通过坐标点击失败`);
          }
        }

        this.log(`❌ 无法点击计费模式: ${billingMode.name}（选择器和坐标都失败）`);
        return false;
      },
      `切换计费模式失败: ${billingMode.name}`
    );
  }

  // 日志方法
  private log(message: string): void {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${message}`);
  }

  // Chrome MCP 工具调用方法
  private async callChromeMCPTool(toolName: string, params: any): Promise<ChromeMCPResult> {
    // 添加调用日志
    this.log(`📞 调用Chrome MCP工具: ${toolName}`);
    this.log(`📋 参数: ${JSON.stringify(params, null, 2)}`);

    try {
      // 构建 MCP 消息
      const mcpMessage = {
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: toolName,
          arguments: params
        }
      };

      this.log(`🔄 使用本地环境的 execSync 调用 MCP Server`);
      this.log(`🔧 发送MCP消息: ${JSON.stringify(mcpMessage, null, 2)}`);

      // MCP Server 路径
      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';

      // 调用 MCP Server（移除不必要的字符转义）
      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });

      this.log(`📤 Chrome MCP工具响应: ${result.substring(0, 500)}`);

      // 解析 JSON 响应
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

  // 解析 Chrome MCP 元素数据
  private parseChromeMCPElementsData(data: any): any {
    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch {
        return data;
      }
    }
    return data;
  }

  // 提取元素
  private extractElements(data: any): any[] {
    if (Array.isArray(data)) {
      return data;
    }
    if (data && typeof data === 'object') {
      // 处理嵌套的 MCP 响应结构
      if (data.content && Array.isArray(data.content)) {
        // 尝试从 content 数组中提取文本
        for (const item of data.content) {
          if (item.type === 'text' && typeof item.text === 'string') {
            try {
              const parsed = JSON.parse(item.text);
              if (parsed.elements && Array.isArray(parsed.elements)) {
                return parsed.elements;
              }
              if (parsed.data && typeof parsed.data === 'object') {
                if (Array.isArray(parsed.data.elements)) {
                  return parsed.data.elements;
                }
                if (parsed.data.content && Array.isArray(parsed.data.content)) {
                  for (const contentItem of parsed.data.content) {
                    if (contentItem.type === 'text' && typeof contentItem.text === 'string') {
                      try {
                        const innerParsed = JSON.parse(contentItem.text);
                        if (innerParsed.elements && Array.isArray(innerParsed.elements)) {
                          return innerParsed.elements;
                        }
                      } catch (e) {
                        // 继续
                      }
                    }
                  }
                }
              }
            } catch (e) {
              // 继续
            }
          }
        }
      }
      if (Array.isArray(data.elements)) {
        return data.elements;
      }
      if (Array.isArray(data.data)) {
        return data.data;
      }
    }
    return [];
  }

  // 过滤营销标签（包含 "NEW" 后缀）
  private filterMarketingTags(text: string): string {
    if (!text) return '';
    let filtered = text.trim();
    // 🔧 修改：添加 "NEW" 后缀到过滤列表
    // 原因：内核版本中可能包含 "NEW" 营销后缀（如"基础版NEW"）
    const suffixes = ['新', '惠', '售罄', '推荐', '热门', '优惠', 'NEW'];
    for (const suffix of suffixes) {
      if (filtered.endsWith(suffix)) {
        filtered = filtered.slice(0, -suffix.length).trim();
      }
    }
    return filtered;
  }

  // 执行带布尔错误处理的操作
  private async executeWithBooleanErrorHandling(
    operation: () => Promise<boolean>,
    errorMessage: string
  ): Promise<boolean> {
    try {
      return await operation();
    } catch (error) {
      this.log(`⚠️ ${errorMessage}: ${error}`);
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
          await this.processRegionGroup(regionGroupData, i);
        }
      } else if (regionStructure.directRegions.length > 0) {
        // 情况2：页面直接显示地域选项，没有大区分组
        this.log(`✅ 发现直接地域结构: ${regionStructure.directRegions.join(' → ')}`);

        const virtualRegionGroup = '所有地域';
        this.state.currentRegionGroup = virtualRegionGroup;

        for (let i = 0; i < regionStructure.directRegions.length; i++) {
          const regionName = regionStructure.directRegions[i];
          const region = {
            id: String(i + 1),
            name: regionName,
            group: virtualRegionGroup
          };
          await this.processRegion(region);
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
      // 注意：此选择器已根据 TDSQL MySQL 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > form > div > div:nth-child(1) > section > section:nth-child(2) > div > div > div > div:nth-child(2) > div > div:nth-child(2) > div > div:nth-child(3) > div:nth-child(2) > div:nth-child(1) > div > div:nth-child(1) > div > ul > li > div > span',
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

      // 🛡️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的地域大区: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的地域大区: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的地域大区: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的地域大区: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用地域大区: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的地域大区（所有元素都是 disabled）');
        return [];
      }

      // 过滤掉配置和镜像标签
      const regionGroups = clickableElements.filter((element: any) =>
        !element.text.includes('配置') && !element.text.includes('镜像')
      ).map((element: any) => ({
        text: this.filterMarketingTags(element.text),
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
   */
  private async discoverRegionsDirectly(): Promise<string[]> {
    this.log('🔍 尝试直接发现地域');

    try {
      // 注意：此选择器需要根据 TDSQL MySQL 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: '.tea-segment:not(.fix-width):not(.tea-segment-time-length) .tea-btn.tea-btn--weak',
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

      return regionTexts;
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
    directRegions: string[];
  }> {
    this.log('🔍 强制发现所有地域结构');

    const result = {
      hasRegionGroups: false,
      regionGroups: [] as any[],
      directRegions: [] as string[]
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
    directRegions: string[];
  }> {
    this.log('🔍 执行广泛的地域搜索');

    const result = {
      regionGroups: [] as any[],
      directRegions: [] as string[]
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
   * @param regionGroupData 地域大区数据
   * @param regionGroupIndex 地域大区的索引（从 0 开始）
   */
  private async processRegionGroup(regionGroupData: any, regionGroupIndex: number): Promise<void> {
    this.log(`🌍 第2层：开始处理大区: ${regionGroupData.text}（索引: ${regionGroupIndex}）`);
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
    await this.discoverAndProcessRegionsInCurrentGroup(regionGroupIndex);
  }

  /**
   * 切换到指定地域大区
   * 🔧 修改：使用 CSS 选择器进行精确定位，避免仅依赖坐标导致的不稳定
   */
  private async switchToRegionGroup(regionGroupData: any): Promise<boolean> {
    this.log(`🖱️ 点击地域大区: ${regionGroupData.text}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 🔧 优先使用 CSS 选择器进行精确定位
        if (regionGroupData.selector) {
          this.log(`📍 [主方式] 尝试通过CSS选择器点击地域大区: ${regionGroupData.text}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: regionGroupData.selector,
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [主方式成功] 通过CSS选择器成功点击地域大区: ${regionGroupData.text}`);
            return true;
          } else {
            this.log(`⚠️ [主方式失败] 通过CSS选择器点击失败，尝试备用方式`);
          }
        }

        // 🔧 备用方案：使用坐标进行点击
        if (regionGroupData.coordinates && this.validateCoordinates(regionGroupData.coordinates)) {
          this.log(`📍 [备用方式] 尝试通过坐标点击地域大区: ${regionGroupData.text}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: {
              x: regionGroupData.coordinates.x,
              y: regionGroupData.coordinates.y
            },
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [备用方式成功] 通过坐标成功点击地域大区: ${regionGroupData.text}`);
            return true;
          } else {
            this.log(`⚠️ [备用方式失败] 通过坐标点击失败`);
          }
        }

        this.log(`❌ 无法点击地域大区: ${regionGroupData.text}（选择器和坐标都失败）`);
        return false;
      },
      `切换地域大区失败: ${regionGroupData.text}`
    );
  }

  /**
   * 发现并处理当前大区下的所有地域
   * @param regionGroupIndex 地域大区的索引（从 0 开始）
   */
  private async discoverAndProcessRegionsInCurrentGroup(regionGroupIndex: number): Promise<void> {
    this.log('🌍 第3层：发现当前大区下的所有地域');

    try {
      const regions = await this.discoverRegionsInCurrentGroupInOrder(regionGroupIndex);

      if (regions.length === 0) {
        this.log('⚠️ 未发现任何地域，跳过此大区');
        return;
      }

      this.log(`✅ 发现地域: ${regions.join(' → ')}`);

      for (let i = 0; i < regions.length; i++) {
        const region = regions[i]!;
        this.log(`🌍 处理第${i + 1}/${regions.length}个地域: ${region}`);
        await this.processRegion({ id: String(i + 1), name: region, group: this.state.currentRegionGroup });
      }

      this.log(`✅ 完成所有 ${regions.length} 个地域的处理`);
    } catch (error) {
      this.log(`❌ 发现地域时发生错误: ${error}`);
    }
  }

  /**
   * 根据地域大区索引生成具体地域选择器
   *
   * 规律分析：
   * - 第 1 个地域大区：div:nth-child(2)
   * - 第 2 个地域大区：div:nth-child(3)
   * - 第 N 个地域大区：div:nth-child(N+1)
   *
   * @param regionGroupIndex 地域大区的索引（从 0 开始）
   * @returns 动态生成的 CSS 选择器
   */
  private generateRegionSelectorForGroup(regionGroupIndex: number): string {
    // 规律：第 N 个地域大区对应 div:nth-child(N+1)
    // 在选择器中，这个索引出现在倒数第四个 div 的位置
    const regionIndex = regionGroupIndex + 2;  // +2 是因为索引从 1 开始，且需要 +1

    const baseSelector = 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > form > div > div:nth-child(1) > section > section:nth-child(2) > div > div > div > div:nth-child(2) > div > div:nth-child(2) > div > div:nth-child(3) > div:nth-child(2) > div:nth-child(1) > div > div:nth-child(REGION_INDEX) > div > div > button';

    const selector = baseSelector.replace('REGION_INDEX', regionIndex.toString());
    this.log(`📍 [动态选择器] 地域大区索引: ${regionGroupIndex}, 生成的选择器中 div:nth-child(${regionIndex})`);

    return selector;
  }

  /**
   * 按页面显示顺序发现当前大区下的所有地域
   * @param regionGroupIndex 地域大区的索引（从 0 开始）
   */
  private async discoverRegionsInCurrentGroupInOrder(regionGroupIndex: number): Promise<string[]> {
    this.log('🔍 获取当前大区下的地域列表');

    try {
      // 注意：此选择器已根据 TDSQL MySQL 页面的实际 DOM 结构调整，并支持动态适配
      const dynamicSelector = this.generateRegionSelectorForGroup(regionGroupIndex);
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: dynamicSelector,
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

      // 🛡️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的地域: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的地域: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的地域: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的地域: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用地域: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的地域（所有元素都是 disabled）');
        return [];
      }

      // 按坐标排序
      const regionsWithCoords = clickableElements.map((element: any) => ({
        text: this.filterMarketingTags(element.text),
        coordinates: element.coordinates
      }));

      regionsWithCoords.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const regionTexts = regionsWithCoords
        .map((r: any) => r.text)
        .filter((text: string) => text && text.trim().length > 0);

      if (regionTexts.length > 0) {
        this.log(`✅ 发现地域: ${regionTexts.join(' → ')}`);
      }

      return regionTexts;
    } catch (error) {
      this.log(`❌ 发现地域时发生错误: ${error}`);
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

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 5000));

    // 处理内核版本（第1层）
    await this.discoverAndProcessKernelVersions();
  }

  /**
   * 切换到指定地域
   */
  private async switchToRegion(regionData: any): Promise<boolean> {
    this.log(`🖱️ 点击地域: ${regionData.name}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 使用文本查询来查找地域按钮
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: regionData.name,
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到地域按钮: ${regionData.name}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到地域元素: ${regionData.name}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ 未找到可点击的地域按钮: ${regionData.name}`);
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
   * 第1层：发现并处理所有内核版本
   */
  private async discoverAndProcessKernelVersions(): Promise<void> {
    this.log('🔧 第1层：发现所有内核版本');

    try {
      const kernelVersions = await this.discoverKernelVersionsInOrder();

      if (kernelVersions.length === 0) {
        this.log('⚠️ 未发现任何内核版本，跳过此地域');
        return;
      }

      this.log(`✅ 发现内核版本: ${kernelVersions.join(' → ')}`);

      for (let i = 0; i < kernelVersions.length; i++) {
        const kernelVersion = kernelVersions[i]!;
        this.log(`🔧 处理第${i + 1}/${kernelVersions.length}个内核版本: ${kernelVersion}`);
        await this.processKernelVersion(kernelVersion);
      }

      this.log(`✅ 完成所有 ${kernelVersions.length} 个内核版本的处理`);
    } catch (error) {
      this.log(`❌ 发现内核版本时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有内核版本
   */
  private async discoverKernelVersionsInOrder(): Promise<string[]> {
    this.log('🔍 精确定位内核版本选择区域');

    try {
      // 注意：此选择器已根据 TDSQL MySQL 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'body > div:nth-child(2) > div:nth-child(1) > div:nth-child(2) > div > form > div > div:nth-child(1) > section > section:nth-child(2) > div > div > div > div:nth-child(3) > div > div:nth-child(2) > div > div:nth-child(4) > div:nth-child(2) > div:nth-child(1) > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到内核版本按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到内核版本元素');
        return [];
      }

      // 🛡️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的内核版本: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的内核版本: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的内核版本: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的内核版本: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用内核版本: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的内核版本（所有元素都是 disabled）');
        return [];
      }

      let kernelVersionElements = clickableElements;

      // 过滤掉营销按钮
      kernelVersionElements = kernelVersionElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      kernelVersionElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedKernelVersions = kernelVersionElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的内核版本: ${orderedKernelVersions.join(' → ')}`);

      return orderedKernelVersions;
    } catch (error) {
      this.log(`❌ 发现内核版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个内核版本
   */
  private async processKernelVersion(kernelVersion: string): Promise<void> {
    this.log(`🔧 开始处理内核版本: ${kernelVersion}`);
    this.state.currentKernelVersion = kernelVersion;

    const clickResult = await this.switchToKernelVersion(kernelVersion);
    if (!clickResult) {
      this.log(`❌ 无法点击内核版本: ${kernelVersion}，跳过此版本`);
      this.state.currentKernelVersion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 直接记录产品数据（不再有第2层）
    await this.recordProductData();
  }

  /**
   * 切换到指定内核版本
   */
  private async switchToKernelVersion(kernelVersion: string): Promise<boolean> {
    this.log(`🖱️ 点击内核版本: ${kernelVersion}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: kernelVersion
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到内核版本按钮: ${kernelVersion}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到内核版本元素: ${kernelVersion}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ 未找到可点击的内核版本按钮: ${kernelVersion}`);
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
          this.log(`✅ 成功点击内核版本: ${kernelVersion}`);
          return true;
        } else {
          this.log(`⚠️ 点击内核版本失败: ${kernelVersion}`);
          return false;
        }
      },
      `切换内核版本失败: ${kernelVersion}`
    );
  }

  /**
   * 记录产品数据
   */
  private async recordProductData(): Promise<void> {
    try {
      const data: ScrapedData = {
        productCategory: '关系型数据库TDSQL',
        productSubCategory: '分布式数据库 TDSQL',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/dcdb',
        regionGroup: this.state.currentRegionGroup,
        region: this.state.currentRegion,
        billingMode: this.state.currentBillingMode.substring(0, 4),
        productName: `${this.state.currentKernelVersion}-TDSQL MySQL-标准版`,
        regionId: '',
        kernelVersion: this.state.currentKernelVersion,
        product_Cat_1: `${this.state.currentKernelVersion}-TDSQL MySQL`,
        product_Cat_2: '标准版',
        verified: true,
        timestamp: new Date().toISOString()
      };

      // 直接添加数据到数组并写入文件
      this.scrapedData.push(data);
      this.log(`✅ 记录产品数据: ${data.productName}`);

      // 实时写入文件
      await this.recordDataRealTime(data);
    } catch (error) {
      this.log(`❌ 记录产品数据时发生错误: ${error}`);
    }
  }

  /**
   * 实时记录数据到文件
   * 注意：去重逻辑已移至 recordProductData() 方法中，此方法只负责文件写入
   */
  private async recordDataRealTime(data: ScrapedData): Promise<void> {
    try {
      // 写入 JSON 文件
      let jsonData: ScrapedData[] = [];
      if (fs.existsSync(this.jsonFilePath)) {
        const content = fs.readFileSync(this.jsonFilePath, 'utf-8');
        jsonData = JSON.parse(content);
      }
      jsonData.push(data);
      fs.writeFileSync(this.jsonFilePath, JSON.stringify(jsonData, null, 2));
      this.log(`✅ 实时记录数据到 JSON 文件: ${data.productName}`);

      // 写入 CSV 文件
      if (!this.csvHeaderWritten) {
        const headers = Object.keys(data).join(',');
        fs.writeFileSync(this.csvFilePath, headers + '\n');
        this.csvHeaderWritten = true;
      }
      const values = Object.values(data).map(v => `"${v}"`).join(',');
      fs.appendFileSync(this.csvFilePath, values + '\n');
      this.log(`✅ 实时记录数据到 CSV 文件: ${data.productName}`);
    } catch (error) {
      this.log(`⚠️ 实时记录数据时发生错误: ${error}`);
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
    this.log('2. 产品子类: 云数据库 TDStore（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域大区: 从页面交互获取的实际地域大区名称');
    this.log('6. 具体地域: 从页面交互获取的实际地域名称');
    this.log('7. 计费模式: 从页面交互获取的实际计费模式名称（前4字符）');
    this.log('8. 内核版本: 从页面交互获取的实际内核版本名称');
    this.log('9. 产品名称: 格式为"{内核版本}-TDSQL MySQL-标准版"');
    this.log('');

    // 按地域分组统计
    const regionGroupStats: { [key: string]: number } = {};
    const regionStats: { [key: string]: number } = {};
    const billingModeStats: { [key: string]: number } = {};

    this.scrapedData.forEach((data: ScrapedData) => {
      regionGroupStats[data.regionGroup] = (regionGroupStats[data.regionGroup] || 0) + 1;
      regionStats[data.region] = (regionStats[data.region] || 0) + 1;
      billingModeStats[data.billingMode] = (billingModeStats[data.billingMode] || 0) + 1;
    });

    this.log('📊 数据统计:');
    this.log(`总记录数: ${this.scrapedData.length}`);
    this.log(`地域大区数量: ${Object.keys(regionGroupStats).length}`);
    this.log(`具体地域数量: ${Object.keys(regionStats).length}`);
    this.log(`计费模式数量: ${Object.keys(billingModeStats).length}`);
    this.log('');

    this.log('📍 各地域大区数据记录数量:');
    Object.entries(regionGroupStats).forEach(([regionGroup, count]) => {
      this.log(`  ${regionGroup}: ${count} 条记录`);
    });
    this.log('');

    this.log('🌍 各具体地域数据记录数量:');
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
      this.log(`   地域大区: ${data.regionGroup}`);
      this.log(`   具体地域: ${data.region}`);
      this.log(`   计费模式: ${data.billingMode}`);
      this.log(`   内核版本: ${data.kernelVersion}`);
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

      // 不进行去重，直接使用所有数据
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: data.regionGroup,
        region: data.region,
        zone: '随机可用区',

        // product_Cat.1: 产品版本
        'product_Cat.1': data.product_Cat_1,

        // product_Cat.2: 产品规格
        'product_Cat.2': data.product_Cat_2,

        productName: data.productName,
        mark: '✅',
        timestamp: data.timestamp
      }));

      // 查找最新的数据表
      const targetTableName = await this.findLatestTimestampTable('international');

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
      // 数据库保存失败不影响爬虫程序的正常结束
    }
  }
}

// 脚本入口
if (process.argv[1] && process.argv[1].includes('TDSQL MySQL-international-scraper')) {
  const scraper = new TDSQLMySQLScraper();
  scraper.run().catch(console.error);
}

export { TDSQLMySQLScraper };
