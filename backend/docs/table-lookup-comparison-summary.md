# 表查找逻辑对比 - 快速参考

## 🎯 核心发现

| 项目 | SQL Server | MySQL | 结论 |
|------|-----------|-------|------|
| **方法实现** | 完全相同 | 完全相同 | ✅ 无差异 |
| **表名格式** | `international_normal_*` | `international_normal_*` | ✅ 一致 |
| **查询逻辑** | 基于 site/mode/时间戳 | 基于 site/mode/时间戳 | ✅ 一致 |
| **排序方式** | localeCompare 降序 | localeCompare 降序 | ✅ 一致 |

---

## 📊 代码行对比

### SQL Server 爬虫 (行 1785-1808)

```typescript
private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
  try {
    const tablesInfo = await databaseService.getTablesInfo();
    
    const timestampTables = tablesInfo.filter(table =>
      table.site === site &&
      table.mode === 'normal' &&
      table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
    );
    
    if (timestampTables.length === 0) {
      this.log(`⚠️ 未找到 ${site} 站点的现有时间戳表`);
      return null;
    }
    
    timestampTables.sort((a, b) => b.name.localeCompare(a.name));
    const latestTable = timestampTables[0];
    
    if (latestTable) {
      this.log(`🔍 找到 ${site} 站点最新数据表: ${latestTable.name}`);
      return latestTable.name;
    }
```

### MySQL 爬虫 (行 2382-2405)

```typescript
private async findLatestTimestampTable(site: 'china' | 'international'): Promise<string | null> {
  try {
    const tablesInfo = await databaseService.getTablesInfo();
    
    const timestampTables = tablesInfo.filter(table =>
      table.site === site &&
      table.mode === 'normal' &&
      table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
    );
    
    if (timestampTables.length === 0) {
      this.log(`⚠️ 未找到 ${site} 站点的现有时间戳表`);
      return null;
    }
    
    timestampTables.sort((a, b) => b.name.localeCompare(a.name));
    const latestTable = timestampTables[0];
    
    if (latestTable) {
      this.log(`🔍 找到 ${site} 站点最新数据表: ${latestTable.name}`);
      return latestTable.name;
    }
```

---

## 🔍 逐行对比

| 行号 | SQL Server | MySQL | 差异 |
|------|-----------|-------|------|
| 1 | `private async findLatestTimestampTable` | `private async findLatestTimestampTable` | ✅ 相同 |
| 2 | `const tablesInfo = await databaseService.getTablesInfo()` | `const tablesInfo = await databaseService.getTablesInfo()` | ✅ 相同 |
| 3 | `const timestampTables = tablesInfo.filter(table =>` | `const timestampTables = tablesInfo.filter(table =>` | ✅ 相同 |
| 4 | `table.site === site &&` | `table.site === site &&` | ✅ 相同 |
| 5 | `table.mode === 'normal' &&` | `table.mode === 'normal' &&` | ✅ 相同 |
| 6 | `table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)` | `table.name.match(/_normal_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)` | ✅ 相同 |
| 7 | `if (timestampTables.length === 0)` | `if (timestampTables.length === 0)` | ✅ 相同 |
| 8 | `timestampTables.sort((a, b) => b.name.localeCompare(a.name))` | `timestampTables.sort((a, b) => b.name.localeCompare(a.name))` | ✅ 相同 |
| 9 | `const latestTable = timestampTables[0]` | `const latestTable = timestampTables[0]` | ✅ 相同 |
| 10 | `return latestTable.name` | `return latestTable.name` | ✅ 相同 |

---

## 🚨 关键发现

### ✅ 不存在的问题

1. **表名空格问题**
   - ❌ SQL Server 爬虫的表名中 **不包含** "SQL Server" 字符串
   - ✅ 表名由 `site` 参数生成，值为 `international`
   - ✅ 表名格式：`international_normal_2025-10-28_15-47-28`

2. **表名前缀匹配问题**
   - ✅ 两个爬虫都使用相同的正则表达式
   - ✅ 正则表达式精确匹配 `_normal_` 后跟时间戳

3. **时间戳提取问题**
   - ✅ 两个爬虫都使用 `localeCompare()` 进行字符串比较
   - ✅ 时间戳格式一致，排序逻辑相同

### ⚠️ 可能的实际问题

1. **数据库中没有符合条件的表**
   - 需要确保数据库中存在 `international_normal_*` 格式的表
   - 检查 `databaseService.getTablesInfo()` 返回的表列表

2. **parseTableName() 解析失败**
   - 如果表名不符合预期格式，`parseTableName()` 会返回 `null`
   - 这会导致表信息无法被正确解析

---

## 📝 建议

### 调试步骤

1. **在 findLatestTimestampTable() 中添加详细日志**
   ```typescript
   this.log(`📊 所有表信息: ${JSON.stringify(tablesInfo, null, 2)}`);
   this.log(`📊 筛选后的表: ${JSON.stringify(timestampTables, null, 2)}`);
   ```

2. **检查数据库表**
   ```sql
   SHOW TABLES LIKE 'international_normal_%';
   ```

3. **验证表名格式**
   - 确保表名完全匹配 `international_normal_YYYY-MM-DD_HH-mm-ss` 格式

---

## 📌 结论

✅ **SQL Server 爬虫和 MySQL 爬虫的表查找逻辑完全一致**

**代码行数对比**：
- SQL Server：1785-1808 行（24 行）
- MySQL：2382-2405 行（24 行）
- **差异**：0 行（完全相同）

如果 SQL Server 爬虫无法找到表，问题不在于表查找逻辑，而可能在于：
1. 数据库中不存在符合条件的表
2. 表名格式不符合预期
3. `databaseService.getTablesInfo()` 返回的数据有问题

