#!/usr/bin/env node

/**
 * 腾讯云国际站TDSQL-C-ACluster爬虫 - 2层嵌套结构数据爬取系统
 *
 * 目标站点：腾讯云国际站 (buy.tencentcloud.com)
 *
 * 执行流程：
 * 实例形态 → 地域 → 计费模式
 * 
 * 两层结构：
 * 1. 计费模式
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
  instanceForm: string;
  product_Cat_1: string;
  product_Cat_2: string;
  verified: boolean;
  coordinates?: { x: number; y: number };
  timestamp: string;
}

interface ProcessingState {
  currentInstanceForm: string;
  currentRegion: string;
  currentBillingMode: string;
  processedElements: Set<string>;
}

interface ChromeMCPResult {
  success: boolean;
  data?: any;
  error?: string;
}

class TDSQLCAClusterScraper {
  private scrapedData: ScrapedData[] = [];
  private state: ProcessingState = {
    currentInstanceForm: '',
    currentRegion: '',
    currentBillingMode: '',
    processedElements: new Set()
  };

  // 实时数据记录相关属性
  private outputTimestamp: string;
  private jsonFilePath: string;
  private csvFilePath: string;
  private csvHeaderWritten: boolean = false;

  // 需要过滤掉的"全部"选项和营销类按钮
  private readonly MARKETING_BUTTONS_TO_FILTER = [
    '全部计费模式',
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
    this.jsonFilePath = path.join(outputDir, `TDSQL-C-ACluster-international-scrape-${this.outputTimestamp}.json`);
    this.csvFilePath = path.join(outputDir, `TDSQL-C-ACluster-international-scrape-${this.outputTimestamp}.csv`);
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
      this.log('🚀 TDSQL-C-ACluster国际站爬虫启动');
      this.log(`📍 目标URL: https://buy.tencentcloud.com/cynosdb?product=libraCluster`);

      // 导航到页面
      await this.navigateToPage();

      // 发现并处理实例形态
      await this.discoverAndProcessInstanceForms();

      // 输出结果
      this.outputStructuredData();

      // 保存到数据库
      await this.saveDataToDatabase();

      this.log('✅ TDSQL-C-ACluster爬虫执行完成');
    } catch (error) {
      this.log(`❌ 爬虫执行失败: ${error}`);
      throw error;
    }
  }

  /**
   * 导航到目标页面
   */
  private async navigateToPage(): Promise<void> {
    this.log('📍 导航到TDSQL-C-ACluster购买页面');

    const targetUrl = 'https://buy.tencentcloud.com/cynosdb?product=libraCluster';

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

        // 确认在TDSQL-C页面
        if (parsedContent.url && parsedContent.url.includes('cynosdb')) {
          this.log('✅ 确认在TDSQL-C-ACluster页面，准备开始爬取');
        } else {
          this.log('⚠️ 页面可能未正确加载到TDSQL-C-ACluster页面');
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

      const mcpServerPath = '/Users/beryl/Library/pnpm/global/5/node_modules/mcp-chrome-bridge/dist/mcp/mcp-server-stdio.js';

      const result = execSync(`echo '${JSON.stringify(mcpMessage)}' | node ${mcpServerPath}`, {
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        stdio: 'pipe'
      });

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
   * 解析Chrome MCP元素数据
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

      if (data && typeof data === 'object') {
        if (data.content && Array.isArray(data.content)) {
          for (const item of data.content) {
            if (item.type === 'text' && typeof item.text === 'string') {
              try {
                return JSON.parse(item.text);
              } catch (e) {
                continue;
              }
            }
          }
        }
      }

      return data;
    } catch (error) {
      this.log(`⚠️ 数据解析失败: ${error}`);
      return null;
    }
  }

  /**
   * 提取元素数组
   */
  private extractElements(parsedData: any): any[] {
    if (!parsedData) return [];
    if (Array.isArray(parsedData)) return parsedData;
    if (parsedData.elements && Array.isArray(parsedData.elements)) return parsedData.elements;

    // 处理嵌套的 data.content 结构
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
   * 过滤营销标签（增强版，包含"NEW"后缀）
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
    // 新增：过滤"NEW"后缀
    cleanText = cleanText.replace(/\s*NEW\s*/g, '');
    return cleanText.trim();
  }

  /**
   * 实时记录数据
   */
  private async recordDataRealTime(data: ScrapedData): Promise<void> {
    try {
      // 记录到JSON文件
      this.scrapedData.push(data);
      fs.appendFileSync(this.jsonFilePath, JSON.stringify(data) + '\n');

      // 记录到CSV文件
      if (!this.csvHeaderWritten) {
        const headers = Object.keys(data).join(',');
        fs.appendFileSync(this.csvFilePath, headers + '\n');
        this.csvHeaderWritten = true;
      }

      const values = Object.values(data).map(v => {
        const str = String(v);
        return str.includes(',') ? `"${str}"` : str;
      }).join(',');
      fs.appendFileSync(this.csvFilePath, values + '\n');
    } catch (error) {
      this.log(`⚠️ 实时记录数据失败: ${error}`);
    }
  }

  /**
   * 第1层：发现并处理所有实例形态
   */
  private async discoverAndProcessInstanceForms(): Promise<void> {
    this.log('🎯 第1层：发现所有实例形态');

    try {
      const instanceForms = await this.discoverInstanceFormsInOrder();

      if (instanceForms.length === 0) {
        this.log('⚠️ 未发现任何实例形态，程序停止');
        return;
      }

      const cleanTexts = instanceForms.map(f => f.cleanText);
      this.log(`✅ 发现实例形态: ${cleanTexts.join(' → ')}`);

      for (let i = 0; i < instanceForms.length; i++) {
        const instanceForm = instanceForms[i]!;
        this.log(`🎯 处理第${i + 1}/${instanceForms.length}个实例形态: ${instanceForm.cleanText}`);
        await this.processInstanceForm(instanceForm);
      }

      this.log(`✅ 完成所有 ${instanceForms.length} 个实例形态的处理`);
    } catch (error) {
      this.log(`❌ 发现实例形态时发生错误: ${error}`);
      throw error;
    }
  }

  /**
   * 按页面显示顺序发现所有实例形态
   * 返回包含原始文本、过滤后文本和坐标的对象数组
   */
  private async discoverInstanceFormsInOrder(): Promise<Array<{ originalText: string; cleanText: string; coordinates: { x: number; y: number } }>> {
    this.log('🔍 获取实例形态按钮');

    try {
      // 从 XPath 转换的精确 CSS 选择器（ACluster 页面）：
      // /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div/div[1]/div[2]/div[1]/div[2]/div[1]/button/div
      const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(1) > button > div';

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
        this.log('⚠️ 精确选择器未找到实例形态，尝试文本查询...');

        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: 'Serverless|独享集群|标准集群',
          includeCoordinates: true
        });

        this.log(`📍 [调试] 文本查询调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);

        if (elementsResult.success && elementsResult.data) {
          this.log('✅ 使用文本查询找到实例形态');
        } else {
          this.log('⚠️ 未找到实例形态按钮');
          return [];
        }
      } else {
        this.log('✅ 使用精确选择器找到实例形态');
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);
      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到实例形态元素');
        return [];
      }

      // ✅ 第一层保护：检查 isInteractive 字段
      this.log('🛡️ 第一层保护：检查元素可交互性（isInteractive 字段）');
      const interactiveElements = elements.filter((element: any) => {
        // 增强检查：isInteractive 必须明确为 true
        const isInteractive = element.isInteractive === true;
        if (!isInteractive) {
          this.log(`⏭️ [第一层保护] 跳过不可交互的实例形态按钮: ${element.text}（isInteractive: ${element.isInteractive}）`);
        }
        return isInteractive;
      });

      if (interactiveElements.length === 0) {
        this.log('⚠️ 未找到可交互的实例形态按钮（所有按钮都是 disabled）');
        return [];
      }

      // ✅ 第二层保护：硬编码规则，直接跳过名称包含"Serverless"的选项
      this.log('🛡️ 第二层保护：文本匹配过滤（跳过 Serverless）');
      const filteredByText = interactiveElements.filter((element: any) => {
        const hasServerless = element.text.includes('Serverless');
        if (hasServerless) {
          this.log(`⏭️ [第二层保护] 跳过包含"Serverless"的实例形态按钮: ${element.text}`);
        }
        return !hasServerless;
      });

      if (filteredByText.length === 0) {
        this.log('⚠️ 经过双重过滤后，未找到任何实例形态（所有选项都被过滤）');
        return [];
      }

      const instanceForms = filteredByText.map((element: any) => ({
        originalText: element.text,
        cleanText: this.filterMarketingTags(element.text),
        coordinates: element.coordinates
      }));

      // 按坐标排序
      instanceForms.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedCleanTexts = instanceForms.map((im: any) => im.cleanText);
      this.log(`✅ 发现实例形态（已通过双重保护过滤）: ${orderedCleanTexts.join(' → ')}`);

      return instanceForms;
    } catch (error) {
      this.log(`❌ 发现实例形态时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个实例形态
   */
  private async processInstanceForm(instanceForm: { originalText: string; cleanText: string; coordinates: { x: number; y: number } }): Promise<void> {
    this.log(`🎯 开始处理实例形态: ${instanceForm.cleanText}`);
    this.state.currentInstanceForm = instanceForm.cleanText;

    const switchSuccess = await this.switchToInstanceForm(instanceForm.cleanText, instanceForm.originalText, instanceForm.coordinates);
    if (!switchSuccess) {
      this.log(`❌ 切换到实例形态失败: ${instanceForm.cleanText}`);
      return;
    }

    this.log(`✅ 成功切换到实例形态: ${instanceForm.cleanText}`);

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理地域
    await this.discoverAndProcessRegions();
  }

  /**
   * 切换到指定实例形态
   * 主方式：直接使用坐标点击
   * 备选方式：使用原始文本查询后坐标点击
   */
  private async switchToInstanceForm(cleanText: string, originalText: string, coordinates: { x: number; y: number }): Promise<boolean> {
    this.log(`🖱️ 点击实例形态: ${cleanText}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        // 主方式：直接使用坐标点击
        this.log(`📍 [主方式] 尝试通过坐标点击实例形态: ${cleanText}`);
        this.log(`📍 坐标: (x: ${coordinates.x}, y: ${coordinates.y})`);

        const coordinateClickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: coordinates.x,
            y: coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (coordinateClickResult.success) {
          this.log(`✅ [主方式成功] 通过坐标成功点击实例形态: ${cleanText}`);
          return true;
        }

        this.log(`⚠️ [主方式失败] 坐标点击失败，切换到备选方式...`);

        // 备选方式：使用原始文本查询后坐标点击
        this.log(`📍 [备选方式] 尝试通过原始文本查询点击实例形态: ${originalText}`);

        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: originalText,
          includeCoordinates: true
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ [备选方式] 未找到实例形态按钮: ${originalText}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ [备选方式] 未找到实例形态元素: ${originalText}`);
          return false;
        }

        const targetButton = elements[0];
        if (!targetButton || !targetButton.coordinates) {
          this.log(`⚠️ [备选方式] 未找到可点击的实例形态按钮: ${originalText}`);
          return false;
        }

        // ✅ 方案C第2步：在切换阶段检查 isInteractive
        if (targetButton.isInteractive === false) {
          this.log(`⚠️ [备选方式] 实例形态不可点击（disabled 状态），跳过: ${originalText}`);
          return false;
        }

        this.log(`📍 [备选方式] 通过坐标点击 (x: ${targetButton.coordinates.x}, y: ${targetButton.coordinates.y})`);

        const backupCoordinateClickResult = await this.callChromeMCPTool('chrome_click_element', {
          coordinates: {
            x: targetButton.coordinates.x,
            y: targetButton.coordinates.y
          },
          waitForNavigation: false,
          timeout: 5000
        });

        if (backupCoordinateClickResult.success) {
          this.log(`✅ [备选方式成功] 通过坐标成功点击实例形态: ${cleanText}`);
          return true;
        } else {
          this.log(`⚠️ [备选方式失败] 坐标点击失败`);
          return false;
        }
      },
      `切换实例形态失败: ${cleanText}`
    );
  }

  /**
   * 第2层：发现并处理所有地域
   */
  private async discoverAndProcessRegions(): Promise<void> {
    this.log('🌍 第2层：发现所有地域');

    try {
      const regions = await this.discoverRegionsInOrder();

      if (regions.length === 0) {
        this.log('⚠️ 未发现任何地域，跳过此实例形态');
        return;
      }

      this.log(`✅ 发现地域: ${regions.join(' → ')}`);

      for (let i = 0; i < regions.length; i++) {
        const region = regions[i]!;

        // 跳过"全部地域"选项
        if (region === '全部地域') {
          this.log(`⏭️ 跳过"全部地域"选项`);
          continue;
        }

        this.log(`🌍 处理第${i + 1}/${regions.length}个地域: ${region}`);
        await this.processRegion(region);
      }

      this.log(`✅ 完成所有地域的处理`);
    } catch (error) {
      this.log(`❌ 发现地域时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有地域
   */
  private async discoverRegionsInOrder(): Promise<string[]> {
    this.log('🔍 获取地域按钮');

    try {
      // 从 XPath 转换的精确 CSS 选择器（ACluster 页面）：
      // /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div/div[1]/div[2]/div[3]/div[2]/div/button/div
      const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(3) > div:nth-of-type(2) > div > button > div';

      this.log(`📍 尝试使用CSS选择器: ${preciseSelector}`);

      let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: preciseSelector,
        includeCoordinates: true
      });

      this.log(`📍 [调试] 精确选择器调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);

      // 如果精确选择器失败，尝试文本查询
      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 精确选择器未找到地域，尝试文本查询...');

        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '广州|上海|北京|中国香港|新加坡|硅谷|成都|法兰克福|首尔|重庆|弗吉尼亚|曼谷|东京|南京|雅加达|圣保罗',
          includeCoordinates: true
        });

        this.log(`📍 [调试] 文本查询调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);

        if (elementsResult.success && elementsResult.data) {
          this.log('✅ 使用文本查询找到地域');
        } else {
          this.log('⚠️ 未找到地域按钮');
          return [];
        }
      } else {
        this.log('✅ 使用精确选择器找到地域');
      }

      const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
      const elements = this.extractElements(parsedData);

      if (!elements || elements.length === 0) {
        this.log('⚠️ 未找到地域元素');
        return [];
      }

      const regionElements = elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .filter((el: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(el.text));

      // 按坐标排序
      regionElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedRegions = regionElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的地域: ${orderedRegions.join(' → ')}`);

      return orderedRegions;
    } catch (error) {
      this.log(`❌ 发现地域时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个地域
   */
  private async processRegion(region: string): Promise<void> {
    this.log(`🌍 开始处理地域: ${region}`);
    this.state.currentRegion = region;

    const clickResult = await this.switchToRegion(region);
    if (!clickResult) {
      this.log(`❌ 无法点击地域: ${region}，跳过此地域`);
      this.state.currentRegion = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 处理计费模式（第3层，也是最后一层）
    await this.discoverAndProcessBillingModes();
  }

  /**
   * 切换到指定地域
   */
  private async switchToRegion(region: string): Promise<boolean> {
    this.log(`🖱️ 点击地域: ${region}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: region
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到地域按钮: ${region}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到地域元素: ${region}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === region && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === region);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的地域按钮: ${region}`);
          return false;
        }

        // 检查元素是否可交互
        if (!targetButton.isInteractive) {
          this.log(`⚠️ 地域不可点击，跳过: ${region}`);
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
          this.log(`✅ 成功点击地域: ${region}`);
          return true;
        } else {
          this.log(`⚠️ 点击地域失败: ${region}`);
          return false;
        }
      },
      `切换地域失败: ${region}`
    );
  }

  /**
   * 第3层（最后一层）：发现并处理所有计费模式
   */
  private async discoverAndProcessBillingModes(): Promise<void> {
    this.log('💰 第3层（最后一层）：发现所有计费模式');

    try {
      const billingModes = await this.discoverBillingModesInOrder();

      if (billingModes.length === 0) {
        this.log('⚠️ 未发现任何计费模式，跳过此地域');
        return;
      }

      this.log(`✅ 发现计费模式: ${billingModes.join(' → ')}`);

      for (let i = 0; i < billingModes.length; i++) {
        const billingMode = billingModes[i]!;

        // 跳过"全部计费模式"选项
        if (billingMode === '全部计费模式') {
          this.log(`⏭️ 跳过"全部计费模式"选项`);
          continue;
        }

        this.log(`💰 处理第${i + 1}/${billingModes.length}个计费模式: ${billingMode}`);
        await this.processBillingMode(billingMode);
      }

      this.log(`✅ 完成所有计费模式的处理`);
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
    }
  }

  /**
   * 按页面显示顺序发现所有计费模式
   */
  private async discoverBillingModesInOrder(): Promise<string[]> {
    this.log('🔍 获取计费模式按钮');

    try {
      // 从 XPath 转换的精确 CSS 选择器（ACluster 页面）：
      // /html/body/div[2]/div[1]/div[2]/div/div/div/section/section[2]/div/div/div/div/div/div[2]/div[2]/div[1]/div[2]/div/button/div
      const preciseSelector = 'html > body > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > div > div > section > section:nth-of-type(2) > div > div > div > div > div > div:nth-of-type(2) > div:nth-of-type(2) > div:nth-of-type(1) > div:nth-of-type(2) > div > button > div';

      this.log(`📍 尝试使用CSS选择器: ${preciseSelector}`);

      let elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
        selector: preciseSelector,
        includeCoordinates: true
      });

      this.log(`📍 [调试] 精确选择器调用结果 - success: ${elementsResult.success}, data 类型: ${typeof elementsResult.data}`);

      // 如果精确选择器失败，尝试文本查询
      if (!elementsResult.success || !elementsResult.data) {
        this.log('⚠️ 精确选择器未找到计费模式，尝试文本查询...');

        elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: '包年包月|按量计费|按需计费',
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

      const billingModeElements = elements
        .filter((el: any) => el.text && el.text.trim().length > 0)
        .filter((el: any) => !this.MARKETING_BUTTONS_TO_FILTER.includes(el.text));

      // 按坐标排序
      billingModeElements.sort((a: any, b: any) => {
        const yDiff = a.coordinates.y - b.coordinates.y;
        if (Math.abs(yDiff) > 10) {
          return yDiff;
        }
        return a.coordinates.x - b.coordinates.x;
      });

      const orderedBillingModes = billingModeElements
        .map((element: any) => this.filterMarketingTags(element.text))
        .filter((text: string) => text && text.trim().length > 0);

      this.log(`📋 按坐标顺序排列的计费模式: ${orderedBillingModes.join(' → ')}`);

      return orderedBillingModes;
    } catch (error) {
      this.log(`❌ 发现计费模式时发生错误: ${error}`);
      return [];
    }
  }

  /**
   * 处理单个计费模式
   */
  private async processBillingMode(billingMode: string): Promise<void> {
    this.log(`💰 开始处理计费模式: ${billingMode}`);
    this.state.currentBillingMode = billingMode;

    const clickResult = await this.switchToBillingMode(billingMode);
    if (!clickResult) {
      this.log(`❌ 无法点击计费模式: ${billingMode}，跳过此计费模式`);
      this.state.currentBillingMode = '';
      return;
    }

    // 等待页面响应
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 记录数据（ACluster只有计费模式一层，无需继续深入）
    await this.recordProductData();
  }

  /**
   * 切换到指定计费模式
   */
  private async switchToBillingMode(billingMode: string): Promise<boolean> {
    this.log(`🖱️ 点击计费模式: ${billingMode}`);

    return await this.executeWithBooleanErrorHandling(
      async () => {
        const elementsResult = await this.callChromeMCPTool('chrome_get_interactive_elements', {
          textQuery: billingMode
        });

        if (!elementsResult.success || !elementsResult.data) {
          this.log(`⚠️ 未找到计费模式按钮: ${billingMode}`);
          return false;
        }

        const parsedData = this.parseChromeMCPElementsData(elementsResult.data);
        const elements = this.extractElements(parsedData);
        if (!elements || elements.length === 0) {
          this.log(`⚠️ 未找到计费模式元素: ${billingMode}`);
          return false;
        }

        let targetButton = elements.find((el: any) =>
          el.text === billingMode && el.isInteractive &&
          (el.type === 'button' || el.selector.includes('button'))
        );

        if (!targetButton) {
          targetButton = parsedData.elements.find((el: any) => el.text === billingMode);
        }

        if (!targetButton) {
          this.log(`⚠️ 未找到可点击的计费模式按钮: ${billingMode}`);
          return false;
        }

        // 检查元素是否可交互
        if (!targetButton.isInteractive) {
          this.log(`⚠️ 计费模式不可点击，跳过: ${billingMode}`);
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
          this.log(`✅ 成功点击计费模式: ${billingMode}`);
          return true;
        } else {
          this.log(`⚠️ 点击计费模式失败: ${billingMode}`);
          return false;
        }
      },
      `切换计费模式失败: ${billingMode}`
    );
  }

  /**
   * 记录完整的产品数据
   * ACluster格式：分析集群-{实例形态}-通用型
   */
  private async recordProductData(): Promise<void> {
    this.log('📝 记录产品数据');

    try {
      // 生成产品名称：分析集群-{实例形态}-通用型
      const productName = `分析集群-${this.state.currentInstanceForm}-通用型`;

      // 生成product_Cat.1：分析集群（固定值）
      const product_Cat_1 = `分析集群`;

      // 生成product_Cat.2：{实例形态}
      const product_Cat_2 = `${this.state.currentInstanceForm}`;

      const data: ScrapedData = {
        productCategory: '关系型数据库TDSQL',
        productSubCategory: '云原生数据库 TDSQL-C',
        site: '国际站',
        websiteUrl: 'https://buy.tencentcloud.com/cynosdb?product=libraCluster',
        region: this.state.currentRegion,
        billingMode: this.state.currentBillingMode,
        productName: productName,
        regionId: '',
        instanceForm: this.state.currentInstanceForm,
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
    this.log('1. 产品大类: 关系型数据库TDSQL（固定值）');
    this.log('2. 产品子类: 云原生数据库 TDSQL-C（固定值）');
    this.log('3. 站点: 国际站（固定值）');
    this.log('4. 网站链接: https://buy.tencentcloud.com/cynosdb?product=libraCluster（固定值）');
    this.log('5. 地域: 从页面交互获取的实际地域名称');
    this.log('6. 计费模式: 从页面交互获取的实际计费模式名称');
    this.log('7. 产品名称: 格式为"分析集群-{实例形态}-通用型"');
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

      // 转换为数据库格式
      const databaseData: TencentCloudData[] = filteredData.map((data: ScrapedData) => ({
        productCategory: data.productCategory,
        productSubCategory: data.productSubCategory,
        site: data.site,
        websiteUrl: data.websiteUrl,
        billingMode: data.billingMode,
        regiongroup: '', // TDSQL-C国际站不使用大区分组
        region: data.region,
        zone: '随机可用区',

        // product_Cat.1: 分析集群
        'product_Cat.1': data.product_Cat_1,

        // product_Cat.2: {实例形态}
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

// 如果直接运行此文件，则启动爬虫
if (process.argv[1] && process.argv[1].includes('TDSQL-C-ACluster-international-scraper')) {
  const scraper = new TDSQLCAClusterScraper();
  scraper.run().catch(console.error);
}

// 导出类
export { TDSQLCAClusterScraper };

