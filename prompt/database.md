**数据库系统建设**
设计并实现一个数据库系统，用于存储腾讯云爬虫数据，具体要求如下：

## 数据库架构设计
1. **数据库类型**：选择合适的数据库（如MySQL、PostgreSQL或SQLite）
2. **表结构设计**：基于现有CSV文件格式设计表结构，包含以下字段：
   - productCategory, productSubCategory, site, websiteUrl
   - billingMode, region, productName
   - timestamp

## 数据表命名规则
当前端页面（暂未建设，后续会建设）触发刷新操作时，系统应自动创建4个数据表，命名格式为：
1. `china_normal_YYYY-MM-DD` （中国站-普通+时间戳）
2. `china_whitelist_YYYY-MM-DD` （中国站-开白+时间戳）
3. `international_normal_YYYY-MM-DD` （国际站-普通+时间戳）
4. `international_whitelist_YYYY-MM-DD` （国际站-开白+时间戳）

## 爬虫程序与数据库集成
- **中国站爬虫** (`/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/CVM-scraper.ts`)：
  - 爬取完成后，将数据写入 `china_normal_YYYY-MM-DD_HH-mm-ss` 表
- **国际站爬虫** (`/Users/beryl/Desktop/Coding for Region/backend/src/scrapers/CVM-international-scraper.ts`)：
  - 爬取完成后，将数据写入 `international_normal_YYYY-MM-DD_HH-mm-ss` 表

**数据过滤规则：**
- 跳过CSV文件的标题行（第1行）
- 跳过测试数据行（第2行，通常包含"测试"字样的数据）
- 只导入有效的业务数据记录

## 前端接口设计
创建RESTful API接口：
- `POST /api/refresh` - 触发数据刷新，创建新的数据表并启动爬虫总控制程序（爬虫总控制程序待创建，后续我会给详细指引）
- `GET /api/tables` - 获取所有数据表列表
- `GET /api/data/:tableName` - 获取指定表的数据
- `DELETE /api/tables/:tableName` - 删除指定数据表

## 实现要点
1. 确保数据表创建的原子性和一致性
2. 实现爬虫程序完成后的数据库写入逻辑
3. 添加适当的错误处理和日志记录
4. 考虑数据表的索引优化和查询性能
5. 预留"开白"（白名单）功能的扩展接口

注意：当前只需实现"普通"模式的数据写入，"开白"模式的表结构预留但暂不实现具体逻辑。