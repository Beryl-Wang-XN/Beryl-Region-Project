## 当前任务：第一个产品页面数据爬取

### 产品信息
- **产品大类**：计算
- **产品子类**：云服务器 CVM  
- **站点**：中国站
- **目标页面**：https://buy.cloud.tencent.com/cvm?tab=custom&step=1&devPayMode=monthly&regionId=15&zoneId=150002&instanceType=S5.MEDIUM4&supportConfidentiality=false&platform=TencentOS&systemDiskType=CLOUD_BSSD&systemDiskSize=50&systemDiskBackupQuota=0&wanIp=0&timeSpan=6&templateCreateMode=createLt&isBackup=false&backupDiskType=ALL&backupDiskCustomizeValue=&backupQuotaSegment=1&backupQuota=1

## 操作指南

### 元素定位策略

1. **计费模式层级**
   - **CSS选择器**：`.buy-option-title`
   - **要求**：使用此选择器定位所有计费模式选项
   - **操作**：遍历所有选项并实现点击切换
   - **验证**：每次点击后验证切换是否成功

2. **地域大区层级（第一层级）**
   - **CSS选择器**：`a.tea-tabs__tab`
   - **要求**：使用此选择器定位所有地域大区选项
   - **操作**：遍历所有大区选项并实现点击切换
   - **验证**：每次点击后验证大区切换是否成功

3. **具体地域层级（第二层级）**
   - **CSS选择器**：`.tea-btn.tea-btn--weak.is-selected`
   - **要求**：使用此选择器定位当前大区下的所有具体地域选项
   - **操作**：遍历所有地域选项并实现点击切换
   - **验证**：每次点击后验证地域切换是否成功


### 注意事项

- 每次点击切换后必须验证切换结果，确保状态变更成功
- 如果切换失败，请暂停程序，返回报错
- 保持完整的6层嵌套遍历逻辑：计费模式→地域大区→具体地域→架构→实例族→实例类型
- 所有爬取过程中，如果定位不到元素，请暂停程序，返回报错