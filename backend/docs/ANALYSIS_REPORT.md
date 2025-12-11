# SQL Server vs MySQL 国际站爬虫 - 数据表查找逻辑分析报告

## 📋 执行摘要

**分析日期**：2025-10-29  
**分析范围**：`findLatestTimestampTable()` 方法  
**结论**：✅ **两个爬虫的表查找逻辑完全一致，不存在差异**

---

## 1️⃣ 对比范围

### 文件路径
- **SQL Server 爬虫**：`backend/src/scrapers/SQL Server-international-scraper.ts`（行 1785-1808）
- **MySQL 爬虫**：`backend/src/scrapers/MySQL-international-scraper.ts`（行 2382-2405）

### 对比方法
- `findLatestTimestampTable()` - 查找最新时间戳表的方法
- 该方法中的数据库查询逻辑
- 表名格式和匹配规则

---

## 2️⃣ 关键发现

### ✅ 完全一致的部分

| 组件 | SQL Server | MySQL | 状态 |
|------|-----------|-------|------|
| **方法签名** | `async findLatestTimestampTable(site)` | `async findLatestTimestampTable(site)` | ✅ 相同 |
| **数据源** | `databaseService.getTablesInfo()` | `databaseService.getTablesInfo()` | ✅ 相同 |
| **筛选条件** | `table.site === site && table.mode === 'normal'` | `table.site === site && table.mode === 'normal'` | ✅ 相同 |
| **正则表达式** | `/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/` | `/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/` | ✅ 相同 |
| **排序方式** | `localeCompare()` 降序 | `localeCompare()` 降序 | ✅ 相同 |
| **返回值** | 表名字符串 | 表名字符串 | ✅ 相同 |

### 代码行数对比
- **SQL Server**：24 行
- **MySQL**：24 行
- **差异**：0 行（完全相同）

---

## 3️⃣ 表名格式分析

### 表名生成规则

**源文件**：`backend/src/database/config.ts`

```typescript
export function generateTableName(
  site: 'china' | 'international',
  mode: 'normal' | 'whitelist',
  timestamp?: Date
): string {
  const date = timestamp || new Date();
  const dateStr = date.toISOString().split('T')[0]; // YYYY-MM-DD
  const timePart = date.toISOString().split('T')[1];
  const timeStr = timePart ? timePart.replace(/[:.]/g, '-').split('-').slice(0, 3).join('-') : '00-00-00';
  return `${site}_${mode}_${dateStr}_${timeStr}`;
}
```

### 表名格式

- **格式**：`{site}_{mode}_{YYYY-MM-DD}_{HH-mm-ss}`
- **示例**：`international_normal_2025-10-28_15-47-28`
- **组成部分**：
  - `site`：`china` 或 `international`
  - `mode`：`normal` 或 `whitelist`
  - 日期：`YYYY-MM-DD` 格式
  - 时间：`HH-mm-ss` 格式（冒号替换为连字符）

### 关键发现

✅ **SQL Server 爬虫的表名中不包含 "SQL Server" 字符串**
- 表名由 `site` 参数生成，值为 `international`
- 不会因为空格导致查询失败
- 表名格式与 MySQL 爬虫完全相同

---

## 4️⃣ 潜在问题分析

### ✅ 不存在的问题

1. **表名空格问题**
   - ❌ 不存在
   - SQL Server 爬虫的表名中不包含 "SQL Server" 字符串
   - 表名由 `site` 参数生成，值为 `international`

2. **表名前缀匹配问题**
   - ❌ 不存在
   - 两个爬虫都使用相同的正则表达式
   - 正则表达式精确匹配 `_normal_` 后跟时间戳格式

3. **时间戳提取问题**
   - ❌ 不存在
   - 两个爬虫都使用 `localeCompare()` 进行字符串比较
   - 时间戳格式一致，排序逻辑相同

### ⚠️ 可能的实际问题

1. **数据库中没有符合条件的表**
   - 需要确保数据库中存在 `international_normal_*` 格式的表
   - 检查 `databaseService.getTablesInfo()` 返回的表列表

2. **parseTableName() 解析失败**
   - 如果表名不符合预期格式，`parseTableName()` 会返回 `null`
   - 这会导致表信息无法被正确解析

---

## 5️⃣ 调试建议

### 步骤 1：添加详细日志

在 `findLatestTimestampTable()` 中添加以下日志：

```typescript
this.log(`📊 所有表信息: ${JSON.stringify(tablesInfo, null, 2)}`);
this.log(`📊 筛选后的表: ${JSON.stringify(timestampTables, null, 2)}`);
```

### 步骤 2：检查数据库表

```sql
SHOW TABLES LIKE 'international_normal_%';
```

### 步骤 3：验证表名格式

确保表名完全匹配 `international_normal_YYYY-MM-DD_HH-mm-ss` 格式

---

## 📌 结论

✅ **SQL Server 爬虫和 MySQL 爬虫的表查找逻辑完全一致**

### 关键结论

1. **代码完全相同**：两个爬虫的 `findLatestTimestampTable()` 方法实现完全相同
2. **表名格式一致**：两个爬虫都使用相同的表名格式规则
3. **查询逻辑一致**：两个爬虫都使用相同的筛选和排序逻辑

### 如果 SQL Server 爬虫无法找到表

问题不在于表查找逻辑，而可能在于：
1. 数据库中不存在符合条件的表
2. 表名格式不符合预期
3. `databaseService.getTablesInfo()` 返回的数据有问题

### 建议

- 运行调试步骤 1-3 来诊断实际问题
- 检查数据库中是否存在 `international_normal_*` 格式的表
- 验证 `databaseService.getTablesInfo()` 返回的数据是否正确

