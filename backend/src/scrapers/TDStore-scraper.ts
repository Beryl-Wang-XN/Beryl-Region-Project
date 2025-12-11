#!/usr/bin/env node

/**
 * 腾讯云中国站TDStore爬虫 - 2层嵌套结构数据爬取系统
 *
 * 目标站点：腾讯云中国站 (buy.cloud.tencent.com/tdstore)
 *
 * 执行流程：
 * 计费模式 → 地域大区 → 具体地域 → 实例类型 → 集群架构
 *
 * 双层结构：
 * 1. 实例类型 (Instance Type)
 * 2. 集群架构 (Cluster Architecture)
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
  instanceType: string;
  clusterArchitecture: string;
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
  currentInstanceType: string;
  currentClusterArchitecture: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class TDStoreScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
    currentRegion: '',
    currentKernelVersion: '',
    currentInstanceType: '',
    currentClusterArchitecture: '',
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
    // 🔧 修改：文件命名规范改为 TDStore-scrape-{timestamp}
    // 原因：与 MySQL-scrape 保持一致的命名规范
    this.jsonFilePath = path.join(outputDir, `TDStore-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `TDStore-scrape-${this.outputTimestamp}.csv`);
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🚀 开始腾讯云中国站 TDStore 爬虫');
    this.log('📍 目标页面: https://buy.cloud.tencent.com/tdstore');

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
    this.log('📄 导航到 TDStore 购买页面...');

    const navigateResult = await this.callChromeMCPTool('chrome_navigate', {
      url: 'https://buy.cloud.tencent.com/tdstore'
    });

    if (!navigateResult.success) {
      throw new Error('无法导航到 TDStore 购买页面');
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

        // 检查是否包含 TDStore 相关内容
        const hasContent = contentStr.toLowerCase().includes('sql') ||
                          contentStr.toLowerCase().includes('server') ||
                          contentStr.includes('tdstore');
        if (hasContent) {
          this.log('✅ 页面内容验证成功');
        } else {
          this.log('⚠️ 页面内容验证失败，但继续执行');
        }
      } catch (error) {
        this.log('⚠️ 页面内容验证异常，但继续执行');
      }
    }

    this.log('✅ 成功导航到 TDStore 购买页面');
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
      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div > button > div',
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
    // 原因：实例类型中可能包含 "NEW" 营销后缀（如"基础版NEW"）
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
          await this.processRegionGroup(regionGroupData);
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
      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(1) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div > div > div:nth-of-type(1) > div:nth-of-type(1) > ul > li > div',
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
      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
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
   */
  private async discoverAndProcessRegionsInCurrentGroup(): Promise<void> {
    this.log('🌍 第3层：发现当前大区下的所有地域');

    try {
      const regions = await this.discoverRegionsInCurrentGroupInOrder();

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
   * 按页面显示顺序发现当前大区下的所有地域
   */
  private async discoverRegionsInCurrentGroupInOrder(): Promise<string[]> {
    this.log('🔍 获取当前大区下的地域列表');

    try {
      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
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

    // 处理内核版本（第3层）
    await this.discoverAndProcessKernelVersions();
  }

  /**
   * 第3层：发现并处理所有内核版本
   */
  private async discoverAndProcessKernelVersions(): Promise<void> {
    this.log('🔧 第3层：发现所有内核版本');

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
        // 第一个版本时跳过下拉框点击，因为下拉框已在发现阶段展开
        const isFirstVersion = (i === 0);
        await this.processKernelVersion(kernelVersion, isFirstVersion);
      }

      this.log(`✅ 完成所有 ${kernelVersions.length} 个内核版本的处理`);
    } catch (error) {
      this.log(`❌ 发现内核版本时发生错误: ${error}`);
    }
  }

  /**
   * 发现所有内核版本选项
   */
  private async discoverKernelVersionsInOrder(): Promise<string[]> {
    this.log('🔍 精确定位内核版本选择区域');

    try {
      // XPath: /html/body/div[2]/div[1]/div[2]/div/section/section[2]/div/div/div/div[2]/div/div/form/div[2]/div/div[2]/div/div[1]/div[2]/div/div
      // CSS选择器: html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div

      this.log(`📍 第1步：使用CSS选择器点击内核版本下拉框`);

      const dropdownSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div';

      // 点击下拉框
      const clickResult = await this.callChromeMCPTool('chrome_click_element', {
        selector: dropdownSelector,
        waitForNavigation: false,
        timeout: 5000
      });

      if (!clickResult.success) {
        this.log(`⚠️ 使用CSS选择器点击下拉框失败，尝试备用方案`);

        // 备用方案：查找内核版本标签附近的可交互元素
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '内核版本',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到内核版本下拉框`);
          return [];
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);

        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到内核版本元素`);
          return [];
        }

        // 找到可交互的元素（通常是下拉框的输入框或按钮）
        const interactiveElement = elements.find((el: any) => el.isInteractive);

        if (!interactiveElement) {
          this.log(`⚠️ 未找到可点击的内核版本下拉框`);
          return [];
        }

        // 点击下拉框
        const backupClickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: interactiveElement.coordinates.x,
            y: interactiveElement.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (!backupClickResult.success) {
          this.log(`⚠️ 备用方案也失败了`);
          return [];
        }
      }

      this.log(`✅ 成功点击内核版本下拉框，等待选项加载`);

      // 等待下拉选项加载 - 增加等待时间以确保完全加载
      await new Promise(resolve => setTimeout(resolve, 4000));

      this.log(`📍 第2步：获取下拉选项列表`);

      // 获取下拉选项 - 使用精准的CSS选择器
      // XPath: /html/body/div[6]/div/div/div[1]/ul/li/span[1]
      // CSS选择器: html > body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li > span:nth-of-type(1)
      const optionsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li > span:nth-of-type(1)',
        includeCoordinates: true
      });

      if (!optionsResult.success || !optionsResult.data) {
        this.log(`⚠️ 未找到内核版本选项列表`);
        return [];
      }

      const optionsParsedData = this.parseChromeMCPElementsData(optionsResult.data);
      const optionElements = this.extractElements(optionsParsedData);

      if (!optionElements || optionElements.length === 0) {
        this.log(`⚠️ 未找到任何内核版本选项`);
        return [];
      }

      this.log(`📊 获取到 ${optionElements.length} 个选项元素`);

      // 过滤和处理内核版本
      // 内核版本通常包含版本号格式（如 21.2.1、21.3.1 等）
      const kernelVersions = optionElements
        .map((element: any) => {
          const text = element.text;
          this.log(`  📌 原始选项文本: "${text}"`);

          // 提取版本号（去掉"NEW"标签和描述文本）
          // 例如："21.2.1NEW21.2.x 当前最新稳定版。" -> "21.2.1"
          const versionMatch = text.match(/^(\d+\.\d+\.\d+)/);
          if (versionMatch) {
            const version = versionMatch[1];
            this.log(`  ✅ 提取版本号: "${version}"`);
            return version;
          }

          // 如果没有版本号格式，返回原始文本（去掉营销标签）
          const cleanText = this.filterMarketingTags(text);
          this.log(`  � 清理后文本: "${cleanText}"`);
          return cleanText;
        })
        .filter((text: string) => {
          // 过滤掉非版本文本
          // 版本号应该是数字.数字.数字 的格式，或者是纯数字
          const isVersionFormat = /^\d+\.\d+\.\d+$/.test(text) || /^\d+\.\d+$/.test(text);

          // 过滤掉明确的非版本文本
          const filterList = ['全部', '推荐', '热门', '新品', '优惠', '新客专享', '首单特惠', '新客特惠', '限时特惠',
                             '内核版本', '地域', '实例类型', '部署方式', '可用区', '副本数', '集群架构', '对等节点', '规格',
                             '引擎类型', '计费模式', '网络', '中国站', 'International', 'MirrorGroup', 'Holder', '暂无数据'];

          const isFilteredOut = filterList.some(filter => text === filter || text.includes(filter));

          const shouldKeep = text && text.trim().length > 0 && !isFilteredOut && isVersionFormat;

          if (!shouldKeep) {
            this.log(`  ❌ 过滤掉: "${text}" (版本格式: ${isVersionFormat}, 被过滤: ${isFilteredOut})`);
          }
          return shouldKeep;
        })
        .filter((text: string, index: number, self: string[]) => {
          const isDuplicate = self.indexOf(text) !== index;
          if (isDuplicate) {
            this.log(`  ⚠️ 去重: "${text}"`);
          }
          return !isDuplicate;
        }); // 去重

      this.log(`📋 发现的内核版本: ${kernelVersions.join(' → ')}`);

      return kernelVersions;
    } catch (error) {
      this.log(`❌ 发现内核版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个内核版本
   * @param kernelVersion 内核版本号
   * @param isFirstVersion 是否是第一个版本（如果是，则跳过下拉框点击，因为下拉框已在发现阶段展开）
   */
  private async processKernelVersion(kernelVersion: string, isFirstVersion: boolean = false): Promise<void> {
    this.log(`🔧 开始处理内核版本: ${kernelVersion}`);
    this.state.currentKernelVersion = kernelVersion;

    const clickResult = await this.switchToKernelVersion(kernelVersion, isFirstVersion);
    if (!clickResult) {
      this.log(`❌ 无法点击内核版本: ${kernelVersion}，跳过此版本`);
      this.state.currentKernelVersion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 3000));

    // 处理实例类型（第1层）
    await this.discoverAndProcessInstanceTypes();
  }

  /**
   * 切换到指定内核版本
   * @param kernelVersion 内核版本号
   * @param skipDropdownClick 是否跳过下拉框点击（当下拉框已在发现阶段展开时为true）
   */
  private async switchToKernelVersion(kernelVersion: string, skipDropdownClick: boolean = false): Promise<boolean> {
    this.log(`🖱️ 切换内核版本: ${kernelVersion}${skipDropdownClick ? ' (跳过下拉框点击)' : ''}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 第1步：点击下拉框展开选项（如果需要）
        if (!skipDropdownClick) {
          this.log(`📍 第1步：点击内核版本下拉框展开选项`);

          const dropdownSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div';

          const dropdownClickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: dropdownSelector,
            waitForNavigation: false,
            timeout: 5000
          });

          if (!dropdownClickResult.success) {
            this.log(`⚠️ 使用CSS选择器点击下拉框失败，尝试备用方案`);

            // 备用方案：查找内核版本标签附近的可交互元素
            const labelResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
              textQuery: '内核版本',
              includeCoordinates: true
            });

            if (!labelResult.success || !labelResult.data) {
              this.log(`⚠️ 未找到内核版本标签`);
              return false;
            }

            const parsedData = this.parseChromeMCPElementsData(labelResult.data);
            const elements = this.extractElements(parsedData);

            if (!elements || elements.length === 0) {
              this.log(`⚠️ 未找到内核版本元素`);
              return false;
            }

            const labelElement = elements[0];
            if (!labelElement || !labelElement.coordinates) {
              this.log(`⚠️ 未找到可点击的内核版本标签`);
              return false;
            }

            // 点击标签附近的下拉框（向右偏移）
            const backupClickResult = await this.callChromeMCPTool('chrome_click_element', {
              coordinates: {
                x: labelElement.coordinates.x + 100,
                y: labelElement.coordinates.y
              },
              waitForNavigation: false,
              timeout: 5000
            });

            if (!backupClickResult.success) {
              this.log(`⚠️ 备用方案也失败了`);
              return false;
            }
          }

          this.log(`✅ 成功点击下拉框，等待选项加载`);
        } else {
          this.log(`📍 第1步：跳过下拉框点击（下拉框已在发现阶段展开）`);
        }

        // 第2步：等待下拉选项加载
        await new Promise(resolve => setTimeout(resolve, 3500));

        // 第3步：查找并点击目标内核版本选项
        this.log(`📍 第2步：查找并点击内核版本选项: ${kernelVersion}`);

        // 使用精准的CSS选择器获取所有内核版本选项
        // XPath: /html/body/div[6]/div/div/div[1]/ul/li/span[1]
        // CSS选择器: html > body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li > span:nth-of-type(1)
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          selector: 'html > body > div:nth-of-type(6) > div > div > div:nth-of-type(1) > ul > li > span:nth-of-type(1)',
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到任何下拉选项`);
          return false;
        }

        // 解析获取到的选项
        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const allOptions = this.extractElements(parsedData);

        if (!allOptions || allOptions.length === 0) {
          this.log(`⚠️ 未找到任何下拉选项元素`);
          return false;
        }

        // 查找包含目标版本号的选项
        const targetOption = allOptions.find((option: any) => {
          const optionText = option.text || '';
          // 检查选项文本是否以目标版本号开头
          return optionText.startsWith(kernelVersion);
        });

        if (!targetOption || !targetOption.coordinates) {
          this.log(`⚠️ 未找到包含版本号 ${kernelVersion} 的选项`);
          this.log(`📋 可用选项: ${allOptions.map((o: any) => o.text).join(' → ')}`);
          return false;
        }

        this.log(`✅ 找到目标版本选项: ${targetOption.text}`);

        // 点击目标版本选项
        const clickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetOption.coordinates.x,
            y: targetOption.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (clickResult.success) {
          this.log(`✅ 成功点击内核版本: ${kernelVersion}`);
          return true;
        } else {
          this.log(`⚠️ 点击内核版本选项失败: ${kernelVersion}`);
          return false;
        }
      },
      `切换内核版本失败: ${kernelVersion}`
    );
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
   * 第1层：发现并处理所有实例类型
   */
  private async discoverAndProcessInstanceTypes(): Promise<void> {
    this.log('🏗️ 第1层：发现所有实例类型');

    try {
      const architectures = await this.discoverInstanceTypesInOrder();

      if (architectures.length === 0) {
        this.log('⚠️ 未发现任何实例类型，跳过此地域');
        return;
      }

      this.log(`✅ 发现实例类型: ${architectures.join(' → ')}`);

      for (let i = 0; i < architectures.length; i++) {
        const architecture = architectures[i]!;
        this.log(`🏗️ 处理第${i + 1}/${architectures.length}个实例类型: ${architecture}`);
        await this.processInstanceType(architecture);
      }

      this.log(`✅ 完成所有 ${architectures.length} 个实例类型的处理`);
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
      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > button > div',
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

      // 🛡️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的实例类型: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的实例类型: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的实例类型: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的实例类型: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用实例类型: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的实例类型（所有元素都是 disabled）');
        return [];
      }

      let architectureElements = clickableElements;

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

      this.log(`📋 按坐标顺序排列的实例类型: ${orderedArchitectures.join(' → ')}`);

      return orderedArchitectures;
    } catch (error) {
      this.log(`❌ 发现实例类型时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个实例类型
   */
  private async processInstanceType(architecture: string): Promise<void> {
    this.log(`🏗️ 开始处理实例类型: ${architecture}`);
    this.state.currentInstanceType = architecture;

    const clickResult = await this.switchToInstanceType(architecture);
    if (!clickResult) {
      this.log(`❌ 无法点击实例类型: ${architecture}，跳过此类型`);
      this.state.currentInstanceType = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理集群架构（第2层）
    await this.discoverAndProcessClusterArchitectures();
  }

  /**
   * 切换到指定实例类型
   */
  private async switchToInstanceType(architecture: string): Promise<boolean> {
    this.log(`🖱️ 点击实例类型: ${architecture}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: architecture
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到实例类型按钮: ${architecture}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到实例类型元素: ${architecture}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ 未找到可点击的实例类型按钮: ${architecture}`);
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
          this.log(`✅ 成功点击实例类型: ${architecture}`);
          return true;
        } else {
          this.log(`⚠️ 点击实例类型失败: ${architecture}`);
          return false;
        }
      },
      `切换实例类型失败: ${architecture}`
    );
  }

  /**
   * 第2层：发现并处理所有集群架构
   */
  private async discoverAndProcessClusterArchitectures(): Promise<void> {
    this.log('🏗️ 第2层：发现所有集群架构');

    try {
      const storageTypes = await this.discoverClusterArchitecturesInOrder();

      if (storageTypes.length === 0) {
        this.log('⚠️ 未发现任何集群架构，跳过此实例类型');
        return;
      }

      this.log(`✅ 发现集群架构: ${storageTypes.map(st => st.name).join(' → ')}`);

      for (let i = 0; i < storageTypes.length; i++) {
        const storageType = storageTypes[i]!;
        this.log(`🏗️ 处理第${i + 1}/${storageTypes.length}个集群架构: ${storageType.name}`);
        await this.processClusterArchitecture(storageType);
      }

      this.log(`✅ 完成所有 ${storageTypes.length} 个集群架构的处理`);
    } catch (error) {
      this.log(`❌ 发现集群架构时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有集群架构
   * 🔧 修改：返回包含 name、selector、coordinates 的对象数组，用于精确定位
   */
  private async discoverClusterArchitecturesInOrder(): Promise<Array<{ name: string; selector: string; coordinates: any }>> {
    this.log('🔍 精确定位集群架构选择区域');

    try {
      // 🔍 根据当前实例类型选择不同的选择器
      this.log(`🔍 当前实例类型: ${this.state.currentInstanceType}`);

      let selector: string;
      if (this.state.currentInstanceType === '基础版' || this.state.currentInstanceType === '基础版NEW') {
        // 基础版使用 div[5] 并且多一层 div
        selector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(5) > div:nth-of-type(2) > div > button > div';
        this.log(`🔍 使用基础版选择器 (div[5])`);
      } else {
        // 集群版使用 div[6]（当前的默认选择器）
        selector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(2) > div > div > form > div:nth-of-type(2) > div > div:nth-of-type(2) > div > div:nth-of-type(6) > div:nth-of-type(2) > div > button';
        this.log(`🔍 使用集群版选择器 (div[6])`);
      }

      // 注意：此选择器需要根据 TDStore 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: selector,
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到集群架构按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到集群架构元素');
        return [];
      }

      // 🛡️ 禁用状态检查：过滤掉不可点击的元素
      const disabledElements: string[] = [];
      const clickableElements = elements.filter((element: any) => {
        // 第一层：检查 isInteractive 属性
        if (element.isInteractive === false) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第一层保护] 跳过不可交互的集群架构: ${element.text}（isInteractive: false）`);
          return false;
        }

        // 第二层：检查 CSS class（disabled 或 is-disabled）
        if (element.selector?.includes('disabled') ||
            element.selector?.includes('is-disabled')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第二层保护] 跳过禁用的集群架构: ${element.text}（CSS class: disabled）`);
          return false;
        }

        // 第三层：检查 HTML 属性（disabled 或 aria-disabled）
        if (element.disabled === true ||
            element.ariaDisabled === 'true') {
          disabledElements.push(element.text);
          this.log(`⏭️ [第三层保护] 跳过禁用的集群架构: ${element.text}（HTML 属性: disabled）`);
          return false;
        }

        // 第四层：检查文本内容（售罄、暂不可用、维护中）
        if (element.text?.includes('售罄') ||
            element.text?.includes('暂不可用') ||
            element.text?.includes('维护中')) {
          disabledElements.push(element.text);
          this.log(`⏭️ [第四层保护] 跳过不可用的集群架构: ${element.text}（文本标识: 售罄/暂不可用）`);
          return false;
        }

        return true;
      });

      // 记录被过滤的禁用元素
      if (disabledElements.length > 0) {
        this.log(`📋 被跳过的不可用集群架构: ${disabledElements.join(' → ')}`);
      }

      // 如果所有元素都被过滤掉了，记录警告
      if (clickableElements.length === 0) {
        this.log('⚠️ 未找到可交互的集群架构（所有元素都是 disabled）');
        return [];
      }

      let storageTypeElements = clickableElements;

      // 过滤掉营销按钮
      storageTypeElements = storageTypeElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      storageTypeElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      // 🔧 修改：返回包含完整信息的对象数组
      const orderedStorageTypes = storageTypeElements
        .map((element: any) => ({
          name: this.filterMarketingTags(element.text),
          selector: element.selector,
          coordinates: element.coordinates
        }))
        .filter((item: any) => item.name && item.name.trim().length > 0);

      this.log(`📋 按坐标顺序排列的集群架构: ${orderedStorageTypes.map(st => st.name).join(' → ')}`);

      return orderedStorageTypes;
    } catch (error) {
      this.log(`❌ 发现集群架构时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个集群架构
   * 🔧 修改：接收集群架构对象而不是字符串，包含 name、selector、coordinates
   */
  private async processClusterArchitecture(storageType: { name: string; selector: string; coordinates: any }): Promise<void> {
    this.log(`🏗️ 开始处理集群架构: ${storageType.name}`);
    this.state.currentClusterArchitecture = storageType.name;

    const clickResult = await this.switchToClusterArchitecture(storageType);
    if (!clickResult) {
      this.log(`❌ 无法点击集群架构: ${storageType.name}，跳过此架构`);
      this.state.currentClusterArchitecture = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 记录产品数据
    await this.recordProductData();
  }

  /**
   * 切换到指定集群架构
   * 🔧 修改：使用 CSS 选择器进行精确定位，避免模糊匹配导致的错误
   */
  private async switchToClusterArchitecture(storageType: { name: string; selector: string; coordinates: any }): Promise<boolean> {
    this.log(`🖱️ 点击集群架构: ${storageType.name}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 🔧 优先使用 CSS 选择器进行精确定位
        if (storageType.selector) {
          this.log(`📍 [主方式] 尝试通过CSS选择器点击集群架构: ${storageType.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: storageType.selector,
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [主方式成功] 通过CSS选择器成功点击集群架构: ${storageType.name}`);
            return true;
          } else {
            this.log(`⚠️ [主方式失败] 通过CSS选择器点击失败，尝试备用方式`);
          }
        }

        // 🔧 备用方案：使用坐标进行点击
        if (storageType.coordinates && this.validateCoordinates(storageType.coordinates)) {
          this.log(`📍 [备用方式] 尝试通过坐标点击集群架构: ${storageType.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: {
              x: storageType.coordinates.x,
              y: storageType.coordinates.y
            },
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [备用方式成功] 通过坐标成功点击集群架构: ${storageType.name}`);
            return true;
          } else {
            this.log(`⚠️ [备用方式失败] 通过坐标点击失败`);
          }
        }

        this.log(`❌ 无法点击集群架构: ${storageType.name}（选择器和坐标都失败）`);
        return false;
      },
      `切换集群架构失败: ${storageType.name}`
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
        site: '中国站',
        websiteUrl: 'https://buy.cloud.tencent.com/tdstore',
        regionGroup: this.state.currentRegionGroup,
        region: this.state.currentRegion,
        billingMode: this.state.currentBillingMode.substring(0, 4),
        productName: `TDStore${this.state.currentKernelVersion}-${this.state.currentInstanceType}-${this.state.currentClusterArchitecture}-通用型`,
        regionId: '',
        kernelVersion: this.state.currentKernelVersion,
        instanceType: this.state.currentInstanceType,
        clusterArchitecture: this.state.currentClusterArchitecture,
        product_Cat_1: `TDStore${this.state.currentKernelVersion}`,
        product_Cat_2: `${this.state.currentInstanceType}-${this.state.currentClusterArchitecture}`,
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
    this.log('3. 站点: 中国站（固定值）');
    this.log('4. 网站链接: https://buy.cloud.tencent.com/tdstore（固定值）');
    this.log('5. 地域大区: 从页面交互获取的实际地域大区名称');
    this.log('6. 具体地域: 从页面交互获取的实际地域名称');
    this.log('7. 计费模式: 从页面交互获取的实际计费模式名称（前4字符）');
    this.log('8. 内核版本: 从页面交互获取的实际内核版本名称');
    this.log('9. 实例类型: 从页面交互获取的实际实例类型名称');
    this.log('10. 集群架构: 从页面交互获取的实际集群架构名称');
    this.log('11. 产品名称: 格式为"TDStore{内核版本}-{实例类型}-{集群架构}-通用型"');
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
      this.log(`   实例类型: ${data.instanceType}`);
      this.log(`   集群架构: ${data.clusterArchitecture}`);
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

        // product_Cat.2: 实例类型 + "-" + 集群架构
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

// 脚本入口
if (process.argv[1] && process.argv[1].includes('TDStore-scraper')) {
  const scraper = new TDStoreScraper();
  scraper.run().catch(console.error);
}

export { TDStoreScraper };
