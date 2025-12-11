请保持现有的CVM爬取脚本不变。请复制CVM中国站爬虫代码，并将其重命名为`Lighthouse-scraper.ts`。

以下所有修改都针对新创建的`Lighthouse-scraper.ts`文件：

## 1. 产品信息配置
- **产品大类**：计算
- **产品子类**：轻量应用服务器  
- **站点**：中国站
- **目标页面URL**：`https://buy.cloud.tencent.com/lighthouse?blueprintType=APP_OS&blueprintOfficialId=lhbp-h13eoaqi&regionId=8&zone=ap-beijing-3&bundleId=bundle_rs_mc_med1_02&loginSet=AUTO`

## 2. 计费模式处理
- 完全删除计费模式的页面交互和爬取逻辑
- 在数据记录中，计费模式字段统一设置为固定值"包年包月"
- 不需要从页面获取计费模式相关数据

## 3. 地域爬取逻辑
- 保持地域爬取逻辑完全不变，包括：
  - 地域大区的获取
  - 具体地域的获取
  - 地域相关的页面交互逻辑

## 4. 产品规格爬取逻辑重构
- 将原有的三层嵌套结构（架构 → 实例族 → 类型）简化为单层结构
- 新的单层结构命名为"套餐类型"
- 爬取"套餐类型"选项的所有可选值
- 删除架构和实例族相关的爬取逻辑

## 5. 数据记录格式调整
- `产品名称`字段：直接使用"套餐类型"的爬取值填充
- `product_Cat.1`字段：设置为空值
- `product_Cat.2`字段：设置为空值
- 保持其他字段的原有逻辑不变

## 6. 命名规范统一
- 将脚本中所有包含"CVM"的变量名、函数名、注释等，统一替换为"Lighthouse"
- 确保文件名、类名、主要函数名都体现Lighthouse而非CVM
- 保持代码结构和逻辑的一致性

请确保新脚本能够正确访问指定的Lighthouse页面，并按照上述要求完成数据爬取。



**数据库操作相关方法具体移植要求：**
请将CDH爬虫中的数据库操作相关方法移植到THPC爬虫脚本中。基于我们之前的对话历史，您需要从CDH爬虫脚本(`/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/CDH-scraper.ts`)中提取特定的数据库操作方法，并将其适配到已创建的THPC爬虫脚本(`/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/THPC-scraper.ts`)中。

1. **需要移植的核心方法**：
   - `findLatestTimestampTable()` 方法：用于查找数据库中最新的时间戳数据表
   - 完整的 `saveDataToDatabase()` 方法：替换当前THPC爬虫中简化版的数据库保存方法
   - 任何与数据库表管理相关的辅助方法

2. **命名规范统一化**：
   - 将移植方法中所有"CDH"相关标识符替换为"THPC"
   - 将"专用宿主机"相关描述更新为"高性能计算平台-工作空间"
   - 日志输出消息中的产品名称要从CDH更新为THPC
   - 保持方法的核心业务逻辑和代码结构完全不变

3. **数据格式兼容性**：
   - 保持现有的数据格式转换逻辑不变：
   ```javascript
   const dbData: TencentCloudData[] = this.scrapedData.map((data: ScrapedData) => ({
     productCategory: data.productCategory,
     productSubCategory: data.productSubCategory,
     site: data.site,
     websiteUrl: data.websiteUrl,
     billingMode: data.billingMode,
     regiongroup: data.regionGroup || '默认地域组',
     region: data.region,
     zone: data.zone || '随机可用区',
     'product_Cat.1': data['product_Cat.1'] || '',
     'product_Cat.2': data['product_Cat.2'] || '',
     productName: data.productName,
     mark: '✅',
     timestamp: data.timestamp
   }));
   ```
   - 确保数据库schema兼容性，使用正确的数据库服务方法调用

4. **功能完整性保证**：
   - 保留CDH爬虫中的测试数据过滤逻辑（如果存在）
   - 保留完整的错误处理和异常捕获机制
   - 保留详细的日志输出，便于调试和监控
   - 确保移植后的方法与THPC爬虫现有代码架构完全兼容

5. **集成要求**：
   - 将移植的方法正确集成到THPCCompleteScraper类中
   - 确保方法调用链正确，特别是在主执行流程`run()`方法中的调用
   - 验证所有导入的依赖项和类型定义正确

**预期结果**：移植完成后，THPC爬虫应该具备与CDH爬虫相同的数据库操作能力，包括智能表管理、数据去重、错误恢复等高级功能。


<!-- **添加不可点击选项的跳过逻辑**
在CDH爬虫的地域和可用区选择逻辑中，在执行点击操作之前添加元素状态验证：
1. **验证时机**：在调用 `chrome_click_element` 点击地域或可用区按钮之前
2. **验证条件**：检查目标元素是否包含禁用状态的CSS类
   - 禁用状态标识：`class="tea-btn tea-btn--weak is-disabled"`
   - 或者包含 `is-disabled` 类的任何按钮元素
3. **验证方法**：
   - 使用 `chrome_get_interactive_elements` 获取元素信息
   - 检查返回的元素数据中的 `className` 或 `class` 属性
   - 判断是否包含 `is-disabled` 字符串
4. **处理逻辑**：
   - 如果元素包含 `is-disabled` 类：跳过该选项，记录日志，继续处理下一个选项
   - 如果元素不包含禁用类：正常执行点击操作
5. **适用范围**：
   - `discoverRegionsInOrder()` 方法中的地域选择
   - `discoverAvailabilityZonesInOrder()` 方法中的可用区选择
6. **日志记录**：当跳过禁用选项时，输出类似 `"⚠️ 跳过禁用的地域/可用区选项: [选项名称]"` 的日志信息

**目的**：避免点击不可用的地域或可用区选项，提高爬虫的稳定性和准确性。 -->



**中国站脚本修改成国际站脚本prompt**
请对CDH国际站爬虫脚本进行全面分析和配置修正，确保其正确处理国际站特定的配置要求。

**目标文件**: `backend/src/scrapers/CDH-international-scraper.ts`

**分析和修改要求**:

1. **URL配置验证**:
   - 检查目标页面URL是否正确设置为: `https://buy.tencentcloud.com/cdh?type=POSTPAID_BY_HOUR&rid=4&zone=null&goodsNum=1&period=1`
   - 验证URL中的域名是否为国际站域名 (`tencentcloud.com` 而非 `cloud.tencent.com`)

2. **文件命名规范**:
   - 验证所有输出文件（JSON、CSV、最终报告）的文件名是否包含"international"标识符
   - 检查文件命名模式是否与其他国际站爬虫保持一致
   - 确保输出文件能够与中国站文件明确区分

3. **数据库配置验证**:
   - 检查数据库操作中的站点参数是否正确传递为 `'international'`
   - 验证是否使用了正确的国际站数据库表/模式
   - 确认数据库查找和保存逻辑是否针对国际站进行了适配

4. **数据字段配置**:
   - 验证 `site` 字段是否正确设置为"国际站"或相应的国际站标识
   - 检查 `websiteUrl` 字段是否使用国际站URL
   - 确认所有数据记录都正确标记为国际站数据

**执行步骤**:

**第一阶段 - 分析阶段**:
1. 对当前 `CDH-international-scraper.ts` 实现进行详细代码审查
2. 与现有的中国站CDH爬虫 (`CDH-scraper.ts`) 进行对比分析
3. 参考代码库中其他国际站爬虫的实现模式（如Lighthouse国际站爬虫）
4. 识别所有需要修改的具体配置项和代码位置
5. 生成详细的问题清单和修改建议

**第二阶段 - 修改计划**:
1. 提供具体的代码修改方案，包括：
   - 需要修改的文件位置（行号）
   - 修改前后的代码对比
   - 修改原因和预期效果
2. 确保修改方案符合现有代码库的国际站处理标准
3. 验证修改不会影响现有功能的正常运行

**第三阶段 - 等待确认**:
- 在进行任何实际代码修改之前，等待用户对分析结果和修改计划的确认
- 准备回答关于修改方案的任何问题或澄清

**预期结果**:
确保CDH国际站爬虫完全符合国际站处理规范，能够正确爬取国际站数据并与中国站数据完全分离存储，同时遵循代码库中统一的国际站爬虫实现模式。




**国际站脚本改成中国站脚本prompt**
**任务：基于NAT国际站爬虫创建中国站爬虫脚本**

请执行以下操作：

**第一步：文件复制**
1. 复制文件 `/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/NAT-international-scraper.ts`
2. 将复制后的文件命名为 `NAT-scraper.ts`（移除文件名中的"international"）
3. 保存在相同目录下：`/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/`
4. **重要**：不要修改原始的 `NAT-international-scraper.ts` 文件

**第二步：修改配置（仅针对复制后的 `NAT-scraper.ts` 文件）**

请对新创建的中国站爬虫脚本进行以下配置修改：

1. **URL配置修改**:
   - 将目标页面URL修改为中国站地址：`https://buy.cloud.tencent.com/nat?vpcId=&rid=1`
   - 确认域名从 `tencentcloud.com`（国际站）改为 `cloud.tencent.com`（中国站）
   - 检查脚本中所有涉及URL的地方是否都已更新

2. **文件命名修改**:
   - 查找脚本中所有生成输出文件的代码（JSON文件、CSV文件、报告文件等）
   - 将文件名中的 "international" 字符串全部删除
   - 确保输出文件命名格式为：`NAT-[timestamp].[extension]` 或类似格式（不包含"international"）
   - 验证文件命名与其他中国站爬虫脚本保持一致的命名规范

3. **数据库配置修改**:
   - 查找所有数据库操作相关的代码
   - 将站点参数从 `'international'` 修改为 `'china'`
   - 确认 `findLatestTimestampTable()` 方法中的站点参数正确传递为 `'china'`
   - 确认 `saveDataToDatabase()` 方法中的站点参数正确传递为 `'china'`
   - 验证数据库表名或查询条件是否需要针对中国站进行调整

4. **数据字段修改**:
   - 在数据记录对象中，将 `site` 字段的值设置为 `'china'` 或 `'中国站'`（根据项目约定）
   - 将 `websiteUrl` 字段更新为中国站URL：`https://buy.cloud.tencent.com/gwlb`
   - 检查所有数据记录是否都正确标记了中国站标识
   - 确保没有遗漏任何需要区分站点的字段

**验证要求**:
- 完成修改后，请确认所有"international"相关的标识都已替换为中国站对应的标识
- 确保脚本的逻辑结构保持完整，只修改配置相关的内容
- 验证修改后的脚本不会影响原有的数据爬取逻辑和结构化输出功能