// Enums matching backend
export enum ProductType {
  CVM = 'CVM',
  EKS = 'EKS',
}

export enum BillingMode {
  MONTHLY = 'MONTHLY',
  YEARLY = 'YEARLY',
  SPOT = 'SPOT',
  RESERVED = 'RESERVED',
}

export enum AvailabilityStatus {
  AVAILABLE = 'AVAILABLE',
  UNAVAILABLE = 'UNAVAILABLE',
  UNKNOWN = 'UNKNOWN',
  DEPRECATED = 'DEPRECATED',
}

export enum ValidationStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  NEEDS_REVIEW = 'NEEDS_REVIEW',
}

export enum CollectionStatus {
  SUCCESS = 'SUCCESS',
  FAILED = 'FAILED',
  PARTIAL = 'PARTIAL',
  IN_PROGRESS = 'IN_PROGRESS',
}

// Core data types
export interface Region {
  id: string;
  regionId: string;
  regionName: string;
  countryCode: string;
  countryName: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  productType: ProductType;
  productName: string;
  productCode: string;
  architecture?: string;
  instanceFamily?: string;
  instanceType?: string;
  specifications?: Record<string, any>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductAvailability {
  id: string;
  productId: string;
  regionId: string;
  billingMode: BillingMode;
  availabilityStatus: AvailabilityStatus;
  lastChecked: string;
  lastChanged?: string;
  confidence: number;
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
  product?: Product;
  region?: Region;
}

export interface DataCollection {
  id: string;
  regionId?: string;
  productType?: ProductType;
  status: CollectionStatus;
  startedAt: string;
  completedAt?: string;
  duration?: number;
  recordsCollected: number;
  recordsUpdated: number;
  recordsErrors: number;
  errorDetails?: Record<string, any>;
  metadata?: Record<string, any>;
  triggeredBy?: string;
  version: string;
  region?: Region;
}

export interface ValidationRecord {
  id: string;
  productAvailabilityId: string;
  validatedBy: string;
  status: ValidationStatus;
  previousStatus: AvailabilityStatus;
  newStatus: AvailabilityStatus;
  comments?: string;
  confidence?: number;
  validatedAt: string;
  approvedAt?: string;
  approvedBy?: string;
  productAvailability?: ProductAvailability;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  lastLogin?: string;
  createdAt: string;
  updatedAt: string;
}

// API response types
export interface ApiResponse<T> {
  data: T;
  message?: string;
  timestamp: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
  message?: string;
  timestamp: string;
}

export interface ApiError {
  error: string;
  message: string;
  statusCode: number;
  timestamp: string;
  path: string;
  code?: string;
  details?: any;
}

// Filter and query types
export interface BaseFilter {
  page?: number;
  limit?: number;
  sort?: string;
  order?: 'asc' | 'desc';
}

export interface ProductFilter extends BaseFilter {
  productType?: ProductType;
  architecture?: string;
  instanceFamily?: string;
  isActive?: boolean;
  search?: string;
}

export interface RegionFilter extends BaseFilter {
  countryCode?: string;
  isActive?: boolean;
  search?: string;
}

export interface AvailabilityFilter extends BaseFilter {
  productId?: string;
  regionId?: string;
  productType?: ProductType;
  billingMode?: BillingMode;
  availabilityStatus?: AvailabilityStatus;
  lastCheckedAfter?: string;
  lastCheckedBefore?: string;
  confidenceMin?: number;
  confidenceMax?: number;
}

export interface ValidationFilter extends BaseFilter {
  status?: ValidationStatus;
  validatedBy?: string;
  validatedAfter?: string;
  validatedBefore?: string;
  productType?: ProductType;
}

export interface CollectionFilter extends BaseFilter {
  status?: CollectionStatus;
  productType?: ProductType;
  regionId?: string;
  startedAfter?: string;
  startedBefore?: string;
  triggeredBy?: string;
}

// Matrix view types
export interface AvailabilityMatrix {
  products: Product[];
  regions: Region[];
  matrix: {
    [productId: string]: {
      [regionId: string]: {
        [billingMode: string]: AvailabilityStatus;
      };
    };
  };
  metadata: {
    totalProducts: number;
    totalRegions: number;
    totalCombinations: number;
    availableCount: number;
    unavailableCount: number;
    unknownCount: number;
    deprecatedCount: number;
    lastUpdated: string;
  };
}

// Report types
export interface SummaryReport {
  totalProducts: number;
  totalRegions: number;
  totalAvailabilityRecords: number;
  availabilityByStatus: Record<AvailabilityStatus, number>;
  availabilityByProductType: Record<ProductType, Record<AvailabilityStatus, number>>;
  availabilityByBillingMode: Record<BillingMode, Record<AvailabilityStatus, number>>;
  recentChanges: number;
  lastDataCollection: string;
  dataFreshness: {
    fresh: number; // < 24 hours
    stale: number; // 24-72 hours
    outdated: number; // > 72 hours
  };
}

export interface ChangesReport {
  changes: Array<{
    id: string;
    productName: string;
    regionName: string;
    billingMode: BillingMode;
    previousStatus: AvailabilityStatus;
    newStatus: AvailabilityStatus;
    changedAt: string;
    confidence: number;
  }>;
  summary: {
    totalChanges: number;
    newlyAvailable: number;
    newlyUnavailable: number;
    statusChanges: number;
  };
}

export interface CoverageReport {
  productCoverage: Array<{
    productType: ProductType;
    productName: string;
    totalRegions: number;
    coveredRegions: number;
    coveragePercentage: number;
    missingRegions: string[];
  }>;
  regionCoverage: Array<{
    regionName: string;
    countryCode: string;
    totalProducts: number;
    coveredProducts: number;
    coveragePercentage: number;
    missingProducts: string[];
  }>;
  overallCoverage: {
    totalCombinations: number;
    coveredCombinations: number;
    coveragePercentage: number;
  };
}

// Export formats
export type ExportFormat = 'csv' | 'json' | 'xlsx';

export interface ExportRequest {
  format: ExportFormat;
  filters?: AvailabilityFilter;
  includeMetadata?: boolean;
  includeHistory?: boolean;
}

// UI state types
export interface LoadingState {
  isLoading: boolean;
  message?: string;
}

export interface ErrorState {
  hasError: boolean;
  error?: Error | ApiError;
  message?: string;
}

// Theme and preferences
export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  language: string;
  itemsPerPage: number;
  defaultView: 'table' | 'matrix' | 'cards';
  autoRefresh: boolean;
  refreshInterval: number; // in seconds
  notifications: {
    email: boolean;
    browser: boolean;
    dataChanges: boolean;
    scrapingErrors: boolean;
  };
}

// Component props types
export interface TableColumn<T> {
  key: keyof T | string;
  title: string;
  sortable?: boolean;
  filterable?: boolean;
  render?: (value: any, record: T) => React.ReactNode;
  width?: string | number;
  align?: 'left' | 'center' | 'right';
}

export interface FilterOption {
  label: string;
  value: string | number | boolean;
  count?: number;
}

export interface ChartDataPoint {
  name: string;
  value: number;
  color?: string;
  percentage?: number;
}

// Form types
export interface FormField {
  name: string;
  label: string;
  type: 'text' | 'email' | 'password' | 'select' | 'textarea' | 'checkbox' | 'radio' | 'date' | 'number';
  required?: boolean;
  placeholder?: string;
  options?: FilterOption[];
  validation?: {
    min?: number;
    max?: number;
    pattern?: RegExp;
    custom?: (value: any) => string | undefined;
  };
}

// Notification types
export interface Notification {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  actions?: Array<{
    label: string;
    action: () => void;
  }>;
}

// 地域产品矩阵数据相关类型定义
export interface RegionalProductData {
  id: string;                   // 唯一标识
  productCategory: string;      // 产品L2目录
  productSubCategory: string;   // 产品L3目录
  site: string;                 // 站点
  billingMode: string;          // 计费模式
  productName: string;          // 产品名称
  regions: string[];            // 可用地域数组
  regionAvailability: Record<string, boolean>; // 地域可用性映射
}

// 地域产品表格行数据（用于前端展示）
export interface RegionalProductRow {
  id: string;                   // 唯一标识
  productCategory: string;      // 产品L2目录
  productSubCategory: string;   // 产品L3目录
  site: string;                 // 站点
  billingMode: string;          // 计费模式
  productName: string;          // 产品名称
  regions: string[];            // 可用地域数组
  regionAvailability: Record<string, boolean>; // 地域可用性映射
}

// 地域产品筛选条件
export interface RegionalProductFilter {
  sites?: string[];             // 站点筛选：["中国站", "国际站"]
  regions?: string[];           // 地域筛选
  billingModes?: string[];      // 计费模式筛选
  searchText?: string;          // 文本搜索
  selectedCategories?: string[]; // 产品目录精确选择
  page?: number;                // 页码
  pageSize?: number;            // 每页大小
}

// 数据表信息
export interface TableInfo {
  name: string;
  site: 'china' | 'international';
  mode: 'normal' | 'whitelist';
  date: string;
  time?: string;
  recordCount?: number;
  createdAt?: string;
}

// 身份验证请求
export interface AuthRequest {
  rtx: string;
  password: string;
}

// 身份验证响应
export interface AuthResponse {
  success: boolean;
  message: string;
}

// 数据刷新请求
export interface RefreshRequest {
  timestamp?: string;
}

// 数据刷新响应
export interface RefreshResponse {
  success: boolean;
  message: string;
  data: {
    tableNames: string[];
    timestamp: string;
  };
}

// 地域产品API响应
export interface RegionalProductApiResponse {
  success: boolean;
  message: string;
  data: {
    products: RegionalProductData[];
    totalCount: number;
    currentPage: number;
    pageSize: number;
    totalPages: number;
    availableRegions: string[];
    availableSites: string[];
    availableBillingModes: string[];
    availableCategories: string[];
    availableSubCategories: string[];
  };
}

// 表格列配置
export interface RegionalTableColumn {
  key: string;
  title: string;
  width?: number;
  fixed?: 'left' | 'right';
  sortable?: boolean;
  filterable?: boolean;
  render?: (value: any, record: RegionalProductRow, index: number) => React.ReactNode;
}

// 刷新状态
export interface RefreshStatus {
  isRefreshing: boolean;
  progress?: number;
  message?: string;
  startTime?: string;
  estimatedEndTime?: string;
}
