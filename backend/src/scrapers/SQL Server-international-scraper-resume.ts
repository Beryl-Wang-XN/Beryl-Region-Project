#!/usr/bin/env node

/**
 * 腾讯云国际站SQL Server爬虫 - 4层嵌套结构数据爬取系统
 *
 * 目标站点：腾讯云国际站 (buy.tencentcloud.com/sqlserver)
 *
 * 执行流程：
 * 计费模式 → 地域大区 → 具体地域 → 可用区 → 实例架构 → 存储类型 → 数据库版本
 * 
 * 四层结构：
 * 1. 可用区 (Availability Zone)
 * 2. 实例架构 (Instance Architecture)
 * 3. 存储类型 (Storage Type)
 * 4. 数据库版本 (Database Version) - 不点击，直接提取所有选项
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
  availabilityZone: string;
  instanceArchitecture: string;
  storageType: string;
  databaseVersion: string;
  instanceType: string;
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
  currentAvailabilityZone: string;
  currentInstanceArchitecture: string;
  currentStorageType: string;
  currentDatabaseVersion: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class SQLServerScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentBillingMode: '',
    currentRegionGroup: '',
    currentRegion: '',
    currentAvailabilityZone: '',
    currentInstanceArchitecture: '',
    currentStorageType: '',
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

  constructor() {
    this.outputTimestamp = new Date().toISOString().replace(/[:.]/g, '-').split('-').slice(0, -1).join('-') + '-' + Date.now();
    // 🔧 修改：使用与 MySQL 爬虫相同的输出目录路径
    // 原因：保持所有爬虫的输出文件位置一致
    const outputDir = path.join(__dirname, '../../output');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    // 🔧 修改：文件命名规范改为 SQL_Server-scrape-resume-{timestamp}
    // 原因：标识这是恢复运行的脚本
    this.jsonFilePath = path.join(outputDir, `SQL_Server-scrape-resume-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `SQL_Server-scrape-resume-${this.outputTimestamp}.csv`);
  }

  /**
   * 主执行方法
   */
  async run(): Promise<void> {
    this.log('🚀 开始腾讯云国际站 SQL Server 爬虫');
    this.log('📍 目标页面: https://buy.tencentcloud.com/sqlserver');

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
    this.log('📄 导航到 SQL Server 购买页面...');

    const navigateResult = await this.callChromeMCPTool('chrome_navigate', {
      url: 'https://buy.tencentcloud.com/sqlserver'
    });

    if (!navigateResult.success) {
      throw new Error('无法导航到 SQL Server 购买页面');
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

        // 检查是否包含 SQL Server 相关内容
        const hasContent = contentStr.toLowerCase().includes('sql') ||
                          contentStr.toLowerCase().includes('server') ||
                          contentStr.includes('sqlserver');
        if (hasContent) {
          this.log('✅ 页面内容验证成功');
        } else {
          this.log('⚠️ 页面内容验证失败，但继续执行');
        }
      } catch (error) {
        this.log('⚠️ 页面内容验证异常，但继续执行');
      }
    }

    this.log('✅ 成功导航到 SQL Server 购买页面');
  }

  /**
   * 发现并处理所有计费模式
   * 🔧 修改：从"按量计费"开始，跳过"包年包月"（恢复模式）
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

      // 🔧 恢复模式：跳过"包年包月"，从"按量计费"开始
      const resumeFromIndex = billingModes.findIndex(bm => bm.name.includes('按量计费'));
      const startIndex = resumeFromIndex >= 0 ? resumeFromIndex : 0;

      if (resumeFromIndex >= 0) {
        this.log(`⏭️ 恢复模式：跳过前 ${resumeFromIndex} 个计费模式，从"按量计费"开始`);
      }

      for (let i = startIndex; i < billingModes.length; i++) {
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
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div:nth-of-type(1) > div > span',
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

      // 🔧 修改：返回包含完整信息的对象数组
      const billingModes = elements.map((element: any) => ({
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

  // 过滤营销标签
  private filterMarketingTags(text: string): string {
    if (!text) return '';
    let filtered = text.trim();
    const suffixes = ['新', '惠', '售罄', '推荐', '热门', '优惠'];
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
   * 🔧 修改：从"亚太"大区开始，跳过"中国"和"欧洲和美洲"（恢复模式）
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

        // 🔧 恢复模式：从"亚太"大区开始
        const resumeFromIndex = regionStructure.regionGroups.findIndex(rg => rg.text.includes('亚太'));
        const startIndex = resumeFromIndex >= 0 ? resumeFromIndex : 0;

        if (resumeFromIndex >= 0) {
          this.log(`⏭️ 恢复模式：跳过前 ${resumeFromIndex} 个地域大区，从"亚太"开始`);
        }

        for (let i = startIndex; i < regionStructure.regionGroups.length; i++) {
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
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > div > div:nth-of-type(1) > div:nth-of-type(1) > ul > li > div',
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
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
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
   * 🔧 修改：在"亚太"大区中，从"雅加达"开始，跳过"新加坡"（恢复模式）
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

      // 🔧 恢复模式：在"亚太"大区中，从"雅加达"开始
      let startIndex = 0;
      if (this.state.currentRegionGroup.includes('亚太')) {
        const resumeFromIndex = regions.findIndex(r => r.includes('雅加达'));
        if (resumeFromIndex >= 0) {
          startIndex = resumeFromIndex;
          this.log(`⏭️ 恢复模式：在亚太大区中，跳过前 ${resumeFromIndex} 个地域，从"雅加达"开始`);
        }
      }

      for (let i = startIndex; i < regions.length; i++) {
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
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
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

      const regions = elements.map((element: any) => this.filterMarketingTags(element.text));

      // 按坐标排序
      const regionsWithCoords = elements.map((element: any) => ({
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
    this.log(`🌍 第3层：开始爬取地域: ${region.name}`);

    this.state.currentRegion = region.name;

    const regionSwitchSuccess = await this.switchToRegion(region);
    if (!regionSwitchSuccess) {
      this.log(`❌ 切换到地域失败: ${region.name}`);
      return;
    }

    this.log(`✅ 成功切换到${region.name}地域`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 10000));

    // 处理可用区（第4层）
    await this.discoverAndProcessAvailabilityZones();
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
   * 第4层：发现并处理所有可用区
   * 🔧 修改：在"雅加达"地域中，从"雅加达一区"开始（恢复模式）
   */
  private async discoverAndProcessAvailabilityZones(): Promise<void> {
    this.log('🏢 第4层：发现所有可用区');

    try {
      const zones = await this.discoverAvailabilityZonesInOrder();

      if (zones.length === 0) {
        this.log('⚠️ 未发现任何可用区，跳过此地域');
        return;
      }

      this.log(`✅ 发现可用区: ${zones.join(' → ')}`);

      // 🔧 恢复模式：在"雅加达"地域中，从"雅加达一区"开始
      let startIndex = 0;
      if (this.state.currentRegion.includes('雅加达')) {
        const resumeFromIndex = zones.findIndex(z => z.includes('雅加达一区'));
        if (resumeFromIndex >= 0) {
          startIndex = resumeFromIndex;
          this.log(`⏭️ 恢复模式：在雅加达地域中，跳过前 ${resumeFromIndex} 个可用区，从"雅加达一区"开始`);
        }
      }

      for (let i = startIndex; i < zones.length; i++) {
        const zone = zones[i]!;
        this.log(`🏢 处理第${i + 1}/${zones.length}个可用区: ${zone}`);
        await this.processAvailabilityZone(zone);
      }

      this.log(`✅ 完成所有 ${zones.length} 个可用区的处理`);
    } catch (error) {
      this.log(`❌ 发现可用区时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有可用区
   */
  private async discoverAvailabilityZonesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位可用区选择区域');

    try {
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(3) > div:nth-of-type(2) > div:nth-of-type(1) > div > button > div',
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

      let zoneElements = elements;

      // 🔧 修改：过滤掉不可点击的可用区（禁用状态）
      // 原因：某些可用区按钮处于禁用状态（如售罄），不能点击
      const disabledZones: string[] = [];
      zoneElements = zoneElements.filter((element: any) => {
        // 检查是否包含 disabled 属性或 is-disabled class
        const isDisabled = element.selector?.includes('disabled') ||
                          element.selector?.includes('is-disabled') ||
                          element.text?.includes('售罄');

        if (isDisabled) {
          const zoneName = this.filterMarketingTags(element.text);
          disabledZones.push(zoneName);
          this.log(`⚠️ 跳过不可用的可用区: ${zoneName}（原因：售罄/禁用）`);
          return false;
        }
        return true;
      });

      // 过滤掉营销按钮
      zoneElements = zoneElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      zoneElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedZones = zoneElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的可用区: ${orderedZones.join(' → ')}`);
      if (disabledZones.length > 0) {
        this.log(`📋 被跳过的不可用区: ${disabledZones.join(' → ')}`);
      }

      return orderedZones;
    } catch (error) {
      this.log(`❌ 发现可用区时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个可用区
   */
  private async processAvailabilityZone(zone: string): Promise<void> {
    this.log(`🏢 开始处理可用区: ${zone}`);
    this.state.currentAvailabilityZone = zone;

    const clickResult = await this.switchToAvailabilityZone(zone);
    if (!clickResult) {
      this.log(`❌ 无法点击可用区: ${zone}，跳过此可用区`);
      this.state.currentAvailabilityZone = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理实例架构（第5层）
    await this.discoverAndProcessInstanceArchitectures();
  }

  /**
   * 切换到指定可用区
   */
  private async switchToAvailabilityZone(zone: string): Promise<boolean> {
    this.log(`🖱️ 点击可用区: ${zone}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: zone
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到可用区按钮: ${zone}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到可用区元素: ${zone}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ 未找到可点击的可用区按钮: ${zone}`);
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
          this.log(`✅ 成功点击可用区: ${zone}`);
          return true;
        } else {
          this.log(`⚠️ 点击可用区失败: ${zone}`);
          return false;
        }
      },
      `切换可用区失败: ${zone}`
    );
  }

  /**
   * 第5层：发现并处理所有实例架构
   * 🔧 修改：在"雅加达一区"中，从"单节点"开始（恢复模式）
   */
  private async discoverAndProcessInstanceArchitectures(): Promise<void> {
    this.log('🏗️ 第5层：发现所有实例架构');

    try {
      const architectures = await this.discoverInstanceArchitecturesInOrder();

      if (architectures.length === 0) {
        this.log('⚠️ 未发现任何实例架构，跳过此可用区');
        return;
      }

      this.log(`✅ 发现实例架构: ${architectures.join(' → ')}`);

      // 🔧 恢复模式：在"雅加达一区"中，从"单节点"开始
      let startIndex = 0;
      if (this.state.currentAvailabilityZone.includes('雅加达一区')) {
        const resumeFromIndex = architectures.findIndex(a => a.includes('单节点'));
        if (resumeFromIndex >= 0) {
          startIndex = resumeFromIndex;
          this.log(`⏭️ 恢复模式：在雅加达一区中，跳过前 ${resumeFromIndex} 个实例架构，从"单节点"开始`);
        }
      }

      for (let i = startIndex; i < architectures.length; i++) {
        const architecture = architectures[i]!;
        this.log(`🏗️ 处理第${i + 1}/${architectures.length}个实例架构: ${architecture}`);
        await this.processInstanceArchitecture(architecture);
      }

      this.log(`✅ 完成所有 ${architectures.length} 个实例架构的处理`);
    } catch (error) {
      this.log(`❌ 发现实例架构时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有实例架构
   */
  private async discoverInstanceArchitecturesInOrder(): Promise<string[]> {
    this.log('🔍 精确定位实例架构选择区域');

    try {
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(4) > div:nth-of-type(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到实例架构按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到实例架构元素');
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

      this.log(`📋 按坐标顺序排列的实例架构: ${orderedArchitectures.join(' → ')}`);

      return orderedArchitectures;
    } catch (error) {
      this.log(`❌ 发现实例架构时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个实例架构
   */
  private async processInstanceArchitecture(architecture: string): Promise<void> {
    this.log(`🏗️ 开始处理实例架构: ${architecture}`);
    this.state.currentInstanceArchitecture = architecture;

    const clickResult = await this.switchToInstanceArchitecture(architecture);
    if (!clickResult) {
      this.log(`❌ 无法点击实例架构: ${architecture}，跳过此架构`);
      this.state.currentInstanceArchitecture = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理存储类型（第6层）
    await this.discoverAndProcessStorageTypes();
  }

  /**
   * 切换到指定实例架构
   */
  private async switchToInstanceArchitecture(architecture: string): Promise<boolean> {
    this.log(`🖱️ 点击实例架构: ${architecture}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: architecture
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到实例架构按钮: ${architecture}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到实例架构元素: ${architecture}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ 未找到可点击的实例架构按钮: ${architecture}`);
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
          this.log(`✅ 成功点击实例架构: ${architecture}`);
          return true;
        } else {
          this.log(`⚠️ 点击实例架构失败: ${architecture}`);
          return false;
        }
      },
      `切换实例架构失败: ${architecture}`
    );
  }

  /**
   * 第6层：发现并处理所有存储类型
   * 🔧 修改：在"单节点"架构中，从"SSD 云硬盘"开始（恢复模式）
   */
  private async discoverAndProcessStorageTypes(): Promise<void> {
    this.log('💾 第6层：发现所有存储类型');

    try {
      const storageTypes = await this.discoverStorageTypesInOrder();

      if (storageTypes.length === 0) {
        this.log('⚠️ 未发现任何存储类型，跳过此实例架构');
        return;
      }

      this.log(`✅ 发现存储类型: ${storageTypes.map(st => st.name).join(' → ')}`);

      // 🔧 恢复模式：在"单节点"架构中，从"SSD 云硬盘"开始
      let startIndex = 0;
      if (this.state.currentInstanceArchitecture.includes('单节点')) {
        const resumeFromIndex = storageTypes.findIndex(st => st.name.includes('SSD 云硬盘'));
        if (resumeFromIndex >= 0) {
          startIndex = resumeFromIndex;
          this.log(`⏭️ 恢复模式：在单节点架构中，跳过前 ${resumeFromIndex} 个存储类型，从"SSD 云硬盘"开始`);
        }
      }

      for (let i = startIndex; i < storageTypes.length; i++) {
        const storageType = storageTypes[i]!;
        this.log(`💾 处理第${i + 1}/${storageTypes.length}个存储类型: ${storageType.name}`);
        await this.processStorageType(storageType);
      }

      this.log(`✅ 完成所有 ${storageTypes.length} 个存储类型的处理`);
    } catch (error) {
      this.log(`❌ 发现存储类型时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有存储类型
   * 🔧 修改：返回包含 name、selector、coordinates 的对象数组，用于精确定位
   */
  private async discoverStorageTypesInOrder(): Promise<Array<{ name: string; selector: string; coordinates: any }>> {
    this.log('🔍 精确定位存储类型选择区域');

    try {
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(5) > div:nth-of-type(2) > div > button > div',
        includeCoordinates: true
      });

      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 未找到存储类型按钮');
        return [];
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到存储类型元素');
        return [];
      }

      let storageTypeElements = elements;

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

      this.log(`📋 按坐标顺序排列的存储类型: ${orderedStorageTypes.map(st => st.name).join(' → ')}`);

      return orderedStorageTypes;
    } catch (error) {
      this.log(`❌ 发现存储类型时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个存储类型
   * 🔧 修改：接收存储类型对象而不是字符串，包含 name、selector、coordinates
   */
  private async processStorageType(storageType: { name: string; selector: string; coordinates: any }): Promise<void> {
    this.log(`💾 开始处理存储类型: ${storageType.name}`);
    this.state.currentStorageType = storageType.name;

    const clickResult = await this.switchToStorageType(storageType);
    if (!clickResult) {
      this.log(`❌ 无法点击存储类型: ${storageType.name}，跳过此存储类型`);
      this.state.currentStorageType = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 发现并记录所有数据库版本（第7层 - 不点击，直接提取）
    await this.discoverAndRecordDatabaseVersions();
  }

  /**
   * 切换到指定存储类型
   * 🔧 修改：使用 CSS 选择器进行精确定位，避免模糊匹配导致的错误
   */
  private async switchToStorageType(storageType: { name: string; selector: string; coordinates: any }): Promise<boolean> {
    this.log(`🖱️ 点击存储类型: ${storageType.name}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 🔧 优先使用 CSS 选择器进行精确定位
        if (storageType.selector) {
          this.log(`📍 [主方式] 尝试通过CSS选择器点击存储类型: ${storageType.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            selector: storageType.selector,
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [主方式成功] 通过CSS选择器成功点击存储类型: ${storageType.name}`);
            return true;
          } else {
            this.log(`⚠️ [主方式失败] 通过CSS选择器点击失败，尝试备用方式`);
          }
        }

        // 🔧 备用方案：使用坐标进行点击
        if (storageType.coordinates && this.validateCoordinates(storageType.coordinates)) {
          this.log(`📍 [备用方式] 尝试通过坐标点击存储类型: ${storageType.name}`);
          const clickResult = await this.callChromeMCPTool('chrome_click_element', {
            coordinates: {
              x: storageType.coordinates.x,
              y: storageType.coordinates.y
            },
            waitForNavigation: false,
            timeout: 5000
          });

          if (clickResult.success) {
            this.log(`✅ [备用方式成功] 通过坐标成功点击存储类型: ${storageType.name}`);
            return true;
          } else {
            this.log(`⚠️ [备用方式失败] 通过坐标点击失败`);
          }
        }

        this.log(`❌ 无法点击存储类型: ${storageType.name}（选择器和坐标都失败）`);
        return false;
      },
      `切换存储类型失败: ${storageType.name}`
    );
  }

  /**
   * 第7层：发现并记录所有数据库版本（不点击，直接提取）
   * 🔧 修改：在"SSD 云硬盘"中，从"SQL Server 2012 Enterprise"开始（恢复模式）
   */
  private async discoverAndRecordDatabaseVersions(): Promise<void> {
    this.log('📦 第7层：发现所有数据库版本（不点击，直接提取）');

    try {
      const versions = await this.discoverDatabaseVersionsInOrder();

      if (versions.length === 0) {
        this.log('⚠️ 未发现任何数据库版本，跳过此存储类型');
        return;
      }

      this.log(`✅ 发现数据库版本: ${versions.join(' → ')}`);

      // 🔧 恢复模式：在"SSD 云硬盘"中，从"SQL Server 2012 Enterprise"开始
      let startIndex = 0;
      if (this.state.currentStorageType.includes('SSD 云硬盘')) {
        const resumeFromIndex = versions.findIndex(v => v.includes('SQL Server 2012'));
        if (resumeFromIndex >= 0) {
          startIndex = resumeFromIndex;
          this.log(`⏭️ 恢复模式：在SSD 云硬盘中，跳过前 ${resumeFromIndex} 个数据库版本，从"SQL Server 2012 Enterprise"开始`);
        }
      }

      // 对每个版本记录一条数据
      for (let i = startIndex; i < versions.length; i++) {
        const version = versions[i]!;
        this.log(`📦 处理第${i + 1}/${versions.length}个数据库版本: ${version}`);
        this.state.currentDatabaseVersion = version;
        await this.recordProductData();
      }

      this.log(`✅ 完成所有 ${versions.length} 个数据库版本的记录`);
    } catch (error) {
      this.log(`❌ 发现数据库版本时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有数据库版本（不点击）
   */
  private async discoverDatabaseVersionsInOrder(): Promise<string[]> {
    this.log('🔍 精确定位数据库版本选择区域');

    try {
      // 注意：此选择器需要根据 SQL Server 页面的实际 DOM 结构调整
      const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > section > section:nth-of-type(2) > div > div > div > div:nth-of-type(3) > div > div:nth-of-type(2) > div > div:nth-of-type(6) > div:nth-of-type(2) > div:nth-of-type(1) > button > div',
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

      let versionElements = elements;

      // 过滤掉营销按钮
      versionElements = versionElements.filter((element: any) => {
        const text = element.text.trim();
        return !this.MARKETING_BUTTONS_TO_FILTER.some(filterText =>
          text === filterText || text.includes(filterText)
        );
      });

      // 按坐标排序
      versionElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedVersions = versionElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的数据库版本: ${orderedVersions.join(' → ')}`);

      return orderedVersions;
    } catch (error) {
      this.log(`❌ 发现数据库版本时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 记录产品数据
   */
  private async recordProductData(): Promise<void> {
    try {
      const data: ScrapedData = {
        productCategory: '关系型数据库',
        productSubCategory: '云数据库 SQL Server',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/sqlserver',
        regionGroup: this.state.currentRegionGroup,
        region: this.state.currentRegion,
        billingMode: this.state.currentBillingMode.substring(0, 4),
        productName: `${this.state.currentDatabaseVersion}-${this.state.currentInstanceArchitecture}-${this.state.currentStorageType}-独享型`,
        regionId: '',
        availabilityZone: this.state.currentAvailabilityZone,
        instanceArchitecture: this.state.currentInstanceArchitecture,
        storageType: this.state.currentStorageType,
        databaseVersion: this.state.currentDatabaseVersion,
        instanceType: '独享型',
        product_Cat_1: this.state.currentDatabaseVersion,
        product_Cat_2: `${this.state.currentInstanceArchitecture}-${this.state.currentStorageType}`,
        verified: true,
        timestamp: new Date().toISOString()
      };

      // 🔧 修改：在添加前检查去重，避免重复数据被添加到数组
      // 去重依据：以下 9 个字段的组合必须唯一
      const deduplicationKey = `${data.productCategory}|${data.productSubCategory}|${data.site}|${data.billingMode}|${data.regionGroup}|${data.region}|${data.instanceArchitecture}|${data.storageType}|${data.databaseVersion}`;

      // 检查是否已存在相同的去重键
      const isDuplicate = this.scrapedData.some(existingData => {
        const existingKey = `${existingData.productCategory}|${existingData.productSubCategory}|${existingData.site}|${existingData.billingMode}|${existingData.regionGroup}|${existingData.region}|${existingData.instanceArchitecture}|${existingData.storageType}|${existingData.databaseVersion}`;
        return existingKey === deduplicationKey;
      });

      if (isDuplicate) {
        this.log(`⚠️ 检测到重复数据，跳过记录: ${data.productName}`);
        return;
      }

      // 数据不重复，添加到数组并写入文件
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
    this.log('2. 产品子类: 云数据库 SQL Server（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: 目标页面URL（固定值）');
    this.log('5. 地域大区: 从页面交互获取的实际地域大区名称');
    this.log('6. 具体地域: 从页面交互获取的实际地域名称');
    this.log('7. 计费模式: 从页面交互获取的实际计费模式名称（前4字符）');
    this.log('8. 可用区: 从页面交互获取的实际可用区名称');
    this.log('9. 实例架构: 从页面交互获取的实际实例架构名称');
    this.log('10. 存储类型: 从页面交互获取的实际存储类型名称');
    this.log('11. 数据库版本: 从页面交互获取的实际数据库版本名称');
    this.log('12. 实例类型: 固定值"独享型"');
    this.log('13. 产品名称: 格式为"{数据库版本}-{实例架构}-{存储类型}-独享型"');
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
      this.log(`   可用区: ${data.availabilityZone}`);
      this.log(`   实例架构: ${data.instanceArchitecture}`);
      this.log(`   存储类型: ${data.storageType}`);
      this.log(`   数据库版本: ${data.databaseVersion}`);
      this.log(`   实例类型: ${data.instanceType}`);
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

      // 🔧 去重逻辑：对 filteredData 进行去重处理
      // 去重依据：以下 9 个字段的组合必须唯一
      // 1. productCategory（产品大类）
      // 2. productSubCategory（产品子类）
      // 3. site（站点）
      // 4. billingMode（计费模式）
      // 5. regionGroup（地域大区）
      // 6. region（地域）
      // 7. instanceArchitecture（实例架构）
      // 8. storageType（存储类型）
      // 9. databaseVersion（数据库版本）
      // 注意：availabilityZone（可用区）字段不参与去重判断

      const beforeDeduplicateCount = filteredData.length;
      const deduplicatedMap = new Map<string, ScrapedData>();

      for (const data of filteredData) {
        // 生成去重 key（基于 9 个字段的组合）
        const deduplicationKey = `${data.productCategory}|${data.productSubCategory}|${data.site}|${data.billingMode}|${data.regionGroup}|${data.region}|${data.instanceArchitecture}|${data.storageType}|${data.databaseVersion}`;

        // 如果 key 不存在，则添加此记录（保留第一次出现的记录）
        if (!deduplicatedMap.has(deduplicationKey)) {
          deduplicatedMap.set(deduplicationKey, data);
        }
      }

      // 将去重后的数据替换原数据
      const deduplicatedData = Array.from(deduplicatedMap.values());
      const afterDeduplicateCount = deduplicatedData.length;
      const removedCount = beforeDeduplicateCount - afterDeduplicateCount;

      this.log(`📊 数据库保存前去重: 去重前 ${beforeDeduplicateCount} 条，去重后 ${afterDeduplicateCount} 条`);
      if (removedCount > 0) {
        this.log(`🗑️ 已移除 ${removedCount} 条重复数据`);
      } else {
        this.log(`✅ 未发现重复数据`);
      }

      // 转换为数据库格式
      const databaseData: TencentCloudData[] = deduplicatedData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: data.regionGroup,
        region: data.region,
        zone: '随机可用区',

        // product_Cat.1: 数据库版本
        'product_Cat.1': data.product_Cat_1,

        // product_Cat.2: 实例架构 + "-" + 存储类型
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
if (process.argv[1] && process.argv[1].includes('SQL Server-international-scraper')) {
  const scraper = new SQLServerScraper();
  scraper.run().catch(console.error);
}

export { SQLServerScraper };
