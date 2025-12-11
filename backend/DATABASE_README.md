# 腾讯云爬虫数据库系统

## 📋 系统概述

本数据库系统专为腾讯云爬虫数据存储和管理而设计，支持多种数据库类型，提供完整的RESTful API接口，并与现有爬虫程序无缝集成。

## 🏗️ 系统架构

```
backend/src/database/
├── config.ts          # 数据库配置和表命名规则
├── connection.ts      # 数据库连接管理器
├── schema.ts          # 数据表结构定义
├── service.ts         # 数据库服务层
├── init.ts           # 数据库初始化脚本
└── test.ts           # 数据库测试脚本

backend/src/api/
├── routes.ts         # RESTful API路由
└── server.ts         # Express服务器配置
```

## 🗄️ 支持的数据库类型

- **SQLite** (默认，适合开发和小规模部署)
- **MySQL** (适合生产环境)
- **PostgreSQL** (适合大规模数据处理)

## 📊 数据表结构

### 表命名规则
- `china_normal_YYYY-MM-DD_HH-mm-ss` - 中国站普通数据
- `china_whitelist_YYYY-MM-DD_HH-mm-ss` - 中国站白名单数据
- `international_normal_YYYY-MM-DD_HH-mm-ss` - 国际站普通数据
- `international_whitelist_YYYY-MM-DD_HH-mm-ss` - 国际站白名单数据

### 字段定义
```sql
CREATE TABLE "table_name" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  productCategory TEXT NOT NULL,      -- 产品大类
  productSubCategory TEXT NOT NULL,   -- 产品子类
  site TEXT NOT NULL,                 -- 站点
  websiteUrl TEXT NOT NULL,           -- 网站链接
  billingMode TEXT NOT NULL,          -- 计费模式
  regionGroup TEXT NOT NULL,          -- 地域大区
  region TEXT NOT NULL,               -- 具体地域
  productName TEXT NOT NULL,          -- 产品名称
  architecture TEXT NOT NULL,         -- 架构类型
  instanceFamily TEXT NOT NULL,       -- 实例族
  instanceType TEXT NOT NULL,         -- 实例类型
  verified BOOLEAN NOT NULL,          -- 验证状态
  coordinates_x REAL,                 -- X坐标
  coordinates_y REAL,                 -- Y坐标
  timestamp TEXT NOT NULL,            -- 时间戳
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

## 🚀 快速开始

### 1. 安装依赖
```bash
cd backend
npm install
```

### 2. 配置环境变量
```bash
cp .env.example .env
# 编辑 .env 文件，配置数据库参数
```

### 3. 初始化数据库
```bash
npm run db:init
```

### 4. 启动API服务器
```bash
npm run api:start
```

### 5. 运行测试
```bash
npm run db:test
```

## 🌐 API接口

### 基础URL
```
http://localhost:3001/api
```

### 接口列表

#### 1. 触发数据刷新
```http
POST /api/refresh
Content-Type: application/json

{
  "timestamp": "2025-08-28T10:00:00.000Z"  // 可选
}
```

#### 2. 获取所有数据表
```http
GET /api/tables
```

#### 3. 获取指定表数据
```http
GET /api/data/:tableName?limit=50&offset=0
GET /api/data/:tableName?page=1&pageSize=50
```

#### 4. 删除数据表
```http
DELETE /api/tables/:tableName
```

#### 5. 导入CSV数据
```http
POST /api/import
Content-Type: application/json

{
  "csvFilePath": "/path/to/file.csv",
  "tableName": "china_normal_2025-08-28_10-00-00"
}
```

#### 6. 清理旧表
```http
POST /api/cleanup
Content-Type: application/json

{
  "keepCount": 10  // 保留最新的10个表
}
```

#### 7. 健康检查
```http
GET /api/health
```

## 🔧 配置选项

### 环境变量
```bash
# 数据库类型 (sqlite|mysql|postgresql)
DB_TYPE=sqlite

# MySQL/PostgreSQL 配置
DB_HOST=localhost
DB_PORT=3306
DB_USERNAME=root
DB_PASSWORD=your_password
DB_DATABASE=tencent_cloud_scraper

# SQLite 配置
# 数据文件将保存在 ./data/tencent_cloud_scraper.db

# API服务器配置
PORT=3001
CORS_ORIGIN=http://localhost:3000

# 数据管理配置
KEEP_TABLE_COUNT=10
AUTO_CLEANUP_ENABLED=true
```

## 🔄 爬虫集成

### 中国站爬虫集成
爬虫完成后自动调用：
```typescript
await databaseService.saveScrapedData('china', scrapedData);
```

### 国际站爬虫集成
爬虫完成后自动调用：
```typescript
await databaseService.saveScrapedData('international', scrapedData);
```

## 📈 数据管理

### 自动表清理
系统会自动清理旧的数据表，默认保留最新的10个表。

### 数据备份
建议定期备份数据库文件或导出重要数据。

### 性能优化
- 自动创建索引提升查询性能
- 支持分页查询减少内存占用
- 批量插入提升写入性能

## 🛠️ 开发指南

### 添加新的数据源
1. 在 `config.ts` 中添加新的表命名规则
2. 在 `service.ts` 中添加对应的保存方法
3. 在爬虫程序中调用新的保存方法

### 扩展API接口
1. 在 `routes.ts` 中添加新的路由
2. 在 `service.ts` 中实现对应的业务逻辑
3. 添加相应的错误处理和日志记录

## 🧪 测试

### 运行完整测试
```bash
npm run db:test
```

### 测试覆盖范围
- 数据库连接测试
- 表创建和删除测试
- 数据插入和查询测试
- API接口测试
- 健康检查测试

## 📝 日志记录

系统会记录以下操作：
- 数据库连接状态
- 表创建和删除操作
- 数据插入和查询操作
- API请求和响应
- 错误和异常信息

## 🔒 安全考虑

- 使用参数化查询防止SQL注入
- 实现速率限制防止API滥用
- 支持CORS配置控制跨域访问
- 敏感信息通过环境变量配置

## 📞 技术支持

如有问题或建议，请联系开发团队或提交Issue。
