# SQL Server vs MySQL 国际站爬虫 - 数据表查找逻辑对比分析

## 📋 执行摘要

**结论**：✅ **两个爬虫的表查找逻辑完全一致，不存在差异**

两个爬虫都使用相同的 `databaseService.getTablesInfo()` 方法和相同的筛选逻辑，因此不会因为表名格式而导致查找失败。

---

## 1️⃣ 代码对比

### SQL Server 爬虫 - findLatestTimestampTable()

<augment_code_snippet path="backend/src/scrapers/SQL Server-international-scraper.ts" mode="EXCERPT">
````typescript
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
````
</augment_code_snippet>

### MySQL 爬虫 - findLatestTimestampTable()

<augment_code_snippet path="backend/src/scrapers/MySQL-international-scraper.ts" mode="EXCERPT">
````typescript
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
````
</augment_code_snippet>

---

## 2️⃣ 关键差异分析

| 方面 | SQL Server | MySQL | 差异 |
|------|-----------|-------|------|
| **方法名** | `findLatestTimestampTable()` | `findLatestTimestampTable()` | ✅ 相同 |
| **数据源** | `databaseService.getTablesInfo()` | `databaseService.getTablesInfo()` | ✅ 相同 |
| **筛选条件1** | `table.site === site` | `table.site === site` | ✅ 相同 |
| **筛选条件2** | `table.mode === 'normal'` | `table.mode === 'normal'` | ✅ 相同 |
| **筛选条件3** | 正则匹配时间戳 | 正则匹配时间戳 | ✅ 相同 |
| **正则表达式** | `/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/` | `/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/` | ✅ 相同 |
| **排序方式** | `localeCompare()` 降序 | `localeCompare()` 降序 | ✅ 相同 |
| **返回值** | 表名字符串 | 表名字符串 | ✅ 相同 |

---

## 3️⃣ 表名格式规则

### 数据库配置 (backend/src/database/config.ts)

<augment_code_snippet path="backend/src/database/config.ts" mode="EXCERPT">
````typescript
export function generateTableName(
  site: 'china' | 'international',
  mode: 'normal' | 'whitelist',
  timestamp?: Date
): string {
  const date = timestamp || new Date();
  const dateStr = date.toISOString().split('T')[0]; // YYYY-MM-DD
  const timePart = date.toISOString().split('T')[1];
  const timeStr = timePart ? timePart.replace(/[:.]/g, '-').split('-').slice(0, 3).join('-') : '00-00-00'; // HH-mm-ss

  return `${site}_${mode}_${dateStr}_${timeStr}`;
}
````
</augment_code_snippet>

### 表名格式

- **格式**：`{site}_{mode}_{YYYY-MM-DD}_{HH-mm-ss}`
- **示例**：`international_normal_2025-10-28_15-47-28`
- **组成部分**：
  - `site`：`china` 或 `international`
  - `mode`：`normal` 或 `whitelist`
  - 日期：`YYYY-MM-DD` 格式
  - 时间：`HH-mm-ss` 格式（冒号替换为连字符）

---

## 4️⃣ 潜在问题分析

### ✅ 不存在的问题

1. **表名空格问题**：❌ 不存在
   - SQL Server 爬虫的表名中不包含 "SQL Server" 字符串
   - 表名由 `site` 参数生成，值为 `international`
   - 不会因为空格导致查询失败

2. **表名前缀匹配问题**：❌ 不存在
   - 两个爬虫都使用相同的正则表达式
   - 正则表达式精确匹配 `_normal_` 后跟时间戳格式

3. **时间戳提取问题**：❌ 不存在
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

## 5️⃣ 建议

### 调试步骤

1. **添加详细日志**：在 `findLatestTimestampTable()` 中添加日志
   ```typescript
   this.log(`📊 所有表信息: ${JSON.stringify(tablesInfo, null, 2)}`);
   this.log(`📊 筛选后的表: ${JSON.stringify(timestampTables, null, 2)}`);
   ```

2. **检查数据库表**：
   ```sql
   SHOW TABLES LIKE 'international_normal_%';
   ```

3. **验证表名格式**：确保表名完全匹配 `international_normal_YYYY-MM-DD_HH-mm-ss` 格式

---

## 📌 结论

✅ **SQL Server 爬虫和 MySQL 爬虫的表查找逻辑完全一致**

如果 SQL Server 爬虫无法找到表，问题不在于表查找逻辑，而可能在于：
1. 数据库中不存在符合条件的表
2. 表名格式不符合预期
3. `databaseService.getTablesInfo()` 返回的数据有问题

