import React, { useState, useEffect, useCallback } from 'react';
import { FilterPanel } from '../components/FilterPanel';
import { RegionalTable } from '../components/RegionalTable';
import { Pagination } from '../components/Pagination';
import { RefreshButton, RefreshStatusIndicator, RefreshCompleteNotification } from '../components/RefreshButton';
import { RegionalProductFilter, RegionalProductApiResponse, RefreshStatus } from '../types';

export const RegionalDashboard: React.FC = () => {
  const [data, setData] = useState<RegionalProductApiResponse | null>(null);
  const [filters, setFilters] = useState<RegionalProductFilter>({
    page: 1,
    pageSize: 100
  });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshStatus, setRefreshStatus] = useState<RefreshStatus>({
    isRefreshing: false
  });
  const [showRefreshNotification, setShowRefreshNotification] = useState(false);
  const [refreshNotificationSuccess, setRefreshNotificationSuccess] = useState(false);
  const [refreshNotificationMessage, setRefreshNotificationMessage] = useState('');

  // 获取数据
  const fetchData = useCallback(async (currentFilters: RegionalProductFilter) => {
    setIsLoading(true);
    setError(null);

    try {
      const queryParams = new URLSearchParams();
      
      if (currentFilters.sites?.length) {
        currentFilters.sites.forEach(site => queryParams.append('sites', site));
      }
      if (currentFilters.regions?.length) {
        currentFilters.regions.forEach(region => queryParams.append('regions', region));
      }
      if (currentFilters.billingModes?.length) {
        currentFilters.billingModes.forEach(mode => queryParams.append('billingModes', mode));
      }
      if (currentFilters.searchText) {
        queryParams.append('searchText', currentFilters.searchText);
      }
      if (currentFilters.selectedCategories?.length) {
        currentFilters.selectedCategories.forEach(cat => queryParams.append('selectedCategories', cat));
      }
      if (currentFilters.page) {
        queryParams.append('page', currentFilters.page.toString());
      }
      if (currentFilters.pageSize) {
        queryParams.append('pageSize', currentFilters.pageSize.toString());
      }

      const response = await fetch(`/api/regional-products?${queryParams.toString()}`);
      const result = await response.json();

      if (result.success) {
        setData(result);
      } else {
        setError(result.message || '获取数据失败');
      }
    } catch (err) {
      setError('网络错误，请稍后重试');
      console.error('获取数据失败:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // 初始化数据加载
  useEffect(() => {
    fetchData(filters);
  }, [fetchData, filters]);

  // 处理筛选条件变化
  const handleFiltersChange = (newFilters: RegionalProductFilter) => {
    setFilters(newFilters);
  };

  // 处理分页变化
  const handlePageChange = (page: number) => {
    setFilters(prev => ({ ...prev, page }));
  };

  // 处理每页大小变化
  const handlePageSizeChange = (pageSize: number) => {
    setFilters(prev => ({ ...prev, pageSize, page: 1 }));
  };

  // 处理数据刷新
  const handleRefresh = async () => {
    setRefreshStatus({
      isRefreshing: true,
      message: '正在创建新的数据表...',
      startTime: new Date().toISOString(),
      progress: 0
    });

    try {
      const response = await fetch('/api/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timestamp: new Date().toISOString()
        }),
      });

      const result = await response.json();

      if (result.success) {
        // 模拟进度更新
        setRefreshStatus(prev => ({
          ...prev,
          message: '数据表创建成功，正在启动爬虫...',
          progress: 25
        }));

        // 这里应该轮询检查爬虫状态，现在先模拟
        setTimeout(() => {
          setRefreshStatus(prev => ({
            ...prev,
            message: '爬虫正在收集数据...',
            progress: 50
          }));
        }, 2000);

        setTimeout(() => {
          setRefreshStatus(prev => ({
            ...prev,
            message: '数据收集完成，正在处理...',
            progress: 75
          }));
        }, 4000);

        setTimeout(() => {
          setRefreshStatus(prev => ({
            ...prev,
            message: '数据处理完成，正在切换数据表...',
            progress: 90
          }));
        }, 6000);

        setTimeout(() => {
          setRefreshStatus({
            isRefreshing: false
          });
          setRefreshNotificationSuccess(true);
          setRefreshNotificationMessage('数据刷新完成，页面将自动更新');
          setShowRefreshNotification(true);
          
          // 刷新页面数据
          fetchData(filters);
        }, 8000);

      } else {
        throw new Error(result.message || '刷新失败');
      }
    } catch (err) {
      setRefreshStatus({
        isRefreshing: false
      });
      setRefreshNotificationSuccess(false);
      setRefreshNotificationMessage(err instanceof Error ? err.message : '刷新失败');
      setShowRefreshNotification(true);
      console.error('数据刷新失败:', err);
    }
  };

  const availableOptions = {
    sites: data?.data.availableSites || [],
    regions: data?.data.availableRegions || [],
    billingModes: data?.data.availableBillingModes || [],
    categories: data?.data.availableCategories || [],
    subCategories: data?.data.availableSubCategories || []
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 via-blue-50 to-indigo-50">
      {/* Header */}
      <div className="bg-white shadow-lg border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-8">
            <div>
              <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
                地域产品数据管理
              </h1>
              <p className="mt-2 text-base text-gray-600 font-medium">
                管理和查看腾讯云产品在各地域的可用性信息
              </p>
              <div className="mt-1 flex items-center space-x-4 text-sm text-gray-500">
                <span className="flex items-center">
                  <div className="w-2 h-2 bg-green-400 rounded-full mr-2"></div>
                  实时数据
                </span>
                <span className="flex items-center">
                  <div className="w-2 h-2 bg-blue-400 rounded-full mr-2"></div>
                  多地域支持
                </span>
              </div>
            </div>
            <div className="flex flex-col items-end space-y-2">
              <RefreshButton
                onRefresh={handleRefresh}
                refreshStatus={refreshStatus}
                disabled={isLoading}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex gap-8">
          {/* Sidebar - Filters */}
          <div className="w-80 flex-shrink-0">
            <div className="sticky top-8">
              <FilterPanel
                filters={filters}
                onFiltersChange={handleFiltersChange}
                availableOptions={availableOptions}
                isLoading={isLoading}
              />
            </div>
          </div>

          {/* Main Content Area */}
          <div className="flex-1 space-y-8">
            {/* Stats */}
            {data && (
              <div className="bg-white rounded-xl shadow-lg border border-gray-200 p-8">
                <div className="mb-6">
                  <h2 className="text-xl font-bold text-gray-900 mb-2">数据概览</h2>
                  <p className="text-sm text-gray-600">当前筛选条件下的统计信息</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl p-6 border border-blue-200">
                    <div className="text-center">
                      <div className="text-3xl font-bold text-blue-700 mb-1">{data.data.totalCount.toLocaleString()}</div>
                      <div className="text-sm font-medium text-blue-600">总产品数</div>
                    </div>
                  </div>
                  <div className="bg-gradient-to-br from-green-50 to-green-100 rounded-xl p-6 border border-green-200">
                    <div className="text-center">
                      <div className="text-3xl font-bold text-green-700 mb-1">{data.data.availableRegions.length}</div>
                      <div className="text-sm font-medium text-green-600">可用地域</div>
                    </div>
                  </div>
                  <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-6 border border-purple-200">
                    <div className="text-center">
                      <div className="text-3xl font-bold text-purple-700 mb-1">{data.data.availableCategories.length}</div>
                      <div className="text-sm font-medium text-purple-600">产品类别</div>
                    </div>
                  </div>
                  <div className="bg-gradient-to-br from-orange-50 to-orange-100 rounded-xl p-6 border border-orange-200">
                    <div className="text-center">
                      <div className="text-3xl font-bold text-orange-700 mb-1">{data.data.availableBillingModes.length}</div>
                      <div className="text-sm font-medium text-orange-600">计费模式</div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Error Message */}
            {error && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                <div className="flex">
                  <div className="flex-shrink-0">
                    <svg className="h-5 w-5 text-red-400" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <div className="ml-3">
                    <h3 className="text-sm font-medium text-red-800">加载失败</h3>
                    <div className="mt-2 text-sm text-red-700">{error}</div>
                  </div>
                </div>
              </div>
            )}

            {/* Table */}
            <RegionalTable
              data={data?.data.products || []}
              availableRegions={data?.data.availableRegions || []}
              isLoading={isLoading}
            />

            {/* Pagination */}
            {data && data.data.totalPages > 1 && (
              <Pagination
                currentPage={data.data.currentPage}
                totalPages={data.data.totalPages}
                totalItems={data.data.totalCount}
                pageSize={data.data.pageSize}
                onPageChange={handlePageChange}
                onPageSizeChange={handlePageSizeChange}
                isLoading={isLoading}
              />
            )}
          </div>
        </div>
      </div>

      {/* Status Indicators */}
      <RefreshStatusIndicator refreshStatus={refreshStatus} />
      
      <RefreshCompleteNotification
        isVisible={showRefreshNotification}
        onClose={() => setShowRefreshNotification(false)}
        success={refreshNotificationSuccess}
        message={refreshNotificationMessage}
      />
    </div>
  );
};
