import React, { useState, useEffect } from 'react';
import { Search, X, ChevronDown, RotateCcw } from 'lucide-react';
import { RegionalProductFilter } from '../types';

interface FilterOption {
  label: string;
  value: string;
  count?: number;
}

interface FilterPanelProps {
  filters: RegionalProductFilter;
  onFiltersChange: (filters: RegionalProductFilter) => void;
  availableOptions: {
    sites: string[];
    regions: string[];
    billingModes: string[];
    categories: string[];
    subCategories: string[];
  };
  isLoading?: boolean;
}

export const FilterPanel: React.FC<FilterPanelProps> = ({
  filters,
  onFiltersChange,
  availableOptions,
  isLoading = false
}) => {
  const [searchText, setSearchText] = useState(filters.searchText || '');
  const [expandedSections, setExpandedSections] = useState({
    sites: true,
    regions: false,
    billingModes: false,
    categories: false
  });

  // 站点选项映射
  const siteOptions: FilterOption[] = [
    { label: '中国站', value: '中国站' },
    { label: '国际站', value: '国际站' }
  ];

  // 地域选项
  const regionOptions: FilterOption[] = [
    { label: '不限', value: '不限' },
    { label: '不区分', value: '不区分' },
    ...availableOptions.regions.map(region => ({ label: region, value: region }))
  ];

  // 计费模式选项
  const billingModeOptions: FilterOption[] = [
    { label: '不限', value: '不限' },
    { label: '包年包月', value: '包年包月' },
    { label: '按量计费', value: '按量计费' },
    { label: '竞价实例', value: '竞价实例' },
    ...availableOptions.billingModes
      .filter(mode => !['包年包月', '按量计费', '竞价实例'].includes(mode))
      .map(mode => ({ label: mode, value: mode }))
  ];

  // 产品目录选项
  const categoryOptions: FilterOption[] = availableOptions.categories.map(cat => ({
    label: cat,
    value: cat
  }));

  const subCategoryOptions: FilterOption[] = availableOptions.subCategories.map(cat => ({
    label: cat,
    value: cat
  }));

  const handleMultiSelectChange = (
    key: keyof RegionalProductFilter,
    value: string,
    isExclusive = false
  ) => {
    const currentValues = (filters[key] as string[]) || [];
    let newValues: string[];

    if (isExclusive && (value === '不限' || value === '不区分')) {
      // 独占选项
      newValues = currentValues.includes(value) ? [] : [value];
    } else {
      // 多选选项
      if (currentValues.includes(value)) {
        newValues = currentValues.filter(v => v !== value);
      } else {
        // 如果选择了其他选项，移除独占选项
        newValues = [...currentValues.filter(v => v !== '不限' && v !== '不区分'), value];
      }
    }

    onFiltersChange({
      ...filters,
      [key]: newValues
    });
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchText(value);
    onFiltersChange({
      ...filters,
      searchText: value
    });
  };

  const handleReset = () => {
    setSearchText('');
    onFiltersChange({
      page: 1,
      pageSize: filters.pageSize || 100
    });
  };

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  const renderMultiSelect = (
    title: string,
    key: keyof RegionalProductFilter,
    options: FilterOption[],
    isExpanded: boolean,
    onToggle: () => void,
    hasExclusiveOptions = false
  ) => {
    const selectedValues = (filters[key] as string[]) || [];

    return (
      <div className="border-b border-gray-100 last:border-b-0">
        <button
          onClick={onToggle}
          className="w-full px-6 py-4 text-left flex items-center justify-between hover:bg-gradient-to-r hover:from-blue-50 hover:to-indigo-50 focus:outline-none focus:bg-blue-50 transition-all duration-200 rounded-lg mx-2 my-1"
        >
          <span className="font-semibold text-gray-800">{title}</span>
          <div className="flex items-center space-x-2">
            {selectedValues.length > 0 && (
              <span className="px-3 py-1 text-xs bg-gradient-to-r from-blue-500 to-blue-600 text-white rounded-full font-medium shadow-sm">
                {selectedValues.length}
              </span>
            )}
            <ChevronDown
              className={`h-5 w-5 text-gray-500 transition-transform duration-200 ${
                isExpanded ? 'transform rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {isExpanded && (
          <div className="px-6 pb-4 max-h-56 overflow-y-auto">
            <div className="space-y-2">
              {options.map((option) => (
                <label
                  key={option.value}
                  className="flex items-center py-2 px-3 cursor-pointer hover:bg-blue-50 rounded-lg transition-colors duration-150 group"
                >
                  <input
                    type="checkbox"
                    checked={selectedValues.includes(option.value)}
                    onChange={() => handleMultiSelectChange(
                      key,
                      option.value,
                      hasExclusiveOptions && (option.value === '不限' || option.value === '不区分')
                    )}
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded transition-colors"
                    disabled={isLoading}
                  />
                  <span className="ml-3 text-sm text-gray-700 flex-1 group-hover:text-gray-900 font-medium">
                    {option.label}
                    {option.count && (
                      <span className="text-gray-500 ml-2 text-xs">({option.count})</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 bg-gradient-to-r from-blue-50 to-indigo-50 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h3 className="text-lg font-bold text-gray-900">筛选条件</h3>
          <p className="text-xs text-gray-600 mt-1">精确定位您需要的数据</p>
        </div>
        <button
          onClick={handleReset}
          className="flex items-center px-3 py-2 text-sm text-gray-600 hover:text-gray-800 hover:bg-white rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-1"
          disabled={isLoading}
        >
          <RotateCcw className="h-4 w-4 mr-1" />
          重置
        </button>
      </div>

      {/* Search */}
      <div className="p-6 border-b border-gray-200">
        <div className="mb-2">
          <label className="block text-sm font-semibold text-gray-700 mb-2">快速搜索</label>
        </div>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
            <Search className="h-5 w-5 text-gray-400" />
          </div>
          <input
            type="text"
            value={searchText}
            onChange={handleSearchChange}
            placeholder="搜索产品目录、名称..."
            className="block w-full pl-12 pr-10 py-3 border-2 border-gray-200 rounded-xl leading-5 bg-gray-50 placeholder-gray-500 focus:outline-none focus:placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:bg-white text-sm transition-all duration-200"
            disabled={isLoading}
          />
          {searchText && (
            <button
              onClick={() => {
                setSearchText('');
                onFiltersChange({ ...filters, searchText: '' });
              }}
              className="absolute inset-y-0 right-0 pr-4 flex items-center hover:bg-gray-100 rounded-r-xl transition-colors"
            >
              <X className="h-5 w-5 text-gray-400 hover:text-gray-600" />
            </button>
          )}
        </div>
      </div>

      {/* Filter Sections */}
      <div className="divide-y divide-gray-200">
        {renderMultiSelect(
          '站点',
          'sites',
          siteOptions,
          expandedSections.sites,
          () => toggleSection('sites')
        )}

        {renderMultiSelect(
          '地域',
          'regions',
          regionOptions,
          expandedSections.regions,
          () => toggleSection('regions'),
          true
        )}

        {renderMultiSelect(
          '计费模式',
          'billingModes',
          billingModeOptions,
          expandedSections.billingModes,
          () => toggleSection('billingModes'),
          true
        )}

        {renderMultiSelect(
          '产品目录',
          'selectedCategories',
          [...categoryOptions, ...subCategoryOptions],
          expandedSections.categories,
          () => toggleSection('categories')
        )}
      </div>

      {/* Active Filters Summary */}
      {(filters.sites?.length || filters.regions?.length || filters.billingModes?.length || filters.selectedCategories?.length || filters.searchText) && (
        <div className="p-4 bg-gray-50 border-t border-gray-200">
          <div className="text-xs text-gray-500 mb-2">已选择的筛选条件:</div>
          <div className="flex flex-wrap gap-1">
            {filters.sites?.map(site => (
              <span key={site} className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-blue-100 text-blue-800">
                站点: {site}
                <button
                  onClick={() => handleMultiSelectChange('sites', site)}
                  className="ml-1 hover:text-blue-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {filters.regions?.map(region => (
              <span key={region} className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-green-100 text-green-800">
                地域: {region}
                <button
                  onClick={() => handleMultiSelectChange('regions', region, region === '不限' || region === '不区分')}
                  className="ml-1 hover:text-green-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {filters.billingModes?.map(mode => (
              <span key={mode} className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-purple-100 text-purple-800">
                计费: {mode}
                <button
                  onClick={() => handleMultiSelectChange('billingModes', mode, mode === '不限')}
                  className="ml-1 hover:text-purple-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {filters.selectedCategories?.map(cat => (
              <span key={cat} className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-orange-100 text-orange-800">
                目录: {cat}
                <button
                  onClick={() => handleMultiSelectChange('selectedCategories', cat)}
                  className="ml-1 hover:text-orange-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {filters.searchText && (
              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs bg-gray-100 text-gray-800">
                搜索: {filters.searchText}
                <button
                  onClick={() => {
                    setSearchText('');
                    onFiltersChange({ ...filters, searchText: '' });
                  }}
                  className="ml-1 hover:text-gray-600"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
